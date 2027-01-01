'use strict';
// Send by tweet: link an X account, confirm what a tweet prepared, claim what someone sent, and choose whether clear tweets pay by themselves.
// Every transaction is signed here, with the user's own key. The server prepares and checks; it cannot sign for anyone.
(function () {
  const FW = window.FW;
  const { $, api, fmtUnits, parseUnits, toNum, usd } = FW;
  const { ethers } = window;
  const S = window.FWSol;
  const B = window.FWBtc;
  const Z = ethers.ZeroAddress;
  const root = $('#x-root');
  const OUR = root.dataset.handle;
  const HOUR = 3600_000;
  const DAY = 24 * HOUR;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const plain = (t) => fmtUnits(t.raw, t.decimals, t.decimals).replace(/,/g, '');
  let stocks = { chainId: 0, list: [] };
  const stockOf = (address) => stocks.list.find((s) => s.address.toLowerCase() === String(address).toLowerCase()) || null;
  let me;
  let nets = [];
  let st = null;
  let autos = null;
  let autoCount = -1;
  let leftOver = false;
  /* limits that stay on the blockchain after unlinking: looked for once */ let busy = false;
  let away = false;
  const ways = new Map();
  const prices = new Map();
  const net = (id) => nets.find((c) => c.id === Number(id)) || { id, name: 'this network', symbol: '' };
  const isBtc = (id) => net(id).key === 'bitcoin';
  const ok = (t) => {
    $('#x-say').textContent = t;
  };
  const oops = (t) => {
    $('#x-error').textContent = t || '';
  };
  const link = (href, text, cls = 'small') => {
    const a = el('a', cls, text);
    a.href = href;
    if (/^https/.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    return a;
  };
  const price = (id, sym) => (/^(USDC|USDT|USDG)$/.test(sym) ? 1 : prices.get(`${id}|${sym}`) || null);

  // the rules in the contracts and how they are signed (xpay-rules.js), and the choice of allowing everything at once (xpay-all.js)
  const contract = (id) => (st.nets.find((n) => n.id === id) || {}).contract;
  const rules = window.FWRules(
    () => me,
    contract,
    (id) => (((autos || {}).at || {})[id] || {}).own || null,
    net
  );
  const { X, E20, SX, SOL, POCKET, isCoin, mintOf, solRpc, solKey, solSend, solLeave } = rules;
  const every = window.FWAll(
    {
      net,
      st: () => st,
      autos: () => autos,
      reload: async () => {
        busy = false;
        await loadAutos();
        await refresh();
      },
      signBox,
      ok,
      oops,
      el,
      link,
    },
    rules
  );

  const drops = window.FWDrops({
    net,
    el,
    link,
    when,
    ok,
    oops,
    signBox: (...a) => signBox(...a),
    sendEvm: (...a) => sendEvm(...a),
    allow: (...a) => allow(...a),
    contract,
    me: () => me,
    st: () => st,
    reload: () => refresh(),
    free: () => {
      busy = false;
    },
  }); // the envelopes (xpay-drops.js)

  // ---- signing ----
  /** a password field (or the 5-minute unlock) and one button */
  function signBox(label, run, { danger, extra, id } = {}) {
    const f = el('form', 'x-sign');
    f.noValidate = true;
    const l = el('label', 'field');
    const s = el('span', '', 'Password (to sign)');
    const i = el('input');
    i.type = 'password';
    i.autocomplete = 'current-password';
    if (id) i.id = id;
    l.append(s, i);
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const row = el('div', 'cta-row');
    const b = el('button', `btn ${danger ? 'btn-danger' : 'btn-safe'}`, label);
    b.type = 'submit';
    row.append(b, ...(extra || []));
    f.append(l, err, row);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.replaceChildren();
      if (busy) return;
      if (!i.value && !FW.unlock.left()) {
        err.textContent = 'Enter your password to sign.';
        return;
      }
      busy = true;
      f.classList.add('busy');
      FW.setBusy(f, true);
      const text = b.textContent;
      b.textContent = 'One moment…';
      try {
        const w = await FW.unlock.wallet(i.value, me.address);
        i.value = '';
        await run(w, (t) => {
          b.textContent = t;
        });
      } catch (x) {
        explain(err, x);
      } finally {
        busy = false;
        f.classList.remove('busy');
        if (f.isConnected) {
          FW.setBusy(f, false);
          b.textContent = text;
        }
      }
    });
    setTimeout(() => FW.unlock.hint(i), 0);
    return f;
  }
  function explain(box, x) {
    const name =
      x.no ||
      (/error=|revert/i.test(x.message || '') && x.data
        ? (() => {
            try {
              return X.parseError(x.data).name;
            } catch {
              return null;
            }
          })()
        : null);
    const c = x.chain;
    const t = x.gas
      ? `You need a little ${net(c).symbol} on ${net(c).name} to pay the network fee.`
      : name === 'Closed'
        ? 'Payments by tweet are paused right now. Try again later.'
        : name === 'TooEarly'
          ? 'It is too early to take this money back.'
          : name === 'NotWaiting'
            ? 'This money has already left. Reload the page.'
            : name === 'OverLimit'
              ? 'Four coins at most can pay by themselves on Solana. Remove one first.'
              : x.shortMessage || x.message;
    box.replaceChildren(document.createTextNode(t));
    if (x.gas) box.append(document.createTextNode(' '), link(`/app/gas?to=${c}`, 'Get gas'));
  }
  /** signs and sends one transaction, and waits for it. `ref`: it is the payment of this tweet, checked by the server before it leaves. */
  async function sendEvm(w, id, tx, { ref, say, text } = {}) {
    const p = FW.provider(id);
    const signer = w.connect(p);
    if (say && text) say(text);
    let t;
    try {
      t = await signer.populateTransaction({ ...tx, chainId: id });
    } catch (e) {
      const m = `${e.code || ''} ${e.message || ''}`;
      if (/insufficient funds|INSUFFICIENT_FUNDS/i.test(m)) throw Object.assign(new Error('gas'), { gas: true, chain: id });
      throw e;
    }
    t.gasLimit = (BigInt(t.gasLimit) * 12n) / 10n;
    const have = await p.getBalance(me.address).catch(() => null);
    if (have !== null && have < BigInt(t.value || 0) + t.gasLimit * BigInt(t.maxFeePerGas || t.gasPrice || 0))
      throw Object.assign(new Error('gas'), { gas: true, chain: id });
    const raw = await signer.signTransaction(t);
    const { hash } = ethers.Transaction.from(raw);
    await FW.broadcast(id, 'eth_sendRawTransaction', [raw], hash, ref ? { xpay: ref } : undefined);
    return {
      hash,
      wait: async () => {
        const r = await p.waitForTransaction(hash);
        if (!r || r.status !== 1) throw new Error('The network refused this transaction. Your money did not move, except the network fee.');
        return r;
      },
    };
  }
  /** the exact permission, never more, and only when it is missing */
  async function allow(w, id, token, spender, amount, say, exact = false) {
    const p = FW.provider(id);
    const has = BigInt(await p.call({ to: token, data: E20.encodeFunctionData('allowance', [me.address, spender]) }));
    if (exact ? has === amount : has >= amount) return;
    await (
      await sendEvm(
        w,
        id,
        { to: token, data: E20.encodeFunctionData('approve', [spender, amount]) },
        { say, text: 'Step 1 of 2: permission…' }
      )
    ).wait();
  }
  /** the account of this wallet that holds the most of a token */
  const solTokens = async (mint) =>
    ((await solRpc('getTokenAccountsByOwner', [me.solAddress, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }])).value || [])
      .map((x) => ({ address: x.pubkey, program: x.account.owner, amount: BigInt(x.account.data.parsed.info.tokenAmount.amount) }))
      .sort((a, b) => (b.amount > a.amount ? 1 : -1));
  async function sendSol(w, way, ref) {
    if (way.kind === 'deposit') {
      let source;
      if (way.token !== 'native') {
        const [a] = await solTokens(way.token);
        if (!a || a.amount < BigInt(way.raw)) throw new Error(`Not enough ${way.symbol} on Solana.`);
        source = a.address;
      }
      return void (await solSend(
        w,
        (k) => [
          SX.xpay.deposit(way.contract, {
            sender: k.address,
            xId: way.xId,
            amount: way.raw,
            post: way.post,
            mint: mintOf(way.token),
            source,
          }),
        ],
        ref
      ));
    }
    const k = solKey(w);
    const amount = BigInt(way.raw);
    const bh = async () => (await solRpc('getLatestBlockhash', [{ commitment: 'confirmed' }])).value.blockhash;
    let msg;
    let sign;
    if (way.token === 'native') {
      const t = { from: k.address, to: way.to, lamports: amount };
      const h = await bh();
      msg = S.transferMessage({ ...t, blockhash: h });
      sign = () => S.signTransfer(k.secret, { ...t, blockhash: h });
    } else {
      const [src] = await solTokens(way.token);
      if (!src || src.amount < amount) throw new Error(`Not enough ${way.symbol} on Solana.`);
      const t = { from: k.address, to: way.to, mint: way.token, program: src.program, source: src.address, decimals: way.decimals, amount };
      const h = await bh();
      msg = S.tokenMessage({ ...t, blockhash: h });
      sign = () => S.signToken(k.secret, { ...t, blockhash: h });
    }
    const dry = new Uint8Array(1 + 64 + msg.length);
    dry[0] = 1;
    dry.set(msg, 65);
    const r = await solRpc('simulateTransaction', [
      btoa(String.fromCharCode(...dry)),
      { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' },
    ]);
    if (!r.value || r.value.err)
      throw new Error('Solana says this transfer would fail: not enough SOL, or too small an amount for a new address.');
    const s = sign();
    await FW.broadcast('solana', 'sendTransaction', [s.base64, { encoding: 'base64', preflightCommitment: 'confirmed' }], s.signature, {
      xpay: ref,
    });
  }
  async function sendBtc(w, way, ref) {
    const k = B.fromSeed(ethers.getBytes(w.mnemonic.computeSeed()));
    if (k.address !== me.btcAddress) throw new Error('This password opened a different wallet. Nothing was sent.');
    const [{ utxos }, fees] = await Promise.all([api('GET', '/api/btc/utxos'), api('GET', '/api/btc/fees')]);
    const s = B.sign(
      k.secret,
      B.plan({ utxos, to: way.to, amount: BigInt(way.raw), feeRate: Math.max(1, Number(fees.normal) || 1), change: k.address })
    );
    for (let n = 0; ; n += 1) {
      try {
        await api('POST', '/api/btc/broadcast', { hex: s.hex, xpay: ref });
        return;
      } catch (x) {
        if (/already|known/i.test(x.message) && n) return;
        if (!x.offline && !(x.status >= 500)) throw x;
        if (n === 4) throw Object.assign(new Error(FW.UNSURE), { unsure: true });
        await new Promise((y) => {
          setTimeout(y, 2000 * (n + 1));
        });
      }
    }
  }

  // ---- what a tweet prepared ----
  const WHY = {
    twin: 'This name looks like someone else you know, so we ask you first.',
    words: 'Some words of your tweet may change its meaning, so we ask you first.',
    late: 'Your tweet was read late, so we ask you first.',
    moved: 'This X account was linked to another wallet two days ago or less, so we ask you first.',
    many: 'You reached 30 payments without confirmation today, so we ask you first.',
    place: 'You have not allowed payments without confirmation for this coin or this network.',
    door: 'Your free payments by tweet are used, so we ask you first.',
    thread: 'Our name was already in that conversation, so we were not sure this was an order.',
    silent: 'The network did not answer in time, so we ask you first.',
    paused: 'Payments without confirmation are paused.',
    stopped: 'Payments without confirmation are paused.',
    cap: 'This amount is not possible without a confirmation.',
    limit: 'This is over your limits.',
    balance: 'There was not enough money for this payment.',
    busy: 'Many payments leave right now, so we ask you first.',
    fee: 'We could not pay the network fee this time, so we ask you first.',
    pocket: 'There was not enough SOL in your pocket for this tweet, or to open an account for this person.',
    failed: 'The first try did not go through. Your money did not move.',
    lost: 'The transaction never arrived on the network. Your money did not move.',
  };
  const PROBLEM = {
    balance: (w) => `Not enough ${w.symbol} on ${net(w.chainId).name}: you have ${fmtUnits(w.have, w.decimals, 6)}.`,
    most: (w) => `At most ${fmtUnits(w.cap.each, w.decimals, 6)} ${w.symbol} for someone who has no wallet yet.`,
    least: (w) => `At least ${fmtUnits(w.cap.least, w.decimals, 6)} ${w.symbol} for someone who has no wallet yet.`,
    paused: (w) => `Payments to people without a wallet are paused on ${net(w.chainId).name}.`,
  };
  const unit = (p) => (p.unit === 'USD' ? (p.amount === '1' ? 'dollar' : 'dollars') : p.unit === 'SATS' ? 'sats' : p.unit);
  const sum = (p) => (p.sent ? `${p.sent} ${p.symbol}` : `${p.amount} ${unit(p)}`);
  const drawn = new Map();
  async function drawAsk() {
    const list = st.pays.filter((p) => p.dir === 'out' && p.state === 'ask');
    $('#x-ask').hidden = !list.length;
    const box = $('#x-ask-list');
    const keep = new Set(list.map((p) => p.ref));
    for (const [k, e] of drawn)
      if (!keep.has(k) && !e.classList.contains('done')) {
        e.remove();
        drawn.delete(k);
      }
    if (!list.length && [...box.children].some((c) => c.classList.contains('done'))) {
      $('#x-ask').hidden = false;
      $('#x-ask-title').textContent = 'Sent';
    } else $('#x-ask-title').textContent = 'To confirm';
    for (const p of list)
      if (!drawn.has(p.ref)) {
        const c = el('article', 'card x-pay');
        c.dataset.ref = p.ref;
        drawn.set(p.ref, c);
        box.append(c);
        card(c, p).catch((e) => {
          c.replaceChildren(el('p', 'form-error', e.message));
        });
      }
  }
  // a name that looks like somebody else's, and a first payment: said before the button (lib/xpay/twins.js)
  const month = (t) => new Date(t).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const TWIN = {
    paid: (a, t) =>
      `Careful: @${a} is not @${t.handle}, whom you paid on ${when(t.at)}. The two names look the same, but they are two different X accounts.`,
    got: (a, t) =>
      `Careful: @${a} is not @${t.handle}, who paid you on ${when(t.at)}. The two names look the same, but they are two different X accounts.`,
    me: (a, t) => `Careful: @${a} is not your own X account, @${t.handle}. The two names look the same.`,
    us: (a, t) => `Careful: @${a} is not our account, @${t.handle}. The two names look the same.`,
  };
  function face(p, w) {
    if (w.twin) return el('p', 'note-box small x-warn x-twin', TWIN[w.twin.how](p.handle, w.twin));
    if (!w.first) return null;
    const young = w.since && Date.now() - w.since < 30 * DAY;
    const b = el('div', `note-box small x-new${young ? ' x-warn' : ''}`);
    b.append(el('strong', '', 'First payment to this person.'));
    const l = el('ul');
    const li = (...x) => {
      const e = el('li');
      e.append(...x);
      l.append(e);
    };
    if (w.name) li(el('span', '', 'Name shown on X:'), ' ', Object.assign(el('b', '', w.name), { translate: false }));
    if (w.renamed) li(el('span', '', `This X account is now called @${w.renamed}.`));
    if (w.since)
      li(
        el(
          'span',
          '',
          young
            ? `This X account is new: it was opened on ${new Date(w.since).toLocaleDateString(undefined, { dateStyle: 'medium' })}.`
            : `On X since ${month(w.since)}`
        )
      );
    if (w.followers !== undefined && w.followers !== null)
      li(el('span', '', w.followers === 1 ? '1 follower' : `${w.followers.toLocaleString()} followers`));
    if (l.children.length) b.append(l);
    const q = el('p');
    q.append(
      link(`https://x.com/i/user/${p.xId}`, 'Open the profile', ''),
      document.createTextNode(' '),
      el('span', '', 'and check that it is the right person.')
    );
    b.append(q);
    return b;
  }
  async function card(c, p, pick) {
    if (!c.children.length) c.append(el('p', 'muted', 'Checking your balances…'));
    const r = await api('GET', `/api/x/pay/${p.ref}`);
    if (r.pay.state !== 'ask') {
      drawn.delete(p.ref);
      c.remove();
      return refresh();
    }
    ways.set(p.ref, r.ways);
    const w = r.ways.find((x) => pick && x.chainId === pick.chainId && x.token === pick.token) || r.ways[0];
    c.replaceChildren();
    const head = el('div', 'x-head');
    const t = el('div');
    const big = el('p', 'x-big');
    if (w)
      big.append(
        FW.tokenLabel(w.chainId, w.token === Z || w.token === 'native' ? 'native' : w.token, w.symbol, `${plain(w)} ${w.symbol}`, 26)
      );
    else big.textContent = sum(p);
    const to = el('p', 'x-to');
    to.append(
      document.createTextNode('to '),
      Object.assign(link(`https://x.com/i/user/${p.xId}`, `@${p.handle}`, ''), { translate: false })
    );
    t.append(big, to);
    head.append(t);
    const from = el('p', 'small muted');
    from.append(link(p.post, 'Your tweet'), document.createTextNode(` · ${when(p.at)}`));
    c.append(head, from);
    if (p.why && WHY[p.why]) c.append(el('p', 'note-box small', WHY[p.why]));
    if (r.moved)
      c.append(
        el(
          'p',
          'note-box small x-warn',
          `Careful: @${p.handle} was linked to another wallet on ${when(r.moved)}. If you did not expect it, ask them another way first: their X account may be hacked.`
        )
      );
    const who = r.who || {};
    const seen = face(p, who);
    if (seen) c.append(seen);
    const wait = r.until ? new Date(r.until).toLocaleTimeString(undefined, { timeStyle: 'short' }) : null;
    const no = el('button', 'btn btn-ghost', 'Refuse');
    no.type = 'button';
    no.addEventListener('click', async () => {
      no.disabled = true;
      try {
        await api('POST', `/api/x/pay/${p.ref}/no`, {});
        drawn.delete(p.ref);
        c.remove();
        await refresh();
      } catch (e) {
        oops(e.message);
        no.disabled = false;
      }
    });
    if (wait) {
      c.append(
        el(
          'p',
          'note-box small',
          `The first try could still arrive for a few minutes. So that you never pay twice, you can confirm from ${wait}.`
        ),
        no
      );
      setTimeout(
        () => {
          if (c.isConnected && !busy) card(c, p).catch(() => {});
        },
        Math.max(1000, r.until - Date.now() + 1000)
      );
      return undefined;
    }
    if (!w) {
      c.append(el('p', 'form-error', 'This payment cannot leave from here right now. Try again in a moment.'), no);
      return undefined;
    }
    if (r.ways.length > 1) {
      const l = el('label', 'field');
      const s = el('select');
      s.append(
        ...r.ways.map((x, i) => {
          const o = el(
            'option',
            '',
            `${net(x.chainId).name} · ${x.symbol}${x.problem ? (x.problem === 'balance' ? ' (not enough)' : ' (not possible)') : ''}`
          );
          o.value = String(i);
          o.selected = x === w;
          return o;
        })
      );
      s.addEventListener('change', () => {
        card(c, p, r.ways[Number(s.value)]).catch((e) => oops(e.message));
      });
      l.append(el('span', '', 'Pay from'), s);
      c.append(l);
      FW.decorateSelect(s, (v) => FW.netUrl(net(r.ways[Number(v)].chainId)));
    } else {
      const n = el('p', 'x-where');
      n.append(FW.netLabel(net(w.chainId)));
      c.append(n);
    }
    c.append(
      el(
        'p',
        'small',
        w.kind === 'direct'
          ? `It goes straight to their wallet: ${w.to.slice(0, 8)}…${w.to.slice(-6)}`
          : `@${p.handle} has no wallet here yet. The money waits in our contract for this X account only. After 30 days you can take it back, and also during the first hour.`
      )
    );
    if (w.kind === 'deposit' && w.chainId === SOL)
      c.append(
        el(
          'p',
          'small muted',
          'Solana also keeps about 0.0008 SOL while the money waits. It then opens an account for the person if they need one, or comes back to you.'
        )
      );
    if (w.problem) {
      const e = el('p', 'form-error', PROBLEM[w.problem](w));
      if (w.problem === 'balance' && document.querySelector('a[href="/app/buy"]'))
        e.append(document.createTextNode(' '), link('/app/receive', 'Add money'));
      c.append(e, no);
      return undefined;
    }
    const px = price(w.chainId, w.symbol);
    const v = px ? toNum(w.raw, w.decimals) * px : null;
    let tick = null;
    if ((v !== null && v >= 500) || (w.have && BigInt(w.raw) * 2n >= BigInt(w.have) && !(v !== null && v < 20))) {
      const l = el('label', 'check');
      tick = el('input');
      tick.type = 'checkbox';
      l.append(tick, el('span', '', 'This is a large payment. I checked the amount and the person.'));
      c.append(l);
    }
    let sure = null;
    if (who.twin) {
      const l = el('label', 'check x-sure');
      sure = el('input');
      sure.type = 'checkbox';
      l.append(sure, el('span', '', `I opened the profile: @${p.handle} is the person I want to pay.`));
      c.append(l);
    }
    c.append(
      signBox(
        'Confirm and send',
        async (wal, say) => {
          if (sure && !sure.checked) throw new Error('Tick the box first: this name looks like another one.');
          if (tick && !tick.checked) throw new Error('Tick the box first: this is a large payment.');
          say('Sending…');
          if (w.chainId === SOL) await sendSol(wal, w, p.ref);
          else if (isBtc(w.chainId)) await sendBtc(wal, w, p.ref);
          else if (w.kind === 'deposit') {
            if (w.token !== Z) await allow(wal, w.chainId, w.token, w.contract, BigInt(w.raw), say);
            await sendEvm(
              wal,
              w.chainId,
              { to: w.contract, data: w.data, value: BigInt(w.value) },
              { ref: p.ref, say, text: w.token !== Z ? 'Step 2 of 2: payment…' : 'Sending…' }
            );
          } else
            await sendEvm(
              wal,
              w.chainId,
              w.token === Z
                ? { to: w.to, value: BigInt(w.raw) }
                : { to: w.token, data: E20.encodeFunctionData('transfer', [w.to, BigInt(w.raw)]) },
              { ref: p.ref }
            );
          c.classList.add('done');
          const s = el('p', 'form-ok', 'Sent. Waiting for the network…');
          s.setAttribute('role', 'status');
          c.replaceChildren(head, s);
          follow(c, s, p, w);
        },
        { extra: [no], id: `pw-${p.ref}` }
      )
    );
    return undefined;
  }
  async function follow(c, s, p, w) {
    for (let i = 0; i < 80; i += 1) {
      await new Promise((y) => {
        setTimeout(y, i < 10 ? 1200 : 3000);
      });
      const r = await api('GET', `/api/x/pay/${p.ref}`).catch(() => null);
      if (!r || r.pay.state === 'sent') continue;
      if (r.pay.state === 'ask') {
        c.classList.remove('done');
        c.replaceChildren();
        return card(c, r.pay).catch((e) => oops(e.message));
      }
      s.textContent =
        r.pay.state === 'held'
          ? `Done. ${plain(w)} ${w.symbol} waits for @${p.handle}. ${r.pay.quiet ? 'Public answers are off: tell them yourself.' : 'We tell them under your tweet.'}`
          : `Done. @${p.handle} has your ${plain(w)} ${w.symbol}.`;
      if (r.pay.hash && net(w.chainId).explorer) c.append(link(`${net(w.chainId).explorer}/tx/${r.pay.hash}`, 'See it on the blockchain'));
      drawn.delete(p.ref);
      const x = el('button', 'btn btn-ghost btn-sm x-close', 'Close');
      x.type = 'button';
      x.addEventListener('click', () => {
        c.remove();
        drawAsk();
      });
      c.append(x);
      return refresh();
    }
    s.textContent = 'Sent. The network is slow right now: this page will show when it arrives.';
    return undefined;
  }

  // ---- money waiting for this X account ----
  let claimKey = '';
  function drawClaims() {
    const list = st.claims;
    const key = JSON.stringify([list, st.running]);
    if (key === claimKey || busy) return;
    claimKey = key;
    $('#claims').hidden = !list.length;
    if (!list.length) return;
    $('#x-claims').replaceChildren(
      ...list.map((d) => {
        const li = el('li');
        const a = el('div', 'dc-id');
        const t = el('div');
        const s = el('strong', '', `${d.amount} ${d.symbol}`);
        s.setAttribute('translate', 'no');
        t.append(s, el('p', 'small muted', d.handle ? `from @${d.handle} · ${net(d.chainId).name}` : net(d.chainId).name));
        a.append(FW.tokenMark({ chain: net(d.chainId), address: isCoin(d.token) ? null : d.token, symbol: d.symbol }), t);
        li.append(a);
        li.append(
          d.state === 2 && d.mine
            ? el(
                'span',
                'small muted x-when',
                d.readyAt > Date.now() ? `Arrives on ${when(d.readyAt)}. Until then the sender can take it back.` : 'Arriving now…'
              )
            : el('span', `stamp ${d.busy ? 'stamp-neutral' : 'stamp-safe'}`, d.busy ? 'On its way' : 'Ready')
        );
        return li;
      })
    );
    const open = list.filter((d) => !(d.state === 2 && d.mine) && !d.busy);
    const box = $('#x-claim-box');
    box.replaceChildren();
    if (!open.length) return;
    const on = [...new Set(open.map((d) => d.chainId))];
    const b = el('button', 'btn btn-safe', open.length > 1 ? 'Claim everything' : 'Claim');
    b.type = 'button';
    b.id = 'x-claim';
    b.disabled = !st.running;
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    box.append(err, b, el('p', 'small muted x-after', 'It goes to your wallet. You need no coin for the network fee: we pay it.'));
    b.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      b.disabled = true;
      b.textContent = 'One moment…';
      err.textContent = '';
      const self = [];
      let got = 0;
      let later = 0;
      for (const id of on) {
        try {
          const r = await api('POST', '/api/x/claim', { chainId: id });
          if (r.stuck) err.textContent = r.stuck;
          if (r.self) {
            if (id !== SOL && !myClaim(r.self))
              throw new Error('The network refused this claim. Your money stays safe in the contract. Try again in a moment.');
            self.push(r.self);
          } else {
            got += r.now.length;
            later += r.later.length;
            if (!r.sure) got += 1;
          }
        } catch (e) {
          err.textContent = e.message;
        }
      }
      busy = false;
      if (got || later)
        ok(
          later
            ? got
              ? 'Claimed. The larger amounts arrive in 24 hours.'
              : 'Claimed. A larger amount arrives after 24 hours, for your safety.'
            : 'Claimed. The money is in your wallet.'
        );
      if (self.length) {
        // we cannot pay the fee this time: the wallet can send the same claim itself
        box.replaceChildren(
          el(
            'p',
            'note-box small',
            'We cannot pay the network fee for you this time. Your wallet can do it: it costs a few cents, more on Ethereum.'
          ),
          signBox('Claim and pay the fee', async (w) => {
            for (const c of self) {
              if (c.chainId === SOL) {
                await claimSol(w);
                for (const d of open.filter((x) => x.chainId === SOL))
                  await api('POST', '/api/x/refresh', { chainId: SOL, id: d.id }).catch(() => {});
                continue;
              }
              await (await sendEvm(w, c.chainId, { to: c.to, data: c.data })).wait();
              for (const d of open.filter((x) => x.chainId === c.chainId))
                await api('POST', '/api/x/refresh', { chainId: c.chainId, id: d.id }).catch(() => {});
            }
            ok('Claimed. The money is in your wallet.');
            claimKey = '';
            busy = false;
            await refresh();
          })
        );
        return;
      }
      claimKey = '';
      await refresh();
      if (err.textContent && $('#x-claim-box .form-error')) $('#x-claim-box .form-error').textContent = err.textContent;
    });
  }

  /** the claim that this wallet is about to send itself: to our contract, and for this wallet. Nothing else is signed */
  const myClaim = (c) => {
    try {
      return (
        String(c.to).toLowerCase() === String(contract(c.chainId)).toLowerCase() &&
        String(X.decodeFunctionData('claim', c.data)[2]).toLowerCase() === me.address.toLowerCase()
      );
    } catch {
      return false;
    }
  };

  /** Solana: the claims, signed by Fort Wallet's key a moment ago, are completed and sent by this wallet. Only what they should be is signed. */
  async function claimSol(w) {
    const k = solKey(w);
    const program = contract(SOL);
    const r = await api('POST', '/api/x/claim', { chainId: SOL, self: true });
    for (const b of (r.self || {}).txs || []) {
      const t = SX.open(b);
      const ixs = t.ixs.filter((i) => i.program !== SX.BUDGET);
      if (
        t.signers[0] !== k.address ||
        ixs.length !== 1 ||
        ixs[0].program !== program ||
        ixs[0].data[0] !== 4 ||
        ixs[0].keys[5] !== k.address
      )
        throw new Error('The network refused this claim. Your money stays safe in the contract. Try again in a moment.');
      await (await solLeave(SX.assemble(t, { ...t.sigs, [k.address]: SX.signWith(k.secret, t.bytes) }))).wait();
    }
  }

  // ---- the list ----
  const STATE = {
    wait: ['Waits for them', 'neutral'],
    sent: ['On its way', 'neutral'],
    paid: ['Paid', 'safe'],
    held: ['Waits for them', 'neutral'],
    done: ['Claimed', 'safe'],
    back: ['Taken back', 'neutral'],
    no: ['Refused', 'neutral'],
    old: ['Too old', 'neutral'],
    ask: ['To confirm', 'neutral'],
  };
  let listKey = '';
  function drawList() {
    const list = st.pays.filter((p) => !(p.dir === 'out' && p.state === 'ask'));
    const extra = st.mine.filter((d) => !st.pays.some((p) => p.deposit === d.id && p.chainId === d.chainId));
    const key = JSON.stringify([list, st.mine, st.nets.map((n) => n.open), Math.floor(Date.now() / 60_000)]);
    if (key === listKey || busy) return;
    listKey = key;
    $('#x-list-box').hidden = !list.length && !extra.length;
    const back = (d) => {
      // the sender can take it back: first hour, after 30 days, or while a larger claim waits
      const now = Date.now();
      const n = st.nets.find((x) => x.id === d.chainId);
      const free = !!(n && n.known && !n.open);
      const can = free || (d.state === 2 ? now < d.readyAt : now < d.since + HOUR || now >= d.since + 30 * DAY);
      const box = el('div', 'x-back');
      if (free) box.append(el('p', 'small x-warn', 'Payments by tweet are paused on this network: you can take your money back now.'));
      if (!can) {
        box.append(el('p', 'small muted', `You can take it back from ${when(d.since + 30 * DAY)}.`));
        return box;
      }
      const b = el('button', 'btn btn-neutral btn-sm', 'Take it back');
      b.type = 'button';
      if (d.state === 2 && !free)
        box.append(
          el(
            'p',
            'small x-warn',
            `It is being claimed and arrives on ${when(d.readyAt)}. Take it back only if you think their X account was hacked.`
          )
        );
      box.append(b);
      b.addEventListener('click', () => {
        b.replaceWith(
          signBox('Take it back', async (w) => {
            if (d.chainId === SOL)
              await (
                await solSend(w, (k) => [
                  ...(d.token === 'native' ? [] : [SX.token.open({ payer: k.address, owner: k.address, mint: d.token })]),
                  SX.xpay.takeBack(contract(SOL), { sender: k.address, deposit: d.address, mint: mintOf(d.token) }),
                ])
              ).wait();
            else await (await sendEvm(w, d.chainId, { to: contract(d.chainId), data: X.encodeFunctionData('takeBack', [d.id]) })).wait();
            await api('POST', '/api/x/refresh', { chainId: d.chainId, id: d.id });
            ok('The money is back in your wallet.');
            listKey = '';
            busy = false;
            await refresh();
          })
        );
      });
      return box;
    };
    const line = (title, sub, stamp, more) => {
      const li = el('li', 'x-line');
      const a = el('div');
      a.append(title, sub);
      const s = el('span', `stamp stamp-${stamp[1]}`, stamp[0]);
      const top = el('div', 'x-row');
      top.append(a, s);
      li.append(top);
      if (more) li.append(more);
      return li;
    };
    $('#x-list').replaceChildren(
      ...list.map((p) => {
        const t = el('strong');
        t.append(
          document.createTextNode(p.dir === 'out' ? `${sum(p)} to ` : `${sum(p)} from `),
          Object.assign(link(`https://x.com/i/user/${p.xId}`, `@${p.handle}`, ''), { translate: false })
        );
        const s = el('p', 'small muted');
        s.append(link(p.post, 'Tweet'), document.createTextNode(` · ${when(p.at)}${p.chainId ? ` · ${net(p.chainId).name}` : ''}`));
        if (p.hash && net(p.chainId).explorer)
          s.append(document.createTextNode(' · '), link(`${net(p.chainId).explorer}/tx/${p.hash}`, 'Explorer'));
        const d = p.deposit && st.mine.find((x) => x.id === p.deposit && x.chainId === p.chainId);
        return line(
          t,
          s,
          STATE[p.state] || [p.state, 'neutral'],
          d && p.dir === 'out'
            ? back(d)
            : p.state === 'wait'
              ? el(
                  'p',
                  'small muted',
                  (!contract(SOL) && (p.unit === 'SOL' || p.net === SOL)) || p.unit === 'BTC' || p.unit === 'SATS'
                    ? 'They need a wallet for this network first. We tell you when they are ready.'
                    : 'They need to link their X account first. We tell you when they are ready.'
                )
              : null
        );
      }),
      ...extra.map((d) =>
        line(
          el('strong', '', `${d.amount} ${d.symbol}`),
          el('p', 'small muted', `${when(d.since)} · ${net(d.chainId).name}`),
          d.state === 2 ? ['Being claimed', 'neutral'] : ['Waits for them', 'neutral'],
          back(d)
        )
      )
    );
  }

  // ---- write a tweet ----
  const WORD = {
    1: 'Ethereum',
    8453: 'Base',
    42161: 'Arbitrum',
    10: 'Optimism',
    137: 'Polygon',
    56: 'BNB',
    4663: 'Robinhood',
    501: 'Solana',
  };
  const DOLLARS = ['USDC', 'USDT', 'USDG'];
  const START = { ETH: '0.002', BNB: '0.01', SOL: '0.05', POL: '20', BTC: '0.0001' }; // a small amount to begin with. Else 5: dollars, or a coin worth one
  /** the stocks a tweet can send, in a group of their own. A stock is written in dollars: "$5 of NVDA" */
  const group = (list, value) => {
    const g = el('optgroup');
    g.label = 'Stocks on Robinhood Chain';
    g.append(
      ...list.map((s) => {
        const o = el('option', '', `${s.symbol} · ${s.name}`);
        o.value = value(s);
        o.setAttribute('translate', 'no');
        return o;
      })
    );
    return g;
  };
  function fillWrite() {
    if ($('#x-coin').options.length) return;
    $('#x-coin').replaceChildren(
      ...st.units.map((u) => {
        const o = el('option', '', u.symbol);
        o.value = u.symbol;
        return o;
      })
    );
    if (st.units.some((u) => u.symbol === 'USDC')) $('#x-coin').value = 'USDC';
    const amount = $('#x-amount');
    let mine = false;
    const stock = () => stockOf($('#x-coin').value);
    // every network is always in the list. Where the chosen coin does not exist, the list says which one the tweet would send there: "Robinhood Chain (USDG)"
    const box = $('#x-net');
    let picked = '';
    /* the network this person chose */ const every = [...new Set(st.units.flatMap((u) => u.on))].filter((i) => WORD[i] || isBtc(i));
    const on = () => (stock() ? [stocks.chainId] : (st.units.find((x) => x.symbol === $('#x-coin').value) || { on: [] }).on);
    const instead = (id) => {
      const has = st.units.filter((u) => u.on.includes(id)).map((u) => u.symbol);
      const dollar = has.find((x) => DOLLARS.includes(x));
      const own = has.find((x) => !DOLLARS.includes(x));
      return stock() || DOLLARS.includes($('#x-coin').value) ? dollar || own : own || dollar;
    };
    const onNets = () => {
      const s = stock();
      const here = on();
      const only = here.length === 1 ? here[0] : null;
      if (!here.includes(Number(picked))) picked = '';
      box.replaceChildren(
        ...[
          ...(only && every.includes(only) ? [] : [['', only ? net(only).name : 'Let Fort Wallet choose']]),
          ...every.filter((i) => here.includes(i)).map((i) => [String(i), net(i).name]),
          ...every.filter((i) => !here.includes(i)).map((i) => [String(i), `${net(i).name} (${instead(i)})`]),
        ].map(([v, n]) => {
          const o = el('option', '', n);
          o.value = v;
          if (v) o.setAttribute('translate', 'no');
          return o;
        })
      );
      box.value = picked || (only && every.includes(only) ? String(only) : '');
      $('#x-swap').hidden = true;
      $('#x-amount-name').textContent = s ? 'Amount in dollars' : 'Amount';
      if (!mine) amount.value = START[$('#x-coin').value] || '5';
      write();
    };
    const onNet = () => {
      picked = box.value;
      const id = Number(picked);
      if (!picked || on().includes(id)) {
        $('#x-swap').hidden = true;
        write();
        return;
      }
      const was = stock() ? stock().symbol : $('#x-coin').value;
      const now = instead(id);
      $('#x-coin').value = now;
      onNets();
      $('#x-swap').textContent = `${was} is not on ${net(id).name}: your tweet sends ${now} instead.`;
      $('#x-swap').hidden = false;
    };
    const write = () => {
      const s = stock();
      const n = FW.readNum(amount.value);
      const many = n && Number(n) > 0 ? n : '5';
      const who = $('#x-to')
        .value.trim()
        .replace(/^@/, '')
        .replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, '')
        .replace(/[/?].*$/, '');
      const good = n && Number(n) > 0 && /^[A-Za-z0-9_]{1,15}$/.test(who);
      const t = `@${OUR} send ${s ? `$${many} of ${s.word}` : `${many} ${$('#x-coin').value}`} to @${good ? who : 'friend'}${WORD[box.value] && on().length > 1 ? ` on ${WORD[box.value]}` : ''}`;
      $('#x-text').textContent = t;
      const px = s
        ? s.usd
        : (st.units.find((x) => x.symbol === $('#x-coin').value) || { on: [] }).on.map((i) => price(i, $('#x-coin').value)).find((v) => v);
      const w = $('#x-worth');
      w.hidden = !px || px === 1;
      if (!w.hidden)
        w.textContent = s
          ? `About ${some(Number(many) / px)} ${s.symbol} at the price of now.`
          : `About ${usd(Number(many) * px)} at the price of now.`;
      const a = $('#x-open');
      a.classList.toggle('off', !good);
      a.setAttribute('aria-disabled', String(!good));
      if (good) {
        a.href = `https://x.com/intent/post?text=${encodeURIComponent(t)}`;
        delete a.dataset.why;
      } else {
        a.removeAttribute('href');
        a.dataset.why = 'Type the X name of the person and an amount first.';
      }
    };
    amount.addEventListener('input', () => {
      mine = true;
    });
    $('#x-coin').addEventListener('change', onNets);
    box.addEventListener('change', onNet);
    for (const i of ['#x-to', '#x-amount']) {
      $(i).addEventListener('input', write);
      $(i).addEventListener('change', write);
    }
    onNets();
  }

  /** 0.0354 or 12.5: three digits that count, no exponent */
  const some = (n) =>
    n >= 1000 ? String(Math.round(n)) : Number(n.toPrecision(3)).toLocaleString('en-US', { maximumFractionDigits: 8, useGrouping: false });
  async function loadStocks() {
    const r = await api('GET', '/api/x/stocks');
    if (!r.list.length) return;
    stocks = r;
    for (const s of r.list) if (s.usd) prices.set(`${r.chainId}|${s.symbol}`, s.usd);
    if (!$('#x-coin').querySelector('optgroup')) $('#x-coin').append(group(r.list, (s) => s.address));
    if ($('#x-auto-form').dataset.ready) $('#x-auto-form').dispatchEvent(new Event('stocks'));
  }

  // ---- how tweets pay ----
  const nice = (raw, d) => fmtUnits(raw, d, 6).replace(/,/g, '');
  /** `again`: the warning changed since it was accepted. It is read and accepted again, the limits stay as they are: nothing to sign. */
  function showForm(again) {
    every.close();
    const f = $('#x-auto-form');
    if (!again) autoForm();
    $('#xa-limits').hidden = again;
    $('#xa-sign').hidden = again;
    $('#xa-again').hidden = !again;
    f.hidden = false;
  }
  const ticks = () => {
    const t = [...document.querySelectorAll('.x-tick')].map((i) => i.checked);
    if (!t.every(Boolean)) throw new Error('Read the warning and tick the three boxes first.');
    return t;
  };
  $('#xa-accept').addEventListener('click', async (e) => {
    const b = e.target;
    oops();
    b.disabled = true;
    try {
      await api('POST', '/api/x/auto/accept', { version: st.risk, ticked: ticks() });
      if (autos.mode !== 'auto') await api('POST', '/api/x/mode', { mode: 'auto' });
      document.querySelectorAll('.x-tick').forEach((i) => {
        i.checked = false;
      });
      $('#x-auto-form').hidden = true;
      ok('Switched on. From now on, a complete tweet pays by itself, within your limits.');
      await loadAutos();
    } catch (x) {
      oops(x.message);
      $('#x-error').scrollIntoView({ block: 'center', behavior: 'smooth' });
    } finally {
      b.disabled = false;
    }
  });
  function autoForm() {
    const f = $('#x-auto-form');
    if (f.dataset.ready) return;
    f.dataset.ready = '1';
    const can = st.nets.filter((n) => n.open);
    const token = () => {
      const n = can.find((x) => x.id === Number($('#xa-net').value));
      return {
        n,
        t:
          n &&
          (n.tokens.find((x) => x.address === $('#xa-coin').value) ||
            (n.id === stocks.chainId && stockOf($('#xa-coin').value)) ||
            undefined),
      };
    };
    $('#xa-net').replaceChildren(
      ...[...can]
        .sort((a, b) => (a.id === 8453 ? -1 : b.id === 8453 ? 1 : 0))
        .map((n) => {
          const o = el('option', '', net(n.id).name);
          o.value = String(n.id);
          return o;
        })
    );
    const coins = () => {
      const { n } = token();
      $('#xa-coin').replaceChildren(
        ...(n ? n.tokens.filter((t) => t.on) : [])
          .sort((a, b) => isCoin(a.address) - isCoin(b.address))
          .map((t) => {
            const o = el('option', '', t.symbol);
            o.value = t.address;
            return o;
          })
      );
      withStocks();
      fill();
    };
    const withStocks = () => {
      const { n } = token();
      const list = n && n.id === stocks.chainId ? stocks.list.filter((s) => s.on) : [];
      if (list.length && !$('#xa-coin').querySelector('optgroup')) $('#xa-coin').append(group(list, (s) => s.address));
    };
    const fill = () => {
      const { t } = token();
      if (!t) return;
      const each = BigInt(t.each);
      $('#xa-each').value = nice(each / 10n, t.decimals);
      $('#xa-day').value = nice(each / 4n, t.decimals);
      $('#xa-all').value = nice(each / 2n, t.decimals);
      note();
    };
    const note = () => {
      const { n, t } = token();
      if (!t) return;
      $('#xa-note').textContent = isCoin(t.address)
        ? `The total leaves your wallet now and waits in the contract, in your own pocket. What is left comes back when you switch this off. At most ${nice(t.each, t.decimals)} ${t.symbol} per tweet.`
        : `The money stays in your wallet until a tweet spends it. At most ${nice(t.each, t.decimals)} ${t.symbol} per tweet.`;
      $('#xa-pocket').hidden = n.id !== SOL;
      value();
    };
    /** the same limits in dollars, when the price is known */
    const value = () => {
      const { n, t } = token();
      const p = $('#xa-worth');
      const px = t ? price(n.id, t.symbol) : null;
      const v = ['#xa-each', '#xa-day', '#xa-all'].map((i) => Number(FW.readNum($(i).value) || 0) * (px || 0));
      p.hidden = !px || px === 1 || !v.every((x) => x > 0);
      if (!p.hidden) p.textContent = `At the price of now: about ${usd(v[0])} per tweet, ${usd(v[1])} in 24 hours, ${usd(v[2])} in total.`;
    };
    for (const i of ['#xa-each', '#xa-day', '#xa-all']) $(i).addEventListener('input', value);
    f.addEventListener('stocks', withStocks);
    $('#xa-net').addEventListener('change', coins);
    $('#xa-coin').addEventListener('change', fill);
    coins();
    FW.decorateSelect($('#xa-net'), (v) => FW.netUrl(net(v)));
    $('#xa-sign').replaceChildren(
      signBox(
        'Switch it on, at my own risk',
        async (w, say) => {
          const { n, t } = token();
          if (!t) throw new Error('Payments by tweet are paused right now. Try again later.');
          const [each, day, all] = ['#xa-each', '#xa-day', '#xa-all'].map((i) => parseUnits($(i).value, t.decimals));
          if (!each || !day || !all) throw new Error('Enter the three limits as numbers.');
          if (each > BigInt(t.each)) throw new Error(`At most ${nice(t.each, t.decimals)} ${t.symbol} per tweet for now.`);
          if (day < each || all < each) throw new Error('The limits for 24 hours and in total cannot be lower than the limit per tweet.');
          await api('POST', '/api/x/auto/accept', { version: st.risk, ticked: ticks() });
          const until = Math.floor(Date.now() / 1000) + Number($('#xa-days').value) * 86400;
          if (n.id === SOL) {
            // one transaction: the limits, the permission, and a little SOL for opening accounts
            const mint = mintOf(t.address);
            const pot = BigInt((((autos || {}).list || []).find((a) => a.chainId === SOL && a.pocket) || {}).pocket || 0);
            const add = t.address === 'native' ? (all > pot ? all - pot : 0n) : pot < POCKET / 2n ? POCKET : 0n;
            say('Sending…');
            await (
              await solSend(w, (k) => [
                SX.xpay.setAuto(n.contract, { person: k.address, mint, xId: st.link.xId, each, daily: day, until, add }),
                ...(t.address === 'native'
                  ? []
                  : [
                      SX.token.open({ payer: k.address, owner: k.address, mint }),
                      SX.token.approve({
                        owner: k.address,
                        source: SX.ataOf(k.address, mint),
                        spender: SX.places(n.contract).vault,
                        amount: all,
                      }),
                    ]),
              ])
            ).wait();
          } else {
            const coin = t.address === Z;
            const now = coin && ((autos || {}).list || []).find((a) => a.chainId === n.id && a.token === Z);
            const left = now && now.have ? BigInt(now.have) : 0n; // what the pocket holds already
            if (!coin) await allow(w, n.id, t.address, n.contract, all, say, true);
            await (
              await sendEvm(
                w,
                n.id,
                {
                  to: n.contract,
                  data: X.encodeFunctionData('setAuto', [t.address, st.link.xId, each, day, until]),
                  value: coin && all > left ? all - left : 0n,
                },
                { say, text: coin ? 'Sending…' : 'Step 2 of 2: your limits…' }
              )
            ).wait();
          }
          say('Checking…');
          await api('POST', '/api/x/auto/on', { chainId: n.id, token: t.address });
          document.querySelectorAll('.x-tick').forEach((i) => {
            i.checked = false;
          });
          f.hidden = true;
          ok('Switched on. From now on, a complete tweet pays by itself, within your limits.');
          busy = false;
          await loadAutos();
          await refresh();
        },
        { danger: true, id: 'xa-pass' }
      )
    );
  }
  async function loadAutos() {
    autos = await api('GET', '/api/x/auto');
    drawMode();
  }
  function drawMode() {
    if (!autos) return;
    const on = autos.mode === 'auto';
    mark();
    const alone = !st.link;
    for (const e of document.querySelectorAll('#x-mode > .x-choice, #x-mode > h2')) e.hidden = alone;
    if (alone) {
      const rest = every.summary();
      $('#x-mode').hidden = !rest;
      if (rest && !$('#x-autos form')) $('#x-autos').replaceChildren(rest);
      return;
    }
    const list = autos.list.filter((a) => a.known === false || a.on || (a.have && isCoin(a.token) && a.have !== '0'));
    const old = on && !autos.accepted ? el('div', 'note-box x-again') : null;
    if (old) {
      const b = el('button', 'btn btn-neutral btn-sm', 'Read it again');
      b.type = 'button';
      b.addEventListener('click', () => {
        if (autos.all) {
          every.open(true);
          $('#xl-risk-title').scrollIntoView({ block: 'start', behavior: 'smooth' });
          return;
        }
        showForm(true);
        $('#x-risk-title').scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
      old.append(
        el(
          'p',
          'small',
          autos.all
            ? 'The warning has changed. Until you accept it again, your tweets ask you first.'
            : 'New: a complete tweet now pays even with other words around it, so the warning has changed. Until you accept it again, your tweets ask you first.'
        ),
        b
      );
    }
    const whole = every.summary();
    if (whole) {
      $('#x-autos').replaceChildren(...(old ? [old] : []), whole);
      return;
    } // everything at once: one summary instead of hundreds of lines
    $('#x-autos').replaceChildren(
      ...(old ? [old] : []),
      ...(list.length
        ? [
            el('p', 'label', on ? 'Your tweets can spend, without asking you:' : 'Ready, but switched off:'),
            ...list.map((a) => {
              const row = el('div', 'x-auto');
              const n = net(a.chainId);
              const t = el('div');
              t.append(FW.tokenLabel(a.chainId, isCoin(a.token) ? 'native' : a.token, a.symbol, `${a.symbol} on ${n.name}`));
              if (a.known)
                t.append(
                  el(
                    'p',
                    'small muted',
                    a.on
                      ? `${nice(a.each, a.decimals)} per tweet, ${nice(a.daily, a.decimals)} in 24 hours, ${nice(a.total, a.decimals)} left in total, until ${new Date(a.until).toLocaleDateString(undefined, { dateStyle: 'medium' })}`
                      : `Ended. ${nice(a.have, a.decimals)} ${a.symbol} is still in your pocket.`
                  )
                );
              else t.append(el('p', 'small muted', 'The network did not answer. Reload the page in a moment.'));
              const b = el('button', 'btn btn-neutral btn-sm', a.on ? 'Remove' : 'Get it back');
              b.type = 'button';
              b.addEventListener('click', () => {
                b.replaceWith(
                  signBox('Remove for good', async (w, say) => {
                    if (a.chainId === SOL) {
                      say('Removing…');
                      await (
                        await solSend(w, (k) => [
                          SX.xpay.stopAuto(contract(SOL), { person: k.address, mint: mintOf(a.token) }),
                          ...(a.token === 'native' ? [] : [SX.token.revoke({ owner: k.address, source: SX.ataOf(k.address, a.token) })]),
                        ])
                      ).wait();
                    } else
                      await (
                        await sendEvm(
                          w,
                          a.chainId,
                          { to: contract(a.chainId), data: X.encodeFunctionData('stopAuto', [[a.token]]) },
                          { say, text: 'Removing…' }
                        )
                      ).wait();
                    if (a.chainId !== SOL && a.token !== Z)
                      await sendEvm(w, a.chainId, {
                        to: a.token,
                        data: E20.encodeFunctionData('approve', [contract(a.chainId), 0n]),
                      }).catch(() => {});
                    await api('POST', '/api/x/auto/off', { chainId: a.chainId, token: a.token });
                    ok('Removed from the blockchain. Your tweets ask you first again.');
                    busy = false;
                    await loadAutos();
                  })
                );
              });
              row.append(t, b);
              return row;
            }),
          ]
        : []),
      ...(on && !old && $('#x-auto-form').hidden ? [more()] : [])
    );
  }
  /** the choice as it is now. Someone who allowed everything has the third one */
  function mark() {
    const v = autos.mode !== 'auto' ? 'confirm' : autos.all || autos.own.length ? 'all' : 'auto';
    document.querySelector(`input[name=x-mode][value=${v}]`).checked = true;
  }
  function more() {
    const b = el('button', 'btn-link x-add', 'Allow another coin or change the limits');
    b.type = 'button';
    b.addEventListener('click', () => {
      showForm(false);
      b.remove();
    });
    return b;
  }
  document.querySelectorAll('input[name=x-mode]').forEach((i) =>
    i.addEventListener('change', async () => {
      oops();
      const whole = !!(autos.all || autos.own.length);
      const back = async (t) => {
        try {
          await api('POST', '/api/x/mode', { mode: 'auto' });
          ok(t);
          await loadAutos();
          return true;
        } catch (e) {
          oops(e.message);
          return false;
        }
      };
      if (i.value === 'confirm') {
        $('#x-auto-form').hidden = true;
        every.close();
        if (autos.mode === 'auto') {
          try {
            await api('POST', '/api/x/mode', { mode: 'confirm' });
            ok('From now on, every tweet asks you first.');
            await loadAutos();
          } catch (e) {
            oops(e.message);
          }
        }
        return;
      }
      if (i.value === 'all') {
        // the limits are still there: they are only switched on again
        if (
          autos.mode !== 'auto' &&
          autos.all &&
          autos.accepted &&
          autos.all.until > Date.now() &&
          (await back('Switched on. From now on, a complete tweet pays by itself, in any coin or stock, within your limits.'))
        )
          return;
        every.open(!!autos.all && !autos.accepted);
        $('#x-all-form').scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }
      if (whole) {
        mark();
        if (autos.mode !== 'auto') document.querySelector('input[name=x-mode][value=confirm]').checked = true;
        oops('Everything is allowed at the moment. To choose coin by coin, press "Switch everything off" first.');
        return;
      }
      if (
        autos.mode !== 'auto' &&
        autos.accepted &&
        autos.list.some((a) => a.on) &&
        (await back('Switched on. From now on, a complete tweet pays by itself, within your limits.'))
      )
        return;
      showForm(!autos.accepted && autos.list.some((a) => a.on));
      $('#x-auto-form').scrollIntoView({ block: 'start', behavior: 'smooth' });
    })
  );

  // ---- the page ----
  async function refresh() {
    st = await api('GET', '/api/x/state');
    const l = st.link;
    if (l && away) {
      away = false;
      ok('Your X account is linked. Now write a tweet!');
    }
    $('#x-paused').hidden = st.running;
    $('#x-link').hidden = !!l;
    $('#x-link-btn').disabled = !st.running;
    $('#x-sample').hidden = !!l;
    for (const i of ['#x-write', '#d-write', '#x-mode', '#x-me']) $(i).hidden = !l;
    if (!l && !leftOver) {
      leftOver = true;
      loadAutos().catch(() => {
        leftOver = false;
      });
    }
    if (!l && autos) drawMode();
    if (l) {
      if (leftOver) {
        leftOver = false;
        autoCount = -1;
      }
      $('#x-name').textContent = `@${l.handle}`;
      if (document.activeElement !== $('#x-answers')) $('#x-answers').checked = l.answers;
      fillWrite();
      const n = st.pays.filter((p) => p.auto).length;
      if (!autos || n !== autoCount) {
        autoCount = n;
        loadAutos().catch((e) => oops(e.message));
      }
      if (!stocks.list.length && !stocks.asked) {
        stocks.asked = true;
        loadStocks().catch(() => {
          stocks.asked = false;
        });
      }
    }
    if (!busy) {
      await drawAsk();
      drawClaims();
      drawList();
      await drops.draw(l);
    }
    root.dataset.ready = '1';
  }
  $('#x-link-btn').addEventListener('click', async (e) => {
    oops();
    e.target.disabled = true;
    try {
      const { url } = await api('POST', '/api/x/link', {});
      if (document.documentElement.classList.contains('embed')) {
        window.open(url, '_blank', 'noopener');
        away = true;
        ok('Finish on the page of X that just opened, then come back here.');
        e.target.disabled = false;
      } else location.href = url;
    } catch (x) {
      oops(x.message);
      e.target.disabled = false;
    }
  });
  $('#x-answers').addEventListener('change', async (e) => {
    const i = e.target;
    oops();
    try {
      await api('POST', '/api/x/answers', { on: i.checked });
      ok(
        i.checked ? 'We answer once under each of your tweets.' : 'We no longer answer your tweets in public. Your payments work as before.'
      );
    } catch (x) {
      i.checked = !i.checked;
      oops(x.message);
    }
  });
  $('#x-unlink').addEventListener('click', async (e) => {
    const b = e.target;
    if (b.dataset.sure !== '1') {
      b.dataset.sure = '1';
      b.textContent = 'Press again to unlink';
      setTimeout(() => {
        b.dataset.sure = '';
        b.textContent = 'Unlink';
      }, 5000);
      return;
    }
    try {
      await api('POST', '/api/x/unlink', {});
      autos = null;
      ok('Unlinked. Your tweets no longer do anything here.');
      await refresh();
    } catch (x) {
      oops(x.message);
    }
  });
  (async () => {
    const back = new URLSearchParams(location.search).get('x');
    if (back) {
      const T = {
        refused: 'X did not give the permission. Nothing was linked.',
        expired: 'This page was open for too long, or in another browser. Try again.',
        failed: 'X did not answer. Nothing was linked. Try again.',
        ours: "This is Fort Wallet's own account. Log in to X with yours, then try again.",
      };
      if (back === 'linked') ok('Your X account is linked. Now write a tweet!');
      else if (T[back]) oops(T[back]);
      history.replaceState(null, '', location.pathname + location.hash);
    }
    const [m, ch] = await Promise.all([api('GET', '/api/me'), FW.getChains()]);
    me = m;
    nets = [...ch.chains, ...(ch.solana ? [ch.solana] : []), ...(ch.bitcoin ? [ch.bitcoin] : [])];
    api('GET', '/api/portfolio?quick=1')
      .then((pf) => {
        for (const r of pf.chains) for (const a of r.assets || []) if (a.usd) prices.set(`${r.chainId}|${a.symbol}`, a.usd);
      })
      .catch(() => {});
    await refresh();
    if (location.hash === '#claims' && !$('#claims').hidden) $('#claims').scrollIntoView();
    if (location.hash === '#drops' && !$('#drops').hidden) $('#drops').scrollIntoView();
    FW.every(() => {
      if (!busy && !(document.activeElement && document.activeElement.type === 'password' && document.activeElement.value))
        refresh().catch(() => {});
    }, 8000);
  })().catch((e) => {
    oops(e.message);
  });
})();
