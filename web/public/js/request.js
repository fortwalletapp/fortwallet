'use strict';
// Asking for money (lib/asks.js): one person, or a bill shared between several.
(function () {
  const { $, api, readNum, unclear } = window.FW;
  const { el } = window.FWMoves;
  let handle = null;
  let timer = null;
  const day = (t) => new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const url = (a) => `${location.origin}/pay/${a.id}`;
  const split = () => $('input[name=rq-kind]:checked').value === 'split';
  const digits = () => ({ USD: 2, ETH: 8, BNB: 8, POL: 6, SOL: 9, BTC: 8 })[$('#rq-unit').value] || 2;
  /** the share of each person, rounded up to the last digit so that the bill is always covered */
  function share() {
    const n = readNum($('#rq-amount').value);
    const p = Number($('#rq-people').value);
    if (n === null || !(Number(n) > 0)) return null;
    if (!split()) return n;
    if (!Number.isInteger(p) || p < 2 || p > 21) return null;
    const k = 10n ** BigInt(digits());
    const [w, f = ''] = n.split('.');
    if (f.length > digits()) return null;
    const total = BigInt(w || '0') * k + BigInt(f.padEnd(digits(), '0') || '0');
    const each = (total + BigInt(p) - 1n) / BigInt(p);
    return window.FWPay.dec(each, digits());
  }
  const said = (x) => ($('#rq-unit').value === 'USD' ? `$${Number(x).toFixed(2)}` : `${x} ${$('#rq-unit').value}`);
  function draw() {
    const s = split();
    $('#rq-split').hidden = !s;
    $('#rq-amount-label').textContent = s ? 'Total of the bill' : 'Amount';
    const x = share();
    const p = Number($('#rq-people').value);
    $('#rq-share').textContent =
      s && x ? (p === 2 ? `The other person pays ${said(x)}.` : `Each of the ${p - 1} others pays ${said(x)}.`) : '';
    $('#rq-unit-note').textContent =
      $('#rq-unit').value === 'USD'
        ? 'They can pay in USDC, USDT or USDG, on the network they like: it always reaches you.'
        : 'They can pay on any network where this coin exists: it always reaches you.';
  }
  ['input', 'change'].forEach((ev) => $('#rq-form').addEventListener(ev, draw));
  try {
    $('#rq-name').value = localStorage.getItem('fw-ask-name') || '';
  } catch {
    /* private mode */
  }

  async function copy(b, text) {
    await navigator.clipboard.writeText(text);
    const t = b.textContent;
    b.textContent = 'Copied';
    setTimeout(() => {
      b.textContent = t;
    }, 1500);
  }
  function sharing(a) {
    // the link, its QR code, and the phone's own "share"
    const w = el('div', 'rq-link');
    const q = el('div', 'qr');
    q.append(window.FWPay.qr(url(a)));
    const t = el('p', 'mono small rq-url', url(a));
    t.translate = false;
    const row = el('div', 'cta-row');
    const c = el('button', 'btn btn-safe btn-sm', 'Copy the link');
    c.type = 'button';
    c.addEventListener('click', () => copy(c, url(a)).catch(() => {}));
    row.append(c);
    if (navigator.share) {
      const s = el('button', 'btn btn-neutral btn-sm', 'Share');
      s.type = 'button';
      s.addEventListener('click', () => navigator.share({ title: 'Fort Wallet', url: url(a) }).catch(() => {}));
      row.append(s);
    }
    w.append(q, t, row);
    return w;
  }
  const STATES = {
    open: ['Waiting', 'stamp-neutral'],
    done: ['Paid', 'stamp-safe'],
    closed: ['Closed', 'stamp-neutral'],
    late: ['Expired', 'stamp-neutral'],
  };
  function card(a) {
    const li = el('li', 'rq');
    const d = el('details');
    const s = el('summary');
    const text = el('span', 'mv-text');
    text.append(el('strong', '', a.people > 1 ? `${a.said} × ${a.people}` : a.said));
    const sub = el('span', 'small muted');
    if (a.note) {
      const n = el('span', '', a.note);
      n.translate = false;
      sub.append(n, document.createTextNode(' · '));
    }
    sub.append(document.createTextNode(day(a.at)));
    text.append(sub);
    const right = el('span', 'mv-right');
    const [word, cls] = STATES[a.state] || STATES.open;
    right.append(el('span', `stamp ${cls}`, word));
    if (a.people > 1) right.append(el('span', 'small muted', `${a.paid} of ${a.people} paid`));
    s.append(text, right);
    d.append(s);
    let drawn = false;
    d.addEventListener('toggle', () => {
      if (!d.open || drawn) return;
      drawn = true;
      d.append(inside(a));
    });
    li.append(d);
    return li;
  }
  function inside(a) {
    const box = el('div', 'mv-more rq-more');
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const act = (label, cls, path, body, ask) => {
      const b = el('button', `btn btn-sm ${cls}`, label);
      b.type = 'button';
      let sure = false;
      b.addEventListener('click', async () => {
        if (ask && !sure) {
          sure = true;
          b.textContent = ask;
          return;
        }
        b.disabled = true;
        err.textContent = '';
        try {
          await api('POST', path, { id: a.id, ...body });
          await load();
        } catch (x) {
          err.textContent = x.message;
          b.disabled = false;
        }
      });
      return b;
    };
    if (a.reported) box.append(el('p', 'note-box small', 'Several people reported this request. Payers see a warning on it.'));
    if (a.pays.length) {
      const l = el('ul', 'rq-pays');
      for (const p of a.pays) {
        const i = el('li');
        const n = el(
          'span',
          '',
          p.state === 'hand'
            ? p.name || 'Marked as paid by you'
            : p.name || (p.payer ? `${p.payer.slice(0, 6)}…${p.payer.slice(-4)}` : 'Someone')
        );
        if (p.name) n.translate = false;
        const r = el('span', 'small muted', p.state === 'seen' ? 'On its way' : day(p.at));
        i.append(n, r, act('Not this one', 'btn-ghost', '/api/asks/undo', { hash: p.hash }));
        l.append(i);
      }
      box.append(l);
    }
    if (a.state === 'open') box.append(sharing(a));
    const row = el('div', 'cta-row');
    if (a.state === 'open')
      row.append(act('Mark one as paid', 'btn-neutral', '/api/asks/hand'), act('Close this request', 'btn-neutral', '/api/asks/close'));
    else row.append(act('Delete', 'btn-danger', '/api/asks/delete', {}, 'Delete it for good?'));
    box.append(row, err);
    return box;
  }
  async function load(quiet = false) {
    const r = await api('GET', '/api/asks');
    handle = r.handle;
    $('#rq-x-row').hidden = !handle;
    $('#rq-x-text').textContent = handle ? `Show that I am @${handle} on X (checked by Fort Wallet)` : '';
    if (quiet && $('#rq-list details[open]')) return r;
    $('#rq-list').replaceChildren(...(r.asks.length ? r.asks.map(card) : [el('li', 'muted', 'No request yet.')]));
    for (const o of $('#rq-unit').options) o.hidden = o.disabled = !r.units.includes(o.value);
    clearTimeout(timer);
    if (r.asks.some((a) => a.state === 'open') && !document.hidden) timer = setTimeout(() => load(true).catch(() => {}), 20_000);
    return r;
  }
  $('#rq-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#rq-error');
    err.textContent = '';
    const amount = share();
    if (!amount) {
      err.textContent = unclear($('#rq-amount').value)
        ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
        : split()
          ? 'Enter the total and the number of people (2 to 21).'
          : 'Enter an amount.';
      return;
    }
    const b = $('#rq-form button[type=submit]');
    b.disabled = true;
    try {
      const { ask } = await api('POST', '/api/asks', {
        unit: $('#rq-unit').value,
        amount,
        people: split() ? Number($('#rq-people').value) - 1 : 1,
        name: $('#rq-name').value,
        note: $('#rq-note').value,
        showX: !!handle && $('#rq-x').checked,
      });
      try {
        localStorage.setItem('fw-ask-name', $('#rq-name').value.trim());
      } catch {
        /* private mode */
      }
      $('#rq-new-text').textContent =
        ask.people > 1 ? `Send this link to the ${ask.people} people: each pays ${ask.said}.` : `Send this link: it asks for ${ask.said}.`;
      $('#rq-new-link').replaceChildren(sharing(ask));
      $('#rq-new').hidden = false;
      $('#rq-form').hidden = true;
      $('#rq-new').scrollIntoView({ block: 'start', behavior: 'smooth' });
      $('#rq-amount').value = '';
      $('#rq-note').value = '';
      draw();
      await load();
    } catch (x) {
      err.textContent = x.message;
    }
    b.disabled = false;
  });
  $('#rq-again').addEventListener('click', () => {
    $('#rq-new').hidden = true;
    $('#rq-form').hidden = false;
  });
  draw();
  load().catch(() => {
    $('#rq-list').replaceChildren(el('li', 'muted', 'Could not load your requests. Reload the page.'));
  });
})();
