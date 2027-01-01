'use strict';
// The page where a member makes and follows their agents (/app/agents, views/agents.js, lib/agents, evm/src/FortAgent.sol). Everything that moves money or changes a limit is signed here, by the wallet
// of the owner. The key of an agent is made here too, from that wallet, and never leaves in the clear (agentlib.js). Names and words typed by people or by agents are written as text only.
(function () {
  const R = document.querySelector('#ag');
  if (!R) return;
  const FW = window.FW;
  const A = window.FWAgent;
  const B = window.FWBrands;
  const E = window.ethers;
  const { $, api, fmtUnits, parseUnits, readNum, unclear } = FW;
  const I = new E.Interface(A.ABI);
  const COIN = A.COIN;
  const ME = R.dataset.address;
  const low = (a) => String(a || '').toLowerCase();
  const same = (a, b) => low(a) === low(b);
  const lang = document.documentElement.lang || undefined;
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
  const btn = (text, cls, run) => {
    const b = el('button', `btn ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const word = (x) => (window.FW_T ? window.FW_T(x) : x);
  const nap = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  const LOOKS = ['#86A6E6', '#E3B04B', '#4FD18B', '#F2786A', '#C79BFF', '#5CC8D7', '#F29AC0', '#B7C36B'];
  const big = (x) => BigInt(x || 0);
  const nice = (r, d, n = 2) => {
    const v = Number(big(r)) / 10 ** d;
    return fmtUnits(big(r), d, v >= 1 || v === 0 ? n : 6);
  };
  const money = (r, m, n) => `${nice(r, m.decimals, n)} ${m.symbol}`;
  const usd = (n) =>
    n === null || n === undefined ? '' : `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const worth = (r, m) => (m.usd > 0 ? (Number(big(r)) / 10 ** m.decimals) * m.usd : null);
  const when = (t) => {
    const s = (Date.now() + skew - t) / 1000;
    return s < 60
      ? 'just now'
      : s < 3600
        ? `${Math.floor(s / 60)} min ago`
        : s < 86_400
          ? `${Math.floor(s / 3600)} h ago`
          : new Date(t).toLocaleDateString(lang, { day: 'numeric', month: 'short' });
  };
  const date = (t) =>
    new Date(t).toLocaleString(lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const day = (t) => new Date(t).toLocaleDateString(lang, { dateStyle: 'medium' });
  let D = null;
  let skew = 0;
  let busy = false;
  let now = null;
  /* the agent that is open */ const WAITS = (/^[2-9A-HJ-NP-Za-km-z]{16}$/.exec(new URLSearchParams(location.search).get('r') || '') || [
    null,
  ])[0];
  /* an agent that waits for the yes of its owner (agentlink.js) */ const px = {};
  const WRONG = {
    NotAllowed: 'Only the wallet that made this agent can do this.',
    NotMade: 'This pocket already exists. Reload the page.',
    BadAmount: 'There is nothing to take here.',
    BadPerson: 'Money sent to this address would be lost.',
    BadOrder: 'This order is not complete.',
    TooMany: 'This list is too long.',
    TransferFailed: 'The money did not move. Check what is in the pocket.',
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
      if (x) return WRONG[x.name] || 'The network refused it.';
    } catch {
      /* another error */
    }
    return /insufficient|funds/i.test(e.message) && !e.status
      ? 'There is not enough money in this wallet for this and its network fee.'
      : e.shortMessage || e.message;
  };
  const tile = (b, c = '') => {
    const s = raw('span', `ag-tile${c}`);
    const i = el('img');
    i.src = `/img/ai/${b.key}.svg`;
    i.alt = '';
    i.width = i.height = 26;
    s.append(i);
    s.dataset.k = b.key;
    s.setAttribute('aria-hidden', 'true');
    return s;
  };
  const copy = (t) => {
    const s = el('span', 'ag-copy');
    const b = btn('Copy', 'btn-neutral btn-sm', async () => {
      await navigator.clipboard.writeText(t).catch(() => {});
      b.textContent = 'Copied';
      setTimeout(() => {
        b.textContent = 'Copy';
      }, 1500);
    });
    s.append(raw('code', '', t), b);
    return s;
  };
  const pick = (box, list, cur, set) => {
    box.replaceChildren(
      ...list.map(([v, t, tr]) => {
        const b = el('button');
        b.type = 'button';
        b.setAttribute('aria-pressed', String(v === cur));
        const s = tr ? el('span', '', t) : raw('span', '', t);
        b.append(s);
        b.addEventListener('click', () => {
          for (const x of box.children) x.setAttribute('aria-pressed', String(x === b));
          set(v);
        });
        return b;
      })
    );
  };

  // ---------------- signing, with the wallet of this page ----------------
  const refs = new Map();
  const ref = async (owner) => {
    if (!refs.size) for (const w of (await api('GET', '/api/wallets')).wallets) if (w.address) refs.set(low(w.address), w.id);
    return refs.get(low(owner)) || 'main';
  };
  /* an agent belongs to the wallet that made it, which is perhaps another one of this account */ const unlock = async (pass, owner = ME) =>
    FW.unlock.wallet(pass, owner, { id: await ref(owner) });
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
  function signer(text, run, more = [], cls = 'btn-safe', owner = now ? (D.agents.find((a) => a.id === now) || {}).owner : ME) {
    const f = el('form', 'ag-sign');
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
        const key = await unlock(pw.value, owner);
        pw.value = '';
        await run(key, (t) => {
          b.textContent = t;
        });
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

  // ---------------- the list ----------------
  const total = (a) => {
    let n = 0;
    for (const x of a.nets)
      for (const m of x.money || []) {
        const v = m.held && m.held !== '0' ? worth(m.held, m) : 0;
        if (v) n += v;
      }
    return n;
  };
  const stopped = (a) => a.nets.length > 0 && a.nets.every((n) => n.stopped);
  const brandOf = (a) => B.byKey(a.brand) || B.byKey('other');
  /** what it says of something that it did, in the first person (agentsay.js) */ const say = (v) => window.FWAgentSay(v);
  function draw() {
    const box = $('#ag-cards');
    box.removeAttribute('aria-busy');
    const l = D.agents;
    $('#ag-none').hidden = l.length > 0 || !$('#ag-make').hidden;
    $('#ag-new').hidden = !D.on || !$('#ag-make').hidden;
    box.hidden = !l.length;
    box.replaceChildren(
      ...l.map((a) => {
        const b = el('button', 'ag-card');
        b.type = 'button';
        b.style.setProperty('--look', LOOKS[a.look % 8]);
        b.setAttribute('aria-pressed', String(now === a.id));
        const br = brandOf(a);
        const h = el('span', 'ag-card-h');
        const n = el('span', 'ag-b-n');
        n.append(raw('b', '', a.name), raw('small', '', low(br.name) === low(a.name) ? br.by : br.name));
        h.append(tile(br, a.kind === 'house' ? ' is-fort' : ''), n);
        if (a.waiting.length) h.append(raw('i', 'ag-wait', String(a.waiting.length)));
        const v = el('span', 'ag-card-v');
        v.append(
          raw('b', '', a.state === 'on' ? usd(total(a)) : '—'),
          a.state !== 'on'
            ? el('small', 'is-warn', 'Its pocket is not made yet')
            : stopped(a)
              ? el('small', 'is-down', 'Stopped')
              : a.kind === 'ai' && !a.links.length
                ? el('small', 'is-warn', 'Not connected yet')
                : el('small', 'is-up', 'Ready to pay')
        );
        b.append(h, v);
        const last = a.moves[0];
        if (last) {
          const s = say(last);
          s.className = 'ag-last';
          b.append(s);
        }
        b.addEventListener('click', () => open(now === a.id ? null : a.id));
        return b;
      })
    );
  }
  async function load() {
    const d = await api('GET', '/api/agents');
    skew = d.now - Date.now();
    D = d;
    if (!d.on) {
      $('#ag-error').textContent = 'Agents are not open on this server yet.';
    }
    draw();
  }

  // ---------------- one agent ----------------
  const card = (title, ...kids) => {
    const c = el('article', 'card ag-c');
    if (title) c.append(el('h2', '', title));
    c.append(...kids);
    return c;
  };
  const line = (k, ...v) => {
    const d = el('div');
    const b = el('dd');
    b.append(...v);
    d.append(el('dt', '', k), b);
    return d;
  };
  async function open(id, quiet = false) {
    now = id;
    const box = $('#ag-one');
    const u = new URL(location.href);
    for (const k of ['a', ...(id ? ['new', 'b', 'r'] : [])]) u.searchParams.delete(k);
    if (id) u.searchParams.set('a', id);
    history.replaceState(null, '', u);
    draw();
    if (!id) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    if (!quiet) {
      box.hidden = false;
      box.replaceChildren(el('p', 'muted', 'Reading the network…'));
    }
    try {
      const r = await api('GET', `/api/agents/${id}`);
      if (now !== id) return;
      const i = D.agents.findIndex((a) => a.id === id);
      if (i >= 0) D.agents[i] = r.agent;
      show(r.agent);
      draw();
    } catch (x) {
      box.replaceChildren(el('p', 'form-error', x.message));
    }
  }
  const again = (id) => open(id, true);
  async function told(a, what, chain, hash, m = null, rawAmount = null) {
    await api('POST', `/api/agents/${a.id}/told`, {
      what,
      chainId: chain,
      hash,
      ...(m ? { token: m.token, raw: String(rawAmount) } : {}),
    }).catch(() => {});
    await again(a.id);
  }

  function waiting(a) {
    return card(
      'It asks you',
      ...a.waiting.map((v) => {
        const m = { symbol: v.symbol, decimals: v.decimals };
        const d = el('div', 'ag-ask');
        const p = el('p', 'ag-ask-t');
        p.append(
          el('span', '', 'May I pay'),
          ' ',
          raw('b', '', money(v.raw, m)),
          ' ',
          el('span', '', 'to'),
          ' ',
          raw('b', '', v.whomName || short(v.whom)),
          '?'
        );
        d.append(p);
        if (v.why) d.append(raw('p', 'ag-why', `“${v.why}”`));
        const at = el('p', 'small muted');
        at.append(raw('span', 'mono ag-addr', v.whom), ' · ', raw('span', '', v.network), ' · ', el('span', '', when(v.at)));
        d.append(at);
        if (!v.whomName)
          d.append(
            el(
              'p',
              'small is-warn',
              'Nobody in its list has this address. Check it with the person who should receive this money, not with the agent.'
            )
          );
        const acts = el('div', 'cta-row');
        const work = el('div');
        const n = a.nets.find((x) => x.chainId === v.chainId);
        const has = n && (n.money || []).find((y) => same(y.token, v.token));
        const poor = has && big(has.held) < big(v.raw);
        acts.append(
          btn('Yes, pay', 'btn-safe btn-sm', () => {
            if (poor) {
              work.replaceChildren(el('p', 'form-error', 'There is not enough in its pocket. Put money in first.'));
              return;
            }
            work.replaceChildren(
              signer('Pay from its pocket', async (key, say_) => {
                const hash = await send(
                  key,
                  v.chainId,
                  { to: a.address, data: I.encodeFunctionData('take', [v.token, big(v.raw), v.whom]) },
                  say_
                );
                const r = await api('POST', `/api/agents/${a.id}/ask/${v.id}`, { hash });
                FW.toast(r.ok ? 'Paid from its pocket.' : 'The network refused this payment.', r.ok);
                await again(a.id);
              })
            );
          }),
          btn('No', 'btn-neutral btn-sm', async (b) => {
            b.disabled = true;
            try {
              await api('POST', `/api/agents/${a.id}/ask/${v.id}`, { no: true });
              await again(a.id);
            } catch (x) {
              FW.toast(x.message);
              b.disabled = false;
            }
          })
        );
        d.append(acts, work);
        return d;
      })
    );
  }
  function pocket(a, n) {
    const c = card(null);
    const h = el('div', 'ag-net-h');
    const i = FW.netUrl({ id: n.chainId, key: KEYS[n.chainId] || '' });
    if (i) {
      const p = el('img');
      p.src = i;
      p.alt = '';
      p.width = p.height = 24;
      h.append(p);
    }
    const t = raw('h2', '', n.name);
    h.append(t);
    if (n.explorer) {
      const l = raw('a', 'mono small', short(a.address));
      l.href = `${n.explorer}/address/${a.address}`;
      l.target = '_blank';
      l.rel = 'noopener noreferrer';
      h.append(l);
    }
    c.append(h);
    if (n.state !== 'open') {
      c.append(el('p', 'muted', 'Its pocket is being made. This page follows it.'));
      return c;
    }
    if (n.silent) {
      c.append(el('p', 'is-warn', 'This network does not answer right now.'));
      return c;
    }
    if (n.stopped) c.append(el('p', 'ag-stopped', 'It is stopped: it cannot pay anything until you start it again.'));
    if (!n.keyOk) c.append(el('p', 'is-warn small', 'The key written in this contract is not the one of this page.'));
    const l = n.money.filter((m) => m.held !== '0' || m.each !== '0' || (m.ready && m.ready !== '0'));
    for (const m of l) {
      const d = el('div', 'ag-m');
      const top = el('p', 'ag-m-t');
      top.append(raw('b', '', money(m.held, m)), ' ', raw('small', 'muted', usd(worth(m.held, m))));
      d.append(top);
      if (m.each !== '0') {
        const bar = el('div', 'ag-bar');
        const f = el('i');
        const part = big(m.day) > 0n ? Number((big(m.spent) * 1000n) / big(m.day)) / 10 : 0;
        f.style.width = `${Math.min(100, part)}%`;
        bar.append(f);
        const s = el('p', 'small ag-m-s');
        const left = el('span');
        left.append(el('span', '', 'In 24 hours'), ' ', raw('b', '', `${nice(m.spent, m.decimals)} / ${money(m.day, m)}`));
        const each = el('span');
        each.append(el('span', '', 'In one payment'), ' ', raw('b', '', money(m.each, m)));
        s.append(left, each);
        d.append(bar, s);
      } else if (a.kind === 'ai') d.append(el('p', 'small muted', 'It cannot pay with this one.'));
      if (m.ready && m.ready !== '0') {
        const r = el('p', 'small muted');
        r.append(raw('span', '', money(m.ready, m, 4)), ' ', el('span', '', 'ready for web pages, at the address of its key.'));
        d.append(r);
      }
      c.append(d);
    }
    if (!l.length) c.append(el('p', 'muted', 'Empty.'));
    const facts = el('p', 'small muted ag-facts');
    if (n.until) facts.append(el('span', '', `Until ${day(n.until * 1000)}`));
    if (n.listed) facts.append(el('span', '', 'Only the people of your list'));
    else if (a.kind === 'ai')
      facts.append(el('span', '', a.askNew ? 'It asks you before somebody new' : 'It pays anyone, within its limits'));
    if (facts.children.length) c.append(facts);
    const acts = el('div', 'cta-row ag-acts');
    const work = el('div', 'ag-work');
    const put = (k, f) => {
      if (work.dataset.k === k) {
        work.dataset.k = '';
        work.replaceChildren();
        return;
      }
      work.dataset.k = k;
      work.replaceChildren(f());
    };
    acts.append(
      btn('Put money in', 'btn-safe btn-sm', () => put('in', () => moveForm(a, n, true))),
      btn('Take back', 'btn-neutral btn-sm', () => put('out', () => moveForm(a, n, false)))
    );
    if (a.kind === 'ai') acts.append(btn('Limits', 'btn-neutral btn-sm', () => put('limits', () => limitsForm(a, n))));
    acts.append(
      btn(n.stopped ? 'Start again' : 'Stop', n.stopped ? 'btn-safe btn-sm' : 'btn-danger btn-sm', () =>
        put('stop', () =>
          signer(
            n.stopped ? 'Let it pay again' : 'Stop it now',
            async (key, s) => {
              const hash = await send(key, n.chainId, { to: a.address, data: I.encodeFunctionData('stop', [!n.stopped]) }, s);
              FW.toast(n.stopped ? 'It can pay again.' : 'Stopped. It cannot pay anything.', true);
              await told(a, n.stopped ? 'go' : 'stop', n.chainId, hash);
            },
            [],
            n.stopped ? 'btn-safe' : 'btn-danger'
          )
        )
      )
    );
    c.append(acts, work);
    return c;
  }
  /** the balance of this wallet, in one money */ const mine = (id, m, who = ME) =>
    m.token === COIN
      ? FW.provider(id).getBalance(who)
      : FW.provider(id)
          .call({ to: m.token, data: I.encodeFunctionData('balanceOf', [who]) })
          .then((x) => BigInt(x));
  function field(label, unit, value = '') {
    const f = el('div', 'amt amt-s');
    const t = el('div', 'amt-top');
    const l = el('label', '', label);
    const i = el('input', 'amt-in');
    i.type = 'text';
    i.inputMode = 'decimal';
    i.autocomplete = 'off';
    i.placeholder = '0';
    i.value = value;
    i.id = `ag-f-${Math.random().toString(36).slice(2, 8)}`;
    l.htmlFor = i.id;
    t.append(l);
    const u = raw('span', 'amt-unit', unit);
    const mbox = el('div', 'amt-main');
    mbox.append(i, u);
    f.append(t, mbox);
    return { f, i, u };
  }
  const read = (t, m) => {
    const s = String(t).trim();
    if (unclear(s)) throw new Error('Write this number without a comma: 1000, or 1.5.');
    const v = parseUnits(s, m.decimals);
    if (v === null) throw new Error('Enter an amount.');
    return v;
  };
  function moveForm(a, n, into) {
    const l = into ? n.money : n.money.filter((m) => m.held !== '0');
    if (!l.length) return el('p', 'muted small', 'There is nothing to take back.');
    let m = l.find((x) => x.dollar) || l[0];
    const pills = el('div', 'ln-pills');
    pills.setAttribute('role', 'group');
    const x = field(into ? 'How much you put in' : 'How much you take back', m.symbol);
    const hint = el('p', 'small muted');
    const all = btn('Everything', 'btn-ghost btn-sm', () => {
      x.i.value = fmtUnits(big(m.held), m.decimals, m.decimals).replace(/,/g, '');
    });
    all.hidden = into;
    const look = () => {
      x.u.textContent = m.symbol;
      if (into)
        mine(n.chainId, m, a.owner).then(
          (v) => {
            hint.replaceChildren(el('span', '', 'In this wallet:'), ' ', raw('b', '', money(v, m)));
          },
          () => {}
        );
      else hint.replaceChildren(el('span', '', 'In its pocket:'), ' ', raw('b', '', money(m.held, m)));
    };
    pick(
      pills,
      l.map((y) => [y.token, y.symbol]),
      m.token,
      (v) => {
        m = l.find((y) => y.token === v);
        look();
      }
    );
    look();
    return signer(
      into ? 'Put it in' : 'Take it back',
      async (key, s) => {
        const v = read(x.i.value, m);
        if (v <= 0n) throw new Error('Enter an amount.');
        const tx = into
          ? m.token === COIN
            ? { to: a.address, value: v }
            : { to: m.token, data: I.encodeFunctionData('transfer', [a.address, v]) }
          : { to: a.address, data: I.encodeFunctionData('take', [m.token, v, E.ZeroAddress]) };
        const hash = await send(key, n.chainId, tx, s);
        FW.toast(into ? 'The money is in its pocket.' : 'The money is back in your wallet.', true);
        await told(a, into ? 'in' : 'back', n.chainId, hash, m, into || v < big(m.held) ? v : big(m.held));
      },
      [pills, x.f, hint, all]
    );
  }
  const feeFor = (m) =>
    m.dollar
      ? 10n ** BigInt(m.decimals) / 4n
      : m.usd > 0
        ? E.parseUnits((0.25 / m.usd).toFixed(Math.min(m.decimals, 12)), m.decimals)
        : big(m.held) / 1000n + 1n; // the most that carrying one payment can cost: a quarter of a dollar
  function limitsForm(a, n) {
    const rows = n.money.map((m) => {
      const d = el('div', 'ag-lim');
      d.append(raw('b', '', m.symbol));
      const e = field('In one payment', m.symbol, m.each === '0' ? '' : fmtUnits(big(m.each), m.decimals, m.decimals).replace(/,/g, ''));
      const y = field('In 24 hours', m.symbol, m.day === '0' ? '' : fmtUnits(big(m.day), m.decimals, m.decimals).replace(/,/g, ''));
      const p = el('div', 'ag-pair');
      p.append(e.f, y.f);
      d.append(p);
      return { m, e, y, d };
    });
    const lab = el('label', 'ag-check');
    const c = el('input');
    c.type = 'checkbox';
    c.checked = n.listed;
    lab.append(c, el('span', '', 'Only the people of its list: the contract refuses everybody else'));
    const ul = el('label', 'field');
    const sel = el('select');
    for (const [v, t] of [
      ['keep', n.until ? `As now: ${day(n.until * 1000)}` : 'As now: no end'],
      ['30', '30 days'],
      ['90', '3 months'],
      ['365', 'One year'],
      ['0', 'No end'],
    ]) {
      const o = el('option', '', t);
      o.value = v;
      sel.append(o);
    }
    ul.append(el('span', '', 'Until when'), sel);
    const note = el('p', 'small muted', 'Leave a line empty: it cannot pay with this money.');
    return signer(
      'Write these limits',
      async (key, s) => {
        const limits = [];
        for (const r of rows) {
          const each = r.e.i.value.trim() ? read(r.e.i.value, r.m) : 0n;
          const dayMax = r.y.i.value.trim() ? read(r.y.i.value, r.m) : 0n;
          if (each > 0n && dayMax < each) throw new Error('What it can pay in 24 hours has to be at least one payment.');
          if (String(each) !== r.m.each || String(dayMax) !== r.m.day)
            limits.push({ token: r.m.token, each, day: dayMax, fee: each > 0n ? feeFor(r.m) : 0n });
        }
        const people = c.checked ? a.people.map((p) => p.address) : [];
        if (c.checked && !people.length) throw new Error('Its list is empty. Add somebody first, in "People it knows".');
        const until =
          sel.value === 'keep' ? n.until : sel.value === '0' ? 0 : Math.floor((Date.now() + skew) / 1000) + Number(sel.value) * 86_400;
        const hash = await send(
          key,
          n.chainId,
          {
            to: a.address,
            data: I.encodeFunctionData('change', [{ agent: a.key, until, listed: c.checked, limits, add: people, remove: [] }]),
          },
          s
        );
        FW.toast('Written in the contract.', true);
        await told(a, 'limits', n.chainId, hash);
      },
      [...rows.map((r) => r.d), note, lab, ul]
    );
  }
  const KEYS = { 1: 'ethereum', 10: 'optimism', 56: 'bsc', 137: 'polygon', 4663: 'robinhood', 8453: 'base', 42161: 'arbitrum' };

  function links(a) {
    const b = brandOf(a);
    const c = card(a.links.length ? 'Who uses its pocket' : 'Connect it');
    if (a.links.length) {
      const l = el('ul', 'ag-links');
      for (const x of a.links) {
        const li = el('li');
        const t = el('div');
        const n = el('p');
        n.append(raw('b', '', x.name));
        const s = el('p', 'small muted');
        s.append(
          el('span', '', x.host === 'a key' ? 'A key copied by hand' : x.host === 'this computer' ? 'A program on a computer' : ''),
          x.host === 'a key' || x.host === 'this computer' ? ' · ' : raw('span', '', `${x.host} · `),
          el('span', '', x.lastAt ? `Came ${when(x.lastAt)}` : 'Never came yet')
        );
        t.append(n, s);
        li.append(
          t,
          btn('Cut', 'btn-neutral btn-sm', async (bt) => {
            bt.disabled = true;
            try {
              await api('POST', `/api/agents/${a.id}/unlink`, { link: x.id });
              await again(a.id);
            } catch (e) {
              FW.toast(e.message);
              bt.disabled = false;
            }
          })
        );
        l.append(li);
      }
      c.append(l);
    }
    const steps = el(a.links.length ? 'details' : 'div', 'ag-steps');
    if (a.links.length) steps.append(el('summary', '', 'How to connect it'));
    const url = `${D.site}/mcp`;
    const p = el('p');
    p.append(el('span', '', 'Give this address to'), ' ', raw('b', '', b.other ? 'your agent' : b.name), ':');
    if (b.other) p.lastElementChild.translate = true;
    steps.append(p, copy(url));
    const ol = el('ol');
    for (const s of b.steps) ol.append(el('li', '', s));
    steps.append(ol);
    for (const t of b.copy || []) steps.append(copy(t.replace('{url}', url)));
    if (b.link) {
      const l = el('a', 'btn btn-neutral btn-sm', 'Open its page');
      l.href = b.link;
      l.target = '_blank';
      l.rel = 'noopener noreferrer';
      steps.append(l);
    }
    if (b.plan) steps.append(el('p', 'small muted', b.plan));
    c.append(steps);
    const hand = el('details', 'ag-steps');
    hand.append(el('summary', '', 'A key for a program of yours'));
    const nm = el('label', 'field');
    const ni = el('input');
    ni.type = 'text';
    ni.maxLength = 40;
    ni.autocomplete = 'off';
    nm.append(el('span', '', 'The name of this program'), ni);
    const out = el('div');
    hand.append(
      el(
        'p',
        'small muted',
        'It sends this key with each question, in the header "Authorization: Bearer". It is shown once. Whoever has it can pay from this pocket, within its limits.'
      ),
      signer(
        'Make a key',
        async (key) => {
          if (!ni.value.trim()) throw new Error('Give it a name.');
          const k = await A.keyOf(key.privateKey, a.address, a.keyNo);
          const s = A.secretOf('key');
          await api('POST', `/api/agents/${a.id}/hand`, {
            name: ni.value,
            mark: await A.markOf(s),
            shut: await A.shut(s, k, a.id),
            key: new E.Wallet(k).address,
          });
          out.replaceChildren(el('p', 'is-warn small', 'Copy it now: it is not shown again.'), copy(s));
          ni.value = '';
          api('GET', `/api/agents/${a.id}`)
            .then((r) => {
              const i = D.agents.findIndex((x) => x.id === a.id);
              if (i >= 0) D.agents[i] = r.agent;
              draw();
            })
            .catch(() => {});
        },
        [nm]
      ),
      out
    );
    c.append(hand);
    return c;
  }
  function people(a) {
    const c = card(
      'People it knows',
      el('p', 'small muted', 'It can pay them by name. You do not have to copy an address each time, and neither does it.')
    );
    const l = el('ul', 'ag-links');
    for (const p of a.people) {
      const li = el('li');
      const t = el('div');
      t.append(raw('b', '', p.name), raw('p', 'mono small muted ag-addr', p.address));
      li.append(
        t,
        btn('Remove', 'btn-ghost btn-sm', async () => {
          await api('POST', `/api/agents/${a.id}/people`, { address: p.address, gone: true }).catch((x) => FW.toast(x.message));
          await again(a.id);
        })
      );
      l.append(li);
    }
    if (a.people.length) c.append(l);
    const f = el('form', 'ag-add');
    f.noValidate = true;
    const mk = (t, ph) => {
      const lb = el('label', 'field');
      const i = el('input');
      i.type = 'text';
      i.autocomplete = 'off';
      i.placeholder = ph;
      lb.append(el('span', '', t), i);
      f.append(lb);
      return i;
    };
    const ni = mk('Name', '');
    const ai = mk('Address', '0x…');
    ai.className = 'mono';
    const e = el('p', 'form-error');
    const b = el('button', 'btn btn-neutral btn-sm', 'Add');
    b.type = 'submit';
    f.append(e, b);
    f.addEventListener('submit', async (x) => {
      x.preventDefault();
      e.textContent = '';
      try {
        await api('POST', `/api/agents/${a.id}/people`, { name: ni.value, address: ai.value.trim() });
        await again(a.id);
      } catch (y) {
        e.textContent = y.message;
      }
    });
    c.append(f);
    if (a.nets.some((n) => n.listed))
      c.append(
        el(
          'p',
          'small is-warn',
          'Its contract only accepts the people of its list: after adding somebody here, write the limits again so that the contract knows them.'
        )
      );
    return c;
  }
  function story(a) {
    const c = card('What it did');
    const l = el('ol', 'ag-story');
    for (const v of a.moves.slice(0, 60)) {
      const li = el('li', v.state === 'failed' || v.state === 'gone' || v.state === 'no' ? 'is-off' : '');
      const d = el('div', 'ag-say');
      d.append(say(v));
      if (v.why && v.kind !== 'fill') d.append(raw('p', 'ag-why', `“${v.why}”`));
      const s = el('p', 'small muted');
      s.append(el('span', '', when(v.at)));
      if (v.hash && v.explorer) {
        const x = el('a', '', 'Receipt');
        x.href = `${v.explorer}/tx/${v.hash}`;
        x.target = '_blank';
        x.rel = 'noopener noreferrer';
        s.append(' · ', x);
      }
      d.append(s);
      li.append(d);
      l.append(li);
    }
    c.append(l);
    return c;
  }
  function care(a) {
    const c = el('details', 'card ag-c ag-care');
    c.append(el('summary', '', 'Its name, its key, its end'));
    const nl = el('label', 'field');
    const ni = el('input');
    ni.type = 'text';
    ni.maxLength = 32;
    ni.value = a.name;
    nl.append(el('span', '', 'Its name'), ni);
    let look = a.look;
    const looks = el('div', 'ag-looks');
    colours(looks, look, (v) => {
      look = v;
    });
    c.append(
      nl,
      looks,
      btn('Save', 'btn-neutral btn-sm', async () => {
        try {
          await api('POST', `/api/agents/${a.id}/name`, { name: ni.value, look });
          await again(a.id);
          FW.toast('Saved.', true);
        } catch (x) {
          FW.toast(x.message);
        }
      })
    );
    if (a.kind === 'ai') {
      const lb = el('label', 'ag-check');
      const i = el('input');
      i.type = 'checkbox';
      i.checked = a.askNew;
      i.addEventListener('change', async () => {
        await api('POST', `/api/agents/${a.id}/asknew`, { on: i.checked }).catch((x) => FW.toast(x.message));
        await again(a.id);
      });
      lb.append(i, el('span', '', 'It asks me before it pays somebody new'));
      c.append(
        lb,
        el('h3', '', 'Another key'),
        el(
          'p',
          'small muted',
          'When you think that somebody else has its key, or a connection that you do not know. The contract forgets the old key at once, and every connection is cut.'
        ),
        signer(
          'Give it a new key',
          async (key, s) => {
            const no = a.keyNo + 1;
            const k = new E.Wallet(await A.keyOf(key.privateKey, a.address, no)).address;
            for (const n of a.nets.filter((x) => x.state === 'open'))
              await send(
                key,
                n.chainId,
                {
                  to: a.address,
                  data: I.encodeFunctionData('change', [
                    {
                      agent: k,
                      until: n.until && n.until * 1000 > Date.now() + skew ? n.until : 0,
                      listed: n.listed,
                      limits: [],
                      add: [],
                      remove: [],
                    },
                  ]),
                },
                s
              );
            await api('POST', `/api/agents/${a.id}/key`, { no, key: k });
            FW.toast('It has a new key. Connect it again.', true);
            await again(a.id);
          },
          [],
          'btn-neutral'
        )
      );
    }
    const rest = D.nets.filter((n) => !a.nets.some((x) => x.chainId === n.chainId));
    if (rest.length && a.state === 'on') {
      c.append(
        el('h3', '', 'On another network'),
        el('p', 'small muted', 'The same agent, the same address, with other money and other limits. It costs nothing more.')
      );
      const pl = el('div', 'ln-pills');
      let to = rest[0].chainId;
      pick(
        pl,
        rest.map((n) => [n.chainId, n.name]),
        to,
        (v) => {
          to = v;
        }
      );
      c.append(
        signer(
          'Make its pocket there',
          async (key, s) => {
            const n = D.nets.find((x) => x.chainId === to);
            const m = n.money.find((y) => y.dollar) || n.money[0];
            const d = (x) => E.parseUnits(String(x), m.decimals);
            const limits =
              a.kind === 'house'
                ? []
                : [{ token: m.token, each: m.dollar ? d(10) : 0n, day: m.dollar ? d(30) : 0n, fee: m.dollar ? feeFor(m) : 0n }];
            const hash = await send(
              key,
              to,
              {
                to: n.factory,
                data: I.encodeFunctionData('open', [a.number, { agent: a.key, until: 0, listed: false, limits, add: [], remove: [] }, []]),
              },
              s
            );
            await api('POST', `/api/agents/${a.id}/net`, { chainId: to, hash });
            await again(a.id);
          },
          [pl],
          'btn-neutral'
        )
      );
    }
    c.append(
      el('h3', '', 'Its end'),
      el('p', 'small muted', 'Take the money back first. The contract stays on the network for ever, empty, and only you can use it.'),
      btn('Remove this agent', 'btn-danger btn-sm', async (b) => {
        b.disabled = true;
        try {
          await api('POST', `/api/agents/${a.id}/gone`, {});
          now = null;
          $('#ag-one').hidden = true;
          $('#ag-one').replaceChildren();
          await load();
        } catch (x) {
          FW.toast(x.message);
          b.disabled = false;
        }
      })
    );
    return c;
  }
  // ---------------- the orders of Fort Agent ----------------
  const RHYTHM = { once: 'Once', day: 'Every day', week: 'Every week', month: 'Every month' };
  /** an order, in one sentence */
  function orderLine(a, x) {
    const n = a.nets.find((y) => y.chainId === x.chainId);
    const m = (n && (n.money || []).find((y) => same(y.token, x.token))) || { symbol: '', decimals: 18 };
    const d = el('div');
    const p = el('p');
    p.append(raw('b', '', money(x.raw, m)), ' ', el('span', '', 'to'), ' ', raw('b', '', x.whomName || short(x.whom)));
    const w = x.when;
    const q = el('p', 'small');
    if (w.k === 'time')
      q.append(
        el('span', '', RHYTHM[w.rhythm]),
        ' · ',
        raw(
          'span',
          '',
          w.rhythm === 'once'
            ? date(w.at)
            : new Date(w.at).toLocaleString(lang, {
                ...(w.rhythm === 'week' ? { weekday: 'long' } : w.rhythm === 'month' ? { day: 'numeric' } : {}),
                hour: '2-digit',
                minute: '2-digit',
              })
        )
      );
    else if (w.k === 'price')
      q.append(
        el('span', '', w.op === '<' ? 'When the price goes under' : 'When the price goes over'),
        ' ',
        raw('b', '', `${w.symbol} $${w.usd.toLocaleString('en-US')}`)
      );
    else
      q.append(
        el('span', '', 'When this wallet has less than'),
        ' ',
        raw('b', '', money(w.below, m)),
        ': ',
        raw('span', '', w.name || short(w.who))
      );
    const s = el('p', `small ${x.trouble ? 'is-warn' : 'muted'}`);
    if (x.trouble) s.append(el('span', '', x.trouble));
    else if (x.state === 'on')
      s.append(
        el('span', '', `${x.done} of ${x.times} paid`),
        ...(w.k === 'time' && x.nextAt ? [' · ', el('span', '', `next: ${date(x.nextAt)}`)] : [])
      );
    else
      s.append(el('span', '', x.state === 'over' ? `Finished: ${x.done} of ${x.times} paid` : `Taken away: ${x.done} of ${x.times} paid`));
    d.append(p, q, s);
    return d;
  }
  function orders(a) {
    const c = card('Its orders');
    const l = el('ul', 'ag-links');
    for (const x of a.orders) {
      const li = el('li', x.state === 'on' ? '' : 'is-off');
      li.append(orderLine(a, x));
      if (x.state === 'on') {
        const w = el('div', 'ag-off');
        w.append(
          btn('Take it away', 'btn-ghost btn-sm', (b) => {
            b.hidden = true;
            w.append(
              signer(
                'Take this order away',
                async (key, s) => {
                  const hash = await send(key, x.chainId, { to: a.address, data: I.encodeFunctionData('cancel', [[x.no]]) }, s);
                  await api('POST', `/api/agents/${a.id}/orders/${x.id}/off`, { hash });
                  await again(a.id);
                },
                [],
                'btn-danger'
              )
            );
          })
        );
        li.append(w);
      }
      l.append(li);
    }
    if (a.orders.length) c.append(l);
    const nets = a.nets.filter((n) => n.state === 'open' && !n.silent);
    if (!nets.length) return c;
    const box = el('div');
    c.append(
      btn('A new order', 'btn-safe btn-sm', (b) => {
        b.hidden = true;
        const f = orderForm(nets);
        box.replaceChildren(
          f.box,
          signer('Give this order', async (key, s) => {
            const o = f.read();
            const hash = await send(key, o.chain, { to: a.address, data: I.encodeFunctionData('order', [[o.order]]) }, s);
            await api('POST', `/api/agents/${a.id}/orders`, { chainId: o.chain, hash, list: [o.said] });
            FW.toast('It will pay as you ordered.', true);
            await again(a.id);
          })
        );
      }),
      box
    );
    return c;
  }
  /** who, how much, when. read() -> { chain, order (for the contract), said (for the server) } */
  function orderForm(nets) {
    const box = el('div', 'ag-order');
    let n = nets[0];
    let m = n.money.find((x) => x.dollar) || n.money[0];
    const netP = el('div', 'ln-pills');
    const monP = el('div', 'ln-pills');
    const f = (t, ph, c) => {
      const lb = el('label', 'field');
      const i = el('input', c || '');
      i.type = 'text';
      i.autocomplete = 'off';
      i.placeholder = ph;
      lb.append(el('span', '', t), i);
      return { lb, i };
    };
    const to = f('Address of the person to pay', '0x…', 'mono');
    const nm = f('Their name', '');
    const why = f('What it is for (optional)', '');
    const amt = field('How much each time', m.symbol);
    const k = el('div', 'ln-pills');
    let kind = 'time';
    const parts = { time: el('div'), price: el('div'), low: el('div') };
    const sel = (t, l) => {
      const lb = el('label', 'field');
      const s = el('select');
      for (const [v, x] of l) {
        const o = el('option', '', x);
        o.value = v;
        s.append(o);
      }
      lb.append(el('span', '', t), s);
      return { lb, s };
    };
    const rh = sel('How often', Object.entries(RHYTHM));
    const at = f('The first time', '');
    at.i.type = 'datetime-local';
    const d0 = new Date(Date.now() + 3600_000);
    d0.setMinutes(0, 0, 0);
    at.i.value = new Date(d0 - d0.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    const times = f('How many times, at most', '');
    times.i.inputMode = 'numeric';
    times.i.value = '12';
    const tl = times.lb;
    tl.hidden = true;
    rh.s.addEventListener('change', () => {
      tl.hidden = rh.s.value === 'once' && kind === 'time';
    });
    parts.time.append(rh.lb, at.lb);
    const op = sel('When the price of the coin', [
      ['<', 'goes under'],
      ['>', 'goes over'],
    ]);
    const pr = field('This price', '$');
    parts.price.append(op.lb, pr.f);
    const who = f('The wallet to watch', '0x…', 'mono');
    const bl = field('When it has less than', m.symbol);
    parts.low.append(who.lb, bl.f);
    const gap = sel('Between two payments, at least', [
      ['3600', 'One hour'],
      ['86400', 'One day'],
      ['604800', 'One week'],
    ]);
    gap.s.value = '86400';
    gap.lb.hidden = true;
    const show = () => {
      for (const [x, e] of Object.entries(parts)) e.hidden = x !== kind;
      gap.lb.hidden = kind === 'time';
      tl.hidden = kind === 'time' && rh.s.value === 'once';
    };
    pick(
      k,
      [
        ['time', 'On a date', 1],
        ['price', 'At a price', 1],
        ['low', 'When a wallet runs low', 1],
      ],
      kind,
      (v) => {
        kind = v;
        show();
      }
    );
    const monies = () => {
      pick(
        monP,
        n.money.map((x) => [x.token, x.symbol]),
        m.token,
        (v) => {
          m = n.money.find((x) => x.token === v);
          amt.u.textContent = bl.u.textContent = m.symbol;
        }
      );
      amt.u.textContent = bl.u.textContent = m.symbol;
    };
    pick(
      netP,
      nets.map((x) => [x.chainId, x.name]),
      n.chainId,
      (v) => {
        n = nets.find((x) => x.chainId === v);
        m = n.money.find((x) => x.dollar) || n.money[0];
        monies();
      }
    );
    monies();
    netP.hidden = nets.length < 2;
    show();
    box.append(netP, monP, amt.f, to.lb, nm.lb, el('p', 'ag-k', 'When?'), k, parts.time, parts.price, parts.low, gap.lb, tl, why.lb);
    const addr = (t) => {
      const s = t.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(s)) throw new Error('Enter the whole address. It starts with 0x and has 42 characters.');
      try {
        return E.getAddress(s);
      } catch {
        throw new Error('This address has a typing mistake. Copy it again.');
      }
    };
    return {
      box,
      net: () => n,
      money: () => m,
      set: (x) => {
        nets = [x];
        n = x;
        m = x.money.find((y) => y.dollar) || x.money[0];
        monies();
      },
      read() {
        const v = read(amt.i.value, m);
        if (v <= 0n) throw new Error('Enter an amount.');
        const whom = addr(to.i.value);
        const t = Math.floor((Date.now() + skew) / 1000);
        const count = kind === 'time' && rh.s.value === 'once' ? 1 : Math.floor(Number(readNum(times.i.value)));
        if (!(count >= 1 && count <= 1000)) throw new Error('How many times? From 1 to 1000.');
        let w;
        let from = 0;
        let every = count > 1 ? Number(gap.s.value) : 0;
        if (kind === 'time') {
          const first = new Date(at.i.value).getTime();
          if (!(first > Date.now() + skew - 60_000)) throw new Error('This date is over. Choose one to come.');
          w = { k: 'time', rhythm: rh.s.value, at: first, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' };
          from = Math.floor(first / 1000) - 60;
          every = A.every(rh.s.value);
        } else if (kind === 'price') {
          const p = Number(readNum(pr.i.value));
          if (!(p > 0)) throw new Error('Enter a price.');
          const c = n.money.find((x) => x.token === COIN);
          w = { k: 'price', op: op.s.value, usd: p, token: c.token, symbol: c.symbol };
        } else w = { k: 'low', who: addr(who.i.value), below: String(read(bl.i.value, m)), name: '' };
        return {
          chain: n.chainId,
          m,
          total: v * BigInt(count),
          order: { token: m.token, to: whom, amount: v, fee: feeFor(m), from, every, until: 0, times: count },
          said: { when: w, name: nm.i.value, why: why.i.value },
          t,
        };
      },
    };
  }

  function show(a) {
    const box = $('#ag-one');
    box.hidden = false;
    const head = el('div', 'ag-one-h');
    head.style.setProperty('--look', LOOKS[a.look % 8]);
    head.append(tile(brandOf(a), a.kind === 'house' ? ' is-fort' : ''), raw('h2', '', a.name));
    const grid = el('div', 'ag-grid');
    const left = el('div');
    const right = el('div');
    if (a.state !== 'on') {
      const c = card(
        'Its pocket is not made yet',
        el('p', 'muted', 'The transaction was not sent, or the network refused it. Nothing was paid, and your try is given back.')
      );
      c.append(
        btn('Remove this agent', 'btn-neutral btn-sm', async () => {
          await api('POST', `/api/agents/${a.id}/gone`, {}).catch((x) => FW.toast(x.message));
          now = null;
          box.hidden = true;
          await load();
        })
      );
      box.replaceChildren(head, c);
      return;
    }
    if (a.waiting.length) left.append(waiting(a));
    for (const n of a.nets) left.append(pocket(a, n));
    if (a.kind === 'ai') {
      right.append(links(a), story(a));
      left.append(people(a));
    } else {
      left.append(orders(a));
      right.append(story(a));
    }
    left.append(care(a));
    grid.append(left, right);
    box.replaceChildren(head, grid);
  }

  // ---------------- a new agent ----------------
  const F = { brand: null, look: 0, net: null, m: null, to: 'ask' };
  let first = null;
  const colours = (box, cur, set) => {
    box.replaceChildren(
      ...LOOKS.map((c, i) => {
        const b = el('button');
        b.type = 'button';
        b.style.setProperty('--look', c);
        b.setAttribute('aria-pressed', String(i === cur));
        b.setAttribute('aria-label', `Colour ${i + 1}`);
        b.addEventListener('click', () => {
          for (const x of box.children) x.setAttribute('aria-pressed', String(x === b));
          set(i);
        });
        return b;
      })
    );
  };
  const oops = (t) => {
    $('#ag-make-e').textContent = t || '';
  };
  function units() {
    const s = F.m.symbol;
    for (const k of ['fill', 'each', 'day']) $(`#ag-${k}-u`).textContent = s;
    const d = F.m.dollar;
    for (const b of $('#ag-fill-c').children) b.hidden = !d;
    $('#ag-each').value = d ? '10' : '';
    $('#ag-day').value = d ? '30' : '';
    $('#ag-has').textContent = '';
    const [n, m] = [F.net, F.m];
    mine(n.chainId, m).then(
      (v) => {
        if (F.m === m && F.net === n) {
          F.has = v;
          $('#ag-has').replaceChildren(el('span', '', 'In this wallet:'), ' ', raw('b', '', money(v, m)));
        }
      },
      () => {}
    );
    sum();
  }
  function nets() {
    pick(
      $('#ag-nets'),
      D.nets.map((n) => [n.chainId, n.name]),
      F.net.chainId,
      (v) => {
        F.net = D.nets.find((n) => n.chainId === v);
        F.m = F.net.money.find((m) => m.dollar) || F.net.money[0];
        nets();
      }
    );
    pick(
      $('#ag-moneys'),
      F.net.money.map((m) => [m.token, m.symbol]),
      F.m.token,
      (v) => {
        F.m = F.net.money.find((m) => m.token === v);
        units();
      }
    );
    units();
    if (first) first.set(withUsd(F.net));
  }
  const withUsd = (n) => ({
    ...n,
    money: n.money.map((m) => ({ ...m, usd: (px[n.chainId] || new Map()).get(low(m.token)) || (m.dollar ? 1 : null), held: '0' })),
  });
  function sum() {
    const box = $('#ag-sum');
    const t = D.ticket;
    const p = el('p');
    if (!(D.usd > 0)) p.append(el('span', '', 'Setting up an agent is free.'));
    else if (t === 'free')
      p.append(
        el('b', '', 'Free with one of your tries.'),
        ' ',
        el('span', 'muted', D.fort ? `Without one, it costs $${D.usd}, or half of it in our token.` : `Without one, it costs $${D.usd}.`)
      );
    else if (t === 'paid') p.append(el('b', '', 'Already paid.'));
    else
      p.append(
        el('b', '', `$${D.usd}, once.`),
        ' ',
        el('span', 'muted', D.fort ? 'Or half of it in our token. You pay at the next step.' : 'You pay at the next step.')
      );
    box.replaceChildren(p);
    $('#ag-go').textContent = D.usd > 0 && !t ? 'Pay, then make its pocket' : 'Make its pocket';
    const v = Number(readNum($('#ag-fill').value) || 0) * (F.m && (F.m.usd || (F.m.dollar ? 1 : 0)));
    $('#ag-much').hidden = !(v > 200);
    const w = R.querySelector('#ag-rest .amt-worth');
    if (w) w.textContent = v > 0 && !(F.m && F.m.dollar) ? `≈ ${usd(v)}` : '';
  }
  function begin() {
    $('#ag-make').hidden = false;
    $('#ag-none').hidden = true;
    $('#ag-new').hidden = true;
    open(null);
    colours($('#ag-looks'), F.look, (v) => {
      F.look = v;
    });
    F.net = D.nets[0];
    F.m = F.net.money.find((m) => m.dollar) || F.net.money[0];
    nets();
    const pw = $('#ag-pass');
    $('#ag-pass-l').hidden = FW.unlock.left() > 0;
    FW.unlock.hint(pw);
    $('#ag-make').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
  $('#ag-new').addEventListener('click', begin);
  $('#ag-make-x').addEventListener('click', () => {
    $('#ag-make').hidden = true;
    draw();
  });
  $('#ag-fill').addEventListener('input', sum);
  $('#ag-fill-c').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (b) {
      $('#ag-fill').value = b.dataset.v;
      sum();
    }
  });
  for (const i of R.querySelectorAll('[name=brand]'))
    i.addEventListener('change', () => {
      const b = B.byKey(i.value);
      F.brand = b;
      $('#ag-rest').hidden = false;
      const house = !!b.house;
      $('#ag-s-limits').hidden = house;
      $('#ag-s-order').hidden = !house;
      if (!$('#ag-name').value || $('#ag-name').dataset.auto) {
        $('#ag-name').value = b.other ? '' : b.name;
        $('#ag-name').dataset.auto = '1';
      }
      if (house && !first) {
        first = orderForm([withUsd(F.net)]);
        $('#ag-order').replaceChildren(first.box);
      }
    });
  $('#ag-name').addEventListener('input', () => {
    delete $('#ag-name').dataset.auto;
  });
  for (const i of R.querySelectorAll('[name=to]'))
    i.addEventListener('change', () => {
      F.to = i.value;
    });
  $('#ag-make').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    oops('');
    const b = F.brand;
    if (!b) {
      oops('Choose who it is.');
      return;
    }
    const name = $('#ag-name').value.trim();
    if (!name) {
      oops('Give it a name.');
      $('#ag-name').focus();
      return;
    }
    const house = !!b.house;
    const m = withUsd(F.net).money.find((x) => x.token === F.m.token);
    let fill;
    let each = 0n;
    let dayMax = 0n;
    let order = null;
    try {
      fill = $('#ag-fill').value.trim() ? read($('#ag-fill').value, m) : 0n;
      if (F.has !== undefined && fill > F.has) throw new Error('There is not enough in this wallet for that.');
      if (house) {
        order = first.read();
      } else {
        each = read($('#ag-each').value || '0', m);
        dayMax = read($('#ag-day').value || '0', m);
        if (each <= 0n) throw new Error('How much can it pay at once?');
        if (dayMax < each) throw new Error('What it can pay in 24 hours has to be at least one payment.');
      }
    } catch (x) {
      oops(x.message);
      return;
    }
    if (F.to === 'list' && !house) {
      oops('');
    }
    const pass = $('#ag-pass');
    if (!pass.value && !FW.unlock.left()) {
      $('#ag-pass-l').hidden = false;
      oops('Enter your password to sign.');
      pass.focus();
      return;
    }
    if (D.usd > 0 && !D.ticket) {
      FW.counter({
        what: 'agent',
        title: 'One agent',
        done: async () => {
          await load();
          sum();
          if (!D.ticket) return;
          const w = document.querySelector('dialog.ct');
          const on = () => $('#ag-make').requestSubmit();
          /* paid: the pocket is made as soon as this window closes */ if (w && w.open) w.addEventListener('close', on, { once: true });
          else on();
        },
      });
      return;
    }
    const go = $('#ag-go');
    const text = go.textContent;
    busy = true;
    go.disabled = true;
    go.textContent = 'Signing on this device…';
    const tell = (t) => {
      go.textContent = t;
    };
    try {
      const key = await unlock(pass.value);
      pass.value = '';
      const n = F.net;
      const number = String(BigInt(E.hexlify(E.randomBytes(12))));
      const pr = FW.provider(n.chainId);
      const address = I.decodeFunctionResult(
        'addressOf',
        await pr.call({ to: n.factory, data: I.encodeFunctionData('addressOf', [ME, number]) })
      )[0];
      const k = house ? D.house : new E.Wallet(await A.keyOf(key.privateKey, address, 1)).address;
      const days = Number($('#ag-until').value);
      const until = house || !days ? 0 : Math.floor((Date.now() + skew) / 1000) + days * 86_400;
      const limits = house ? [] : [{ token: m.token, each, day: dayMax, fee: feeFor(m) }];
      const d = await api('POST', '/api/agents', { name, brand: b.key, look: F.look, number, address, key: k });
      const coin = m.token === COIN ? fill : 0n;
      let hash;
      try {
        hash = await send(
          key,
          n.chainId,
          {
            to: n.factory,
            value: coin,
            data: I.encodeFunctionData('open', [
              number,
              { agent: k, until, listed: !house && F.to === 'list', limits, add: [], remove: [] },
              order ? [order.order] : [],
            ]),
          },
          tell
        );
      } catch (x) {
        await api('POST', `/api/agents/${d.id}/gone`, {}).catch(() => {});
        throw x;
      }
      await api('POST', `/api/agents/${d.id}/net`, { chainId: n.chainId, hash });
      if (order) await api('POST', `/api/agents/${d.id}/orders`, { chainId: n.chainId, hash, list: [order.said] });
      if (!house && F.to === 'any') await api('POST', `/api/agents/${d.id}/asknew`, { on: false });
      if (fill > 0n && m.token !== COIN) {
        tell('Now the money…');
        const h2 = await send(key, n.chainId, { to: m.token, data: I.encodeFunctionData('transfer', [address, fill]) }, tell);
        await api('POST', `/api/agents/${d.id}/told`, {
          what: 'in',
          chainId: n.chainId,
          hash: h2,
          token: m.token,
          raw: String(fill),
        }).catch(() => {});
      } else if (coin > 0n)
        await api('POST', `/api/agents/${d.id}/told`, { what: 'in', chainId: n.chainId, hash, token: m.token, raw: String(fill) }).catch(
          () => {}
        );
      $('#ag-make').hidden = true;
      for (const i of R.querySelectorAll('[name=brand]')) i.checked = false;
      $('#ag-rest').hidden = true;
      $('#ag-name').value = '';
      $('#ag-fill').value = '';
      first = null;
      $('#ag-order').replaceChildren();
      await load();
      if (WAITS && !house) {
        location.href = `/app/agents/connect?r=${WAITS}`;
        return;
      }
      await open(d.id);
      FW.toast(house ? 'It will pay as you ordered.' : 'Its pocket is ready. Now connect it.', true);
      $('#ag-one').scrollIntoView({ block: 'start' });
    } catch (x) {
      oops(wrong(x));
      await load().catch(() => {});
    } finally {
      busy = false;
      go.disabled = false;
      go.textContent = text;
      sum();
    }
  });

  load().then(
    async () => {
      const qs = new URLSearchParams(location.search);
      const want = qs.get('a');
      const a = D.agents.find((x) => x.id === want) || (D.agents.length === 1 ? D.agents[0] : D.agents.find((x) => x.waiting.length));
      if (a) await open(a.id);
      if (qs.get('new') !== null && D.on) {
        begin();
        const i =
          qs.get('b') || qs.get('r')
            ? R.querySelector(`[name=brand][value="${(/^[a-z0-9]{2,12}$/.exec(qs.get('b') || '') || ['other'])[0]}"]`)
            : null;
        /* nobody waits at the door: one chooses */ if (i) {
          i.checked = true;
          i.dispatchEvent(new Event('change'));
        }
      }
      api('GET', '/api/agents/prices')
        .then((r) => {
          for (const [id, l] of Object.entries(r.prices)) px[id] = new Map(l.map((x) => [low(x.token), x.usd]));
          if (F.net) {
            F.net.money.forEach((m) => {
              m.usd = px[F.net.chainId].get(low(m.token));
            });
            if (first) first.set(withUsd(F.net));
            sum();
          }
        })
        .catch(() => {});
    },
    (x) => {
      $('#ag-error').textContent = x.message;
    }
  );
  // what it does while the page is open: read again, unless somebody is typing
  (async function follow() {
    for (;;) {
      await nap(20_000);
      if (document.hidden || busy || !now || R.querySelector('.ag-work form, .ag-order, #ag-one input:focus')) continue;
      await api('GET', `/api/agents/${now}`)
        .then((r) => {
          const i = D.agents.findIndex((a) => a.id === r.agent.id);
          if (i < 0) return;
          const was = JSON.stringify(D.agents[i].moves.map((m) => [m.id, m.state])) + D.agents[i].waiting.length + D.agents[i].links.length;
          D.agents[i] = r.agent;
          if (
            was !== JSON.stringify(r.agent.moves.map((m) => [m.id, m.state])) + r.agent.waiting.length + r.agent.links.length &&
            now === r.agent.id
          ) {
            show(r.agent);
            draw();
          }
        })
        .catch(() => {});
    }
  })();
})();
