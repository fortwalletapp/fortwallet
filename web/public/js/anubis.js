'use strict';
// Bridge to and from Anubis Chain, through the project's own bridge. The transaction is built HERE (anubislib.js) from what is
// on screen; the server only says what the contracts answer. Nothing is signed before the user took the responsibility.
(function () {
  const { $, api, fmtUnits, parseUnits, getChains, setBusy } = window.FW;
  const A = window.FWAnubis;
  const { ethers } = window;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const root = $('#anubis');
  const show = (s) =>
    root.querySelectorAll('[data-step]').forEach((e) => {
      e.hidden = e.dataset.step !== s;
    });
  const ERC20 = new ethers.Interface(['function approve(address,uint256)']);
  let me;
  let cfg;
  let names = new Map();
  let out = false;
  let state = null;
  let plan = null;
  let seq = 0;
  const other = () => Number($('#a-net').value);
  const from = () => (out ? A.CHAIN : other());
  const to = () => (out ? other() : A.CHAIN);
  const sym = () => $('#a-token').value;
  const dec = (id) => A.TOKENS[sym()].at[id][1];
  const name = (id) => (id === A.CHAIN ? 'Anubis Chain' : names.get(id).name);
  const coin = (id) => (id === A.CHAIN ? 'gasDAI' : names.get(id).symbol);
  const amount = () => {
    const v = window.FW.readNum($('#a-amount').value) || '';
    const f = v.split('.')[1] || '';
    return f.length > Math.min(dec(from()), A.TOKENS[sym()].shared) ? null : parseUnits(v, dec(from()));
  };
  const load = (raw) => api('GET', `/api/anubis/state?from=${from()}&to=${to()}&token=${sym()}&amount=${raw || 0}`);

  function labels() {
    $('#a-in').setAttribute('aria-selected', String(!out));
    $('#a-out').setAttribute('aria-selected', String(out));
    $('#a-net-lbl').textContent = out ? 'To' : 'From';
    $('#a-get').textContent = '';
    window.FW.amountUnit($('#a-unit'), sym(), other(), (A.TOKENS[sym()].at[other()] || [])[0]);
  }
  async function refresh() {
    const my = ++seq;
    labels();
    state = null;
    $('#a-balance').textContent = 'Balance: …';
    $('#a-error').textContent = '';
    $('#a-go').disabled = true;
    try {
      const s = await load(amount());
      if (my !== seq) return;
      state = s;
      $('#a-balance').textContent = `Balance: ${fmtUnits(s.balance, dec(from()), 6)} ${sym()} on ${name(from())}`;
      preview();
    } catch (e) {
      if (my === seq) {
        $('#a-balance').textContent = '';
        $('#a-error').textContent = e.message;
      }
    }
  }
  function preview() {
    const a = $('#a-amount').value.trim() ? amount() : 0n;
    let err = '';
    if (a === null) err = `Enter an amount in ${sym()}, with at most ${Math.min(dec(from()), A.TOKENS[sym()].shared)} decimals.`;
    else if (state && a > BigInt(state.balance)) err = `Not enough ${sym()} on ${name(from())}.`;
    if (state && state.problems.length) err = state.problems[0];
    $('#a-error').textContent = err;
    $('#a-go').disabled = !state || !!err || !a;
    $('#a-get').textContent = a
      ? `You receive ${fmtUnits(A.received(sym(), from(), to(), a), dec(to()), 6)} ${sym()} on ${name(to())}`
      : '';
  }
  for (const x of ['#a-net', '#a-token']) $(x).addEventListener('change', refresh);
  $('#a-amount').addEventListener('input', preview);
  $('#a-in').addEventListener('click', () => {
    out = false;
    refresh();
  });
  $('#a-out').addEventListener('click', () => {
    out = true;
    refresh();
  });
  $('#a-max').addEventListener('click', () => {
    if (!state) return;
    let b = BigInt(state.balance);
    if (out && sym() === 'DAI') b -= b > 10n ** 17n ? 10n ** 17n : b; // DAI pays the network fees there: keep 0.10
    b -= b % A.step(sym(), from());
    $('#a-amount').value = ethers.formatUnits(b, dec(from()));
    preview();
  });

  function check(s, a) {
    const c = [];
    let need = null;
    const f = from();
    const t = to();
    for (const p of s.problems) c.push(['block', 'The bridge is not safe to use right now', p]);
    if (!s.problems.length)
      c.push(['ok', 'The contract we reviewed', `${A.BRIDGE}, with the same code on both sides. The transaction is built on this device.`]);
    c.push(['ok', 'Arrives in your own wallet', `${name(t)}: ${me.address}`]);
    c.push([
      'danger',
      'One private key controls this bridge',
      'On all four networks, the bridge belongs to a single key, not to a group. Whoever holds it can stop the bridge or replace its code, and so take the funds it keeps.',
    ]);
    if (a > BigInt(s.balance)) c.push(['block', 'Not enough balance', `You have ${fmtUnits(s.balance, dec(f), 6)} ${sym()}.`]);
    const samePot = f === A.CHAIN && sym() === 'DAI';
    if (BigInt(s.coin) <= BigInt(s.fee) + (samePot ? a : 0n))
      c.push(['block', `No ${coin(f)} for the network fee`, `You need a little ${coin(f)} on ${name(f)} to send this.`]);
    if (t === A.CHAIN && BigInt(s.coinThere) < 5n * 10n ** 16n) {
      if (sym() === 'DAI')
        c.push(['ok', 'This DAI also pays the fees there', 'On Anubis Chain, DAI and gasDAI are one and the same balance.']);
      else
        c.push([
          'danger',
          'You will have nothing to pay the fees there',
          `Fees on Anubis Chain are paid in DAI, and you have almost none. Bridge a little DAI first, or your ${sym()} will be stuck until you do.`,
        ]);
    }
    if (t !== A.CHAIN && BigInt(s.coinThere) === 0n)
      c.push(['warn', `You have no ${coin(t)} on ${name(t)}`, `You will need some to use what arrives there.`]);
    if (s.waits)
      c.push([
        'warn',
        'The daily limit of the bridge is reached',
        `Your ${sym()} would wait on ${name(t)}: you would have to claim it from this page once the limit resets, within a day or more.`,
      ]);
    // measured on the real bridge on 24 Dec 2026: under 2 minutes going in, about 2 hours coming out
    c.push(
      t === A.CHAIN
        ? ['info', 'Usually arrives within a few minutes', 'You can leave the page while it runs.']
        : [
            'warn',
            'Leaving Anubis Chain takes about 2 hours',
            'It cannot be cancelled or made faster. You can close the page and come back.',
          ]
    );
    c.push([
      'ok',
      'No bridge fee right now',
      `The bridge gives the same amount on the other side. You only pay the network fee${BigInt(s.fee) > 0n ? ` and ${fmtUnits(s.fee, 18, 8)} ${coin(f)} for the message` : ''}.`,
    ]);
    if (BigInt(s.allowance) < a) {
      need = { reset: f === 1 && sym() === 'USDT' && BigInt(s.allowance) > 0n };
      c.push([
        'info',
        'One approval first, for this exact amount only',
        `You will sign ${need.reset ? 'three' : 'two'} transactions: an approval limited to ${fmtUnits(a, dec(f), 6)} ${sym()}, then the bridge.`,
      ]);
    }
    return { c, need };
  }
  const ICONS = { ok: '✓', info: 'i', warn: '!', danger: '!!', block: '×' };
  const { provider } = window.FW;
  // the wallet shows Anubis Chain, and can send from it, only once it is among the user's networks
  async function haveNetwork() {
    const { chains } = await api('GET', '/api/chains');
    if (chains.some((x) => x.id === A.CHAIN)) return;
    await api('POST', '/api/networks', { rpc: cfg.rpc, chainId: A.CHAIN, name: 'Anubis Chain', symbol: 'gasDAI', explorer: cfg.explorer });
  }

  $('#a-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = amount();
    if (!a) return;
    setBusy(e.target, true);
    $('#a-error').textContent = '';
    try {
      const s = await load(a);
      state = s;
      const { c, need } = check(s, a);
      const tx = s.problems.length ? null : A.build({ sym: sym(), from: from(), to: to(), amount: a, me: me.address, fee: s.fee });
      if (tx && !need && !c.some((x) => x[0] === 'block')) {
        if (from() === A.CHAIN) await haveNetwork();
        try {
          await provider(from()).estimateGas({ from: me.address, to: tx.to, data: tx.data, value: tx.value });
          c.push(['ok', 'Simulation passed', 'The network ran this transaction and it succeeds.']);
        } catch (x) {
          c.push(['block', 'Simulation failed', `The network says this would fail (${x.shortMessage || x.message}). Nothing was sent.`]);
        }
      } else if (need) c.push(['info', 'Simulation after the approval', 'The bridge is checked by the network right after your approval.']);
      plan = { a, tx, need, from: from(), to: to(), sym: sym(), blocked: c.some((x) => x[0] === 'block'), at: Date.now() };
      $('#v-send').textContent = `${fmtUnits(a, dec(from()), 6)} ${sym()} on ${name(from())}`;
      $('#v-get').textContent = `${fmtUnits(A.received(sym(), from(), to(), a), dec(to()), 6)} ${sym()} on ${name(to())}`;
      $('#checks').replaceChildren(
        ...c.map(([l, title, d]) => {
          const li = el('li', `ck-${l}`);
          const i = el('span', 'ck-icon', ICONS[l]);
          i.setAttribute('aria-hidden', 'true');
          const b = el('div');
          b.append(el('strong', '', title), el('p', 'small', d));
          li.append(i, b);
          return li;
        })
      );
      root.querySelectorAll('[data-risk]').forEach((x) => {
        x.checked = false;
      });
      $('#sign-form').hidden = plan.blocked;
      $('#blocked').hidden = !plan.blocked;
      $('#sign-error').textContent = '';
      $('#password').value = '';
      ready();
      show('review');
    } catch (x) {
      $('#a-error').textContent = x.message;
    }
    setBusy(e.target, false);
    preview();
  });
  const accepted = () => [...root.querySelectorAll('[data-risk]')].every((x) => x.checked);
  const ready = () => {
    $('#sign-btn').disabled = !accepted();
  };
  root.querySelectorAll('[data-risk]').forEach((x) => x.addEventListener('change', ready));
  for (const x of ['#cancel', '#back'])
    $(x).addEventListener('click', () => {
      show('form');
      refresh();
    });

  $('#sign-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#sign-error');
    err.textContent = '';
    if (!plan || plan.blocked) return;
    if (!accepted()) {
      err.textContent = 'Read and tick the three boxes, or cancel.';
      return;
    }
    const pw = $('#password').value;
    if (!pw && !window.FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      return;
    }
    if (Date.now() - plan.at > 120_000) {
      err.textContent = 'These checks are more than 2 minutes old. Go back and review again.';
      return;
    }
    setBusy(e.target, true);
    $('#sending-title').textContent = 'Opening your wallet on this device…';
    show('sending');
    try {
      const wallet = await window.FW.unlock.wallet(pw, me.address);
      $('#password').value = '';
      await api('POST', '/api/anubis/accept', { accepted: true, version: cfg.riskVersion });
      await haveNetwork();
      const pr = provider(plan.from);
      const signer = wallet.connect(pr);
      const tok = A.TOKENS[plan.sym].at[plan.from][0];
      const { tx } = plan;
      const approve = async (n) => {
        const t = await signer.sendTransaction({ to: tok, data: ERC20.encodeFunctionData('approve', [A.BRIDGE, n]), chainId: plan.from });
        const r = await pr.waitForTransaction(t.hash, 1, 300_000);
        if (!r || r.status !== 1) throw new Error('The approval failed. Nothing was bridged.');
      };
      if (plan.need) {
        $('#sending-title').textContent = 'Approving the exact amount…';
        if (plan.need.reset) await approve(0n);
        await approve(plan.a);
      }
      $('#sending-title').textContent = 'Checking one last time…';
      await pr.estimateGas({ from: me.address, to: tx.to, data: tx.data, value: tx.value }).catch(() => {
        throw new Error('The network says the bridge would refuse this now. Nothing was bridged. Go back and try again.');
      });
      $('#sending-title').textContent = 'Signing the bridge…';
      const sent = await signer.sendTransaction({ to: tx.to, data: tx.data, value: BigInt(tx.value), chainId: plan.from });
      api('POST', '/api/anubis/follow', { hash: sent.hash, from: plan.from, to: plan.to, token: plan.sym }).catch(() => {});
      follow({ hash: sent.hash, from: plan.from, to: plan.to, sym: plan.sym });
    } catch (x) {
      err.textContent = x.shortMessage || x.message;
      show('review');
      if (x.unsure) {
        plan = null;
        setBusy(e.target, false);
        $('#sign-btn').disabled = true;
        return;
      }
    } // it may have left: never signed twice
    setBusy(e.target, false);
    ready();
  });

  // ---- after sending: the page can be closed; the last transfer is found again on this device ----
  const KEY = () => `fw-anubis-${me.address}`;
  const save = (v) => {
    try {
      if (v) localStorage.setItem(KEY(), JSON.stringify(v));
      else localStorage.removeItem(KEY());
    } catch {
      /* private mode */
    }
  };
  function follow(t) {
    save(t);
    show('sent');
    $('#sent-hash').textContent = t.hash;
    const x = t.from === A.CHAIN ? cfg.explorer : names.get(t.from).explorer;
    $('#sent-link').href = `${x}/tx/${t.hash}`;
    $('#claim').hidden = true;
    let n = 0;
    const tick = async () => {
      const r = await api('GET', `/api/anubis/arrival?from=${t.from}&to=${t.to}&token=${t.sym}&hash=${t.hash}`).catch(() => ({
        state: 'unknown',
      }));
      const say = (a, b) => {
        $('#sent-title').textContent = a;
        $('#sent-status').textContent = b;
      };
      if (r.state === 'arrived') {
        save(null);
        say('Arrived', `Your ${t.sym} is in your wallet on ${name(t.to)}.`);
        return;
      }
      if (r.state === 'failed') {
        save(null);
        say('Failed', 'The network refused the transaction. Your tokens did not move, only the network fee was spent.');
        return;
      }
      if (r.state === 'claim') {
        say(
          'Waiting on the other side',
          `The daily limit of the bridge was reached. ${fmtUnits(r.pending, A.TOKENS[t.sym].at[t.to][1], 6)} ${t.sym} waits for you on ${name(t.to)}: claim it here once the limit resets.`
        );
        $('#claim').hidden = false;
        $('#claim-btn').onclick = () => claim(t);
        return;
      }
      if (r.state === 'crossing')
        say(
          'On its way',
          `The transaction is confirmed on ${name(t.from)}. The bridge now carries it to ${name(t.to)}: ${t.to === A.CHAIN ? 'usually a few minutes' : 'usually about 2 hours'}. You can close this page and come back.`
        );
      else say('Sent', `Waiting for ${name(t.from)} to confirm…`);
      n += 1;
      if (n < 240) setTimeout(tick, t.to === A.CHAIN ? 8000 : 60_000);
      else
        say(
          'Still on its way',
          `This takes longer than expected. Keep this transaction number and ask the bridge's own support: Fort Wallet cannot move or refund it.`
        );
    };
    tick();
  }
  async function claim(t) {
    $('#claim-error').textContent = '';
    try {
      const w = await window.FW.unlock.wallet($('#claim-pw').value, me.address);
      $('#claim-pw').value = '';
      $('#claim-btn').disabled = true;
      if (t.to === A.CHAIN) await haveNetwork();
      const pr = provider(t.to);
      const s = await w
        .connect(pr)
        .sendTransaction({
          to: A.BRIDGE,
          data: A.ABI.encodeFunctionData('claimPending(bytes32,address)', [A.TOKENS[t.sym].id, me.address]),
          chainId: t.to,
        });
      await pr.waitForTransaction(s.hash, 1, 300_000);
      follow(t);
    } catch (x) {
      $('#claim-error').textContent = /Daily limit/i.test(x.message)
        ? 'The limit has not reset yet. Try again later.'
        : x.shortMessage || x.message;
    }
    $('#claim-btn').disabled = false;
  }
  $('#new').addEventListener('click', () => {
    save(null);
    show('form');
    refresh();
  });

  (async () => {
    let ch;
    [me, ch, cfg] = await Promise.all([api('GET', '/api/me'), getChains(), api('GET', '/api/anubis/config')]);
    names = new Map(ch.chains.filter((c) => cfg.from.includes(c.id)).map((c) => [c.id, c]));
    $('#a-net').replaceChildren(
      ...[...names.values()].map((c) => {
        const o = el('option', '', c.name);
        o.value = String(c.id);
        return o;
      })
    );
    window.FW.decorateSelect($('#a-net'), (v) => window.FW.netUrl(names.get(Number(v))));
    if (names.has(137)) $('#a-net').value = '137';
    // coming from Swap & Bridge: the same choices, still to be reviewed here
    const qs = new URLSearchParams(location.search);
    if (names.has(Number(qs.get('net')))) $('#a-net').value = qs.get('net');
    if (Object.hasOwn(A.TOKENS, qs.get('token') || '')) $('#a-token').value = qs.get('token');
    out = qs.get('dir') === 'out';
    const am = (qs.get('amount') || '').replace(',', '.');
    if (/^\d{1,20}(\.\d{1,18})?$/.test(am)) $('#a-amount').value = $('#a-token').value === 'DAI' ? am : am.replace(/(\.\d{6})\d+$/, '$1');
    $('#a-net').dispatchEvent(new Event('change'));
    window.FW.unlock.hint($('#password'));
    let old = null;
    try {
      old = JSON.parse(localStorage.getItem(KEY()) || 'null');
    } catch {
      /* private mode */
    }
    if (
      old &&
      /^0x[0-9a-f]{64}$/i.test(old.hash) &&
      A.routeOk(old.from, old.to) &&
      A.TOKENS[old.sym] &&
      (old.from === A.CHAIN || names.has(old.from)) &&
      (old.to === A.CHAIN || names.has(old.to))
    )
      follow(old);
    root.dataset.ready = '1';
  })().catch((e) => {
    $('#a-error').textContent = e.message;
  });
})();
