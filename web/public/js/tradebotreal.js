'use strict';
// Token bots with real money, on the page of a member (/app/bots, tradebots.js): the opening of a pocket, with what one signs and what can go wrong, then its money, its limits and its end. Everything is
// signed on this device, with the wallet of its owner. What the program may do is in the contract (evm/src/FortTrader.sol, public/js/tradepocket.js).
(function () {
  const U = window.FWTraderUI;
  const P = window.FWTradePocket;
  if (!U || !P || !window.ethers) return;
  const FW = window.FW;
  const E = window.ethers;
  const { api } = FW;
  const { el, raw, usd } = U;
  const I = new E.Interface(P.ABI);
  const big = (x) => BigInt(x || 0);
  const low = (a) => String(a || '').toLowerCase();
  const ME = (document.querySelector('#tb') || { dataset: {} }).dataset.address || '';
  const btn = (text, cls, run) => {
    const b = el('button', `btn ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
  const short = (a) => `${a.slice(0, 8)}…${a.slice(-6)}`;
  const coin = (v, s) => `${Number(E.formatEther(big(v))).toLocaleString('en-US', { maximumSignificantDigits: 4 })} ${s}`;
  const day = (t) => new Date(t).toLocaleDateString(document.documentElement.lang || 'en', { dateStyle: 'medium' });
  let M = null;
  let busy = false;
  /** what the site says of real money: where it is open, its price, whether the risks were accepted */ const load = async (
    fresh = false
  ) => {
    if (!M || fresh) M = await api('GET', '/api/bots/real').catch(() => ({ on: false, nets: [] }));
    return M;
  };

  // ---------------- signing ----------------
  const refs = new Map();
  const ref = async (owner) => {
    if (!refs.size) for (const w of (await api('GET', '/api/wallets')).wallets) if (w.address) refs.set(low(w.address), w.id);
    return refs.get(low(owner)) || 'main';
  };
  const wrong = (e) => {
    const dig = (x, n = 0) => {
      if (!x || n > 5) return null;
      if (typeof x === 'string') {
        const m = /0x[0-9a-f]{8,}/i.exec(x);
        return m && m[0].length % 2 === 0 ? m[0] : null;
      }
      if (typeof x !== 'object') return null;
      for (const k of ['data', 'error', 'info', 'cause']) {
        const d = dig(x[k], n + 1);
        if (d) return d;
      }
      return null;
    };
    const d = dig(e);
    try {
      const x = d ? I.parseError(d) : null;
      if (x) return P.SAY[x.name] || 'The network refused it.';
    } catch {
      /* another error */
    }
    return /insufficient|funds/i.test(e.message) && !e.status
      ? 'There is not enough money in this wallet for this and its network fee.'
      : e.shortMessage || e.message;
  };
  async function send(key, chain, tx, say) {
    const p = FW.provider(chain);
    const from = key.address;
    say('On its way…');
    const g = await p.estimateGas({ from, ...tx });
    const [nonce, f] = await Promise.all([p.getTransactionCount(from, 'pending'), p.getFeeData()]);
    const x = await key.signTransaction({
      value: 0n,
      ...tx,
      chainId: chain,
      nonce,
      gasLimit: (g * 13n) / 10n,
      ...(f.maxFeePerGas
        ? { type: 2, maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas }
        : { type: 0, gasPrice: f.gasPrice }),
    });
    const hash = E.Transaction.from(x).hash;
    await FW.broadcast(chain, 'eth_sendRawTransaction', [x], hash);
    const r = await p.waitForTransaction(hash, 1, 180_000).catch(() => null);
    if (!r) throw new Error('The network has not answered yet. Reload the page before you try again.');
    if (r.status !== 1) throw new Error('The network refused it.');
    return hash;
  }
  /** a small form: what is asked, the password when it is needed, one button */
  function signer(text, run, more = [], cls = 'btn-safe', owner = ME) {
    const f = el('form', 'tb-sign');
    f.noValidate = true;
    const lab = el('label', 'field');
    const pw = el('input');
    pw.type = 'password';
    pw.autocomplete = 'current-password';
    lab.append(el('span', '', 'Password'), pw);
    lab.hidden = FW.unlock.left() > 0;
    if (!lab.hidden) FW.unlock.hint(pw);
    const b = el('button', `btn ${cls}`, text);
    b.type = 'submit';
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    f.append(...more, lab, err, b);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (busy) return;
      if (!pw.value && !FW.unlock.left()) {
        lab.hidden = false;
        FW.unlock.hint(pw);
        pw.focus();
        err.textContent = 'Enter your password to sign.';
        return;
      }
      busy = true;
      b.disabled = true;
      b.textContent = 'Signing on this device…';
      try {
        const open = async () => FW.unlock.wallet(pw.value, owner, { id: await ref(owner) });
        await run(open, (t) => {
          b.textContent = t;
        });
        pw.value = '';
      } catch (x) {
        err.textContent = wrong(x);
      } finally {
        busy = false;
        b.disabled = false;
        b.textContent = text;
      }
    });
    return f;
  }
  const field = (name, input, unit, hint) => {
    const f = el('label', 'tb-f');
    const w = el('span', 'tb-in');
    if (unit) w.append(raw('i', '', unit));
    w.append(input);
    f.append(el('span', 'tb-f-n', name), w);
    if (hint) f.append(hint);
    return f;
  };
  const input = (v) => {
    const i = el('input');
    i.type = 'text';
    i.inputMode = 'decimal';
    i.autocomplete = 'off';
    i.value = v;
    return i;
  };
  const num = (t) => {
    const v = Number(
      String(t)
        .replace(/[\s\u202f\u00a0]/g, '')
        .replace(/,(?=\d{3}\b)/g, '')
        .replace(',', '.')
    );
    return Number.isFinite(v) ? v : NaN;
  };
  const pills = (list, cur, set) => {
    const g = el('div', 'tb-nets');
    g.setAttribute('role', 'group');
    for (const [v, t] of list) {
      const b = raw('button', '', t);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(v === cur));
      b.addEventListener('click', () => {
        for (const x of g.children) x.setAttribute('aria-pressed', String(x === b));
        set(v);
      });
      g.append(b);
    }
    return g;
  };
  const facts = (rows) => {
    const dl = el('dl', 'tb-facts');
    for (const [k, v, c] of rows) {
      const d = el('div');
      d.append(el('dt', '', k), typeof v === 'string' ? raw('dd', c || '', v) : v);
      dl.append(d);
    }
    return dl;
  };

  // ---------------- the opening ----------------
  const HELD = 'We hold back every purchase with real money for the moment. Sales go on, and your money is yours to take at any moment.';
  const RISK = [
    'You can lose all of it, in an hour. Most small tokens end near zero.',
    'A stop is not a promise. When a pool is emptied in one second, nobody buys at your line.',
    'The program works on our server, with a small wallet of its own. Somebody who broke into our server could lose, in bad trades, the tokens that it holds and what your limits allow in a day, until you stop it.',
    'The contract is new. It was tested and reviewed by an AI, not by an independent company.',
    'It follows your settings. It is not advice, and nobody here promises a gain.',
  ];
  /** bot: a test, or one with real money whose pocket is not open yet. done(id): it works */
  function opening(bot, done, close) {
    const draft = bot.mode === 'real';
    const box = el('div', 'card tb-c tb-real');
    if (M.brake) {
      box.append(el('h3', '', 'With real money'), el('p', 'note-box is-warn', HELD));
      if (close) box.append(btn('Close', 'btn-ghost btn-sm', close));
      return box;
    }
    const nets = M.nets.filter((n) => !draft || (bot.pockets || []).some((p) => p.chainId === n.chainId));
    let n = nets.find((x) => bot.opts.nets.includes(x.chainId)) || nets[0];
    const small = bot.kind !== 'careful';
    box.append(
      el('h3', '', draft ? 'Its pocket is not open yet' : 'The same bot, with real money'),
      el(
        'p',
        '',
        'It gets a pocket of its own: a contract that can trade and do nothing else. What is in it can only go back to your wallet, at any moment, without us.'
      ),
      ...(draft ? [] : [el('p', 'small muted', 'Your test goes on beside it, with the same rules.')])
    );
    const much = input('');
    much.id = 'tb-real-usd';
    const eq = raw('small', 'muted', '');
    const sum = el('div');
    const note = el('div');
    const limits = () => P.rules(bot.opts, n.px, n.chainId, E.ZeroAddress, Date.now());
    const draw = () => {
      const v = num(much.value);
      eq.textContent = v > 0 && n.px > 0 ? `≈ ${coin(P.wei(v, n.px), n.symbol)}` : '';
      if (!(n.px > 0)) {
        sum.replaceChildren(el('p', 'form-error', 'The price of this coin cannot be read right now. Try again in a minute.'));
        return;
      }
      const r = limits();
      const c = (x) => `${coin(x, n.symbol)} (${usd(P.coin(x) * n.px)})`;
      sum.replaceChildren(
        el('p', 'tb-real-s', 'What you sign: this program may'),
        facts([
          ['Buy for, at once, at most', c(r.each)],
          ['Buy for, in 24 hours, at most', c(r.day)],
          ['Take for one network fee, at most', c(r.fee)],
          ['Work until', day(r.until * 1000)],
          ['Set aside now, for its network fees', c(P.wei(n.fuel, n.px))],
        ])
      );
    };
    const pick = () => {
      much.value = String(Math.max(n.least, Math.min(Math.round(bot.opts.per * Math.min(bot.opts.open, 4)), n.chainId === 1 ? 400 : 100)));
      note.replaceChildren(
        ...(n.chainId === 1
          ? [
              el(
                'p',
                'note-box',
                'On Ethereum, each trade costs from less than a dollar to several dollars to the network. Small sums are eaten by it.'
              ),
            ]
          : []),
        ...(small
          ? [
              el(
                'p',
                'note-box is-warn',
                n.chainId === 4663
                  ? 'Careful: we learned on Solana, and on Robinhood Chain the same rules lost money in our past. Put very little.'
                  : 'Careful: we learned on Solana, and we have no past of this network. Nobody knows what these rules do there. Put very little.'
              ),
            ]
          : [])
      );
      draw();
    };
    const where = pills(
      nets.map((x) => [x.chainId, x.name]),
      n.chainId,
      (v) => {
        n = nets.find((x) => x.chainId === v);
        pick();
      }
    );
    where.setAttribute('aria-label', 'Network');
    much.addEventListener('input', draw);
    const g = el('div', 'tb-grid tb-real-g');
    g.append(field('Real money to begin with', much, '$', eq));
    box.append(el('p', 'tb-real-s', 'On which network'), where, note, g, sum);
    const ul = el('ul', 'tb-real-risk');
    ul.append(...RISK.map((x) => el('li', '', x)));
    const yes = el('label', 'tb-real-yes');
    const i = el('input');
    i.type = 'checkbox';
    i.id = 'tb-real-yes';
    yes.append(i, el('span', '', 'I have read this. I put only what I can lose.'));
    const price = el('p', 'small muted');
    price.append(
      draft
        ? ''
        : M.ticket === 'free'
          ? el('span', '', 'This bot is free: it is one of your free tries.')
          : M.ticket === 'paid'
            ? el('span', '', 'This bot is paid already.')
            : M.usd > 0
              ? el('span', '', `A bot with real money costs $${M.usd}, once. Half of it when you pay in our token.`)
              : ''
    );
    const form = signer(
      'Open its pocket',
      async (open, say) => {
        if (!i.checked) throw new Error('Read what can go wrong, and accept it first.');
        const v = num(much.value);
        if (!(v >= n.least)) throw new Error(`The least that makes sense on this network is $${n.least}.`);
        if (!(n.px > 0)) throw new Error('The price of this coin cannot be read right now. Try again in a minute.');
        const fuel = P.wei(n.fuel, n.px);
        const value = P.wei(v, n.px) + fuel;
        const key = await open();
        const own = await FW.provider(n.chainId).getBalance(key.address);
        if (own < value + value / 200n)
          throw new Error(
            `There is not enough ${n.symbol} in this wallet on this network: ${coin(value, n.symbol)} and the network fee are needed.`
          );
        if (!draft && M.usd > 0 && !M.ticket) {
          FW.counter({
            what: 'bot',
            title: 'One token bot',
            done: async () => {
              await load(true);
              if (!M.ticket) return;
              const w = document.querySelector('dialog.ct');
              const on = () => form.requestSubmit();
              if (w && w.open) w.addEventListener('close', on, { once: true });
              else on();
            },
          });
          return;
        }
        const b = draft ? bot : (await api('POST', `/api/bots/one/${bot.id}/real`, { nets: [n.chainId], risk: true })).bot;
        const p = b.pockets.find((x) => x.chainId === n.chainId);
        bot = b;
        /* a second try goes on with the same one */ const r = P.rules(b.opts, n.px, n.chainId, p.program, Date.now());
        let hash;
        try {
          hash = await send(
            key,
            n.chainId,
            { to: p.shop, value, data: I.encodeFunctionData('open', [big(p.number), P.list(r), fuel]) },
            say
          );
        } catch (e) {
          await load(true);
          done(b.id, false);
          throw e;
        }
        say('Reading the network…');
        const a = await api('POST', `/api/bots/one/${b.id}/pocket`, { chainId: n.chainId, hash });
        await load(true);
        FW.toast(
          a.ok
            ? 'Its pocket is open. It works with real money from now on.'
            : 'The network has not confirmed it yet. It begins by itself as soon as it has.',
          a.ok
        );
        done(b.id, true);
      },
      [el('p', 'tb-real-s', 'What can go wrong'), ul, yes, price]
    );
    box.append(form);
    if (close) box.append(btn('Close', 'btn-ghost btn-sm', close));
    pick();
    return box;
  }

  // ---------------- its pockets ----------------
  /** one pocket: its address, its money, its limits, and what its owner can do with it */
  function pocket(bot, p, again) {
    const c = el('div', 'tb-pocket');
    const n = M.nets.find((x) => x.chainId === p.chainId) || { px: p.px, least: 0, fuel: 1 };
    const a = raw('a', 'mono', short(p.address));
    a.href = `${p.explorer}/address/${p.address}`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    const h = el('p', 'tb-pocket-h');
    h.append(raw('b', '', p.name), ' ', a);
    const over = p.until && p.until * 1000 < Date.now();
    const low_ = big(p.fuel) < big(p.fee) / 8n;
    c.append(h);
    const bad = !p.known
      ? 'This pocket waits for your signature: the program has a new wallet.'
      : p.stopped
        ? 'You stopped it. Nothing is bought and nothing is sold there.'
        : over
          ? 'Its time is over. Sign its limits again to let it go on.'
          : low_
            ? 'There is almost nothing left for its network fees: it will soon not be able to trade.'
            : '';
    if (bad) c.append(el('p', 'note-box is-warn', bad));
    const d = (x) => `${coin(x, p.symbol)} (${usd(P.coin(x) * p.px)})`;
    c.append(
      facts([
        ['Coin in it', d(p.coin)],
        ['For its network fees', d(p.fuel)],
        ['One purchase, at most', d(p.each)],
        ['Bought in 24 hours', `${usd(P.coin(p.spent) * p.px)} / ${usd(P.coin(p.day) * p.px)}`],
        ...(p.until ? [['Works until', day(p.until * 1000)]] : []),
      ])
    );
    const few = P.short(bot.opts, { each: big(p.each), day: big(p.day) }, p.px);
    if (few.length && p.known)
      c.append(
        el('p', 'small muted', 'Your rules ask for more than the limits that you signed: the limits count. Sign them again to raise them.')
      );
    const acts = el('div', 'cta-row tb-acts');
    const work = el('div', 'tb-work');
    const put = (k, f) => {
      if (work.dataset.k === k) {
        work.dataset.k = '';
        work.replaceChildren();
        return;
      }
      work.dataset.k = k;
      work.replaceChildren(f());
    };
    const to = { to: p.address };
    const told = async (what, hash, text) => {
      FW.toast(text, true);
      await api('POST', `/api/bots/one/${bot.id}/told`, { chainId: p.chainId, what, hash }).catch(() => {});
      work.dataset.k = '';
      await again();
    };
    const ask = (text, run, more, cls) => signer(text, async (open, say) => run(await open(), say), more, cls, p.owner);
    acts.append(
      btn('Put money in', 'btn-safe btn-sm', () =>
        put('in', () => {
          const i = input(String(Math.max(20, Math.round(bot.opts.per))));
          return ask(
            'Put it in',
            async (key, say) => {
              const v = P.wei(num(i.value), p.px);
              if (v <= 0n) throw new Error('Enter an amount.');
              await told('in', await send(key, p.chainId, { ...to, value: v }, say), 'The money is in its pocket.');
            },
            [field('In dollars', i, '$')]
          );
        })
      ),
      btn('Take back', 'btn-neutral btn-sm', () =>
        put('out', () => {
          const i = input('');
          i.placeholder = '0';
          const all = btn('All of it', 'btn-ghost btn-sm', () => {
            i.value = P.coin(p.coin) * p.px > 0 ? (P.coin(p.coin) * p.px).toFixed(2) : '0';
            i.dataset.all = '1';
          });
          i.addEventListener('input', () => {
            i.dataset.all = '';
          });
          return ask(
            'Take it back',
            async (key, say) => {
              const v = i.dataset.all ? 1n << 255n : P.wei(num(i.value), p.px);
              if (v <= 0n) throw new Error('Enter an amount.');
              await told(
                'take',
                await send(key, p.chainId, { ...to, data: I.encodeFunctionData('take', [E.ZeroAddress, v, E.ZeroAddress]) }, say),
                'The money is back in your wallet.'
              );
            },
            [field('In dollars', i, '$'), all]
          );
        })
      ),
      btn(p.stopped ? 'Start again' : 'Stop', p.stopped ? 'btn-safe btn-sm' : 'btn-danger btn-sm', () =>
        put('stop', () =>
          ask(
            p.stopped ? 'Let it trade again' : 'Stop it now',
            async (key, say) =>
              told(
                p.stopped ? 'go' : 'stop',
                await send(key, p.chainId, { ...to, data: I.encodeFunctionData('stop', [!p.stopped]) }, say),
                p.stopped ? 'It can trade again.' : 'Stopped. Nothing is bought or sold there.'
              ),
            [
              el(
                'p',
                'small muted',
                p.stopped
                  ? 'The contract lets the program trade again, within your limits.'
                  : 'The contract refuses every trade from now on, sales too. What it holds stays in its pocket.'
              ),
            ],
            p.stopped ? 'btn-safe' : 'btn-danger'
          )
        )
      ),
      btn('Its limits', 'btn-neutral btn-sm', () =>
        put('limits', () => {
          const r = P.rules(bot.opts, p.px, p.chainId, p.program, Date.now());
          const e1 = input(String(Math.round(P.coin(r.each) * p.px)));
          const d1 = input(String(Math.round(P.coin(r.day) * p.px)));
          const g = el('div', 'tb-grid tb-real-g');
          g.append(field('One purchase, at most', e1, '$'), field('In 24 hours, at most', d1, '$'));
          return ask(
            'Sign these limits',
            async (key, say) => {
              const [x, y] = [P.wei(num(e1.value), p.px), P.wei(num(d1.value), p.px)];
              if (x <= 0n || y < x) throw new Error('The limit of a day has to be at least one purchase.');
              await told(
                'limits',
                await send(key, p.chainId, { ...to, data: I.encodeFunctionData('change', [[p.program, r.until, x, y, r.fee]]) }, say),
                'Your new limits are written in the contract.'
              );
            },
            [g, el('p', 'small muted', `They hold for ${P.LIFE} days, then you sign again.`)]
          );
        })
      )
    );
    if (low_ && big(p.coin) > 0n)
      acts.append(
        btn('Fill its network fees', 'btn-safe btn-sm', () =>
          put('fuel', () =>
            ask(
              'Fill them from its pocket',
              async (key, say) =>
                told(
                  'take',
                  await send(
                    key,
                    p.chainId,
                    { ...to, data: I.encodeFunctionData('take', [E.ZeroAddress, P.wei(n.fuel || 1, p.px), p.program]) },
                    say
                  ),
                  'Its network fees are filled.'
                ),
              [
                el(
                  'p',
                  'small muted',
                  'A little coin goes from this pocket to the small wallet of the program, which pays the network with it.'
                ),
              ]
            )
          )
        )
      );
    const held = bot.list.filter((x) => x.c === p.chainId && x.state === 'open').map((x) => x.a);
    acts.append(
      btn('Take everything back', 'btn-ghost btn-sm', () =>
        put('quit', () =>
          ask(
            'Stop it, and take everything back',
            async (key, say) =>
              told(
                'quit',
                await send(key, p.chainId, { ...to, data: I.encodeFunctionData('quit', [held]) }, say),
                'Everything is back in your wallet.'
              ),
            [
              el(
                'p',
                'small muted',
                held.length
                  ? 'The coin and the tokens that it holds come back to your wallet as they are, in one signature. Sell them first if you want coin only.'
                  : 'The coin comes back to your wallet, and the contract refuses every trade.'
              ),
            ],
            'btn-danger'
          )
        )
      )
    );
    c.append(acts, work);
    return c;
  }
  function pockets(bot, again) {
    const box = el('div', 'card tb-c');
    box.append(
      el('h3', '', bot.pockets.length > 1 ? 'Its pockets' : 'Its pocket'),
      el('p', 'small muted', 'Anybody can look at it on the blockchain. Only your wallet can take what is in it.'),
      ...(M.brake ? [el('p', 'note-box is-warn', HELD)] : [])
    );
    for (const p of bot.pockets)
      box.append(
        p.state === 'open'
          ? pocket(bot, p, again)
          : el(
              'p',
              'note-box',
              p.hash
                ? 'The network has not confirmed this pocket yet. It begins by itself as soon as it has.'
                : 'This pocket is not open yet.'
            )
      );
    return box;
  }
  /** the proofs of one deal: each trade on the explorer of its network */ function proofs(bot, id) {
    const l = (bot.proofs || {})[id] || [];
    const s = el('span', 'tb-proofs');
    l.forEach((x, i) => {
      const p = (bot.pockets || []).find((y) => y.chainId === x.c);
      if (!p || !p.explorer) return;
      const a = el('a', '', x.k === 'buy' ? 'bought' : 'sold');
      a.href = `${p.explorer}/tx/${x.h}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      if (i) s.append(' ');
      s.append(a);
    });
    return s;
  }
  window.FWTraderReal = {
    load,
    opening,
    pockets,
    proofs,
    get on() {
      return !!(M && M.on);
    },
    get admin() {
      return !!(M && M.admin);
    },
  };
})();
