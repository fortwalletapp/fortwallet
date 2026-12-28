'use strict';
// "Pay without asking me, for everything": one form with limits in dollars, every network at once, two ways for the money to leave, one
// password. The signing is in xpay-rules.js. Its text and boxes are in views/pages.js (P.post, #x-all-form).
//   c: what the page already has: { me, st, net, autos, reload, signBox, ok, oops, el, link }
window.FWAll = (c, rules) => {
  const FW = window.FW;
  const { $, api, fmtUnits, usd } = FW;
  const { ethers } = window;
  const { el, link } = c;
  const SOL = rules.SOL;
  const DAY = 86_400_000;
  const form = $('#x-all-form');
  let data = null;
  let rows = [];
  let asked = 0;
  let locked = null; // locked: the method already in use. To change it, everything is switched off first
  const unit = (id) => (id === SOL ? 9 : 18);
  const inUsd = (raw, id, px) => (Number(raw) / 10 ** unit(id)) * px;
  const round = (v) => (v >= 0.01 ? `about ${usd(v)}` : 'less than $0.01');
  const coinsOf = (n) => (n === 1 ? `${n} coin` : `${n} coins`);
  const stocksOf = (n) => (n === 1 ? `${n} stock` : `${n} stocks`);
  const netsOf = (n) => (n === 1 ? `${n} network` : `${n} networks`);
  /** each part is a sentence of its own, so that it is translated by itself */
  const put = (node, ...parts) => node.replaceChildren(...parts.filter(Boolean).map((t) => document.createTextNode(t)));
  const way = () => document.querySelector('input[name=x-way]:checked').value;
  const num = (i) => {
    const n = FW.readNum($(i).value);
    return n && Number(n) > 0 ? Number(n) : null;
  };
  const limits = () => ({ each: num('#xl-each'), day: num('#xl-day'), until: Date.now() + Number($('#xl-days').value) * DAY });
  const about = (p) => [p.coins ? coinsOf(p.coins) : '', p.coins && p.stocks ? ', ' : '', p.stocks ? stocksOf(p.stocks) : ''];

  // ---- one network ----
  function make(n) {
    const net = c.net(n.chainId);
    const box = el('div', 'xl-net');
    box.dataset.id = String(n.chainId);
    const head = el('label', 'check');
    const tick = el('input');
    tick.type = 'checkbox';
    tick.checked = true;
    const name = el('span', 'xl-name');
    name.append(FW.netLabel(net));
    head.append(tick, name);
    const info = el('p', 'small muted xl-info');
    const say = el('p', 'small xl-say');
    say.setAttribute('role', 'status');
    const own = (n.coins || []).find((x) => rules.isCoin(x.token));
    const px = own && own.usd > 0 ? own.usd : null;
    const spare = px ? inUsd(BigInt(n.have || 0), n.chainId, px) : 0;
    const field = el('label', 'field xl-aside');
    const amount = el('input');
    amount.type = 'text';
    amount.inputMode = 'decimal';
    amount.autocomplete = 'off';
    amount.value = String(
      own && own.on && px ? Math.round(inUsd(BigInt(own.have), n.chainId, px)) : spare >= 4 ? Math.min(20, Math.floor(spare / 2)) : 0
    );
    field.append(el('span', '', `${net.symbol} to set aside, in dollars. You have ${usd(spare)}`), amount);
    const all = (n.coins || []).filter((x) => x.stock).length;
    const more = el('label', 'check xl-stocks');
    const stocks = el('input');
    stocks.type = 'checkbox';
    stocks.checked = true;
    const cost = px && n.gas ? round(inUsd(BigInt(n.gas) * 195_000n * BigInt(all), n.chainId, px)) : '?';
    more.append(
      stocks,
      el(
        'span',
        '',
        all > 50 ? `${stocksOf(all)} too: ${cost} of network fees, and one or two minutes` : `${stocksOf(all)} too: ${cost} of network fees`
      )
    );
    box.append(head, info, field, more, say);
    const r = {
      n,
      net,
      box,
      tick,
      plan: null,
      done: false,
      all,
      state: (t, bad) => {
        say.textContent = t || '';
        say.classList.toggle('x-warn', !!bad);
        if (bad && bad.gas) say.append(' ', link(`/app/gas?to=${n.chainId}`, 'Get gas'));
      },
    };
    r.fill = () => {
      const L = limits();
      const pocket = way() === 'pocket' || n.chainId === SOL;
      const aside = FW.readNum(amount.value);
      const p = (r.plan =
        n.why || !L.each || !L.day
          ? { why: n.why || 'limits', steps: [] }
          : pocket
            ? rules.plan(n, { ...L, aside: Number(aside) || 0, stocks: stocks.checked })
            : rules.planOwn(n, L));
      const no = {
        wallet: 'You have no wallet on this network yet.',
        silent: 'This network does not answer. Reload the page in a moment.',
        paused: 'Paused right now.',
        gas: `You need a little ${net.symbol} there, to pay the network fee.`,
        none: 'Nothing can be allowed here.',
        limits: 'Enter your limits first.',
      }[p.why];
      const fee = p.fee && p.usd ? round(inUsd(p.fee, n.chainId, p.usd)) : null;
      if (no) put(info, no);
      else if (!p.steps.length) put(info, 'Already done:', ' ', ...about(p), '.');
      else put(info, ...about(p), '. ', `Network fee: ${fee || '?'}.`);
      if (p.why === 'gas') info.append(' ', link(`/app/gas?to=${n.chainId}`, 'Get gas'));
      tick.disabled = !!p.why;
      if (p.why) tick.checked = false;
      else if (tick.dataset.off !== '1') tick.checked = true;
      box.classList.toggle('off', !tick.checked);
      field.hidden = !pocket || !!n.why || !px || p.why === 'gas';
      more.hidden = !(all && pocket && !p.why);
      if (!r.done)
        r.state(
          p.short
            ? `There is not enough ${net.symbol} for this amount and the fee: set less aside.`
            : p.other
              ? 'Your address already uses the code of another wallet app on this network. This replaces it.'
              : p.skipped && p.skipped.length
                ? `Left out for now: ${p.skipped.slice(0, 6).join(', ') + (p.skipped.length > 6 ? '…' : '')}`
                : '',
          p.short
        );
    };
    tick.addEventListener('change', () => {
      tick.dataset.off = tick.checked ? '' : '1';
      box.classList.toggle('off', !tick.checked);
      total();
    });
    for (const i of [amount, stocks])
      i.addEventListener(i === amount ? 'input' : 'change', () => {
        r.fill();
        total();
      });
    return r;
  }
  const chosen = () => rows.filter((r) => r.tick.checked && !r.plan.why);
  function total() {
    const l = chosen();
    const money = (k) => l.reduce((a, r) => a + (r.plan[k] && r.plan.usd ? inUsd(r.plan[k], r.n.chainId, r.plan.usd) : 0), 0);
    const add = money('add');
    put(
      $('#xl-total'),
      ...(l.length
        ? [
            netsOf(l.length),
            '. ',
            `Network fees: ${round(money('fee'))} in total.`,
            ' ',
            add >= 0.01 ? `Set aside: about ${usd(add)}.` : '',
          ]
        : [])
    );
  }
  function refill() {
    $('#xl-own').hidden = way() !== 'own';
    $('#xl-pocket').hidden = way() === 'own';
    for (const r of rows) r.fill();
    total();
  }
  async function load() {
    const turn = (asked += 1);
    if (!rows.length) $('#xl-nets').replaceChildren(el('p', 'muted', 'Reading the blockchains…'));
    const d = await api('GET', '/api/x/all');
    if (turn !== asked) return;
    data = d;
    if (d.plan) {
      $('#xl-each').value = String(d.plan.each);
      $('#xl-day').value = String(d.plan.day);
    }
    locked = d.plan && c.autos() && (c.autos().list.length || c.autos().own.length) ? d.plan.way : null;
    const canOwn = d.nets.some((n) => n.own);
    for (const i of document.querySelectorAll('input[name=x-way]')) {
      i.disabled = (i.value === 'own' && !canOwn) || (!!locked && i.value !== locked);
      if (locked) i.checked = i.value === locked;
    }
    $('#xl-locked').hidden = !locked;
    $('#xl-ways').hidden = !canOwn;
    const old = new Map(rows.map((r) => [r.n.chainId, r]));
    rows = d.nets.map((n) => {
      const r = make(n);
      const o = old.get(n.chainId);
      if (o && o.tick.dataset.off === '1') {
        r.tick.checked = false;
        r.tick.dataset.off = '1';
      }
      return r;
    });
    $('#xl-nets').replaceChildren(...rows.map((r) => r.box));
    refill();
  }

  // ---- the form ----
  const ticks = () => {
    const t = [...document.querySelectorAll('.xl-tick')].map((i) => i.checked);
    if (!t.every(Boolean)) throw new Error('Read the warning and tick the four boxes first.');
    return t;
  };
  const untick = () =>
    document.querySelectorAll('.xl-tick').forEach((i) => {
      i.checked = false;
    });
  const accept = () =>
    api('POST', '/api/x/all/accept', { version: data ? data.risk : c.autos().riskAll, common: c.st().risk, ticked: ticks() });
  async function go(w, say) {
    const L = limits();
    if (!L.each || !L.day) throw new Error('Enter the two limits as numbers.');
    if (L.each > data.most.each) throw new Error(`At most ${usd(data.most.each)} per tweet for now.`);
    if (L.day > data.most.day) throw new Error(`At most ${usd(data.most.day)} in 24 hours for now.`);
    if (L.day < L.each) throw new Error('The limit for 24 hours cannot be lower than the limit per tweet.');
    const list = chosen();
    if (!list.length) throw new Error('Choose at least one network.');
    const short = list.find((r) => r.plan.short);
    if (short)
      throw new Error(
        `There is not enough ${short.net.symbol} on ${short.net.name} for what you set aside. Set less aside, or untick this network.`
      );
    ticks();
    await accept();
    const xId = c.st().link.xId;
    let bad = 0;
    say('Signing…');
    await Promise.all(
      list.map(async (r) => {
        r.state(r.plan.steps.length ? 'Signing…' : 'Done');
        try {
          await rules.run(w, r.n, r.plan, xId, (d, of) => r.state(d >= of ? 'Waiting for the network…' : `${d} of ${of}`));
          r.done = true;
          r.state('Done');
        } catch (e) {
          bad += 1;
          r.state(
            e.gas ? `You need a little more ${r.net.symbol} there, to pay the network fee.` : rules.words(e),
            e.gas ? { gas: true } : true
          );
        }
      })
    );
    const expect = {};
    for (const r of list) if (r.done) expect[r.n.chainId] = r.plan.way === 'own' ? r.plan.list.length : r.plan.coins + r.plan.stocks;
    if (!Object.keys(expect).length) throw new Error('Nothing was switched on. Each network above says why.');
    say('Checking…');
    await api('POST', '/api/x/all/on', { ...L, way: way(), expect });
    await c.reload();
    if (bad) {
      await load();
      throw new Error(
        `Switched on for ${netsOf(Object.keys(expect).length)}. For the others, look at what is written there, then press the button again: it goes on where it stopped.`
      );
    }
    untick();
    close();
    c.ok('Switched on. From now on, a complete tweet pays by itself, in any coin or stock, within your limits.');
    $('#x-mode').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  /** `again`: only the warning changed. It is read and accepted again, the limits stay as they are: nothing to sign */
  function open(again = false) {
    $('#x-auto-form').hidden = true;
    form.hidden = false;
    $('#xl-what').hidden = again;
    $('#xl-sign').hidden = again;
    $('#xl-again').hidden = !again;
    if (again) return;
    rows = [];
    if (!form.dataset.ready) {
      form.dataset.ready = '1';
      for (const i of ['#xl-each', '#xl-day']) $(i).addEventListener('input', refill);
      $('#xl-days').addEventListener('change', refill);
      document.querySelectorAll('input[name=x-way]').forEach((i) => i.addEventListener('change', refill));
      form.addEventListener('submit', (e) => e.preventDefault());
      $('#xl-sign').replaceChildren(c.signBox('Allow everything, at my own risk', go, { danger: true, id: 'xl-pass' }));
    }
    load().catch((e) => {
      $('#xl-nets').replaceChildren(el('p', 'form-error', e.message));
    });
  }
  function close() {
    form.hidden = true;
  }
  $('#xl-accept').addEventListener('click', async (e) => {
    const b = e.target;
    c.oops();
    b.disabled = true;
    try {
      await accept();
      if (c.autos().mode !== 'auto') await api('POST', '/api/x/mode', { mode: 'auto' });
      untick();
      close();
      c.ok('Switched on. From now on, a complete tweet pays by itself, in any coin or stock, within your limits.');
      await c.reload();
    } catch (x) {
      c.oops(x.message);
      $('#x-error').scrollIntoView({ block: 'center', behavior: 'smooth' });
    } finally {
      b.disabled = false;
    }
  });

  // ---- what is on, and how it is switched off ----
  /** The summary, in place of hundreds of lines. null when this person did not choose everything at once. Someone who unlinked their X account, or
   *  stopped half way, gets it too: what is on the blockchain can always be removed from here */
  function summary() {
    const a = c.autos();
    const linked = !!c.st().link;
    if (!a.all && !a.own.length && !(a.list.length > 10) && (linked || !a.list.length)) return null;
    const p = a.all;
    const over = !!p && p.until < Date.now();
    const on = a.mode === 'auto' && linked && !over;
    const box = el('div', 'xl-on');
    box.append(
      el(
        'p',
        'label',
        on
          ? 'Your tweets can spend, without asking you:'
          : !linked
            ? 'Your X account is unlinked. These limits are still on the blockchain:'
            : over
              ? 'These limits have ended. Your tweets ask you first:'
              : 'Ready, but switched off:'
      )
    );
    if (p && !over)
      box.append(
        el('p', 'xl-big', `${usd(p.each)} per tweet, ${usd(p.day)} in 24 hours, all coins together`),
        el(
          'p',
          'small muted',
          `Until ${new Date(p.until).toLocaleDateString(undefined, { dateStyle: 'medium' })}. Spent in the last 24 hours: ${usd(p.used)}.`
        )
      );
    const list = el('ul', 'net-list xl-list');
    const lines = new Map();
    for (const id of new Set([...a.own.map((o) => o.chainId), ...a.list.map((x) => x.chainId)])) {
      const own = a.own.find((o) => o.chainId === id);
      const mine = a.list.filter((x) => x.chainId === id);
      const good = mine.filter((x) => x.on);
      const pot = mine.find((x) => rules.isCoin(x.token) && BigInt(x.have || 0) > 0n);
      const li = el('li');
      const d = el('div', 'grow');
      d.append(FW.netLabel(c.net(id)));
      const s = el('p', 'small muted');
      const parts = [];
      if (own)
        parts.push(
          ...(!own.known
            ? ['The network did not answer. Reload the page in a moment.']
            : own.on
              ? [own.coins.join(', '), own.stocks ? stocksOf(own.stocks) : '', 'straight from your wallet']
              : ['Not active here'])
        );
      if (mine.length) {
        const coins = good.filter((x) => !x.stock).map((x) => x.symbol);
        const st = good.filter((x) => x.stock).length;
        if (mine.some((x) => !x.known) && !good.length) parts.push('The network did not answer. Reload the page in a moment.');
        else parts.push(...(good.length ? [coins.join(', '), st ? stocksOf(st) : ''] : ['Not active here']));
        if (pot) parts.push(`${fmtUnits(pot.have, pot.decimals, 6)} ${pot.symbol} set aside`);
      }
      put(s, ...parts.filter(Boolean).flatMap((t, i) => (i ? [' · ', t] : [t])));
      const say = el('p', 'small xl-say');
      say.setAttribute('role', 'status');
      d.append(s, say);
      li.append(d);
      lines.set(id, say);
      list.append(li);
    }
    box.append(list);
    const row = el('div', 'cta-row');
    const more = el('button', 'btn btn-neutral btn-sm', 'Change or complete');
    more.type = 'button';
    more.addEventListener('click', () => {
      open();
      form.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    const off = el('button', 'btn btn-neutral btn-sm', 'Switch everything off');
    off.type = 'button';
    row.append(...(linked ? [more] : []), off);
    box.append(row);
    off.addEventListener('click', () => {
      close();
      row.replaceWith(
        c.signBox(
          'Switch everything off',
          async (w, say) => {
            if (a.mode === 'auto') await api('POST', '/api/x/mode', { mode: 'confirm' });
            say('Removing…'); // our server stops at once, then the blockchains, one signature for each network at least
            const bad = await rules.removeAll(w, a, (id) => (d, of, e, end) => {
              const t = lines.get(id);
              if (!t) return;
              t.textContent = e ? rules.words(e) : end ? 'Removed' : d >= of ? 'Waiting for the network…' : `${d} of ${of}`;
              t.classList.toggle('x-warn', !!e);
              if (e && e.gas) t.append(' ', link(`/app/gas?to=${id}`, 'Get gas'));
            });
            if (bad.length)
              throw new Error(
                'Your tweets ask you first again. But some limits are still on the blockchain: look at what is written above, then press the button again.'
              );
            c.ok('Everything is switched off and removed from the blockchains. Your tweets ask you first again.');
            await c.reload();
          },
          { danger: true, id: 'xl-off' }
        )
      );
    });
    return box;
  }
  return { open, close, summary };
};
