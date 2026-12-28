'use strict';
// "Where is my money?": the answers of lib/find.js, in plain words.
(function () {
  const { $, api, usd, chunk, setBusy } = window.FW;
  const { el } = window.FWMoves;
  const trim = (x) => {
    const [w, f = ''] = String(x).split('.');
    const lead = f.match(/^0*/)[0].length;
    const c = f.slice(0, w === '0' ? Math.max(6, lead + 3) : 6).replace(/0+$/, '');
    return w.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (c ? `.${c}` : '');
  };
  const when = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const sum = (l) => l.map((a) => `${trim(a.amount)} ${a.symbol}`).join(', ');
  const action = (label, run) => {
    const b = el('button', 'btn btn-safe btn-sm', label);
    b.type = 'button';
    const e = el('p', 'form-error');
    e.setAttribute('role', 'alert');
    b.addEventListener('click', async () => {
      b.disabled = true;
      e.textContent = '';
      try {
        await run();
        b.replaceWith(el('p', 'form-ok', 'Done. It is in your wallet now.'));
      } catch (x) {
        e.textContent = x.message;
        b.disabled = false;
      }
    });
    const w = el('div', 'fd-act');
    w.append(b, e);
    return w;
  };
  const showNet = (n) => action(`Show ${n.name} in my wallet`, () => api('POST', '/api/networks', { chainId: n.id }));
  const link = (href, text) => {
    const a = el('a', '', text);
    a.href = href;
    return a;
  };
  const box = (kind, title, ...rest) => {
    const d = el('div', `fd-box fd-${kind}`);
    d.append(el('strong', '', title));
    for (const x of rest) if (x) d.append(typeof x === 'string' ? el('p', '', x) : x);
    return d;
  };

  $('#fd-scan').addEventListener('click', async () => {
    const b = $('#fd-scan');
    const out = $('#fd-found');
    b.disabled = true;
    $('#fd-wait').hidden = false;
    $('#fd-scan-error').textContent = '';
    out.replaceChildren();
    try {
      const [r, x] = await Promise.all([api('POST', '/api/find/scan', {}), api('GET', '/api/x/summary').catch(() => ({ waiting: [] }))]);
      const l = [];
      for (const f of r.found)
        l.push(
          box(
            'yes',
            f.usd >= 0.01 ? `${usd(f.usd)} on ${f.name}` : `Something on ${f.name}`,
            sum(f.assets),
            'Your wallet did not show this network.',
            showNet(f)
          )
        );
      for (const w of x.waiting || [])
        l.push(box('yes', `${w.amount} ${w.symbol} sent with a tweet`, 'It waits for you.', link('/app/x#claims', 'Claim it')));
      for (const v of r.vaults) l.push(box('info', `In your vault on ${v.network}`, sum(v.assets), link('/app/vault', 'Open my vault')));
      for (const m of r.moving)
        l.push(
          box(
            'info',
            `${m.symbol} on its way to ${m.to}`,
            `You moved it to another network on ${when(m.at)}. A bridge takes from a few seconds to about 20 minutes.`
          )
        );
      for (const p of r.pending)
        l.push(
          box(
            'info',
            `One of your transactions is still waiting on ${p.network}`,
            `Sent on ${when(p.at)}.`,
            link('/app/history', 'See it in the history')
          )
        );
      if (r.small.n)
        l.push(
          box(
            'info',
            r.small.n === 1 ? '1 small amount is folded on your wallet page' : `${r.small.n} small amounts are folded on your wallet page`,
            'Tokens worth less than $1, or without a known price. Press "Show" under your balances to see them.',
            link('/app', 'Open my wallet')
          )
        );
      if (!r.found.length)
        l.unshift(
          box(
            'none',
            'Nothing hidden on the other networks',
            `${r.looked} networks were looked at. What you own is already on your wallet page.`
          )
        );
      if (r.silent.length) l.push(el('p', 'small muted', `These networks did not answer, try again later: ${r.silent.join(', ')}.`));
      out.replaceChildren(...l);
    } catch (e) {
      $('#fd-scan-error').textContent = e.message;
    }
    b.disabled = false;
    $('#fd-wait').hidden = true;
  });

  const person = (p) => {
    const w = el('p', 'mono small-addr', chunk(p));
    w.translate = false;
    return w;
  };
  function told(r, hash) {
    const n = r.network;
    const a = n.explorer ? link(`${n.explorer}/tx/${hash}`, 'See it on the network') : null;
    if (a) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'small';
    }
    const add = !n.shown && n.listed ? showNet(n) : null;
    if (r.state === 'pending')
      return box(
        'info',
        `On its way, on ${n.name}`,
        r.mine
          ? 'The network has it, but has not confirmed it yet. It goes to your address: nothing to do, just wait.'
          : 'The network has it, but has not confirmed it yet. Look again in a few minutes.',
        add,
        a
      );
    if (r.state === 'unsure')
      return box(
        'info',
        `It is in a block, on ${n.name}`,
        r.at
          ? `The network took it on ${when(r.at)}, but its free servers no longer give the details of transactions this old. The explorer says whether it succeeded, and what moved.`
          : 'The network took it, but its free servers no longer give the details of transactions this old. The explorer says whether it succeeded, and what moved.',
        add,
        a
      );
    if (r.state === 'failed')
      return box(
        'no',
        `This transaction failed, on ${n.name}`,
        r.mine
          ? 'Your money never left your wallet, except the network fee.'
          : 'The money never left the sender: ask them to send it again.',
        a
      );
    if (r.state === 'yours') {
      const mine = r.parts.filter((p) => p.mine === 'in');
      const odd = mine.find((p) => !p.known && p.token && /^0x/.test(p.token));
      return box(
        'yes',
        `It arrived: ${sum(mine)}`,
        r.at ? `It reached your address on ${n.name} on ${when(r.at)}.` : `It reached your address on ${n.name}.`,
        !n.shown ? 'Your wallet did not show this network.' : null,
        add,
        odd && n.shown
          ? 'This token is not in our lists. Anyone can create a token with any name: only show it if you know where it comes from.'
          : null,
        odd && n.shown
          ? action('Show this token in my wallet', () => api('POST', '/api/tokens', { chainId: n.id, address: odd.token }))
          : null,
        a
      );
    }
    if (r.state === 'sent') {
      const o = (r.parts || []).filter((p) => p.mine === 'out');
      return box(
        'info',
        o.length ? `You sent it: ${sum(o)}` : 'This is a transaction of yours',
        o[0] && o[0].to
          ? o[0].name
            ? `It went to ${o[0].name}, on ${n.name}, on ${when(r.at)}.`
            : `It went to this address, on ${n.name}, on ${when(r.at)}:`
          : `It was confirmed on ${n.name} on ${when(r.at)}.`,
        o[0] && o[0].to && !o[0].name ? person(o[0].to) : null,
        a
      );
    }
    const p = (r.parts || [])[0];
    if (!p)
      return box(
        'no',
        `No money moved in this transaction, on ${n.name}`,
        'It is another kind of operation. Ask the sender for the right transaction number.',
        a
      );
    return box(
      'no',
      `It went to someone else: ${sum(r.parts.slice(0, 1))}`,
      `It was sent on ${n.name} on ${when(r.at)}, to an address that is not yours:`,
      p.to ? person(p.to) : null,
      'Compare it with the address you gave. Only the owner of that address can send the money back.',
      a
    );
  }
  $('#fd-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = $('#fd-answer');
    const err = $('#fd-error');
    err.textContent = '';
    out.replaceChildren();
    const text = $('#fd-text').value.trim();
    if (!text) {
      err.textContent = 'Paste the transaction number first.';
      return;
    }
    setBusy(e.target, true);
    out.append(el('p', 'small muted', 'Looking at every network…'));
    try {
      const r = await api('POST', '/api/find/transaction', { text });
      if (r.state === 'found') out.replaceChildren(...r.list.map((x) => told(x, r.hash)));
      else if (r.state === 'my-address')
        out.replaceChildren(
          box(
            'info',
            'This is your own address',
            'It is not a transaction number, but it is a good sign: money sent to this address is yours. Use the search above to look at every network.'
          )
        );
      else if (r.state === 'address')
        out.replaceChildren(
          box(
            'info',
            r.name ? `This is the address of ${r.name}` : 'This is an address, not a transaction number',
            'Ask the sender for the transaction number: it is longer (64 characters after 0x).'
          )
        );
      else if (r.state === 'unread')
        out.replaceChildren(
          box(
            'info',
            'This does not look like a transaction number',
            'It should be a long text that starts with 0x, or a link to a site like Etherscan. A short number, or one with only digits, is an internal number of an exchange: ask it for the "transaction hash" or "TxID".'
          )
        );
      else
        out.replaceChildren(
          ...[
            box(
              'none',
              'No network knows this number',
              'It may be too recent: try again in a few minutes. Or the money left on a network that Fort Wallet does not know, such as Tron or TON: ask the sender which network was used.'
            ),
            r.silent.length ? el('p', 'small muted', `These networks did not answer, try again later: ${r.silent.join(', ')}.`) : null,
          ].filter(Boolean)
        );
    } catch (x) {
      out.replaceChildren();
      err.textContent = x.message;
    }
    setBusy(e.target, false);
  });
})();
