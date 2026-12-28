'use strict';
// The page a request opens (/pay/<number>): who asks, how much, for what, and the ways to pay. The words come from the person who asks: they
// are shown as such, never as ours.
(function () {
  const { $, api, usd, chunk } = window.FW;
  const id = (location.pathname.match(/^\/pay\/([2-9A-HJ-NP-Za-km-z]{16})\/?$/) || [])[1];
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  let ask = null;
  let before = null;
  let timer = null;
  const show = (step) =>
    document.querySelectorAll('[data-pay]').forEach((e) => {
      e.hidden = e.dataset.pay !== step;
    });
  function over(title, text) {
    $('#py-over-title').textContent = title;
    $('#py-over-text').textContent = text;
    show('over');
  }
  function way() {
    return ask.ways[Number($('#py-way').value)] || ask.ways[0];
  }
  function other() {
    const w = way();
    $('#py-qr').replaceChildren(window.FWPay.qr(window.FWPay.link(w, ask.name)));
    $('#py-open').href = window.FWPay.link(w, ask.name);
    $('#py-to').textContent = chunk(w.to);
    $('#py-exact').textContent = `${window.FWPay.dec(w.raw, w.decimals)} ${w.symbol}`;
    $('#py-net').textContent = w.network;
  }
  function draw() {
    $('#py-name').textContent = ask.name;
    $('#py-amount').textContent = ask.said;
    $('#py-usd').textContent = ask.unit !== 'USD' && ask.usd ? `about ${usd(ask.usd)}` : '';
    $('#py-note').hidden = !ask.note;
    $('#py-note').textContent = ask.note || '';
    $('#py-handle').hidden = !ask.handle;
    $('#py-handle-name').textContent = ask.handle ? `@${ask.handle}` : '';
    $('#py-reported').hidden = !ask.reported;
    $('#py-count').hidden = ask.people < 2;
    $('#py-count').textContent = `${ask.paid} of ${ask.people} people have paid.`;
    if (ask.state === 'done')
      return over('Already paid', ask.people > 1 ? 'Everyone has paid this request. Thank you.' : 'This request was paid. Thank you.');
    if (ask.state === 'closed') return over('This request is closed', 'The person who asked does not need this money any more.');
    if (ask.state === 'late') return over('This request has expired', 'Ask for a new link if you still want to pay.');
    if (!$('#py-way').options.length) {
      $('#py-way').replaceChildren(
        ...ask.ways.map((w, i) => {
          const o = el('option', '', `${w.symbol} · ${w.network}`);
          o.value = String(i);
          return o;
        })
      );
      other();
    }
    $('#py-mine').hidden = !ask.mine;
    $('#py-go').href = `/app/send?ask=${id}`;
    show('ask');
    return undefined;
  }
  async function load() {
    clearTimeout(timer);
    if (!id) return over('This link is not complete', 'Ask for it again, or copy it once more.');
    try {
      ask = await api('GET', `/api/ask/${id}`);
    } catch (e) {
      return e.status === 404
        ? over('This request does not exist any more', 'Ask for a new link if you still want to pay.')
        : over('No connection', e.message);
    }
    const more = before !== null && ask.paid > before;
    if (more && ask.people < 2) {
      over('Paid. Thank you!', `${ask.name} has been told.`);
      return undefined;
    }
    if (more) $('#py-just').hidden = false;
    /* a shared bill: it may be the payment of someone else */ before = ask.paid;
    draw();
    if (ask.state === 'open') timer = setTimeout(() => load(), document.hidden ? 60_000 : 12_000);
    return undefined;
  }
  $('#py-way').addEventListener('change', other);
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-py]');
    if (!b || !ask) return;
    const w = way();
    await navigator.clipboard.writeText(b.dataset.py === 'to' ? w.to : window.FWPay.dec(w.raw, w.decimals));
    const t = b.textContent;
    b.textContent = 'Copied';
    setTimeout(() => {
      b.textContent = t;
    }, 1500);
  });
  $('#py-report').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await api('POST', `/api/ask/${id}/report`, {});
      e.target.replaceWith(el('span', '', 'Reported. Thank you: do not pay it.'));
    } catch {
      e.target.disabled = false;
    }
  });
  load();
})();
