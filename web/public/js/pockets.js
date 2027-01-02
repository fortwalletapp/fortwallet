'use strict';
// Shared pockets (lib/pockets.js, evm/src/FortPocket.sol). First, once: the risk of this test version, read, ticked and signed with the main wallet.
// Taking money: each wallet of the list signs its own request here, with its own key, and pays nothing; one press takes the most that the contract
// allows. Opening one: the page builds the list, checks it, tries the contract, and shows all of it before anything is signed.
(function () {
  const FW = window.FW;
  const { $, api, usd, fmtUnits, parseUnits, readNum, unclear, toast } = FW;
  const { ethers } = window;
  const P = window.FWPocket;
  const M = window.FWWallets;
  const ABI = new ethers.Interface(P.ABI);
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const SP = window.FWPocketSol;
  const low = (a) => (/^0x/i.test(a || '') ? String(a).toLowerCase() : String(a || ''));
  /* capitals count on Solana */ const same = (a, b) => low(a) === low(b);
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const ICONS = { ok: '✓', info: 'i', warn: '!', block: '×' };
  const day = (t) => new Date(t).toLocaleDateString(document.documentElement.lang || undefined, { dateStyle: 'medium' });
  const plain = (raw, d) => window.FWPay.dec(raw, d);
  const said = (raw, p) => `${fmtUnits(BigInt(raw), p.decimals, 6)} ${p.symbol}`;
  const wait = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  let all = null;
  let loaded = 0;
  let me = null;
  let book = { contacts: [], own: [], recipients: [] };
  const kind = (w) => w.label || (w.ref === 'main' ? 'Main' : `Imported wallet ${w.no}`);
  const wanted = new URLSearchParams(location.search).get('p');
  const nameEl = (text, typed, tag = 'strong') => {
    const e = el(tag, '', text);
    if (typed) e.translate = false;
    return e;
  };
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
  const copy = async (b, text) => {
    await navigator.clipboard.writeText(text);
    const t = b.textContent;
    b.textContent = 'Copied';
    setTimeout(() => {
      b.textContent = t;
    }, 1500);
  };
  const btn = (text, cls, run) => {
    const b = el('button', `btn btn-sm ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
  const link = (p) => `${location.origin}/pocket/${p.id}`;
  function sharing(p) {
    const w = el('div', 'rq-link');
    const q = el('div', 'qr');
    q.append(window.FWPay.qr(link(p)));
    const t = el('p', 'mono small rq-url', link(p));
    t.translate = false;
    const row = el('div', 'cta-row');
    row.append(btn('Copy the link', 'btn-safe', (b) => copy(b, link(p)).catch(() => {})));
    if (navigator.share)
      row.append(btn('Share', 'btn-neutral', () => navigator.share({ title: 'Fort Wallet', url: link(p) }).catch(() => {})));
    w.append(q, t, row);
    return w;
  }

  // ---------------------------------------------------------------- the risk of the test version: read, ticked, signed. Once
  const unsigned = () => all.test && !all.signed;
  const lang = () => {
    const l = document.documentElement.lang.slice(0, 2);
    return P.LANGS.includes(l) ? l : 'en';
  };
  function terms() {
    const must = unsigned();
    $('#pk-beta').hidden = !all.test;
    const tag = (name, text, soon) => {
      const li = el('li', soon ? 'is-soon' : '');
      const n = el('span', '', name);
      if (name !== 'More networks') n.translate = false;
      li.append(n, el('small', '', text));
      return li;
    };
    $('#pk-nets').replaceChildren(
      ...all.open.map((n) => tag(n, 'Available')),
      ...all.soon.map((n) => tag(n, 'Coming soon', true)),
      tag('More networks', 'Coming soon', true)
    );
    $('#pk-terms').hidden = !must;
    $('#pk-signed').hidden = !all.signed;
    if (all.signed) {
      $('#pk-signed-when').textContent = `You signed the text of the test version on ${day(all.signed.at)}`;
      $('#pk-signed-text').textContent = all.signed.text;
      $('#pk-signature').textContent = all.signed.signature;
    }
    const can = all.canOpen && all.evm && !must;
    $('#pk-new').hidden = !can;
    $('#pk-closed').hidden = must || can;
    $('#pk-closed').textContent = !all.canOpen
      ? 'No new pocket can be opened for now. The money of the existing ones can still be taken.'
      : all.open.includes('Solana')
        ? 'To open a pocket, choose a wallet with an Ethereum-type or a Solana address at the top of the page.'
        : 'To open a pocket, choose a wallet with an Ethereum-type address at the top of the page.';
    if (!must) return;
    const t = P.terms(lang(), all.account, Date.now());
    const more = all.forMe.some((p) => p.held && p.held !== '0');
    $('#pk-terms-why').textContent = more
      ? 'Money is waiting for you. Before you take it, read this text, tick the box and sign.'
      : 'Before you open a pocket, or take money from one, read this text, tick the box and sign.';
    $('#pk-points').replaceChildren(...t.points.map((x) => el('li', '', x)));
    $('#pk-points').lang = lang();
    $('#pk-accept-text').textContent = t.accept;
    FW.unlock.hint($('#pk-terms-pass'));
  }
  const first = () => {
    if (!unsigned()) return false;
    $('#pk-terms-error').textContent = 'Read this text, tick the box and sign it first.';
    $('#pk-terms').scrollIntoView({ block: 'start', behavior: 'smooth' });
    return true;
  };
  $('#pk-terms-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pk-terms-error');
    err.textContent = '';
    const pw = $('#pk-terms-pass').value;
    if (!$('#pk-accept').checked) {
      err.textContent = 'Tick the box first: it says that you accept this risk.';
      return;
    }
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      return;
    }
    const b = $('#pk-terms-go');
    b.disabled = true;
    b.textContent = 'Signing on this device…';
    try {
      const at = all.now + (Date.now() - loaded);
      const t = P.terms(lang(), all.account, at);
      const key = await FW.unlock.wallet(pw, all.account, { id: 'main' });
      const signature = await key.signMessage(t.text);
      const r = await api('POST', '/api/pockets/agree', { lang: lang(), at, signature });
      all.signed = { at: r.at, text: r.text, signature: r.signature };
      $('#pk-terms-pass').value = '';
      terms();
      document.dispatchEvent(new Event('fw-pocket-terms'));
      (document.querySelector('#pk-you .pk') || ($('#pk-kinds') && !$('#pk-kinds').hidden ? $('#pk-kinds') : $('#pk-new'))).scrollIntoView({
        block: 'start',
        behavior: 'smooth',
      });
    } catch (x) {
      err.textContent = x.shortMessage || x.message;
    }
    b.disabled = false;
    b.textContent = 'Sign with my wallet';
  });

  // ---------------------------------------------------------------- one pocket on the page
  /** a password field that shows itself only when it is needed */
  const secret = () => {
    const l = el('label', 'field');
    const i = el('input');
    i.type = 'password';
    i.autocomplete = 'current-password';
    l.append(el('span', '', 'Password'), i);
    l.hidden = true;
    return {
      l,
      i,
      need: () => {
        if (i.value || FW.unlock.left()) return false;
        const was = l.hidden;
        l.hidden = false;
        FW.unlock.hint(i);
        i.focus();
        return was ? 'first' : true;
      },
    };
  };
  const redraw = async (id, li) => {
    const p = await api('GET', `/api/pockets/${id}?fresh=1`);
    const n = card(p);
    li.replaceWith(n);
    return n;
  };
  function card(p) {
    const li = el('li', 'card pk');
    li.dataset.id = p.id;
    const head = el('div', 'pk-head');
    const t = el('div');
    if (p.mine) t.append(nameEl(p.note || 'Shared pocket', !!p.note));
    else {
      const h = el('strong');
      const n = el('span', '', p.known || p.name);
      n.translate = false;
      h.append(n);
      t.append(h);
      if (p.note) {
        const x = el('p', 'pk-note', p.note);
        x.translate = false;
        t.append(x);
      }
    }
    const sub = el('p', 'small muted');
    sub.append(`${p.network} · ${day(p.at)}`);
    t.append(sub);
    head.append(t);
    li.append(head);
    if (p.state !== 'open') {
      head.append(el('span', 'stamp stamp-neutral', 'On its way'));
      li.append(el('p', 'small muted', 'The network is opening this pocket. It takes a few seconds.'));
      setTimeout(() => {
        if (li.isConnected)
          redraw(p.id, li).catch((e) => {
            if (e.status === 410) {
              li.replaceChildren(el('p', '', e.message));
            }
          });
      }, 3000);
      return li;
    }
    if (p.closed) {
      li.append(
        el(
          'p',
          'small muted',
          p.mine
            ? 'You closed this pocket: what was left came back to your wallet.'
            : 'This pocket is closed: its owner took back what was left.'
        )
      );
      const row = el('div', 'cta-row');
      row.append(
        btn('Hide', 'btn-ghost', async (b) => {
          b.disabled = true;
          try {
            await api('POST', `/api/pockets/${p.id}/hide`, {});
            li.remove();
          } catch (x) {
            toast(x.message);
            b.disabled = false;
          }
        })
      );
      li.append(row);
      return li;
    }
    const money = el('div', 'pk-held');
    money.append(el('span', 'small muted', 'In the pocket now'), el('strong', '', p.held === null ? '…' : said(p.held, p)));
    head.append(money);
    if (p.unpaid)
      li.append(
        el(
          'p',
          'risk-box small',
          'This pocket was opened without its price, so the people on its list do not see it here. You can take back what is in it.'
        )
      );
    if (p.reported && !p.mine)
      li.append(el('p', 'risk-box small', 'Several people reported this pocket. Never pay anything to take money from it.'));
    if (p.held === null) li.append(el('p', 'small muted', 'The network does not answer right now. Reload the page in a moment.'));
    if (p.yours.length) li.append(taking(p, li));
    if (p.yours.some((w) => w.flying))
      setTimeout(() => {
        if (li.isConnected && !li.contains(document.activeElement)) redraw(p.id, li).catch(() => {});
      }, 4000);
    if (p.mine) li.append(owning(p, li));
    else li.append(about(p, li));
    return li;
  }
  const rest = (w) => BigInt(w.most) - BigInt(w.taken);
  const apart = (p) => !!p.sol && p.token !== 'native'; // on Solana the network fees are always paid in SOL, set aside next to the dollars
  /** the most that my wallets can take now, in the order of the list. self: the pocket cannot pay the fee any more, so each wallet pays its own */
  function best(p) {
    const fee = p.terms && p.terms.fee ? BigInt(p.terms.fee) : null;
    const open = p.held === null ? [] : p.yours.filter((w) => !w.flying && w.taken !== null && rest(w) > 0n);
    const paid = fee === null ? [] : open.filter((w) => BigInt(w.fees) + fee + BigInt(w.extra || 0) <= BigInt(p.feeMost));
    const self = !paid.length;
    const cost = self || apart(p) ? 0n : fee;
    let left = BigInt(p.held ?? 0);
    const plan = [];
    for (const w of (self ? open : paid).slice(0, p.sol ? 5 : 100)) {
      const raw = P.free(w, left, cost);
      if (raw > 0n) {
        plan.push({ w, raw });
        left -= raw + cost;
      }
    }
    return {
      self,
      cost,
      plan,
      open: self ? open : paid,
      total: plan.reduce((n, x) => n + x.raw, 0n),
      short: plan.some((x) => x.raw < rest(x.w)) || plan.length < (self ? open : paid).length,
    };
  }
  function taking(p, li) {
    const box = el('div', 'pk-take');
    if (p.mine) box.append(el('h3', '', 'For your own wallets'));
    const ul = el('ul', 'pk-lines');
    box.append(ul);
    const spots = new Map();
    const now = best(p);
    for (const w of p.yours) {
      const row = el('li');
      const t = el('div', 'pk-line');
      t.append(nameEl(kind(w), !!w.label), el('span', 'mono small muted', short(w.address)));
      const s = el('span', 'small');
      row.append(t, s);
      ul.append(row);
      spots.set(w, row);
      s.textContent =
        w.taken === null
          ? `Up to ${said(w.most, p)}`
          : w.flying
            ? 'On its way…'
            : rest(w) === 0n
              ? `Taken: ${said(w.taken, p)}. That was its maximum.`
              : BigInt(w.taken) > 0n
                ? `${said(rest(w), p)} left, out of ${said(w.most, p)}`
                : `Up to ${said(w.most, p)}`;
    }
    if (p.held === null) return box;
    if (!p.yours.some((w) => w.flying || rest(w) > 0n)) {
      box.append(
        el(
          'p',
          'small muted',
          p.yours.length > 1 ? 'Your wallets have taken everything they could.' : 'You have taken everything you could.'
        )
      );
      return box;
    }
    if (!now.plan.length) {
      if (now.open.length)
        box.append(
          el(
            'p',
            'note-box small',
            p.held === '0'
              ? 'The pocket is empty for now. More money can be added at any time.'
              : 'What is left in the pocket is too little to pay the network fee.'
          )
        );
      return box;
    }
    const n = now.plan.length;
    const say = el('p', 'form-ok');
    say.setAttribute('role', 'status');
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const pass = secret();
    const go = el(
      'button',
      'btn btn-safe btn-block',
      n > 1 ? `Take the maximum for my ${n} wallets: ${said(now.total, p)}` : `Take the maximum: ${said(now.total, p)}`
    );
    go.type = 'button';
    const inputs = new Map();
    const other = el('button', 'btn-link pk-other', 'Choose another amount');
    other.type = 'button';
    box.append(pass.l, err, say, go, other);
    if (now.short)
      box.append(el('p', 'small muted', 'The pocket holds less than your maximum right now: the first to come are served first.'));
    box.append(
      el(
        'p',
        'small muted',
        now.self && p.own
          ? 'For this token, your wallet pays the network fee itself: keep a little of the coin of the network in it.'
          : now.self
            ? `${p.terms && p.terms.why ? p.terms.why : 'The money set aside for the network fees is used up.'} You can still take your money: your wallet then pays the network fee itself.`
            : 'No network fee for you: the pocket pays it.'
      )
    );
    if (n > 1 && !now.self && !p.sol)
      box.append(
        el(
          'p',
          'small muted',
          'All of them leave in one transaction: anyone can then see that these wallets go together. To avoid it, choose the amounts, and take for one wallet at a time.'
        )
      );
    other.addEventListener('click', () => {
      if (inputs.size) return;
      for (const { w, raw } of now.plan) {
        const i = el('input');
        i.value = plain(raw, p.decimals);
        i.setAttribute('aria-label', `Amount for ${kind(w)}`);
        const l = FW.amountBox(i, { label: 'Amount', unit: document.createTextNode(p.symbol), small: true });
        l.classList.add('pk-amount');
        spots.get(w).append(l);
        inputs.set(w, i);
      }
      other.hidden = true;
      go.textContent = n > 1 ? 'Take these amounts' : 'Take this amount';
      [...inputs.values()][0].focus();
    });
    pass.i.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go.click();
      }
    });
    go.addEventListener('click', async () => {
      err.textContent = '';
      say.textContent = '';
      if (first()) return;
      const typed = inputs.size ? [] : null; // null: the maximum
      if (typed) {
        for (const [w, i] of inputs) {
          const text = i.value.trim();
          if (!text || /^0([.,]0*)?$/.test(text)) continue;
          const x = readNum(text);
          if (x === null) {
            err.textContent = unclear(text)
              ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
              : 'Enter an amount.';
            return;
          }
          let raw;
          try {
            raw = parseUnits(x, p.decimals);
          } catch {
            err.textContent = `At most ${p.decimals} digits after the dot.`;
            return;
          }
          if (raw > rest(w)) {
            err.textContent = `${kind(w)} can take ${said(rest(w), p)} at most.`;
            return;
          }
          typed.push({ w, raw });
        }
        if (!typed.length) {
          err.textContent = 'Enter an amount.';
          return;
        }
        if (typed.reduce((s, x) => s + x.raw + now.cost, 0n) > BigInt(p.held)) {
          err.textContent = now.self
            ? `The pocket holds ${said(p.held, p)} now. Lower the amount a little.`
            : `The pocket holds ${said(p.held, p)} now, and pays the network fee with it. Lower the amount a little.`;
          return;
        }
      }
      const need = pass.need();
      if (need) {
        err.textContent = need === 'first' ? '' : 'Enter your password to sign.';
        if (need === 'first') say.textContent = 'Enter your password to sign, then press the button again.';
        return;
      }
      go.disabled = true;
      other.disabled = true;
      const before = go.textContent;
      go.textContent = 'Signing on this device…';
      try {
        let done = null;
        for (let k = 0; !done; k += 1) {
          // the maximum is worked out again just before signing: someone else may have taken some in the meantime
          const v = await api('GET', `/api/pockets/${p.id}?fresh=1`);
          const b = best(v);
          const plan = typed ? typed.map((x) => ({ raw: x.raw, w: v.yours.find((y) => same(y.address, x.w.address)) })) : b.plan;
          if (!plan.length || plan.some((x) => !x.w)) throw new Error('Nothing can be taken right now. Reload the page in a moment.');
          try {
            done = { hash: b.self ? await alone(v, plan, pass.i.value) : await together(v, plan, pass.i.value), plan, self: b.self };
          } catch (x) {
            if (typed || x.status !== 409 || k === 2) throw x;
            await wait(800);
          }
        }
        pass.i.value = '';
        go.textContent = 'On its way…';
        let r;
        if (p.sol) {
          const l = done.self ? done.plan : await SP.arrived(p.id, done.plan);
          r = l && { status: l.length ? 1 : 0 };
          if (l) done.plan = l;
        } else
          r = await FW.provider(p.chainId)
            .waitForTransaction(done.hash, 1, 120_000)
            .catch(() => null);
        if (!r) throw new Error('The network has not answered yet. Reload the page before you try again.');
        if (r.status !== 1) throw new Error('The network refused this request. Nothing was taken.');
        const sum = done.plan.reduce((s, x) => s + x.raw, 0n);
        const fresh = await redraw(p.id, li);
        const ok = el(
          'p',
          'form-ok',
          done.plan.length > 1
            ? `Done: ${said(sum, p)} for your ${done.plan.length} wallets.`
            : `Done: ${said(sum, p)} in ${kind(done.plan[0].w)}.`
        );
        ok.setAttribute('role', 'status');
        fresh.querySelector('.pk-take').prepend(ok);
      } catch (x) {
        err.textContent = x.shortMessage || x.message;
        go.disabled = false;
        other.disabled = false;
        go.textContent = before;
        if (x.unsure || [409, 410].includes(x.status)) {
          const note = err.textContent;
          redraw(p.id, li)
            .then((f) => {
              const e2 = f.querySelector('.pk-take .form-error') || f.querySelector('.pk-take');
              if (e2.classList.contains('form-error')) e2.textContent = note;
              else e2.prepend(el('p', 'form-error', note));
            })
            .catch(() => {});
        }
      }
    });
    return box;
  }
  const factoryOf = (p) => p.factory;
  /** one request for each wallet, signed with its own key, and all of them sent together by the site. -> the number of the transaction */
  async function together(v, plan, pw) {
    if (!v.terms || !v.terms.fee) throw new Error((v.terms && v.terms.why) || 'Requests cannot be sent for you right now.');
    const { fee, feeTo } = v.terms;
    if (BigInt(fee) > BigInt(v.feeMost)) throw new Error('The network is very expensive right now.');
    if (v.sol) {
      const signed = await SP.orders(v, plan, pw, factoryOf(v), all.account);
      return (await api('POST', `/api/pockets/${v.id}/take`, { orders: signed })).hash;
    }
    const deadline = Number(v.terms.now) + P.LIFE;
    const orders = [];
    for (const { w, raw } of plan) {
      if (w.count === null) throw new Error('The network does not answer right now. Reload the page in a moment.');
      const key = await FW.unlock.wallet(pw, w.address, { id: w.ref });
      const o = { wallet: ethers.getAddress(w.address), amount: raw, fee: BigInt(fee), feeTo, count: BigInt(w.count), deadline };
      orders.push({
        wallet: o.wallet,
        amount: String(raw),
        fee,
        feeTo,
        deadline,
        signature: await key.signTypedData(P.domain(v.chainId, v.address), P.TYPES, o),
      });
    }
    for (let n = 0; ; n += 1) {
      try {
        const r = await api('POST', `/api/pockets/${v.id}/take`, { orders });
        return r.hash;
      } catch (x) {
        if (!x.offline || n === 2) throw x;
        await wait(1500 * (n + 1));
      }
    } // the same requests again when the answer is lost: each one works once
  }
  /** without the site's help: each wallet calls the contract itself, and pays its own fee */
  async function alone(v, plan, pw) {
    if (v.sol) {
      await SP.alone(v, plan, pw, factoryOf(v), all.account);
      return null;
    }
    let last = null;
    for (const { w, raw } of plan) {
      const key = await FW.unlock.wallet(pw, w.address, { id: w.ref });
      const pr = FW.provider(v.chainId);
      const tx = { to: v.address, data: ABI.encodeFunctionData('take', [raw]) };
      const gas = await pr.estimateGas({ from: w.address, ...tx }).catch(() => {
        throw new Error('This wallet needs a little of the coin of the network to pay the fee itself.');
      });
      const s = await key.connect(pr).sendTransaction({ ...tx, gasLimit: (gas * 13n) / 10n, chainId: v.chainId });
      last = s.hash;
      if (plan.length > 1) await pr.waitForTransaction(s.hash, 1, 120_000);
    }
    return last;
  }
  /** for someone on the list: who opened it, and what that means */
  function about(p, li) {
    const d = el('details', 'pk-more');
    d.append(el('summary', '', 'About this pocket'));
    const l = el('dl', 'sw-details');
    const line = (k, v, mono) => {
      const x = el('div');
      const dd = el('dd', mono ? 'mono small-addr' : '', v);
      if (mono) dd.translate = false;
      x.append(el('dt', '', k), dd);
      l.append(x);
    };
    line('Opened by', p.owner, true);
    line('Contract', p.address, true);
    line('Wallets on the list', String(p.count));
    line('Its owner can take back what is left', p.backFrom > Date.now() ? `From ${day(p.backFrom)}` : 'At any time');
    d.append(l);
    const act = (path, then) => async (b) => {
      b.disabled = true;
      try {
        await api('POST', `/api/pockets/${p.id}/${path}`, {});
        then(b);
      } catch (x) {
        toast(x.message);
        b.disabled = false;
      }
    };
    const row = el('div', 'cta-row');
    row.append(
      btn(
        'Hide this pocket',
        'btn-ghost',
        act('hide', () => li.remove())
      ),
      btn(
        'Report it',
        'btn-ghost',
        act('report', (b) => b.replaceWith(el('span', 'small muted', 'Reported. Thank you.')))
      )
    );
    d.append(
      el(
        'p',
        'small muted',
        'The person who opened this pocket typed their name and their message themselves. Nobody can change your maximum, not even them, and taking money never costs you anything. If someone asks you to pay first, it is a scam.'
      ),
      row
    );
    return d;
  }

  // ---------------------------------------------------------------- the pocket of its owner
  function owning(p, li) {
    const box = el('div', 'pk-owner');
    const taken = p.wallets.reduce((n, w) => n + BigInt(w.taken ?? 0), 0n);
    const most = p.wallets.reduce((n, w) => n + BigInt(w.most), 0n);
    if (p.held !== null) box.append(el('p', '', `${said(taken, p)} taken, out of ${said(most, p)} in all.`));
    const missing = p.held === null ? 0n : most - taken - BigInt(p.held);
    if (missing > 0n)
      box.append(
        el(
          'p',
          'note-box small',
          BigInt(p.held) === 0n && taken === 0n
            ? 'Nothing is in this pocket yet: add money, and the people on the list will have a message.'
            : 'There is not enough for everyone to take their maximum: the first to come are served first.'
        )
      );
    const d = el('details', 'pk-more');
    d.append(el('summary', '', p.wallets.length === 1 ? 'The wallet on the list' : `The ${p.wallets.length} wallets on the list`));
    const ul = el('ul', 'pk-lines');
    for (const w of p.wallets) {
      const row = el('li');
      const t = el('div', 'pk-line');
      if (w.label) t.append(nameEl(w.label, w.typed || !/^(Main|Imported wallet \d+)$/.test(w.label)));
      t.append(el('span', 'mono small muted', short(w.address)));
      row.append(t, el('span', 'small', `${said(w.taken ?? 0, p)} of ${said(w.most, p)}`));
      ul.append(row);
    }
    d.append(ul);
    box.append(d);
    const s = el('details', 'pk-more');
    s.append(el('summary', '', 'The link to send'));
    s.append(
      el(
        'p',
        'small muted',
        'Whoever opens it sees your name and your message, not the list. Only the wallets of the list can take money.'
      ),
      sharing(p)
    );
    box.append(s);
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const form = el('div', 'pk-ask');
    const row = el('div', 'cta-row');
    const early = p.backFrom > Date.now();
    row.append(btn('Add money', 'btn-neutral', () => more()));
    const back = btn(p.sol ? 'Close it, and take back what is left' : 'Take back what is left', 'btn-neutral', () => left());
    if (early || (p.held === '0' && !p.sol) || p.held === null) back.disabled = true;
    row.append(back);
    if (p.explorer) {
      const ex = el('a', 'btn btn-sm btn-ghost', 'See the contract');
      ex.href = `${p.explorer}/${p.sol ? 'account' : 'address'}/${p.address}`;
      ex.target = '_blank';
      ex.rel = 'noopener noreferrer';
      row.append(ex);
    }
    if (p.held === '0')
      row.append(
        btn('Hide', 'btn-ghost', async (b) => {
          b.disabled = true;
          try {
            await api('POST', `/api/pockets/${p.id}/hide`, {});
            li.remove();
          } catch (x) {
            toast(x.message);
            b.disabled = false;
          }
        })
      );
    box.append(row, form);
    if (early) box.append(el('p', 'small muted', `You can take back what is left from ${day(p.backFrom)}.`));
    box.append(err);
    const mine = () => (all.wallets || []).find((w) => same(p.sol ? w.solAddress : w.address, p.owner));
    async function act(make, b, pass, closing = false) {
      err.textContent = '';
      const w = mine();
      if (!w) {
        err.textContent = 'This pocket was opened with a wallet that is not in your account any more.';
        return;
      }
      if (pass.need()) {
        err.textContent = 'Enter your password to sign.';
        return;
      }
      b.disabled = true;
      const t = b.textContent;
      b.textContent = 'Signing on this device…';
      if (p.sol) {
        try {
          const key = await SP.keyOf(pass.i.value, w.solAddress, w.id, all.account);
          const t2 = await SP.signed(key, await make());
          b.textContent = 'On its way…';
          if (!(await SP.sent(t2))) throw new Error('The network refused this transaction.');
          if (closing) {
            li.replaceWith(card({ ...p, closed: true }));
            return;
          }
          await wait(700);
          await redraw(p.id, li);
        } catch (x) {
          err.textContent = x.shortMessage || x.message;
          b.disabled = false;
          b.textContent = t;
        }
        return;
      }
      try {
        const key = await FW.unlock.wallet(pass.i.value, w.address, { id: w.id });
        const pr = FW.provider(p.chainId);
        const tx = await make();
        const gas = await pr.estimateGas({ from: w.address, ...tx }).catch((x) => {
          throw new Error(
            /insufficient|exceeds/i.test(x.message)
              ? 'There is not enough money in your wallet for this.'
              : 'The network refuses this for now. Is there enough money, and a little coin for the network fee?'
          );
        });
        const s2 = await key.connect(pr).sendTransaction({ ...tx, gasLimit: (gas * 13n) / 10n, chainId: p.chainId });
        b.textContent = 'On its way…';
        const r = await pr.waitForTransaction(s2.hash, 1, 120_000);
        if (!r || r.status !== 1) throw new Error('The network refused this transaction.');
        await redraw(p.id, li);
      } catch (x) {
        err.textContent = x.shortMessage || x.message;
        b.disabled = false;
        b.textContent = t;
      }
    }
    function more() {
      if (form.dataset.kind === 'more') {
        form.replaceChildren();
        form.dataset.kind = '';
        return;
      }
      form.dataset.kind = 'more';
      const i = el('input');
      if (missing > 0n) i.value = plain(missing, p.decimals);
      const l = FW.amountBox(i, { label: `How much ${p.symbol} to add`, unit: document.createTextNode(p.symbol), small: true });
      const pass = secret();
      const b = btn('Add it', 'btn-safe', () => {
        if (first()) return;
        const n = readNum(i.value);
        let raw = 0n;
        try {
          raw = n === null ? 0n : parseUnits(n, p.decimals);
        } catch {
          /* too many digits */
        }
        if (raw <= 0n) {
          err.textContent = 'Enter an amount.';
          return;
        }
        act(
          async () => {
            if (all.most !== null) {
              const t = await api('GET', `/api/pockets/terms?chain=${p.chainId}&token=${p.token}`);
              if (Number(plain(raw + BigInt(p.held ?? 0), p.decimals)) * (t.usd || 0) > all.most)
                throw new Error(`During the test, a pocket holds ${usd(all.most)} at most.`);
            }
            if (p.sol) return SP.add(p, raw);
            return p.token === 'native'
              ? { to: p.address, value: raw, data: '0x' }
              : { to: p.token, data: ABI.encodeFunctionData('transfer', [p.address, raw]) };
          },
          b,
          pass
        );
      });
      form.replaceChildren(l, pass.l, b);
      i.focus();
    }
    function left() {
      if (form.dataset.kind === 'rest') {
        form.replaceChildren();
        form.dataset.kind = '';
        return;
      }
      form.dataset.kind = 'rest';
      const pass = secret();
      const b = btn(`Take back ${said(p.held, p)}`, 'btn-danger', () =>
        act(
          () => (p.sol ? SP.close(factoryOf(p), p) : { to: p.address, data: ABI.encodeFunctionData('takeBack', [ethers.MaxUint256]) }),
          b,
          pass,
          p.sol
        )
      );
      form.replaceChildren(
        el(
          'p',
          'small',
          p.sol
            ? 'The pocket closes for good: the people on the list will not be able to take anything any more. The SOL that kept it open comes back too.'
            : 'The people on the list will not be able to take anything any more, unless you add money again.'
        ),
        pass.l,
        b
      );
    }
    return box;
  }

  // ---------------------------------------------------------------- opening one
  const rows = () =>
    [...document.querySelectorAll('#pk-rows li')].map((li) => ({
      li,
      address: li.querySelector('.pr-a').value.trim(),
      amount: li.querySelector('.pr-m').value.trim(),
      label: li.querySelector('.pr-n').value.trim(),
    }));
  const net = () => all.networks.find((n) => n.chainId === Number($('#pk-net').value)) || all.networks[0];
  let bag = new Map();
  /* the other tokens of this wallet, by network: any of them can go in a pocket */ /* our own token comes right after the money of the network, also when this wallet has none of it yet */ const pinned =
    () => {
      const o = net().ours;
      if (!o) return [];
      const m =
        (bag.get(net().chainId) || []).find((x) => same(x.token, o.token)) || (o.none = o.none || { ...o, balance: '0', any: true });
      m.ours = true;
      return [m];
    };
  const extra = () =>
    (bag.get(net().chainId) || []).filter(
      (x) => !net().money.some((m) => same(m.token, x.token)) && !(net().ours && same(net().ours.token, x.token))
    );
  const moneyList = () => [...net().money, ...pinned(), ...extra()];
  const money = () => moneyList().find((m) => m.token === $('#pk-money').value) || net().money[0];
  const own2 = () => !!(price && price.own);
  /* a token that the pocket cannot pay the network with */ let price = null;
  let plan = null;
  let typed = false;
  let value = () => {}; /* writes what the amount is worth again */
  const hint = () => (net() && net().sol ? 'Solana address' : '0x…');
  function row(address = '', amount = '', label = '') {
    const li = el('li');
    const a = el('input', 'pr-a mono');
    a.placeholder = hint();
    a.autocomplete = 'off';
    a.spellcheck = false;
    a.autocapitalize = 'none';
    a.setAttribute('aria-label', 'Address of the wallet');
    a.value = address;
    const m = el('input', 'pr-m');
    m.placeholder = 'Maximum';
    m.inputMode = 'decimal';
    m.autocomplete = 'off';
    m.setAttribute('aria-label', 'The most it can take');
    m.value = amount || $('#pk-same').value;
    const n = el('input', 'pr-n');
    n.placeholder = 'Name';
    n.maxLength = 24;
    n.autocomplete = 'off';
    n.setAttribute('aria-label', 'A name, for you only');
    n.value = label;
    const x = el('button', 'pr-x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Remove this wallet');
    x.addEventListener('click', () => {
      li.remove();
      if (!$('#pk-rows li')) $('#pk-rows').append(row());
      sum();
    });
    const e = el('p', 'form-error pr-e');
    li.append(a, m, n, x, e);
    a.addEventListener('change', () => {
      const k = people().find((y) => same(y.address, a.value.trim()));
      if (k && !n.value) n.value = k.name;
    });
    return li;
  }
  const people = () =>
    net() && net().sol
      ? [
          ...(book.own || []).filter((w) => w.solAddress).map((w) => ({ address: w.solAddress, name: M.nameOf(w), own: true })),
          ...book.contacts.filter((c) => SP.isAddress(c.address)).map((c) => ({ address: c.address, name: c.label })),
        ]
      : [
          ...(book.own || []).filter((w) => w.address).map((w) => ({ address: w.address, name: M.nameOf(w), own: true })),
          ...book.contacts
            .filter((c) => /^0x[0-9a-fA-F]{40}$/.test(c.address))
            .map((c) => ({ address: ethers.getAddress(low(c.address)), name: c.label })),
        ];
  function known() {
    const have = new Set(rows().map((r) => low(r.address)));
    const l = people()
      .filter((p) => !have.has(low(p.address)))
      .slice(0, 12);
    $('#pk-known').hidden = !l.length;
    $('#pk-known-list').replaceChildren(
      ...l.map((p) => {
        const b = btn(p.name, 'btn-ghost', () => {
          put([{ address: p.address, amount: '', label: p.own ? '' : p.name }]);
        });
        if (!p.own || !/^(Main|Imported wallet \d+)$/.test(p.name)) b.translate = false;
        return b;
      })
    );
  }
  function put(list) {
    for (const x of list) {
      const empty = rows().find((r) => !r.address && !r.label);
      const li = row(x.address, x.amount, x.label);
      if (empty) {
        if (!x.amount && empty.amount) li.querySelector('.pr-m').value = empty.amount;
        empty.li.replaceWith(li);
      } else $('#pk-rows').append(li);
    }
    sum();
  }
  const raw = (text, m) => {
    const n = readNum(text);
    if (n === null) return null;
    try {
      const v = parseUnits(n, m.decimals);
      return v > 0n ? v : null;
    } catch {
      return null;
    }
  };
  // what opening one costs: dollars, or less in our own token. The choice of the person stays while the price moves; without one, of several dollars, those that they have
  let wanted2 = null;
  let purse = new Map();
  const fare = () => {
    const p = price && price.price;
    return p ? (p.ticket ? { ...p, ways: [] } : p) : { usd: 0, ways: [] };
  };
  const chosen = () => {
    const l = fare().ways;
    const m = money();
    const can = (w) => {
      const h = purse.get(low(w.token));
      return h !== undefined && h >= BigInt(w.raw) + (same(w.token, m.token) ? raw($('#pk-amount').value, m) || 0n : 0n);
    };
    const plainOnes = l.filter((w) => !w.ours);
    return l.find((w) => w.token === wanted2) || plainOnes.find(can) || l[0] || null;
  };
  const coinName = (w) => (w.ours ? `$${w.symbol}` : w.symbol);
  const amountOf = (w) => `${fmtUnits(BigInt(w.raw), w.decimals, 6)} ${coinName(w)}`;
  function prices() {
    const c = fare();
    $('#pk-cost').hidden = !c.ways.length;
    FW.payElse($('#pk-cost'), {
      what: c.counter,
      title: 'Pay for one pocket',
      ticket: c.ticket,
      fort: (c.ways.find((w) => w.ours) || {}).symbol ? '' : c.symbol ? `$${c.symbol}` : '',
      done: load,
    });
    if (!c.ways.length) return;
    const ul = $('#pk-ways');
    const line = (id, top, text, badge, state) => {
      const l = el('label', `pk-way${state.off ? ' is-off' : ''}`);
      const i = el('input');
      i.type = 'radio';
      i.name = 'pk-way';
      i.value = id;
      i.checked = !!state.on;
      i.disabled = !!state.off;
      i.addEventListener('change', () => {
        wanted2 = id;
        prices();
      });
      const b = el('span', 'pk-way-text');
      const h = el('span', 'pk-way-top');
      const t = el('strong', '', top);
      t.translate = false;
      h.append(t);
      if (badge) h.append(el('span', `stamp ${state.off ? 'stamp-neutral' : 'stamp-safe'}`, badge));
      b.append(h, el('small', '', text));
      l.append(i, b);
      return l;
    };
    const now = chosen();
    const l = c.ways.map((w) =>
      line(
        w.token,
        amountOf(w),
        w.off ? `Worth ${usd(w.usd)} right now, instead of ${usd(c.usd)}` : 'In dollars, on the same network',
        w.off ? `You save ${w.off}%` : '',
        { on: w === now }
      )
    );
    if (c.soon)
      l.push(
        line('soon', '$FORT', `Coming soon: pay in our own token, ${usd(c.half)} instead of ${usd(c.usd)}`, `${c.off}% less`, { off: true })
      );
    if (c.elsewhere)
      l.push(
        line(
          'elsewhere',
          `$${c.symbol}`,
          `Our own token opens a pocket on ${c.elsewhere}, for ${usd(c.half)} instead of ${usd(c.usd)}`,
          `${c.off}% less`,
          { off: true }
        )
      );
    if (c.why)
      l.push(
        line(
          'why',
          `$${c.symbol}`,
          c.why === 'moving'
            ? 'Its price is moving too fast to be fair. Try again in a minute, or pay in dollars.'
            : 'Its price cannot be read right now. Try again in a minute, or pay in dollars.',
          `${c.off}% less`,
          { off: true }
        )
      );
    ul.replaceChildren(...l);
    const have = purse.get(low(now.token));
    const m = money();
    const need = BigInt(now.raw) + (same(now.token, m.token) ? raw($('#pk-amount').value, m) || 0n : 0n);
    const miss = have !== undefined && have < need;
    const say = $('#pk-have');
    say.replaceChildren();
    if (have === undefined) return;
    say.append(`You have ${fmtUnits(have, now.decimals, 6)} ${coinName(now)}.`);
    if (miss) {
      const a = el('a', '', now.ours ? 'Buy some' : 'Get some');
      const n = net().chainId;
      a.href = now.ours ? '/app/token' : `/app/trade?from=${n}&to=${n}${net().sol ? '' : `&fromToken=${P.COIN}`}&toToken=${now.token}`;
      say.append(' ', el('span', '', `You need ${fmtUnits(need, now.decimals, 6)}.`), ' ', a);
    }
  }
  const balance = (chainId, token) =>
    net().sol
      ? SP.tokens(me.solAddress, token)
      : FW.provider(chainId)
          .call({ to: token, data: `0x70a08231${me.address.slice(2).toLowerCase().padStart(64, '0')}` })
          .then((x) => BigInt(x));
  async function wealth() {
    const id = net().chainId;
    const l = fare().ways;
    const got = await Promise.all(l.map((w) => balance(id, w.token).catch(() => null)));
    purse = new Map(l.flatMap((w, i) => (got[i] === null ? [] : [[low(w.token), got[i]]])));
    if (!wanted2) {
      const o = l.find((w) => w.ours);
      if (o && (purse.get(low(o.token)) || 0n) >= BigInt(o.raw)) wanted2 = o.token;
    }
    prices();
  } // the cheaper way first, for someone who can use it
  function sum() {
    // the money needed, said under the field; written in it until someone types something else
    known();
    value();
    const m = money();
    const l = rows().map((r) => raw(r.amount, m));
    const next = price && price.deposit ? price.feeMost : null;
    const beside = next !== null && m.token !== 'native';
    const fee = price && !beside ? BigInt(price.feeMost) : 0n;
    const good = l.filter((x) => x !== null);
    const need = P.need(good, fee);
    if (!typed) $('#pk-amount').value = good.length ? plain(need, m.decimals) : '';
    const v = (x) => (price && price.usd ? ` (${usd(Number(plain(x, m.decimals)) * price.usd)})` : '');
    $('#pk-sum').textContent =
      !good.length || !price /* the network fee is not read yet: it is not zero */
        ? ''
        : own2()
          ? `${fmtUnits(need, m.decimals, 6)} ${m.symbol}${v(need)} so that everyone can take their maximum. With this token, each wallet pays the network fee itself, in ${net().money[0].symbol}.`
          : `${fmtUnits(need, m.decimals, 6)} ${m.symbol}${v(need)} so that everyone can take their maximum. ${fmtUnits(fee * BigInt(good.length), m.decimals, 6)} ${m.symbol} of it is for their network fees: what is not used stays yours.`;
    if (good.length && next !== null) {
      const n = BigInt(good.length);
      const keep = BigInt(price.deposit.base) + BigInt(price.deposit.each) * n;
      const sol = (x) => fmtUnits(x, 9, 5);
      $('#pk-sum').textContent = beside
        ? `${fmtUnits(need, m.decimals, 6)} ${m.symbol}${v(need)} so that everyone can take their maximum. Beside it, ${sol(BigInt(next) * n)} SOL for their network fees and ${sol(keep)} SOL to keep the pocket open: what is not used comes back when you close it.`
        : $('#pk-sum').textContent;
      if (!beside)
        $('#pk-sum').append(' ', el('span', '', `Beside it, ${sol(keep)} SOL keeps the pocket open, and comes back when you close it.`));
    }
    prices();
  }
  async function load() {
    const n = net();
    const m = money();
    $('#pk-amount-label').textContent = `What you put in (${m.symbol})`;
    for (const id of ['#pk-unit', '#pk-unit2']) FW.amountUnit($(id), m.symbol, n.sol ? 501 : n.chainId, m.token);
    price = null;
    sum();
    const no = $('#pk-none');
    no.hidden = !(m.ours && m.balance === '0');
    if (!no.hidden) {
      const a = el('a', '', 'Buy some');
      a.href = '/app/token';
      no.replaceChildren(el('span', '', `You have no $${m.symbol} in this wallet yet.`), ' ', a);
    }
    try {
      const t = await api('GET', `/api/pockets/terms?chain=${n.chainId}&token=${m.token}`);
      if (money() === m) {
        price = t;
        known2(m, t);
        wealth().catch(() => {});
      }
    } catch (x) {
      if (money() === m) $('#pk-error').textContent = x.message;
    }
    sum();
  }
  /** what the network says of this token counts, not what a list says */ function known2(m, t) {
    if (!t.coin) return;
    Object.assign(m, { symbol: t.coin.symbol, decimals: t.coin.decimals, tp: t.coin.tp || 0, known: true });
    const o = [...$('#pk-money').options].find((x) => x.value === m.token);
    if (o && m.balance) o.textContent = label2(m);
    $('#pk-amount-label').textContent = `What you put in (${m.symbol})`;
    for (const id of ['#pk-unit', '#pk-unit2']) FW.amountUnit($(id), m.symbol, net().sol ? 501 : net().chainId, m.token);
  }
  /** a token that no list knows is shown by its address, until the network has said its name */ const label2 = (m) =>
    `${m.known === false ? short(m.token) : m.ours ? `$${m.symbol}` : m.symbol} · ${fmtUnits(BigInt(m.balance), m.decimals, 6)}`;
  function nets() {
    $('#pk-net').replaceChildren(
      ...all.networks.map((n) => {
        const o = el('option', '', n.name);
        o.value = String(n.chainId);
        return o;
      })
    );
    moneys();
  }
  function moneys() {
    for (const r of rows()) r.li.querySelector('.pr-a').placeholder = hint();
    $('#pk-paste').placeholder = net().sol ? 'Solana address  20  Marie' : '0x…  20  Marie';
    fill();
    load().catch(() => {});
  }
  function fill() {
    const was = $('#pk-money').value;
    const line = (m, text) => {
      const o = el('option', '', text);
      o.value = m.token;
      o.translate = false;
      return o;
    };
    const l = [...net().money.map((m) => line(m, m.symbol)), ...pinned().map((m) => line(m, label2(m)))];
    const more = extra();
    if (more.length) {
      const g = el('optgroup');
      g.label = 'Other tokens of this wallet';
      g.append(...more.map((m) => line(m, label2(m))));
      l.push(g);
    }
    $('#pk-money').replaceChildren(...l);
    if (moneyList().some((m) => m.token === was)) $('#pk-money').value = was;
  }
  /** the tokens of this wallet, by network: the ones worth the most first */ function sort(r, whole = true) {
    const was = bag;
    if (whole) bag = new Map();
    for (const c of (r && r.chains) || []) {
      const old = new Map((was.get(c.chainId) || []).map((m) => [m.token, m]));
      const l = c.assets
        .filter((a) => a.token && BigInt(a.balance || 0) > 0n)
        .map((a) => ({
          token: a.token,
          symbol: a.symbol,
          name: a.name,
          decimals: a.decimals,
          balance: a.balance,
          any: true,
          known: a.symbol !== 'Unknown token',
          worth: a.usd ? (Number(a.balance) / 10 ** a.decimals) * a.usd : 0,
        }))
        .map((n) => {
          const o = old.get(n.token);
          if (!o) return n;
          /* the same object when it was already there: what was read about it stays */ o.balance = n.balance;
          o.worth = n.worth;
          return o;
        });
      l.sort((a, b) => b.worth - a.worth);
      bag.set(c.chainId, l);
    }
  }
  async function owned(how = '') {
    const r = await api('GET', `/api/portfolio${how}`).catch(() => null);
    if (!r || !all.networks.length) return;
    const was = $('#pk-money').value;
    sort(r, !/only/.test(how));
    fill();
    if ($('#pk-money').value !== was) load().catch(() => {});
  }
  const step = (name) => {
    for (const s of ['form', 'review', 'work', 'done']) $(`#pk-${s}`).hidden = s !== name;
    $('#pk-new').scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  /** an address that starts and ends like one that this person knows, and is another one: the oldest trick */
  const twin = (a) => window.FW.alike.find(a, [...book.recipients, ...people().map((p) => p.address)]);
  async function examine() {
    // -> everything that will be signed, and what has to be said about it
    {
      const m0 = money();
      const t = await api('GET', `/api/pockets/terms?chain=${net().chainId}&token=${m0.token}`).catch(() => null);
      if (t && money() === m0) {
        price = t;
        known2(m0, t);
        prices();
      }
    } // the price of this very moment
    const n = net();
    const m = money();
    const list = [];
    let bad = null;
    const seen = [];
    for (const r of rows()) {
      const e = r.li.querySelector('.pr-e');
      e.textContent = '';
      if (!r.address && !r.label && (rows().length > 1 || !r.amount)) continue;
      const say =
        (n.sol ? SP.vet(r.address, { known: seen, token: m.token }) : P.vetAddress(ethers, r.address, { known: seen, token: m.token })) ||
        (twin(r.address) ? 'This address looks like one you know, but it is another one. Copy it again from its owner.' : null) ||
        (raw(r.amount, m) === null
          ? unclear(r.amount)
            ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
            : 'Write the most that this wallet can take.'
          : null);
      if (say) {
        e.textContent = say;
        bad = bad || r.li;
        continue;
      }
      seen.push(r.address);
      list.push({ address: n.sol ? r.address : ethers.getAddress(low(r.address)), most: raw(r.amount, m), label: r.label });
    }
    if (bad) {
      bad.scrollIntoView({ block: 'center', behavior: 'smooth' });
      throw new Error('One of the wallets has a problem: look at the list.');
    }
    if (!list.length) throw new Error('Add at least one wallet.');
    const top = n.most || P.LIST;
    if (list.length > top) throw new Error(`At most ${top} wallets in a pocket.`);
    if (!price) {
      await load();
      if (!price) throw new Error('The network did not answer. Try again in a moment.');
    }
    const amount = raw($('#pk-amount').value, m);
    if (amount === null)
      throw new Error(
        unclear($('#pk-amount').value)
          ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
          : 'Write how much money you put in.'
      );
    const worth = Number(plain(amount, m.decimals)) * (price.usd || 0);
    if (all.most !== null && worth > all.most) throw new Error(`During the test, a pocket holds ${usd(all.most)} at most.`);
    const name = $('#pk-name').value.trim();
    if (name.length < 2) throw new Error('Write your name, so that people know who opened this pocket.');
    const days = Number($('#pk-back').value);
    const backFrom = days ? Math.floor(Date.now() / 1000) + days * 86400 : 0;
    const feeMost = BigInt(price.feeMost);
    const coin = m.token === 'native';
    if (n.sol) {
      const way = chosen();
      const to = fare().to;
      const x = await SP.examine({
        program: n.factory,
        me: me.solAddress,
        m,
        list,
        amount,
        backFrom,
        feeMost,
        way,
        to,
        deposit: price.deposit,
      });
      return {
        n,
        m,
        list,
        amount,
        name,
        note: $('#pk-text').value.trim(),
        backFrom,
        feeMost,
        permits: [],
        way,
        to,
        need: P.need(
          list.map((y) => y.most),
          coin ? feeMost : 0n
        ),
        ...x,
      };
    }
    const pr = FW.provider(n.chainId);
    const args = [
      coin ? P.COIN : m.token,
      backFrom,
      feeMost,
      list.map((x) => x.address),
      list.map((x) => x.most),
      ethers.hexlify(ethers.randomBytes(32)),
    ];
    const way = chosen();
    const to = fare().to;
    const inside = coin ? 0n : amount;
    const trial = { to: n.factory, data: ABI.encodeFunctionData('open', args), value: coin ? amount : 0n };
    const [have, coins, fees, codes] = await Promise.all([
      coin
        ? pr.getBalance(me.address)
        : pr.call({ to: m.token, data: `0x70a08231${me.address.slice(2).toLowerCase().padStart(64, '0')}` }).then((x) => BigInt(x)),
      pr.getBalance(me.address),
      pr.getFeeData(),
      Promise.all(list.map((x) => pr.getCode(x.address).catch(() => '0x'))),
    ]);
    const both = way && same(way.token, m.token);
    const all2 = amount + (both ? BigInt(way.raw) : 0n);
    if (have < all2)
      throw new Error(
        both && have >= amount
          ? `You have ${fmtUnits(have, m.decimals, 6)} ${m.symbol} on ${n.name}: not enough for this pocket and its price, ${fmtUnits(all2, m.decimals, 6)} ${m.symbol} in all.`
          : `You have ${fmtUnits(have, m.decimals, 6)} ${m.symbol} on ${n.name}: not enough for this pocket.`
      );
    if (way && !both) {
      const h = await balance(n.chainId, way.token);
      purse.set(low(way.token), h);
      prices();
      if (h < BigInt(way.raw))
        throw new Error(`You have ${fmtUnits(h, way.decimals, 6)} ${coinName(way)} on ${n.name}. Opening a pocket costs ${amountOf(way)}.`);
    }
    let pocket;
    let gas;
    try {
      [pocket, gas] = await Promise.all([
        pr.call({ from: me.address, ...trial }).then((x) => ABI.decodeFunctionResult('open', x)[0]),
        pr.estimateGas({ from: me.address, ...trial }),
      ]);
    } catch (x) {
      throw new Error(
        /insufficient|funds/i.test(x.message)
          ? `You need a little ${n.money[0].symbol} on ${n.name} for the network fee.`
          : 'The network refuses this pocket. Check the list, then try again.'
      );
    }
    // what the contract has to move, and nothing more: the price, and the dollars that go in. Each of the two is tried on its own, as the approval is not there yet
    const moves = [...(inside ? [[m.token, pocket, inside]] : []), ...(way ? [[way.token, to, BigInt(way.raw)]] : [])];
    const allow = new Map();
    for (const [t, , v] of moves) allow.set(low(t), (allow.get(low(t)) || 0n) + v);
    let more = 0n;
    try {
      for (const g of await Promise.all(
        moves.map(([t, a, v]) => pr.estimateGas({ from: me.address, to: t, data: ABI.encodeFunctionData('transfer', [a, v]) }))
      ))
        more += g;
    } catch {
      throw new Error('The network refuses this payment. Is there enough money in your wallet?');
    }
    const allowed = new Map(
      await Promise.all(
        [...allow.keys()].map(async (t) => [
          t,
          BigInt(await pr.call({ to: t, data: ABI.encodeFunctionData('allowance', [me.address, n.factory]) })),
        ])
      )
    );
    const permits = [...allow]
      .filter(([t, v]) => allowed.get(t) < v)
      .map(([t, v]) => ({ token: t, raw: v, tx: { to: t, data: ABI.encodeFunctionData('approve', [n.factory, v]), value: 0n } }));
    const paid = way || inside;
    const tx = paid
      ? {
          to: n.factory,
          data: ABI.encodeFunctionData('openPaid', [...args, inside, way ? [way.token, BigInt(way.raw), to] : [P.COIN, 0n, P.COIN]]),
          value: trial.value,
        }
      : trial;
    gas = ((gas + more + 40_000n) * 13n) / 10n;
    const gas2 = 80_000n * BigInt(permits.length);
    const each = fees.maxFeePerGas ?? fees.gasPrice;
    const cost = (gas + gas2) * each;
    if (coins < cost + (coin ? amount : 0n)) throw new Error(`You need a little ${n.money[0].symbol} on ${n.name} for the network fee.`);
    const need = P.need(
      list.map((x) => x.most),
      feeMost
    );
    const real = (gas + gas2) * (fees.gasPrice ?? each);
    return {
      n,
      m,
      list,
      amount,
      name,
      note: $('#pk-text').value.trim(),
      backFrom,
      feeMost,
      tx,
      permits,
      way,
      to,
      gas,
      gas2,
      fees,
      pocket,
      need,
      cost: real,
      contracts: list.filter((x, i) => codes[i] !== '0x' && !/^0xef0100[0-9a-f]{40}$/i.test(codes[i])),
    };
  }
  function show() {
    const { n, m, list, amount, feeMost, need, cost, backFrom, contracts, way, to, permits } = plan;
    const s = (x) => `${fmtUnits(x, m.decimals, 6)} ${m.symbol}`;
    const coinUsd = m.token === 'native' ? price.usd : null;
    $('#pr-put').textContent = `${s(amount)}${price.usd ? ` (${usd(Number(plain(amount, m.decimals)) * price.usd)})` : ''}`;
    $('#pr-net').textContent = n.name;
    $('#pr-cost-row').hidden = !way;
    if (way) {
      $('#pr-cost').textContent = way.off ? `${amountOf(way)} (${usd(way.usd)}): you save ${way.off}%` : amountOf(way);
      $('#pr-to').textContent = to;
    }
    $('#pr-fees').textContent = n.sol
      ? `${fmtUnits(plan.aside, 9, 6)} SOL at most, in all`
      : own2()
        ? 'Nothing: each wallet pays the network itself'
        : `${s(feeMost * BigInt(list.length))} at most, in all`;
    $('#pr-back').textContent = backFrom ? `From ${day(backFrom * 1000)}` : 'At any time';
    const small = n.sol ? 9 : 18;
    $('#pr-fee').textContent =
      `${fmtUnits(cost, small, 8)} ${n.money[0].symbol}${coinUsd ? ` (${usd(Number(plain(cost, small)) * coinUsd)})` : ''}`;
    $('#pr-wallets').replaceChildren(
      ...list.map((x) => {
        const li = el('li');
        const k = people().find((y) => same(y.address, x.address));
        const t = el('span');
        const name = x.label || (k && k.name);
        if (name) t.append(nameEl(name, !(k && k.own && !x.label && /^(Main|Imported wallet \d+)$/.test(name)), 'span'), ' ');
        const a = el('span', 'mono small', x.address);
        a.translate = false;
        t.append(a);
        li.append(t, el('strong', '', s(x.most)));
        return li;
      })
    );
    $('#pr-checks').replaceChildren(
      check('ok', 'Trial run passed', 'The network ran this and it succeeds right now.'),
      ...(way
        ? [
            check(
              'info',
              'The price is paid once, and not given back',
              'It leaves with the opening itself: if the network refuses the pocket, nothing is paid.'
            ),
          ]
        : []),
      ...(permits.length
        ? [
            check(
              'info',
              'You allow exact amounts',
              `The contract that opens pockets may move ${permits
                .map((x) => {
                  const k = same(x.token, m.token) ? m : way;
                  return `${fmtUnits(x.raw, k.decimals, 6)} ${k === m ? m.symbol : coinName(way)}`;
                })
                .join(' + ')} for you, once, and only when you open this one.`
            ),
          ]
        : []),
      ...(n.sol
        ? [
            check(
              'info',
              'A deposit that comes back',
              `${fmtUnits(plan.deposit, 9, 6)} SOL keeps the pocket open on Solana. You get it back when you close it.`
            ),
          ]
        : []),
      ...(own2()
        ? [
            check(
              'info',
              'Each wallet pays the network itself',
              `With this token, the pocket cannot pay the network for them: the people on the list need a little ${n.money[0].symbol} in their wallet to take their share.`
            ),
          ]
        : []),
      check('info', 'Fixed for good', 'Nobody can change the list or the maximums afterwards, not even you.'),
      check(
        'info',
        'Public, as always on a blockchain',
        'Anyone can read which wallets are on the list, and what they took. The names you typed are not written there.'
      ),
      ...(amount < need
        ? [
            check(
              'warn',
              'Not enough for everyone',
              `To let everyone take their maximum, put in ${s(need)}. With less, the first to come are served first.`
            ),
          ]
        : []),
      ...(price.coin && price.coin.fake
        ? [
            check(
              'warn',
              'This token has the name of a famous one, and is not that one',
              'Look at its address before you put it in a pocket.'
            ),
          ]
        : price.coin && !price.usd
          ? [check('warn', 'This token has no price that we know', 'We cannot say what this pocket is worth.')]
          : []),
      ...(plan.unseen || [])
        .filter((x) => !people().some((k) => same(k.address, x)))
        .map((x) =>
          check(
            'warn',
            `New on Solana: ${short(x)}`,
            'Nothing has ever arrived at this address. It is normal for a new wallet. On Solana a typing mistake cannot be seen: compare it letter by letter with the one its owner sent you.'
          )
        ),
      ...contracts.map((x) =>
        check(
          'warn',
          `A contract is on the list: ${short(x.address)}`,
          'Only its own code could take the money. If it belongs to an exchange, nobody will.'
        )
      ),
      check(
        'warn',
        'Test version: the risk is yours',
        'This contract is new. It was tested, and reviewed by an AI, not by an independent company. Put in only what you can afford to lose.'
      )
    );
    $('#password').value = '';
    $('#pk-sign-error').textContent = '';
    FW.unlock.hint($('#password'));
    step('review');
  }
  $('#pk-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pk-error');
    err.textContent = '';
    const b = $('#pk-check');
    b.disabled = true;
    b.textContent = 'Checking…';
    try {
      plan = await examine();
      show();
    } catch (x) {
      err.textContent = x.shortMessage || x.message;
    }
    b.disabled = false;
    b.textContent = 'Check before opening';
  });
  $('#pk-edit').addEventListener('click', () => step('form'));
  $('#pk-sign').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pk-sign-error');
    err.textContent = '';
    const pw = $('#password').value;
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      return;
    }
    const go = $('#pk-go');
    go.disabled = true;
    const { n, m, tx, permits, way, fees } = plan;
    let id = null;
    let opened = false;
    const line = (text) => {
      const li = check('info', text);
      $('#pk-steps').append(li);
      const i = li.querySelector('.ck-icon');
      i.textContent = '…';
      return (ok = true, detail = '') => {
        li.className = ok ? 'ck-ok' : 'ck-block';
        i.textContent = ok ? '✓' : '×';
        if (detail) li.querySelector('div').append(el('p', 'small', detail));
      };
    };
    try {
      const labels = Object.fromEntries(plan.list.filter((x) => x.label).map((x) => [low(x.address), x.label]));
      const words = {
        chainId: n.chainId,
        name: plan.name,
        note: plan.note,
        labels,
        pay: way ? { token: way.token, raw: way.raw } : fare().ticket ? { ticket: true } : null,
      };
      if (n.sol) {
        // one transaction: the price, the pocket, and the money in it
        const own = all.wallets.find((w) => w.solAddress === me.solAddress);
        const key = await SP.keyOf(pw, me.solAddress, own ? own.id : 'main', all.account);
        $('#password').value = '';
        $('#pk-steps').replaceChildren();
        await api('POST', '/api/pockets', { ...words, dry: true });
        const one = await SP.signed(key, plan.ixs);
        ({ id } = await api('POST', '/api/pockets', { ...words, hash: one.hash }));
        step('work');
        const d1 = line(
          way ? `Paying ${amountOf(way)} and opening the pocket, with the money in it` : 'Opening the pocket, with the money in it'
        );
        opened = true;
        if (!(await SP.sent(one))) {
          d1(false, 'The network refused it. Nothing was paid, and nothing was put in it.');
          throw new Error('The network refused this pocket.');
        }
        d1();
        await done(id);
        return;
      }
      const key = await FW.unlock.wallet(pw, me.address);
      $('#password').value = '';
      const pr = FW.provider(n.chainId);
      $('#pk-steps').replaceChildren();
      const f = fees.maxFeePerGas
        ? { type: 2, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas }
        : { type: 0, gasPrice: fees.gasPrice };
      const nonce = await pr.getTransactionCount(me.address, 'pending');
      const sign = async (t, k, g) => {
        const s = await key.signTransaction({ ...t, chainId: n.chainId, nonce: nonce + k, gasLimit: g, ...f });
        return { raw: s, hash: ethers.Transaction.from(s).hash };
      };
      const sent = async (t) => {
        await FW.broadcast(n.chainId, 'eth_sendRawTransaction', [t.raw], t.hash);
        const r = await pr.waitForTransaction(t.hash, 1, 180_000).catch(() => null);
        if (!r) throw new Error('The network has not answered yet. Reload the page before you try again.');
        return r.status === 1;
      };
      await api('POST', '/api/pockets', { ...words, dry: true }); // the names, and the price of this instant, before anything is signed
      if (permits.length) step('work');
      for (const [k, x] of permits.entries()) {
        const w = same(x.token, m.token) ? m : way;
        const d = line(`Allowing exactly ${fmtUnits(x.raw, w.decimals, 6)} ${w === m ? m.symbol : coinName(way)}`);
        opened = true;
        if (!(await sent(await sign(x.tx, k, 80_000n)))) {
          d(false, 'The network refused it. Nothing was paid.');
          throw new Error('The network refused this approval.');
        }
        d();
      }
      let gas;
      try {
        gas = ((await pr.estimateGas({ from: me.address, ...tx })) * 13n) / 10n;
      } catch {
        throw new Error('The network refuses this pocket now. Nothing was paid: check it again.');
      }
      const one = await sign(tx, permits.length, gas);
      ({ id } = await api('POST', '/api/pockets', { ...words, hash: one.hash })); // before it leaves: its words are never lost
      step('work');
      const d1 = line(
        way ? `Paying ${amountOf(way)} and opening the pocket, with the money in it` : 'Opening the pocket, with the money in it'
      );
      opened = true;
      if (!(await sent(one))) {
        d1(false, 'The network refused it. Nothing was paid, and nothing was put in it.');
        throw new Error('The network refused this pocket.');
      }
      d1();
      await done(id);
    } catch (x) {
      if (opened) {
        $('#pk-steps').append(check('block', x.shortMessage || x.message));
        await lists().catch(() => {});
        $('#pk-steps').append(btn('Back', 'btn-neutral', () => step('form')));
      } else {
        step('review');
        err.textContent = x.shortMessage || x.message;
      }
    } finally {
      go.disabled = false;
    }
  });
  /** it is on the network: its link, and the page again */
  async function done(id) {
    try {
      localStorage.setItem('fw-ask-name', plan.name);
    } catch {
      /* private mode */
    }
    let p = null;
    for (let k = 0; k < 20; k += 1) {
      p = await api('GET', `/api/pockets/${id}?fresh=1`).catch(() => null);
      if (p && p.state === 'open') break;
      await wait(1000);
    }
    if (p) $('#pk-link').replaceChildren(sharing(p));
    await lists();
    step('done');
    plan = null;
  }
  $('#pk-again').addEventListener('click', () => {
    $('#pk-rows').replaceChildren(row());
    $('#pk-same').value = '';
    $('#pk-text').value = '';
    typed = false;
    sum();
    step('form');
  });
  $('#pk-add').addEventListener('click', () => {
    const li = row();
    $('#pk-rows').append(li);
    li.querySelector('.pr-a').focus();
    sum();
  });
  $('#pk-paste-open').addEventListener('click', () => {
    const b = $('#pk-paste-box');
    b.hidden = !b.hidden;
    if (!b.hidden) $('#pk-paste').focus();
  });
  $('#pk-paste-go').addEventListener('click', () => {
    const l = P.readList($('#pk-paste').value);
    if (!l.length) return;
    put(l);
    $('#pk-paste').value = '';
    $('#pk-paste-box').hidden = true;
  });
  $('#pk-rows').addEventListener('input', sum);
  $('#pk-same').addEventListener('input', () => {
    for (const r of rows()) r.li.querySelector('.pr-m').value = $('#pk-same').value;
    sum();
  });
  $('#pk-amount').addEventListener('input', () => {
    typed = $('#pk-amount').value.trim() !== '';
    prices();
  });
  $('#pk-net').addEventListener('change', () => {
    moneys();
    owned(`?only=${net().chainId}&fresh=1`).catch(() => {});
  });
  $('#pk-money').addEventListener('change', () => {
    typed = false;
    load().catch(() => {});
  });

  // ---------------------------------------------------------------- the page
  async function lists() {
    const r = await api('GET', '/api/pockets');
    all = r;
    loaded = Date.now();
    all.wallets = (await M.list).wallets;
    $('#pk-wait').hidden = true;
    $('#pk-you').replaceChildren(...r.forMe.map(card));
    $('#pk-for').hidden = !r.forMe.length;
    $('#pk-mine').replaceChildren(...r.mine.map(card));
    $('#pk-own').hidden = !r.mine.length;
    $('#pk-none').hidden = !!r.forMe.length;
    terms();
    return r;
  }
  (async () => {
    const [m, b, r] = await Promise.all([api('GET', '/api/me'), api('GET', '/api/address-book').catch(() => book), lists()]);
    me = m;
    book = b;
    if (r.networks.length) {
      $('#pk-test').hidden = r.most === null;
      $('#pk-test').textContent = r.most === null ? '' : `During the test, a pocket holds ${usd(r.most)} at most.`;
      try {
        $('#pk-name').value = localStorage.getItem('fw-ask-name') || '';
      } catch {
        /* private mode */
      }
      $('#pk-rows').replaceChildren(row());
      nets();
      owned('?quick=1')
        .then(() => owned())
        .then(() => owned(`?only=${net().chainId}&fresh=1`))
        .catch(() => {});
      value = FW.amounts('#pk-amount', {
        worth: (t) => {
          const m2 = money();
          const v = raw(t, m2.decimals);
          return v && price && price.usd ? usd(Number(plain(v, m2.decimals)) * price.usd) : '';
        },
      });
    }
    $('#pk-root').dataset.ready = '1';
    if (wanted) {
      const li = document.querySelector(`.pk[data-id="${CSS.escape(wanted)}"]`);
      if (li) {
        if (!unsigned()) li.scrollIntoView({ block: 'center' });
      } else {
        $('#pk-missing').hidden = false;
        $('#pk-none').hidden = false;
      }
    }
  })().catch((x) => {
    $('#pk-wait').hidden = false;
    $('#pk-wait').textContent = x.message || 'Could not load the pockets. Reload the page.';
  });
})();
