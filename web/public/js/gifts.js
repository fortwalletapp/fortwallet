'use strict';
// "Claim" (lib/hunt.js, lib/season.js): the chest of the day, the badge, the chests found in Fort City. A chest that was opened is a pass for this wallet: the browser puts it in a transaction,
// signs it on this device, and the contract sends the tokens to the wallet that the pass names. What the server says can only fail: it cannot send anything elsewhere.
(function () {
  const FW = window.FW;
  const { $, api, fmtUnits, usd } = FW;
  const { ethers } = window;
  const H = window.FWHunt;
  const root = $('#gf');
  if (!root || !H) return;
  const ABI = new ethers.Interface(H.ABI);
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
  const n0 = (x) => Number(x).toLocaleString('en-US');
  const whole = (r, d) => Number(BigInt(r) / 10n ** BigInt(d));
  const said = (r, p) => `${fmtUnits(BigInt(r), p.decimals, 2)} $${p.symbol}`;
  const lang = document.documentElement.lang || undefined;
  const day = (t) => new Date(t).toLocaleDateString(lang, { dateStyle: 'medium' });
  const hour = (t) => new Date(t).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  const wait = (ms) =>
    new Promise((ok) => {
      setTimeout(ok, ms);
    });
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const FROM = (p) => (p.kind === 'day' ? 'Chest of the day' : p.kind.startsWith('q-') ? 'A quest' : 'Found in Fort City');
  let v = null;
  let busy = false;
  const worth = (r, p) => (v && v.usd ? (Number(r) / 10 ** p.decimals) * v.usd : 0);
  const W1 = { swap: 'Swap', bridge: 'Bridge', send: 'Sent', receive: 'Received' };
  const DID = { swap: 'You made a swap', bridge: 'You made a bridge', send: 'You sent money', receive: 'You received money' };

  // ---------------- what the page shows ----------------
  function drawDay() {
    const g = v.gift;
    const card = $('#gf-day');
    card.hidden = g.state === 'off';
    if (g.state === 'off') return;
    card.className = `card gf-day is-${g.state}`;
    const p = { symbol: g.symbol, decimals: g.decimals };
    const num = $('#gf-n');
    num.replaceChildren(n0(whole(g.raw, g.decimals)), ' ', el('span', '', `$${g.symbol}`));
    const title = $('#gf-title');
    const text = $('#gf-text');
    text.textContent = '';
    const ready = g.state === 'ready';
    $('#gf-open').hidden = !ready;
    $('#gf-ways').hidden = g.state !== 'none';
    $('#gf-pic').disabled = !ready;
    const left = g.ends - v.now;
    const h = Math.floor(left / 3600_000);
    const m = Math.floor((left % 3600_000) / 60_000);
    title.textContent = {
      none: 'The chest of the day',
      ready: 'Your chest is here',
      held: 'Your chest is open',
      done: 'Taken for today',
      lost: 'Taken for today',
      full: 'All gone for today',
      place: 'Already opened from here',
    }[g.state];
    if (g.state === 'none')
      text.append(
        el('span', '', `Swap, bridge, send or receive $${g.usd} or more today, with any token. Your chest opens here a minute later.`)
      );
    else if (ready)
      text.append(el('span', '', `${DID[g.op.kind]} today, at ${hour(g.op.at)}.`), ' ', el('span', '', 'This chest is yours: open it.'));
    else if (g.state === 'held') text.append(el('span', '', 'Take what is inside to your wallet, just above.'));
    else if (g.state === 'done')
      text.append(el('span', '', `${said(g.net, p)} went to your wallet.`), ' ', el('span', '', 'Another chest waits for you tomorrow.'));
    else if (g.state === 'full') text.append(el('span', '', 'Others came first. New chests arrive tomorrow.'));
    else if (g.state === 'place')
      text.append(
        el('span', '', 'A chest was already opened today from this internet connection. Come back tomorrow, or from another one.')
      );
    $('#gf-left').textContent =
      ready || g.state === 'none' ? `Until midnight, UTC: ${h} h ${m} min left.` : `The next one in ${h} h ${m} min.`;
    $('#gf-pic').setAttribute('aria-label', 'Open the chest of the day');
  }
  function drawBadge() {
    const b = v.badge;
    const L = H.LEVELS[b.level];
    $('#gf-medal').src = `/img/badges/${L.k}.webp`;
    $('#gf-lvname').textContent = H.NAMES[L.k];
    $('#gf-points').textContent = b.points === 1 ? '1 point' : `${n0(b.points)} points`;
    const from = L.at;
    const to = b.next ? b.next.at : b.points || 1;
    const k = b.next ? Math.min(1, Math.max(0, (b.points - from) / (to - from))) : 1;
    const bar = $('#gf-bar');
    bar.firstElementChild.style.width = `${(k * 100).toFixed(1)}%`;
    bar.setAttribute('aria-label', `${Math.round(k * 100)}%`);
    if (b.next) {
      const need = b.next.at - b.points;
      const days = Math.max(1, Math.ceil(need / H.pointsOf(H.DAY_OPS)));
      $('#gf-next').textContent =
        days === 1
          ? `${n0(need)} points before ${H.NAMES[H.LEVELS[b.next.level].k]}: one day with three operations.`
          : `${n0(need)} points before ${H.NAMES[H.LEVELS[b.next.level].k]}: ${days} days with three operations.`;
    } else $('#gf-next').textContent = 'You have the highest badge.';
    for (const li of $('#gf-lv').children) {
      const i = H.LEVELS.findIndex((x) => x.k === li.dataset.k);
      li.classList.toggle('on', i === b.level);
      li.classList.toggle('had', i <= b.level);
    }
    const t = b.today;
    $('#gf-today').replaceChildren(
      ...Array.from({ length: H.DAY_OPS }, (_, i) => {
        const o = t.ops[i];
        const li = el('li', o ? 'on' : '');
        li.append(el('span', '', o ? W1[o.kind] : 'To do'));
        if (o) li.append(' ', raw('span', '', usd(o.usd)));
        return li;
      })
    );
  }
  function drawCity() {
    const c = v.chests;
    const card = $('#gf-city');
    if (!card) return;
    card.hidden = !c.on;
    if (!c.on) return;
    $('#gf-cityn').textContent = `${n0(c.n)} of ${n0(c.of)} chests left`;
    $('#gf-citytext').textContent = c.today
      ? 'You opened a chest today. Come back tomorrow for another one.'
      : c.n === 0
        ? 'Every chest was found. The team will hide others.'
        : 'The first who finds one opens it: one a day for each person.';
    const first = c.need > 0 && !v.badge.points;
    /* they have not done it yet */ $('#gf-need-some').hidden = !(first && c.need < c.n);
    $('#gf-need-all').hidden = !(first && c.need >= c.n);
    for (const li of $('#gf-kinds').children) {
      const n = c.by[li.dataset.k] || 0;
      const all = c.all[li.dataset.k] || n;
      li.classList.toggle('is-out', !n);
      li.querySelector('[data-left]').textContent = n ? `${n0(n)} of ${n0(all)} left` : 'All found';
    }
  }
  let chosen = null;
  function drawWait() {
    const l = v.waiting;
    const card = $('#gf-wait');
    card.hidden = !l.length;
    if (!l.length) {
      chosen = null;
      return;
    }
    if (!l.some((p) => p.id === chosen)) chosen = l[0].id;
    $('#gf-waits').replaceChildren(
      ...l.map((p) => {
        const row = el('div', 'gf-row');
        const i = el('img');
        i.src = `/img/chest/${p.look}-open-s.webp`;
        i.alt = '';
        i.width = 148;
        i.height = 130;
        const d = el('div');
        const s = raw('strong', '', said(p.net, p));
        const w = worth(p.net, p);
        d.append(
          s,
          el(
            'span',
            'small muted',
            p.state === 'sent' ? 'On its way to your wallet…' : `${FROM(p)}, to take before ${day(p.until * 1000)}, ${hour(p.until * 1000)}`
          )
        );
        if (w >= 0.01) d.append(' ', raw('span', 'small muted', `(${usd(w)})`));
        row.append(i, d);
        if (l.length > 1 && p.state === 'held') {
          const b = el('button', 'btn btn-sm btn-neutral', p.id === chosen ? 'Chosen' : 'Choose');
          b.type = 'button';
          b.setAttribute('aria-pressed', String(p.id === chosen));
          b.addEventListener('click', () => {
            chosen = p.id;
            drawWait();
          });
          row.append(b);
        }
        return row;
      })
    );
    const p = l.find((x) => x.id === chosen);
    $('#gf-form').hidden = p.state !== 'held';
    if (!busy) $('#gf-go').textContent = `Take ${said(p.net, p)} to my wallet`;
    $('#gf-fee').textContent =
      `${said(H.partOf(p.raw), p)} go to Fort Wallet (0.5%). Your wallet pays the network fee: keep a little ${p.coin} on ${p.network}.`;
    FW.unlock.hint($('#gf-pass'));
  }
  function drawPast() {
    const l = v.past;
    $('#gf-past').hidden = !l.length;
    $('#gf-list').replaceChildren(
      ...l.slice(0, 40).map((p) => {
        const li = el('li');
        const d = el('div');
        d.append(raw('strong', '', said(p.net, p)), el('p', 'small muted', `${FROM(p)}, ${day(p.doneAt || p.at)}`));
        li.append(d);
        if (p.hash && p.explorer) {
          const a = el('a', 'btn btn-ghost btn-sm', 'See it');
          a.href = `${p.explorer}/tx/${p.hash}`;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          li.append(a);
        }
        return li;
      })
    );
  }
  const draw = () => {
    drawDay();
    drawBadge();
    drawCity();
    drawWait();
    drawPast();
    const more = document.querySelector('.tabbar a[href="/app/menu"]');
    if (more) more.classList.toggle('has-gift', v.gift.state === 'ready' || v.waiting.some((p) => p.state === 'held'));
    root.dataset.ready = '1';
  };
  async function load() {
    try {
      v = await api('GET', '/api/hunt');
      $('#gf-error').textContent = '';
      draw();
    } catch (e) {
      $('#gf-error').textContent = e.message;
    }
  }

  // ---------------- from the chest to the wallet ----------------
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
  /** signs on this device and sends. Returns when the network has confirmed it */
  async function take(p, pw, say) {
    if (!p.pass) throw new Error('This chest is not open any more. Reload the page.');
    const list = (await window.FWWallets.list.catch(() => ({ wallets: [] }))).wallets || [];
    const own = list.find((w) => same(w.address, p.wallet));
    if (!own) throw new Error('This chest was opened for a wallet that is not in your account any more.');
    const w = await FW.unlock.wallet(pw, p.wallet, { id: own.id });
    const pr = FW.provider(p.chainId);
    const tx = { to: p.contract, data: ABI.encodeFunctionData('open', [p.treasure, p.parcel, p.wallet, p.until, p.pass]) };
    const poor = `This wallet needs a little ${p.coin} on ${p.network} to pay the network fee.`;
    let gas;
    try {
      await pr.call({ from: p.wallet, ...tx });
      gas = await pr.estimateGas({ from: p.wallet, ...tx });
    } catch (x) {
      const why = H.NO[reason(x)];
      throw new Error(why || (/insufficient|funds/i.test(x.message) ? poor : 'The network refuses it for now. Try again in a moment.'));
    }
    let s;
    try {
      s = await w.connect(pr).sendTransaction({ ...tx, gasLimit: (gas * 14n) / 10n, chainId: p.chainId });
    } catch (x) {
      throw new Error(/insufficient|funds/i.test(x.message) ? poor : x.shortMessage || x.message);
    }
    say('On its way…');
    api('POST', '/api/hunt/sent', { id: p.id, hash: s.hash }).catch(() => {});
    const r = await pr.waitForTransaction(s.hash, 1, 120_000).catch(() => null);
    if (!r) throw new Error('The network has not answered yet. Reload the page before you try again.');
    if (r.status !== 1) throw new Error('The network refused it. Nothing was taken: try again.');
    await api('POST', '/api/hunt/sent', { id: p.id, hash: s.hash }).catch(() => {});
    document.dispatchEvent(new Event('fw-moved'));
    try {
      if (window.parent !== window) window.parent.postMessage({ fw: 'chest', id: p.id }, location.origin);
    } catch {
      /* not in the town */
    }
    return s.hash;
  }
  const locked = () => !FW.unlock.left();
  $('#gf-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const err = $('#gf-err');
    err.textContent = '';
    const p = v.waiting.find((x) => x.id === chosen);
    const pw = $('#gf-pass').value;
    if (!pw && locked()) {
      err.textContent = 'Enter your password to sign.';
      $('#gf-pass').focus();
      return;
    }
    const b = $('#gf-go');
    busy = true;
    b.disabled = true;
    b.textContent = 'Signing on this device…';
    try {
      await take(p, pw, (t) => {
        b.textContent = t;
      });
      $('#gf-pass').value = '';
      const ok = $('#gf-ok');
      ok.textContent = `${said(p.net, p)} are in your wallet.`;
      ok.hidden = false;
      busy = false;
      await load();
    } catch (x) {
      err.textContent = x.shortMessage || x.message;
    } finally {
      busy = false;
      b.disabled = false;
      if (v.waiting.length) drawWait();
    }
  });
  /** the chest opens on the whole screen, and what is in it is taken from there */
  function openIt(p) {
    const note = [el('span', '', `${said(p.net, p)} reach your wallet: 0.5% goes to Fort Wallet, and you pay the network fee.`)];
    window.FWOpen.show({
      look: p.look,
      amount: whole(p.raw, p.decimals),
      symbol: p.symbol,
      note,
      onClose: () => {
        load();
      },
      act: (slot, api1) => {
        const f = el('form');
        f.noValidate = true;
        f.className = 'oc-act';
        const lab = el('label', 'field');
        lab.htmlFor = 'oc-pass';
        const i = el('input');
        i.id = 'oc-pass';
        i.type = 'password';
        i.autocomplete = 'current-password';
        lab.append(el('span', '', 'Password'), i);
        lab.hidden = !locked();
        const err = el('p', 'form-error');
        err.setAttribute('role', 'alert');
        const b = el('button', 'btn oc-claim btn-block', `Claim ${said(p.net, p)}`);
        b.type = 'submit';
        const later = el('button', 'btn btn-ghost btn-sm', 'Later');
        later.type = 'button';
        later.addEventListener('click', api1.close);
        f.append(lab, err, b, later);
        slot.append(f);
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          err.textContent = '';
          if (lab.hidden && locked()) lab.hidden = false;
          if (!i.value && locked()) {
            err.textContent = 'Enter your password to sign.';
            i.focus();
            return;
          }
          b.disabled = true;
          later.hidden = true;
          const was = b.textContent;
          b.textContent = 'Signing on this device…';
          try {
            await take(p, i.value, (t) => {
              b.textContent = t;
            });
            i.value = '';
            api1.done();
            api1.note.textContent = '';
            const ok = el('p', 'oc-ok', `${said(p.net, p)} are in your wallet.`);
            ok.setAttribute('role', 'status');
            const bye = el('button', 'btn btn-neutral btn-block', 'Close');
            bye.type = 'button';
            bye.addEventListener('click', api1.close);
            slot.replaceChildren(ok, bye);
            bye.focus();
          } catch (x) {
            err.textContent = x.shortMessage || x.message;
            b.textContent = was;
            b.disabled = false;
            later.hidden = false;
          }
        });
      },
    });
  }
  async function openDay() {
    if (busy || !v || v.gift.state !== 'ready') return;
    busy = true;
    const b = $('#gf-open');
    b.disabled = true;
    $('#gf-error').textContent = '';
    window.FWOpen.warm();
    try {
      const p = await api('POST', '/api/hunt/day', {});
      openIt(p);
    } catch (e) {
      $('#gf-error').textContent = e.message;
      load();
    } finally {
      busy = false;
      b.disabled = false;
    }
  }
  $('#gf-open').addEventListener('click', openDay);
  $('#gf-pic').addEventListener('click', openDay);

  document.addEventListener('fw-gift', () => load()); /* a quest was done, just below (js/quests.js) */
  (async () => {
    await load();
    if (!v) return;
    const want = Number(new URLSearchParams(location.search).get('take'));
    if (want && v.waiting.some((p) => p.id === want)) {
      chosen = want;
      drawWait();
      $('#gf-wait').scrollIntoView({ block: 'start' });
    }
    if (v.gift.state === 'ready') {
      const idle = window.requestIdleCallback || ((f) => setTimeout(f, 900));
      idle(() => {
        window.FWOpen.ready({ look: H.lookOf(whole(v.gift.raw, v.gift.decimals)) });
      });
    }
    for (;;) {
      await wait(document.hidden ? 60_000 : v && v.waiting.some((p) => p.state === 'sent') ? 4000 : 20_000);
      if (!busy && !document.documentElement.classList.contains('has-oc') && !document.activeElement.closest('#gf-form')) await load();
    }
  })();
})();
