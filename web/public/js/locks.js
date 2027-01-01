'use strict';
// Token locker: the form that locks, and the locks of a wallet (lib/locks.js, evm/src/FortLock.sol, js/locklib.js). The same script for two pages:
//   /app/locks, with a wallet of Fort Wallet: written, checked and signed on this device; and /lock/new, with somebody's usual wallet (MetaMask, Rabby...), which signs
//   by itself. What is signed is made here from what is on the screen: permissions for the exact amount, then the lock and its price in one transaction.
(function () {
  const FW = window.FW;
  const { $, api, usd, fmtUnits, parseUnits, readNum, unclear } = FW;
  const { ethers } = window;
  const L = window.FWLock;
  const V = window.FWPocket;
  const { same, low } = L;
  const root = $('#lk-root');
  if (!root) return;
  const OUT = root.dataset.mode === 'out';
  const I = new ethers.Interface(L.ABI);
  const T = new ethers.Interface(L.TOKEN);
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const raw1 = (t, c, x) => {
    const e = el(t, c, x);
    e.translate = false;
    return e;
  };
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const nap = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  const plain = (raw, d) => window.FWPay.dec(raw, d);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ICONS = { ok: '✓', info: 'i', warn: '!', block: '×' };
  const check = (level, title, detail) => {
    const li = el('li', `ck-${level}`);
    const i = el('span', 'ck-icon', ICONS[level]);
    i.setAttribute('aria-hidden', 'true');
    const b = el('div');
    b.append(el('strong', '', title));
    if (detail) b.append(el('p', 'small', detail));
    li.append(i, b);
    return li;
  };
  const btn = (text, cls, run) => {
    const b = el('button', `btn btn-sm ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
  const locale = document.documentElement.lang || undefined;
  const day = (s) => new Date(s * 1000).toLocaleDateString(locale, { dateStyle: 'medium' });
  const said = (raw, t) => `${fmtUnits(BigInt(raw), t.decimals, 4)} ${t.symbol}`;
  const go = (e) => e.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  let conf = null;
  let me = null;
  let skew = 0;
  const now = () => Math.floor(Date.now() / 1000) + skew;
  const net = (id) => conf.networks.find((n) => n.chainId === Number(id));
  const wanted = Number(new URLSearchParams(location.search).get('n')) || null;
  const refs = new Map(); // address -> the wallet of this account that has it

  /** what the contract says when it refuses, in words */
  function reason(e) {
    const seen = new Set();
    const dig = (x, n = 0) => {
      if (!x || n > 5) return null;
      if (typeof x === 'string') {
        const m = /0x[0-9a-f]{8,}/i.exec(x);
        return m && m[0].length % 2 === 0 ? m[0] : null;
      }
      if (typeof x !== 'object' || seen.has(x)) return null;
      seen.add(x);
      for (const k of ['data', 'error', 'info', 'cause', 'originalError']) {
        const d = dig(x[k], n + 1);
        if (d) return d;
      }
      return null;
    };
    const d = dig(e);
    let name = null;
    if (d) {
      try {
        name = (I.parseError(d) || {}).name;
      } catch {
        /* another contract's */
      }
    }
    return name ? L.WRONG[name] || null : null;
  }

  // ---------------------------------------------------------------- the wallet that signs: ours, or the one that is connected
  const f2 = (f) =>
    f.maxFeePerGas
      ? { type: 2, maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas }
      : { type: 0, gasPrice: f.gasPrice };
  const REFUSED = 'The network refuses this now. Reload the page and look again.';
  const POOR = 'There is not enough money in this wallet for this and its network fee.';
  const LATE = 'The network has not answered yet. Reload the page before you try again.';
  const inside = {
    call: (id, tx) => FW.provider(id).call(tx),
    code: (id, a) => FW.provider(id).getCode(a),
    ready: async () => {},
    /** sends a list of transactions one after the other. each: { tx, say, before(hash) } */
    async run(id, from, key, list, line) {
      const pr = FW.provider(id);
      let nonce = await pr.getTransactionCount(from, 'pending');
      const fees = f2(await pr.getFeeData());
      let sent = 0;
      for (const x of list) {
        let gas;
        for (let k = 0; ; k += 1) {
          try {
            gas = ((await pr.estimateGas({ from, ...x.tx })) * 13n) / 10n;
            break;
          } catch (e) {
            if (sent && k < 4 && !reason(e)) {
              await nap(1200);
              continue;
            }
            /* a node that has not seen the step before yet */ throw Object.assign(
              new Error(reason(e) || (/insufficient|funds/i.test(e.message) ? POOR : REFUSED)),
              { sent }
            );
          }
        }
        const s = await key.signTransaction({ ...x.tx, chainId: id, nonce, gasLimit: gas, ...fees });
        const hash = ethers.Transaction.from(s).hash;
        if (x.before) await x.before(hash);
        const done = line(x.say);
        sent += 1;
        await FW.broadcast(id, 'eth_sendRawTransaction', [s], hash).catch((e) => {
          done(false);
          throw Object.assign(e, { sent });
        });
        const r = await pr.waitForTransaction(hash, 1, 180_000).catch(() => null);
        if (!r) throw Object.assign(new Error(LATE), { sent });
        if (r.status !== 1) {
          done(false);
          throw Object.assign(new Error('The network refused it.'), { sent });
        }
        done();
        nonce += 1;
        if (x.after) await x.after(hash);
      }
    },
  };
  let injected = null;
  const ask = (method, params = []) => injected.request({ method, params });
  const hex = (n) => `0x${BigInt(n).toString(16)}`;
  const outside = {
    call: (id, tx) => ask('eth_call', [tx, 'latest']),
    code: (id, a) => ask('eth_getCode', [a, 'latest']),
    /** the wallet has to be on the network of the token */
    async ready(id) {
      const n = net(id);
      if (Number(await ask('eth_chainId')) === id) return;
      try {
        await ask('wallet_switchEthereumChain', [{ chainId: hex(id) }]);
      } catch (e) {
        if (e && e.code === 4001) throw new Error('Your wallet has to be on the network of this token.');
        if (!n.rpc) throw new Error('Your wallet has to be on the network of this token.');
        await ask('wallet_addEthereumChain', [
          {
            chainId: hex(id),
            chainName: n.name,
            nativeCurrency: { name: n.symbol, symbol: n.symbol, decimals: 18 },
            rpcUrls: [n.rpc],
            blockExplorerUrls: n.explorer ? [n.explorer] : [],
          },
        ]);
      }
      if (Number(await ask('eth_chainId')) !== id) throw new Error('Your wallet has to be on the network of this token.');
    },
    async run(id, from, key, list, line) {
      let sent = 0;
      for (const x of list) {
        await this.ready(id);
        const tx = { from, to: x.tx.to, data: x.tx.data, ...(x.tx.value ? { value: hex(x.tx.value) } : {}) };
        for (let k = 0; ; k += 1) {
          try {
            tx.gas = hex((BigInt(await ask('eth_estimateGas', [tx])) * 13n) / 10n);
            break;
          } catch (e) {
            if (sent && k < 4 && !reason(e)) {
              await nap(1500);
              continue;
            }
            throw Object.assign(new Error(reason(e) || (/insufficient|funds/i.test(String(e && e.message)) ? POOR : REFUSED)), { sent });
          }
        }
        const done = line(x.say);
        let hash;
        try {
          hash = await ask('eth_sendTransaction', [tx]);
        } catch (e) {
          done(false);
          throw Object.assign(
            new Error(e && e.code === 4001 ? 'You refused it in your wallet. Nothing was sent.' : (e && e.message) || REFUSED),
            { sent }
          );
        }
        sent += 1;
        if (x.before) await x.before(hash);
        let r = null;
        for (let k = 0; k < 120 && !r; k += 1) {
          await nap(1500);
          r = await ask('eth_getTransactionReceipt', [hash]).catch(() => null);
        }
        if (!r) throw Object.assign(new Error(LATE), { sent });
        if (Number(r.status) !== 1) {
          done(false);
          throw Object.assign(new Error('The network refused it.'), { sent });
        }
        done();
        if (x.after) await x.after(hash);
      }
    },
  };
  const io = OUT ? outside : inside;
  const allowance = async (id, token, from) =>
    BigInt(await io.call(id, { to: token, data: T.encodeFunctionData('allowance', [from, net(id).contract]) }));
  const approve = (id, token, raw, say) => ({
    tx: { to: token, data: T.encodeFunctionData('approve', [net(id).contract, raw]), value: 0n },
    say,
  });
  /** exactly what is needed, and no more. Some dollars want an older permission to be cleared first */
  async function permission(id, token, from, raw, say) {
    const a = await allowance(id, token, from);
    return a >= raw ? [] : [...(a > 0n ? [approve(id, token, 0n, 'An older permission is cleared')] : []), approve(id, token, raw, say)];
  }
  /** the key that signs, for a wallet of this account. Nothing in the other mode: the connected wallet asks by itself */
  const keyFor = async (address, password) => (OUT ? null : FW.unlock.wallet(password, address, { id: refs.get(low(address)) || 'main' }));
  const mine = (a) => (OUT ? !!me && same(a, me.address) : refs.has(low(a)));

  // ---------------------------------------------------------------- the locks of this wallet
  const shown = new Map();
  const linkOf = (n) => `${location.origin}/lock/${n}`;
  function sharing(n) {
    const w = el('div', 'rq-link');
    const q = el('div', 'qr');
    q.append(window.FWPay.qr(linkOf(n)));
    const t = raw1('p', 'mono small rq-url', linkOf(n));
    const row = el('div', 'cta-row');
    const a = el('a', 'btn btn-safe btn-sm', 'Open its page');
    a.href = `/lock/${n}`;
    row.append(
      a,
      btn('Copy the link', 'btn-neutral', async (b) => {
        await navigator.clipboard.writeText(linkOf(n)).catch(() => {});
        b.textContent = 'Copied';
        setTimeout(() => {
          b.textContent = 'Copy the link';
        }, 1500);
      })
    );
    if (navigator.share)
      row.append(btn('Share', 'btn-ghost', () => navigator.share({ title: 'Fort Wallet', url: linkOf(n) }).catch(() => {})));
    w.append(q, t, row);
    return w;
  }
  async function again(n) {
    const l = await api('GET', `/api/locks/of/${n}?fresh=1`);
    const old = shown.get(n);
    const c = card(l);
    if (old) old.replaceWith(c);
    return c;
  }
  function card(l) {
    const li = el('li', 'card lk-card');
    li.dataset.n = l.n;
    shown.set(l.n, li);
    const t = l.token;
    const s = L.story(l, now(), { day, amount: (r) => said(r, t) });
    const head = el('div', 'pk-head');
    const h = el('div');
    h.append(raw1('strong', 'lk-sum', said(l.amount, t)), el('p', 'small muted'));
    h.lastChild.append(raw1('span', '', l.network), ' · ', el('span', '', L.WHYS[l.why] || 'Other'));
    head.append(h, el('span', `stamp ${{ ok: 'stamp-safe', info: 'stamp-neutral', end: 'stamp-neutral' }[s.level]}`, s.badge));
    li.append(head);
    const whole = l.until - Math.min(l.made, l.from) || 1;
    const bar = el('div', 'lk-time');
    const f = el('span');
    f.style.width = `${Math.min(100, Math.max(1, Math.round(((now() - Math.min(l.made, l.from)) / whole) * 100)))}%`;
    bar.append(f);
    bar.setAttribute('aria-hidden', 'true');
    li.append(bar);
    for (const x of s.lines) li.append(el('p', 'pc-line', x));
    if (!mine(l.to)) {
      const p = el('p', 'small muted');
      p.append(el('span', '', 'They go to'), ' ', raw1('span', 'mono small-addr', l.toName || l.to));
      li.append(p);
    }
    if (l.offered) {
      const p = el('p', 'note-box small');
      p.append(
        el('span', '', mine(l.offered) ? 'This place is offered to you:' : 'This place is offered to:'),
        ' ',
        raw1('span', 'mono small-addr', l.offered)
      );
      li.append(p);
    }
    li.append(doing(l));
    const d = el('details', 'pk-more');
    d.append(el('summary', '', 'The page that proves it'));
    d.addEventListener('toggle', () => {
      if (d.open && d.children.length === 1) d.append(sharing(l.n));
    });
    li.append(d);
    return li;
  }
  /** what one of my wallets can do with it now */
  function doing(l) {
    const box = el('div', 'pc-do');
    const t = l.token;
    const left = BigInt(l.amount) - BigInt(l.claimed);
    const free = L.due(l, now());
    const own = mine(l.to);
    const acts = [];
    if (free > 0n)
      acts.push({
        label: own ? 'Take what is free' : 'Send them what is free',
        tone: 'btn-safe',
        extra: ` (${said(free, t)})`,
        from: own ? l.to : me.address,
        fn: 'claim',
        args: () => [l.id, L.ALL],
        note: own ? null : 'Anyone can ask for it: the tokens go to the person of the lock, never to you.',
      });
    if (l.offered && mine(l.offered))
      acts.push({
        label: 'Take this place',
        tone: 'btn-safe',
        from: l.offered,
        fn: 'accept',
        args: () => [l.id],
        note: 'What is not taken yet will go to this wallet of yours.',
      });
    if (own && left > 0n)
      acts.push({
        label: 'Lock them for longer',
        tone: 'btn-neutral',
        from: l.to,
        fn: 'extend',
        ask: 'longer',
        note: 'A date can be moved later, never sooner. There is no way back.',
      });
    if (own && left > 0n && !l.fixed)
      acts.push(
        l.offered && !mine(l.offered)
          ? { label: 'Take the offer back', tone: 'btn-ghost', from: l.to, fn: 'offer', args: () => [l.id, L.COIN] }
          : {
              label: 'Give my place to someone',
              tone: 'btn-ghost',
              from: l.to,
              fn: 'offer',
              ask: 'address',
              note: 'They have to accept it, with that address, on this same page. Until then nothing changes.',
            }
      );
    for (const a of acts) {
      const row = el('div', 'pc-act');
      const b = btn(a.label, a.tone, () => {
        f.hidden = !f.hidden;
        b.setAttribute('aria-expanded', String(!f.hidden));
      });
      if (a.extra) b.append(raw1('span', '', a.extra));
      b.setAttribute('aria-expanded', 'false');
      row.append(b);
      const f = el('form', 'pc-more card inset');
      f.hidden = true;
      f.noValidate = true;
      if (a.note) f.append(el('p', 'small', a.note));
      let input = null;
      if (a.ask === 'longer') {
        const lab = el('label', 'field');
        input = el('select');
        for (const [m, x] of [
          [6, '6 more months'],
          [12, '1 more year'],
          [24, '2 more years'],
          [60, '5 more years'],
          [120, '10 more years'],
        ]) {
          const o = el('option', '', x);
          o.value = String(m);
          input.append(o);
        }
        lab.append(el('span', '', 'How much longer'), input);
        f.append(lab);
      }
      if (a.ask === 'address') {
        const lab = el('label', 'field');
        input = el('input', 'mono');
        input.type = 'text';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.placeholder = '0x…';
        lab.append(el('span', '', 'Address'), input);
        f.append(lab);
      }
      let pass = null;
      if (!OUT) {
        const lab = el('label', 'field');
        pass = el('input');
        pass.type = 'password';
        pass.autocomplete = 'current-password';
        lab.append(el('span', '', 'Password'), pass);
        lab.hidden = true;
        f.append(lab);
      }
      const err = el('p', 'form-error');
      err.setAttribute('role', 'alert');
      const ok = el('button', 'btn btn-safe btn-sm', 'Sign and send');
      ok.type = 'submit';
      f.append(err, ok);
      row.append(f);
      box.append(row);
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        err.textContent = '';
        let args;
        if (a.ask === 'address') {
          const x = input.value.trim();
          const bad = V.vetAddress(ethers, x, { token: t.address });
          if (bad || same(x, l.to)) {
            err.textContent = bad || 'This is already the address that receives.';
            return;
          }
          args = [l.id, ethers.getAddress(low(x))];
        } else if (a.ask === 'longer') {
          const base = Math.max(l.until, now());
          const until = L.addMonths(base, Number(input.value));
          if (until > now() + L.LONGEST) {
            err.textContent = 'At most 100 years from today.';
            return;
          }
          args = [l.id, l.from === l.until ? until : l.from, until];
        } else args = a.args();
        if (pass && !pass.value && !FW.unlock.left()) {
          const was = pass.parentElement.hidden;
          pass.parentElement.hidden = false;
          FW.unlock.hint(pass);
          pass.focus();
          err.textContent = was ? 'Enter your password to sign, then press the button again.' : 'Enter your password to sign.';
          return;
        }
        ok.disabled = true;
        ok.textContent = OUT ? 'Look at your wallet…' : 'Signing on this device…';
        try {
          const key = await keyFor(a.from, pass ? pass.value : '');
          if (pass) pass.value = '';
          await io.ready(l.chainId);
          await io.run(l.chainId, a.from, key, [{ tx: { to: l.contract, data: I.encodeFunctionData(a.fn, args), value: 0n } }], () => {
            ok.textContent = 'On its way…';
            return () => {};
          });
          const c = await again(l.n);
          const done = el('p', 'form-ok', 'Done.');
          done.setAttribute('role', 'status');
          c.querySelector('.pc-do').prepend(done);
        } catch (x) {
          err.textContent = x.shortMessage || x.message;
          ok.disabled = false;
          ok.textContent = 'Sign and send';
        }
      });
    }
    return box;
  }
  async function list() {
    const r = OUT ? await api('GET', `/api/locks/by?wallet=${me.address}`) : conf;
    const l = [...r.locks];
    if (wanted) {
      try {
        const x = await api('GET', `/api/locks/of/${wanted}?fresh=1`);
        const i = l.findIndex((y) => y.n === wanted);
        if (i >= 0) l.splice(i, 1);
        l.unshift(x);
      } catch {
        /* no such lock */
      }
    }
    shown.clear();
    $('#lk-own').hidden = !l.length;
    $('#lk-list').replaceChildren(...l.map(card));
    if (wanted && l.length) go($('#lk-own'));
    if (!OUT)
      for (const x of l)
        if (x.n !== wanted && mine(x.to) && BigInt(x.claimed) < BigInt(x.amount)) {
          api('GET', `/api/locks/of/${x.n}`)
            .then((y) => {
              if (y.offered && shown.has(x.n)) shown.get(x.n).replaceWith(card(y));
            })
            .catch(() => {});
          break;
        }
  }

  // ---------------------------------------------------------------- the form
  let tok = null;
  let raw = null;
  let price = null;
  let months = 12;
  let turn = 0;
  const chain = () => Number($('#lk-net').value);
  const mode = () => document.querySelector('input[name=lk-mode]:checked').value;
  const to = () => document.querySelector('input[name=lk-to]:checked').value;
  const oops = (id, t) => {
    $(id).textContent = t || '';
  };
  /** the dates that the form says now -> what the contract is given, or null */
  function dates() {
    const t = now();
    if (mode() === 'slow')
      return L.dates({
        mode: 'slow',
        now: t,
        wait: Number($('#lk-wait').value),
        over: Number($('#lk-over').value),
        step: $('#lk-rhythm').value,
        first: Number($('#lk-first').value),
      });
    if (months) return L.dates({ mode: 'date', now: t, months });
    const v = $('#lk-date').value;
    if (!v) return null;
    const until = Math.floor(new Date(`${v}T00:00:00`).getTime() / 1000);
    return until > 0 ? L.dates({ mode: 'date', now: t, until }) : null;
  }
  function draw() {
    const d = dates();
    const box = $('#lk-curve');
    oops(
      '#lk-date-error',
      !d ? '' : d.until <= now() + 3600 ? 'Choose a day in the future.' : d.until > now() + L.LONGEST ? 'At most 100 years from today.' : ''
    );
    if (!d || $('#lk-date-error').textContent) {
      box.hidden = true;
      return;
    }
    const l = { ...d, amount: raw || 10n ** 18n, claimed: 0n, made: now() };
    $('#lk-draw').replaceChildren(L.chart(l, 0, day));
    const c = tok && raw ? { day, amount: (r) => said(r, tok) } : { day, amount: (r) => L.share(r, l.amount) };
    $('#lk-say').replaceChildren(...L.story(l, now(), c).lines.map((x) => el('p', '', x)));
    box.hidden = false;
  }
  for (const i of document.querySelectorAll('input[name=lk-mode]'))
    i.addEventListener('change', () => {
      $('#lk-by-date').hidden = mode() !== 'date';
      $('#lk-by-steps').hidden = mode() !== 'slow';
      draw();
    });
  $('#lk-over').addEventListener('change', () => {
    if ($('#lk-over').value === '1' && $('#lk-rhythm').value === 'month') $('#lk-rhythm').value = 'day';
  });
  for (const id of ['#lk-wait', '#lk-over', '#lk-rhythm', '#lk-first']) $(id).addEventListener('change', draw);
  for (const b of document.querySelectorAll('#lk-spans [data-months]'))
    b.addEventListener('click', () => {
      months = Number(b.dataset.months);
      $('#lk-date').value = '';
      for (const x of document.querySelectorAll('#lk-spans [data-months]')) x.setAttribute('aria-pressed', String(x === b));
      draw();
    });
  $('#lk-date').addEventListener('input', () => {
    months = $('#lk-date').value ? 0 : 12;
    for (const x of document.querySelectorAll('#lk-spans [data-months]'))
      x.setAttribute('aria-pressed', String(Number(x.dataset.months) === months));
    draw();
  });

  // ---- the token ----
  let asked = '';
  async function token(again_ = false) {
    const a = $('#lk-token').value.trim();
    const key = `${chain()}|${low(a)}`;
    if (!again_ && key === asked) return;
    asked = key;
    /* pasted, then the field is left: it is the same one */ const mineNow = (turn += 1);
    tok = null;
    raw = null;
    oops('#lk-token-error');
    $('#lk-what').hidden = true;
    $('#lk-parts').hidden = true;
    if (!a) {
      draw();
      return;
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) {
      oops('#lk-token-error', 'This is not the address of a token. It starts with 0x and has 42 characters.');
      return;
    }
    $('#lk-what').hidden = false;
    $('#lk-what').replaceChildren(el('p', 'small muted', 'Reading the token…'));
    try {
      const t = await api('GET', `/api/locks/token?chain=${chain()}&address=${a}&wallet=${me.address}`);
      if (mineNow !== turn) return;
      tok = t;
      whatIs();
      amount();
      draw();
      api('GET', `/api/locks/risks?address=${t.address}`)
        .then((r) => {
          if (tok === t) t.notes = r.notes;
        })
        .catch(() => {});
    } catch (e) {
      if (mineNow !== turn) return;
      asked = '';
      $('#lk-what').hidden = true;
      oops('#lk-token-error', e.message);
    }
  }
  function whatIs() {
    const b = $('#lk-what');
    const h = el('p');
    h.append(raw1('strong', '', tok.symbol));
    if (tok.name) h.append(' ', raw1('span', 'muted', tok.name));
    h.append(' ');
    h.append(
      tok.ours
        ? el('span', 'stamp stamp-safe', 'Our token')
        : tok.pool
          ? el('span', 'stamp stamp-neutral', 'Liquidity')
          : tok.sure
            ? el('span', 'stamp stamp-safe', 'Verified')
            : el('span', 'stamp stamp-neutral', 'Not on any verified list')
    );
    const p = el('p', 'small muted');
    p.append(el('span', '', 'You have'), ' ', raw1('span', '', said(tok.balance || 0, tok)));
    b.replaceChildren(h, p);
    if (tok.fake) b.append(el('p', 'small lk-bad', 'This token uses the name of a famous one, and it is not that one. Check its address.'));
    if (tok.ad) b.append(el('p', 'small lk-bad', 'The name of this token sends people to a site. Nobody will see that name here.'));
    $('#lk-parts').hidden = !(BigInt(tok.balance || 0) > 0n);
    FW.amountUnit($('#lk-unit'), tok.symbol, chain(), $('#lk-token').value.trim());
  }
  function amount() {
    oops('#lk-amount-error');
    raw = null;
    const text = $('#lk-amount').value.trim();
    $('#lk-share').textContent = '';
    if (!tok || !text) return;
    const n = readNum(text);
    if (n === null) {
      oops(
        '#lk-amount-error',
        unclear(text) ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.' : 'Enter an amount.'
      );
      return;
    }
    let r = null;
    try {
      r = parseUnits(n, tok.decimals);
    } catch {
      /* too many digits */
    }
    if (r === null) {
      oops('#lk-amount-error', `At most ${tok.decimals} digits after the dot.`);
      return;
    }
    if (r <= 0n) return;
    raw = r;
    if (r > BigInt(tok.balance || 0)) oops('#lk-amount-error', `You have ${said(tok.balance || 0, tok)}.`);
    const s = L.share(r, tok.supply);
    if (s) $('#lk-share').textContent = `${s} of all the tokens that exist`;
  }
  $('#lk-token').addEventListener('change', () => {
    token();
  });
  $('#lk-token').addEventListener('paste', () =>
    setTimeout(() => {
      token();
    }, 50)
  );
  $('#lk-net').addEventListener('change', () => {
    if ($('#lk-token').value.trim()) token();
    cost();
  });
  $('#lk-amount').addEventListener('input', () => {
    amount();
    draw();
  });
  for (const b of document.querySelectorAll('#lk-parts [data-part]'))
    b.addEventListener('click', () => {
      if (!tok) return;
      $('#lk-amount').value = plain((BigInt(tok.balance || 0) * BigInt(b.dataset.part)) / 100n, tok.decimals);
      amount();
      draw();
    });
  /** the tokens that this wallet holds, one press away */
  async function holdings() {
    const { tokens } = await api('GET', '/api/locks/tokens');
    const box = $('#lk-mine');
    if (!tokens.length) return;
    box.hidden = false;
    const all = tokens.map((t) => {
      const b = btn('', 'btn-ghost lk-tok', () => {
        $('#lk-net').value = String(t.chainId);
        $('#lk-token').value = t.address;
        for (const x of box.querySelectorAll('.lk-tok')) x.setAttribute('aria-pressed', String(x === b));
        token();
        cost();
      });
      b.setAttribute('aria-pressed', 'false');
      b.append(
        raw1('strong', '', t.symbol),
        raw1('small', 'muted', `${fmtUnits(BigInt(t.balance), t.decimals, 2)} · ${net(t.chainId).name}`)
      );
      return b;
    });
    box.replaceChildren(el('p', 'small muted', 'In this wallet. If yours is not here, paste its address below:'), ...all.slice(0, 12));
    if (all.length > 12)
      box.append(
        btn(`Show more (${all.length - 12} left)`, 'btn-neutral', (b) => {
          b.replaceWith(...all.slice(12));
        })
      );
  }

  // ---- who receives ----
  const rows = () => [...$('#lk-people').children];
  const even = () => {
    const l = rows().map((r) => r.querySelector('.pp-p'));
    if (l.some((c) => c.dataset.typed)) return;
    l.forEach((c, i) => {
      c.value = String(i ? Math.floor(10_000 / l.length) / 100 : Math.round(10_000 - Math.floor(10_000 / l.length) * (l.length - 1)) / 100);
    });
  };
  function person(address = '') {
    if (rows().length >= 30) return;
    const li = el('li');
    const mk = (cls, ph, label) => {
      const x = el('input', cls);
      x.type = 'text';
      x.autocomplete = 'off';
      x.spellcheck = false;
      x.placeholder = ph;
      x.setAttribute('aria-label', label);
      return x;
    };
    const a = mk('mono pp-a', '0x…', 'Address');
    a.value = address;
    const c = mk('pp-p', '%', 'Part in percent');
    c.inputMode = 'decimal';
    c.addEventListener('input', () => {
      c.dataset.typed = '1';
    });
    li.append(
      a,
      c,
      btn('Remove', 'btn-ghost', () => {
        li.remove();
        even();
      })
    );
    $('#lk-people').append(li);
    even();
  }
  $('#lk-add').addEventListener('click', () => person());
  for (const i of document.querySelectorAll('input[name=lk-to]'))
    i.addEventListener('change', () => {
      $('#lk-other-box').hidden = to() !== 'one';
      $('#lk-many').hidden = to() !== 'many';
      if (to() === 'many' && !rows().length) {
        person();
        person();
      }
    });
  /** [{ to, amount }] or an error */
  function people() {
    const vet = (a, known = []) => {
      const bad = V.vetAddress(ethers, a, { known, token: tok.address });
      if (bad) throw new Error(bad);
      return ethers.getAddress(low(a));
    };
    if (to() === 'me') return [{ to: ethers.getAddress(low(me.address)), amount: raw }];
    if (to() === 'one') return [{ to: vet($('#lk-other').value.trim()), amount: raw }];
    const l = [];
    for (const r of rows()) {
      const a = r.querySelector('.pp-a').value.trim();
      if (!a) continue;
      const p = Number(readNum(r.querySelector('.pp-p').value) ?? NaN);
      if (!(p > 0 && p <= 100)) throw new Error('Write the part of each person, in percent.');
      l.push({
        to: vet(
          a,
          l.map((x) => x.to)
        ),
        part: p,
      });
    }
    if (!l.length) throw new Error('Write the address of each person.');
    const parts = L.split(
      raw,
      l.map((x) => x.part)
    );
    if (!parts) throw new Error('The parts must make 100% together.');
    return l.map((x, i) => ({ to: x.to, amount: parts[i], part: x.part }));
  }

  // ---- the price ----
  async function cost() {
    const id = chain();
    const had = (document.querySelector('input[name=lk-way]:checked') || {}).value;
    price = null;
    try {
      const p = await api('GET', `/api/locks/terms?chain=${id}&wallet=${me.address}`);
      if (chain() !== id) return;
      price = p;
    } catch (e) {
      $('#lk-cost').hidden = true;
      oops('#lk-error', e.message);
      return;
    }
    $('#lk-cost').hidden = !price.usd;
    const f = $('#lk-free');
    f.hidden = !price.free;
    f.replaceChildren(
      el('span', 'stamp stamp-safe', 'Free'),
      ' ',
      el(
        'span',
        '',
        price.need ? `You hold at least ${price.need.toLocaleString('en-US')} ${price.name}: this lock is free.` : 'This lock is free.'
      )
    );
    if (price.ticket) f.hidden = true;
    if (!OUT)
      FW.payElse($('#lk-ways'), {
        what: price.counter || (price.ticket ? 'lock' : null),
        title: 'Pay for one lock',
        ticket: price.ticket,
        fort: price.name,
        done: cost,
      });
    $('#lk-ways').replaceChildren(
      ...price.ways.map((w, i) => {
        const lab = el('label', 'pk-way');
        const r = el('input');
        r.type = 'radio';
        r.name = 'lk-way';
        r.value = w.token;
        r.checked = price.ways.some((x) => x.token === had) ? w.token === had : !i;
        /* asked again just before the review: the choice stays */ const t = el('span');
        t.append(
          raw1('strong', '', `${fmtUnits(BigInt(w.raw), w.decimals, w.coin ? 6 : 2)} ${w.symbol}`),
          raw1('small', 'muted', w.coin ? ` ≈ ${usd(w.usd)}` : '')
        );
        lab.append(r, t);
        return lab;
      })
    );
    const h = $('#lk-holder');
    h.hidden = price.free || !price.need;
    if (!h.hidden) {
      h.replaceChildren(
        el('span', '', `Free for whoever holds ${price.need.toLocaleString('en-US')} ${price.name}, at that very moment.`),
        ' '
      );
      if (!OUT && root.dataset.trade !== '0') {
        const a = el('a', '', 'Get some');
        a.href = `/app/buy?chain=${price.tokenChain}&ca=${price.token}`;
        h.append(a);
      }
    }
  }
  const way = () =>
    price && !price.free
      ? price.ways.find((w) => w.token === (document.querySelector('input[name=lk-way]:checked') || {}).value) || null
      : null;

  // ---------------------------------------------------------------- read, then sign
  let plan = null;
  const show = (what) => {
    for (const id of ['form', 'review', 'work', 'done']) $(`#lk-${id}`).hidden = id !== what;
  };
  const NOTE = {
    mintable: [
      'warn',
      'New tokens can still be created',
      'Its owner can make more of them whenever they want: people will read it on the page of the lock.',
    ],
    pausable: ['warn', 'Its owner can stop all transfers', 'Then nobody could take these tokens out, even after the date.'],
    blacklist: ['warn', 'Its owner can block chosen addresses', 'If they block the locker, these tokens stay in it.'],
    balances: ['warn', 'Its owner can change balances', 'They could empty the locker, or your wallet.'],
    'hidden-owner': ['warn', 'This token hides an owner', 'Its rules can change without warning.'],
    'tax-change': ['warn', 'Its tax can be raised', 'What comes out of the lock could then be smaller.'],
    honeypot: ['warn', 'This token is listed as a trap', 'People can buy it and cannot sell it.'],
    'sim-stuck': ['warn', 'This token cannot be sold right now', 'We tried a purchase and a sale: the sale fails.'],
    'cannot-sell': ['warn', 'This token cannot be transferred', 'It will probably refuse to be locked.'],
  };
  $('#lk-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    oops('#lk-error');
    oops('#lk-to-error');
    const bad = (id, t, at) => {
      oops(id, t);
      if (at) $(at).focus();
      go($(id));
    };
    if (!tok)
      return bad(
        '#lk-token-error',
        $('#lk-token').value.trim()
          ? $('#lk-token-error').textContent || 'One second: the token is being read.'
          : 'Write the address of the token.',
        '#lk-token'
      );
    amount();
    if (!raw || $('#lk-amount-error').textContent)
      return bad('#lk-amount-error', $('#lk-amount-error').textContent || 'Enter an amount.', '#lk-amount');
    const d = dates();
    draw();
    if (!d || $('#lk-date-error').textContent)
      return bad('#lk-date-error', $('#lk-date-error').textContent || 'Choose a day in the future.');
    let who;
    try {
      who = people();
    } catch (x) {
      return bad('#lk-to-error', x.message);
    }
    const b = $('#lk-check');
    b.disabled = true;
    try {
      await cost();
      if (!price) return undefined;
      const w = way();
      if (!price.free && !w) return bad('#lk-error', 'Choose how you pay.');
      const plans = who.map((x) => ({ to: x.to, amount: x.amount, ...d, fixedTo: $('#lk-fixed').checked }));
      const wrong = L.vet(plans, now());
      if (wrong) return bad('#lk-error', wrong);
      plan = { id: chain(), tok, raw, plans, who, way: w, to: price.to, why: $('#lk-why').value };
      await review();
    } catch (x) {
      bad('#lk-error', x.message);
    } finally {
      b.disabled = false;
    }
    return undefined;
  });
  async function review() {
    const { plans, who } = plan;
    const p = plans[0];
    const l = { ...p, amount: plan.raw, claimed: 0n, made: now() };
    const row = (k, v, mono) => {
      const d = el('div');
      const dd = typeof v === 'string' ? (mono ? raw1('dd', 'mono small-addr', v) : el('dd', '', v)) : el('dd');
      if (typeof v !== 'string') dd.append(v);
      d.append(el('dt', '', k), dd);
      return d;
    };
    const text = (x) => raw1('span', '', x);
    const group = el('span', 'pc-who');
    for (const x of who) {
      const s = el('span');
      if (x.part) s.append(raw1('strong', '', `${said(x.amount, tok)} (${x.part}%)`), ' ');
      s.append(raw1('span', 'mono small-addr', x.to));
      if (mine(x.to)) s.append(' ', el('span', 'small muted', '(one of your wallets)'));
      group.append(s);
    }
    const share = L.share(plan.raw, tok.supply);
    const sum = el('span');
    sum.append(text(said(plan.raw, tok)), ...(share ? [' ', el('span', 'small muted', `${share} of all the tokens that exist`)] : []));
    const w = plan.way;
    $('#lk-summary').replaceChildren(
      row('You lock', sum),
      row('The token', tok.address, 1),
      row('Network', text(net(plan.id).name)),
      row('What for', L.WHYS[plan.why]),
      row(
        p.from === p.until ? 'Until' : 'From the first day to the last',
        text(p.from === p.until ? day(p.until) : `${day(p.from)} → ${day(p.until)}`)
      ),
      row('Who receives', group),
      row('Price', w ? text(`${fmtUnits(BigInt(w.raw), w.decimals, w.coin ? 6 : 2)} ${w.symbol}`) : 'Free'),
      row('Locker', net(plan.id).contract, 1)
    );
    const c = [
      check(
        'warn',
        `Nobody can take them out before ${day(p.from === p.until ? p.until : p.from)}`,
        'Not you, not Fort Wallet, nobody. If a date or an address is wrong, there is no way back.'
      ),
    ];
    for (const x of L.story(l, now(), { day, amount: (r) => said(r, tok) }).lines.slice(p.from === p.until ? 1 : 0))
      c.push(check('info', x));
    const others = who.filter((x) => !mine(x.to));
    if (others.length)
      c.push(
        check(
          'warn',
          'You give these tokens away',
          'They go to the addresses above, which are not in this wallet. Check each of them, letter by letter.'
        )
      );
    if (p.until > now() + 10.1 * 365.25 * L.DAY) c.push(check('warn', 'This is a very long time', 'Is the year right?'));
    for (const x of others.slice(0, 5)) {
      const code = await (OUT ? Promise.resolve('0x') : io.code(plan.id, x.to)).catch(() => '0x');
      if (code && code !== '0x' && !/^0xef0100/i.test(code))
        c.push(
          check(
            'warn',
            'One of these addresses is a contract',
            `${x.to}: make sure that it can receive these tokens, and do something with them.`
          )
        );
    }
    const taxes = (tok.notes || []).filter(([k]) => /-tax$/.test(k));
    if (taxes.length)
      c.push(
        check(
          'warn',
          'This token keeps a part of each transfer',
          'A little less than what you send will be locked, and a little less will come out.'
        )
      );
    for (const [k] of tok.notes || []) if (NOTE[k]) c.push(check(...NOTE[k]));
    if (tok.fake)
      c.push(
        check('warn', 'This token uses the name of a famous one', 'It is not that one. People will be told so on the page of the lock.')
      );
    if (BigInt(plan.raw) === BigInt(tok.balance || 0)) c.push(check('info', 'You lock all the tokens of this wallet'));
    if (tok.notes === null || tok.notes === undefined)
      c.push(
        check('info', 'We could not check the rules of this token', 'Nobody we know has looked at it yet. That is usual for a new one.')
      );
    $('#lk-checks').replaceChildren(...c);
    $('#lk-accept').checked = false;
    oops('#lk-sign-error');
    show('review');
    go($('#lk-new'));
    if (!OUT) FW.unlock.hint($('#password'));
  }
  $('#lk-edit').addEventListener('click', () => {
    show('form');
    go($('#lk-new'));
  });
  $('#lk-again').addEventListener('click', () => {
    $('#lk-amount').value = '';
    show('form');
    token(true);
    cost();
    go($('#lk-new'));
  });
  $('#lk-sign').addEventListener('submit', async (e) => {
    e.preventDefault();
    oops('#lk-sign-error');
    if (!$('#lk-accept').checked) {
      oops('#lk-sign-error', 'Tick the box first: it says that you understood.');
      return;
    }
    const pw = OUT ? '' : $('#password').value;
    if (!OUT && !pw && !FW.unlock.left()) {
      oops('#lk-sign-error', 'Enter your password to sign.');
      $('#password').focus();
      return;
    }
    const b = $('#lk-go');
    b.disabled = true;
    let hash = null;
    const p = plan;
    const from = me.address;
    const n = net(p.id);
    try {
      // a review that waited: the dates that were read are the ones that are signed, and they still have to be in the future
      const wrong = L.vet(p.plans, now());
      if (wrong) throw new Error(wrong);
      const key = await keyFor(from, pw);
      if (!OUT) $('#password').value = '';
      await io.ready(p.id);
      if (ethers.keccak256((await io.code(p.id, n.contract)) || '0x') !== L.CODE)
        throw new Error('This is not the contract that was tested. Nothing was signed. Reload the page, and tell us if it happens again.');
      $('#lk-steps').replaceChildren();
      show('work');
      const line = (say) => {
        const li = check('info', say || '');
        $('#lk-steps').append(li);
        return (ok = true) => {
          li.className = ok ? 'ck-ok' : 'ck-block';
          li.firstChild.textContent = ok ? '✓' : '×';
        };
      };
      const w = p.way;
      const both = w && !w.coin && same(w.token, p.tok.address);
      const steps = [
        ...(await permission(
          p.id,
          p.tok.address,
          from,
          BigInt(p.raw) + (both ? BigInt(w.raw) : 0n),
          `Permission for exactly ${said(p.raw, p.tok)}`
        )),
        ...(w && !w.coin && !both
          ? await permission(
              p.id,
              w.token,
              from,
              BigInt(w.raw),
              `Permission for the price: ${fmtUnits(BigInt(w.raw), w.decimals, 2)} ${w.symbol}`
            )
          : []),
      ];
      const data = I.encodeFunctionData('lock', [
        p.tok.address,
        p.plans,
        w ? { token: w.token, amount: BigInt(w.raw), to: p.to } : { token: L.COIN, amount: 0n, to: L.COIN },
      ]);
      await io.run(
        p.id,
        from,
        key,
        [
          ...steps,
          {
            tx: { to: n.contract, data, value: w && w.coin ? BigInt(w.raw) : 0n },
            say: 'The lock',
            before: async (h) => {
              hash = h;
              await api('POST', '/api/locks/sent', { chainId: p.id, hash: h, why: p.why, wallet: from });
            },
          },
        ],
        line
      );
      await finish(p, hash);
    } catch (x) {
      if (hash && /has not answered yet/.test(x.message)) {
        await finish(p, hash).catch(() => {});
        return;
      }
      show('review');
      oops('#lk-sign-error', x.shortMessage || x.message);
      go($('#lk-sign'));
    } finally {
      b.disabled = false;
    }
  });
  /** the lock is on the network: its number, and its page */
  async function finish(p, hash) {
    let r = { state: 'sent', locks: [] };
    for (let k = 0; k < 40 && r.state === 'sent'; k += 1) {
      r = await api('GET', `/api/locks/sent?chain=${p.id}&hash=${hash}`).catch(() => r);
      if (r.state === 'sent') await nap(1500);
    }
    const box = $('#lk-links');
    if (r.state === 'ok') {
      box.replaceChildren(sharing(r.locks[0]));
      if (r.locks.length > 1) {
        const u = el('p', 'small');
        u.append(el('span', '', 'One page for each person:'), ' ');
        r.locks.forEach((x, i) => {
          if (i) u.append(' · ');
          const a = raw1('a', '', `/lock/${x}`);
          a.href = `/lock/${x}`;
          u.append(a);
        });
        box.append(u);
      }
    } else
      box.replaceChildren(
        el(
          'p',
          'risk-box small',
          r.state === 'unpaid'
            ? 'The tokens are locked, but the price did not reach us: this lock has no page here. Write to us with the number of the transaction.'
            : 'The tokens left, and the network is slow to tell us the rest. The page of this lock will be in the list above in a few minutes.'
        ),
        raw1('p', 'mono small-addr', hash)
      );
    show('done');
    go($('#lk-new'));
    if (!OUT) conf = { ...conf, ...(await api('GET', '/api/locks').catch(() => ({}))) };
    await list().catch(() => {});
  }

  // ---------------------------------------------------------------- at the start
  async function open() {
    const can = conf.canOpen && conf.networks.length;
    $('#lk-new').hidden = !can;
    const c = $('#lk-closed');
    c.hidden = !!can;
    c.textContent = conf.on
      ? 'No new lock can be opened for now. The existing ones do not depend on us.'
      : 'The token locker is not open yet.';
    $('#lk-net').replaceChildren(
      ...conf.networks.map((n) => {
        const o = raw1('option', '', n.name);
        o.value = String(n.chainId);
        return o;
      })
    );
    FW.decorateSelect($('#lk-net'));
    $('#lk-me').textContent = me.address;
    const q = new URLSearchParams(location.search);
    const id = Number(q.get('chain'));
    if (net(id)) $('#lk-net').value = String(id);
    if (/^0x[0-9a-fA-F]{40}$/.test(q.get('token') || '')) $('#lk-token').value = q.get('token');
    if (can) {
      draw();
      const first = new Date((now() + 86400) * 1000).toISOString().slice(0, 10);
      $('#lk-date').min = first;
      await Promise.all([cost(), $('#lk-token').value ? token() : null, OUT ? null : holdings().catch(() => {})]);
    }
    await list();
    root.dataset.ready = '1';
  }
  if (!OUT)
    (async () => {
      const [c, w] = await Promise.all([api('GET', '/api/locks'), api('GET', '/api/wallets')]);
      conf = c;
      skew = c.now - Math.floor(Date.now() / 1000);
      for (const x of w.wallets) if (x.address) refs.set(low(x.address), x.id);
      const cur = w.wallets.find((x) => x.id === w.now) || w.wallets[0];
      $('#lk-wait0').hidden = true;
      $('#lk-ways-in').hidden = !c.canOpen;
      if (!cur.address) {
        $('#lk-closed').hidden = false;
        $('#lk-closed').textContent = 'To lock tokens, choose a wallet with an Ethereum-type address at the top of the page.';
        root.dataset.ready = '1';
        return;
      }
      me = { address: cur.address };
      await open();
    })().catch((e) => {
      $('#lk-wait0').hidden = false;
      $('#lk-wait0').textContent = e.message;
    });
  else {
    const found = new Map();
    const box = $('#lk-wallets');
    const connect = async (p) => {
      oops('#lk-connect-error');
      injected = p;
      try {
        const [a] = await ask('eth_requestAccounts');
        if (!a) throw new Error('No address was shared.');
        me = { address: ethers.getAddress(low(a)) };
        $('#lk-connect').hidden = true;
        $('#lk-with').hidden = false;
        $('#lk-with-a').textContent = short(me.address);
        if (p.on) p.on('accountsChanged', () => location.reload());
        await open();
      } catch (e) {
        oops(
          '#lk-connect-error',
          e && e.code === 4001 ? 'You refused the connection in your wallet.' : (e && e.message) || 'Your wallet did not answer.'
        );
      }
    };
    const put = (id, name, icon, p) => {
      if (found.has(id)) return;
      found.set(id, p);
      const b = btn('', 'btn-neutral lk-wallet', () => connect(p));
      if (icon && /^data:image\/(png|svg\+xml|webp|jpeg|gif);/.test(icon)) {
        const i = el('img');
        i.src = icon;
        i.alt = '';
        i.width = 28;
        i.height = 28;
        b.append(i);
      }
      b.append(raw1('span', '', name));
      box.append(b);
      $('#lk-none').hidden = true;
    };
    window.addEventListener('eip6963:announceProvider', (e) => {
      const { info, provider } = e.detail || {};
      if (info && provider && typeof provider.request === 'function')
        put(
          String(info.rdns || info.uuid),
          String(info.name || 'Wallet')
            .replace(/[^\p{L}\p{N} .+-]/gu, '')
            .slice(0, 30),
          String(info.icon || ''),
          provider
        );
    });
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    setTimeout(() => {
      if (!found.size && window.ethereum && typeof window.ethereum.request === 'function')
        put('injected', window.ethereum.isMetaMask ? 'MetaMask' : 'The wallet of this browser', '', window.ethereum);
      $('#lk-none').hidden = found.size > 0;
      root.dataset.looked = '1';
    }, 700);
    $('#lk-metamask').href = `https://metamask.app.link/dapp/${location.host}/lock/new${location.search}`;
    $('#lk-leave').addEventListener('click', () => location.reload());
    api('GET', '/api/locks/config')
      .then((c) => {
        conf = { ...c, locks: [] };
        skew = c.now - Math.floor(Date.now() / 1000);
        if (!c.canOpen || !c.networks.length) {
          $('#lk-connect').hidden = !c.on;
          $('#lk-closed').hidden = false;
          $('#lk-closed').textContent = c.on
            ? 'No new lock can be opened for now. The existing ones do not depend on us.'
            : 'The token locker is not open yet.';
        }
      })
      .catch((e) => oops('#lk-connect-error', e.message));
  }
})();
