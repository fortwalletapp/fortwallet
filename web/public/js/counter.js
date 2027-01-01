'use strict';
// The counter: the window where something is paid, in the platform's own token (half of the price) or in dollars or coins, on the network one chooses (lib/counter.js). FW.counter({ what,
// title, done }): what = the thing; done() is called once the network has seen the payment. The payment is a plain transfer from the wallet in use, signed on this device.
(function () {
  const FW = window.FW;
  const { api, fmtUnits, provider } = FW;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const raw = (tag, cls, text) => {
    const e = el(tag, cls, text);
    e.translate = false;
    return e;
  };
  const need = (src, has) =>
    has()
      ? Promise.resolve()
      : new Promise((ok, no) => {
          const s = document.createElement('script');
          s.src = src;
          s.onload = ok;
          s.onerror = () => no(new Error('No connection. Check your internet, then try again.'));
          document.head.append(s);
        });
  const low = (a) => String(a || '').toLowerCase();
  const usd = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
  const ERC = '0xa9059cbb';
  const word = (h) => h.replace(/^0x/, '').toLowerCase().padStart(64, '0');
  const nice = (r, d) => {
    const n = Number(BigInt(r)) / 10 ** d;
    return fmtUnits(BigInt(r), d, n >= 1000 ? 0 : n >= 1 ? 2 : 6);
  };
  let box = null;
  FW.counter = async ({ what, title, done = () => {} }) => {
    if (box) box.remove();
    const d = (box = el('dialog', 'ct'));
    d.setAttribute('aria-label', title);
    const head = el('header');
    const h = el('h2', '', title);
    const x = el('button', 'ct-x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    let busy = false;
    const shut = () => {
      if (!busy) d.close();
    };
    x.addEventListener('click', shut);
    d.addEventListener('cancel', (e) => {
      if (busy) e.preventDefault();
    });
    d.addEventListener('click', (e) => {
      if (e.target === d) shut();
    });
    d.addEventListener('close', () => {
      d.remove();
      if (box === d) box = null;
    });
    head.append(h, x);
    const body = el('div', 'ct-body');
    body.append(el('p', 'muted', 'Reading the prices…'));
    d.append(head, body);
    document.body.append(d);
    d.showModal();
    let t;
    let w;
    let cur;
    let bal = new Map();
    try {
      [t, w] = await Promise.all([
        api('GET', `/api/counter?what=${encodeURIComponent(what)}`),
        api('GET', '/api/wallets'),
        need('/vendor/ethers.umd.min.js', () => window.ethers),
      ]);
      cur = w.wallets.find((y) => y.id === w.now) || w.wallets[0];
      if (!cur || !cur.address) throw new Error('Choose a wallet with an Ethereum-type address at the top of the page.');
    } catch (e) {
      body.replaceChildren(el('p', 'form-error', e.message));
      return;
    }
    if (!d.open) return;
    const F = t.fort;
    const nets = t.nets;
    const has = (c, a) => bal.get(`${c}|${low(a)}`) ?? null;
    const cost = (m) =>
      m.token === 'native' ? (m.raw ? BigInt(m.raw) : null) : BigInt(Math.round(t.usd * 100)) * 10n ** BigInt(m.decimals - 2);
    let mine = !!(F && F.raw);
    let net = nets[0];
    let way = net && net.ways[0];
    let touched = false;
    const form = el('form', 'ct-form');
    form.noValidate = true;
    const sides = el('div', 'ct-sides');
    const where = el('div', 'ct-where');
    const sum = el('p', 'ct-sum');
    const pwBox = el('label', 'field');
    const pw = el('input');
    pw.type = 'password';
    pw.autocomplete = 'current-password';
    pw.id = 'ct-password';
    pwBox.append(el('span', '', 'Password'), pw);
    const low50 = el(
      'p',
      'small ct-warn',
      'After this payment you hold too little to keep the doors open. Buy some again, or pay in dollars.'
    );
    low50.hidden = true;
    let gate = null;
    if (F)
      api('GET', '/api/doors')
        .then((g) => {
          gate = g;
          if (d.open && !busy) draw();
        })
        .catch(() => {});
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const go = el('button', 'btn btn-safe btn-block');
    go.type = 'submit';
    go.id = 'ct-go';
    const more = el('a', 'btn btn-neutral btn-block ct-buy');
    if (F) {
      more.href = `/app/buy?chain=${F.chainId}&ca=${F.token}`;
      more.append(el('span', '', 'Buy'), ' ', raw('span', '', `$${F.symbol}`));
    }
    more.hidden = true;
    const side = (on, name, price, line, pick) => {
      const b = el('button', 'ct-side');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(on));
      b.append(...name, raw('span', 'ct-price', price), ...line);
      b.addEventListener('click', () => {
        touched = true;
        pick();
        draw();
      });
      return b;
    };
    const poor = () => {
      if (mine) {
        const b = has(F.chainId, F.token);
        return b !== null && b < BigInt(F.raw);
      }
      const c = cost(way);
      const b = has(net.chainId, way.token);
      return c !== null && b !== null && b < c;
    };
    function draw() {
      const list = [];
      if (F)
        list.push(
          side(
            mine,
            [raw('strong', '', `$${F.symbol}`)],
            F.fixed ? nice(F.raw, F.decimals) : usd(F.usd),
            [
              F.raw
                ? raw('span', 'small muted', F.fixed ? (F.usd > 0 ? `≈ ${usd(F.usd)}` : '') : `${nice(F.raw, F.decimals)} $${F.symbol}`)
                : el('span', 'small muted', 'Its price is not sure right now'),
              ...(nets.length ? [el('em', 'ct-half', 'Half the price')] : []),
            ],
            () => {
              mine = !!F.raw;
            }
          )
        );
      if (nets.length)
        list.push(
          side(
            !mine,
            [el('strong', '', 'Dollars or coins')],
            usd(t.usd),
            [el('span', 'small muted', 'USDC, USDG, USDT, on the network you like')],
            () => {
              mine = false;
            }
          )
        );
      sides.replaceChildren(...list);
      sides.classList.toggle('is-one', list.length === 1);
      if (F && !F.raw) sides.firstElementChild.disabled = true;
      where.hidden = mine;
      if (!mine) {
        const nl = el('div', 'ct-nets');
        nl.setAttribute('role', 'group');
        nl.setAttribute('aria-label', 'Network');
        for (const n of nets) {
          const b = el('button', 'ct-net');
          b.type = 'button';
          b.setAttribute('aria-pressed', String(n === net));
          const i = FW.netUrl({ id: n.chainId, key: keyOf(n.chainId) });
          if (i) {
            const p = el('img');
            p.src = i;
            p.alt = '';
            p.width = p.height = 20;
            b.append(p);
          }
          b.append(raw('span', '', n.name));
          if (
            n.ways.some((m) => {
              const c = cost(m);
              const v = has(n.chainId, m.token);
              return c !== null && v !== null && v >= c;
            })
          )
            b.append(el('i', 'ct-ok'));
          b.addEventListener('click', () => {
            touched = true;
            net = n;
            way = n.ways.find((m) => m.symbol === way.symbol) || n.ways[0];
            draw();
          });
          nl.append(b);
        }
        const wl = el('div', 'ct-ways');
        for (const m of net.ways) {
          const b = el('button', 'ct-way');
          b.type = 'button';
          b.setAttribute('aria-pressed', String(m === way));
          const v = has(net.chainId, m.token);
          b.append(raw('strong', '', m.symbol));
          if (v !== null) b.append(raw('span', 'small muted', nice(v, m.decimals)));
          b.addEventListener('click', () => {
            touched = true;
            way = m;
            draw();
          });
          wl.append(b);
        }
        where.replaceChildren(el('p', 'ct-label', 'Network'), nl, el('p', 'ct-label', 'Paid in'), wl);
      }
      const c = mine ? BigInt(F.raw) : cost(way);
      const sy = mine ? `$${F.symbol}` : way.symbol;
      const n = mine ? F.network : net.name;
      const text = c === null ? `${usd(t.usd)} ${sy}` : `${nice(c, mine ? F.decimals : way.decimals)} ${sy}`;
      sum.replaceChildren(
        raw('strong', '', text),
        ' ',
        el('span', '', 'on'),
        ' ',
        raw('span', '', n),
        ', ',
        el('span', '', 'from'),
        ' ',
        raw('span', 'mono', `${cur.name || cur.label || ''} ${cur.address.slice(0, 6)}…${cur.address.slice(-4)}`.trim())
      );
      go.replaceChildren(el('span', '', 'Pay'), ' ', raw('span', '', text));
      low50.hidden = !(
        mine &&
        gate &&
        gate.on &&
        gate.by === 'hold' &&
        gate.have - Number(BigInt(F.raw) / 10n ** BigInt(F.decimals)) < gate.hold
      );
      const p = poor();
      err.textContent = p
        ? nets.length
          ? 'This wallet does not hold enough of it. Choose another way.'
          : 'This wallet does not hold enough of it.'
        : '';
      go.disabled = p;
      more.hidden = !(p && mine && F.buy);
    }
    const keys = { 1: 'ethereum', 10: 'optimism', 56: 'bsc', 137: 'polygon', 4663: 'robinhood', 8453: 'base', 42161: 'arbitrum' };
    const keyOf = (id) => keys[id] || '';
    if (!F && !nets.length) {
      body.replaceChildren(el('p', 'form-error', 'This cannot be paid here.'));
      return;
    }
    form.append(
      sides,
      where,
      sum,
      low50,
      pwBox,
      err,
      more,
      go,
      el(
        'p',
        'small muted ct-note',
        t.burn && F ? 'Paid once. Nothing renews by itself. The tokens paid here are destroyed.' : 'Paid once. Nothing renews by itself.'
      )
    );
    body.replaceChildren(form);
    draw();
    if (FW.unlock.hint) FW.unlock.hint(pw);
    /* what this wallet has: read on the network for what is on the screen; the page of the wallet, which knows all the networks, helps to choose the first way that can pay, unless somebody has already pressed something */
    const reads = new Map();
    const read = (id, list) => {
      const l = list.filter((a) => !reads.has(`${id}|${low(a)}`));
      for (const a of l) {
        reads.set(`${id}|${low(a)}`, 1);
        const pr = provider(id);
        (a === 'native'
          ? pr.getBalance(cur.address)
          : pr.call({ to: a, data: `0x70a08231${word(cur.address)}` }).then((x) => BigInt(x))
        ).then(
          (v) => {
            bal.set(`${id}|${low(a)}`, v);
            if (d.open && !busy) {
              if (!touched && !pw.value && (!mine || poor())) choose();
              /* dollars before coins, whichever answer comes first */ draw();
            }
          },
          () => reads.delete(`${id}|${low(a)}`)
        );
      }
    };
    const look = () => {
      if (mine) read(F.chainId, [F.token]);
      else
        read(
          net.chainId,
          net.ways.map((m) => m.token)
        );
    };
    const choose = () => {
      if (!nets.length) return;
      mine = false;
      const f = nets
        .flatMap((n) => n.ways.map((m) => [n, m]))
        .find(([n, m]) => {
          const c = cost(m);
          const v = has(n.chainId, m.token);
          return c !== null && v !== null && v >= c;
        });
      if (f) [net, way] = f;
      look();
    };
    form.addEventListener('click', () => setTimeout(look, 0));
    look();
    api('GET', '/api/portfolio?quick=1')
      .then((r) => {
        for (const c of r.chains || [])
          for (const a of c.assets || []) {
            const k = `${c.chainId}|${low(a.token || 'native')}`;
            if (!reads.has(k)) bal.set(k, BigInt(a.balance));
          }
        if (!touched && !mine) choose();
        if (d.open && !busy) draw();
      })
      .catch(() => {});
    /** the prices of this moment, in the same window */
    const fresh = async () => {
      const z = await api('GET', `/api/counter?what=${encodeURIComponent(what)}`);
      t.usd = z.usd;
      if (F && z.fort) Object.assign(F, z.fort);
      if (F && !F.raw) mine = false;
      for (const n of z.nets)
        for (const m of n.ways) {
          const a = nets.find((q) => q.chainId === n.chainId);
          const b = a && a.ways.find((q) => low(q.token) === low(m.token));
          if (b) b.raw = m.raw;
        }
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      err.textContent = '';
      if (!pw.value && !FW.unlock.left()) {
        err.textContent = 'Enter your password to sign.';
        pw.focus();
        return;
      }
      busy = true;
      let label = [...go.childNodes];
      go.disabled = true;
      form.setAttribute('aria-busy', 'true');
      const words = (s) => {
        go.replaceChildren(el('span', '', s));
      };
      words('Checking…');
      try {
        const o = await api('POST', '/api/counter/order', mine ? { what, ours: true } : { what, chainId: net.chainId, token: way.token });
        const seen = mine ? { id: F.chainId, token: F.token, raw: BigInt(F.raw) } : { id: net.chainId, token: way.token, raw: cost(way) };
        if (
          o.chainId !== seen.id ||
          low(o.token) !== low(seen.token) ||
          seen.raw === null ||
          BigInt(o.raw) * 100n > seen.raw * (mine || way.token === 'native' ? 106n : 100n)
        ) {
          await fresh();
          draw();
          label = [...go.childNodes];
          throw new Error('The price has changed. Check again.');
        }
        /* never more than what is on the screen, whatever the server answers */ const pr = provider(o.chainId);
        const from = cur.address;
        const coin = o.token === 'native';
        const tx = coin
          ? { to: o.to, data: '0x', value: BigInt(o.raw) }
          : { to: o.token, data: `${ERC}${word(o.to)}${word(BigInt(o.raw).toString(16))}`, value: 0n };
        if (!coin) {
          const v = BigInt(await pr.call({ to: o.token, data: `0x70a08231${word(from)}` }));
          if (v < BigInt(o.raw)) throw new Error('This wallet does not hold enough of it. Choose another way.');
        }
        const [nonce, f, held] = await Promise.all([pr.getTransactionCount(from, 'pending'), pr.getFeeData(), pr.getBalance(from)]);
        const each = f.maxFeePerGas || f.gasPrice || 0n;
        let gas;
        try {
          gas = await pr.estimateGas({ from, ...tx });
        } catch (g) {
          if (held < tx.value + each * 60_000n) throw Object.assign(new Error('gas'), { gas: true });
          throw g;
        }
        if (held < tx.value + (f.gasPrice || each) * gas) throw Object.assign(new Error('gas'), { gas: true });
        const key = await FW.unlock.wallet(pw.value, from, { id: cur.id });
        pw.value = '';
        words('Signing on this device…');
        const signed = await key.signTransaction({
          ...tx,
          chainId: o.chainId,
          nonce,
          gasLimit: (gas * 13n) / 10n,
          ...(f.maxFeePerGas
            ? { type: 2, maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas }
            : { type: 0, gasPrice: f.gasPrice }),
        });
        const hash = window.ethers.Transaction.from(signed).hash;
        let s = (await api('POST', '/api/counter/sent', { id: o.id, hash })).state;
        words('On its way…');
        await FW.broadcast(o.chainId, 'eth_sendRawTransaction', [signed], hash);
        for (let k = 0; k < 90 && s === 'sent'; k += 1) {
          await new Promise((ok) => {
            setTimeout(ok, k < 20 ? 1300 : 3000);
          });
          s = (await api('POST', '/api/counter/sent', { id: o.id, hash }).catch(() => ({ state: 'sent' }))).state;
        }
        if (s === 'paid') {
          busy = false;
          const ok = el('div', 'ct-done');
          const seal = el('div', 'ct-seal');
          const im = el('img');
          im.src = '/img/logo.svg';
          im.alt = '';
          im.width = im.height = 46;
          seal.append(im);
          const b = el('button', 'btn btn-safe btn-block', 'Continue');
          b.type = 'button';
          b.addEventListener('click', shut);
          ok.append(seal, el('strong', '', 'Paid. Thank you.'), el('p', 'muted', 'The network has confirmed your payment.'), b);
          body.replaceChildren(ok);
          b.focus();
          done();
          document.dispatchEvent(new CustomEvent('fw-paid', { detail: what }));
          return;
        }
        if (s === 'sent')
          throw new Error(
            'Your payment is on its way, and the network is slow. It counts as soon as it is confirmed: you can close this page and come back.'
          );
        throw new Error(
          s === 'failed'
            ? 'The network refused this payment. Nothing was taken, except the network fee.'
            : 'This payment does not match what was asked. Write to us with its number: we will look at it.'
        );
      } catch (g) {
        if (g.gas) {
          err.replaceChildren(
            el('span', '', 'This wallet has too little to pay the network fee:'),
            ' ',
            raw('strong', '', mine ? `ETH · ${F.network}` : `${net.symbol} · ${net.name}`)
          );
        } else if (!g.door)
          err.textContent =
            g.message === 'Failed to fetch' ? 'No connection. Check your internet, then try again.' : g.shortMessage || g.message;
      } finally {
        busy = false;
        go.disabled = false;
        form.removeAttribute('aria-busy');
        if (go.isConnected) go.replaceChildren(...label);
      }
    });
  };
})();
