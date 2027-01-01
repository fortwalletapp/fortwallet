'use strict';
// One line of the history (lib/history.js), the same on the wallet page and on the History page: what moved, with whom, when, for how much.
// An address nobody knows is never offered for copying: swindlers plant such lines so that people send money to them later.
(function () {
  const FW = window.FW;
  const { api, usd } = FW;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const trim = (x) => {
    const [w, f = ''] = String(x).split('.');
    const lead = f.match(/^0*/)[0].length;
    const cut = f.slice(0, w === '0' ? Math.max(6, lead + 3) : 6).replace(/0+$/, '');
    return `${w.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${cut ? `.${cut}` : ''}`;
  };
  const said = (l) => l.map((m) => `${trim(m.amount)} ${m.symbol}`).join(' + ');
  const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const day = (t) => new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const name = (w) => (w.name ? (w.kind === 'you' ? 'you' : w.name) : short(w.address));
  function title(e) {
    if (e.tried) return `Not sent: ${e.tried}`;
    const o = said(e.moves.filter((m) => m.dir === 'out'));
    const i = said(e.moves.filter((m) => m.dir === 'in'));
    if (e.kind === 'swap' || e.kind === 'bridge')
      return o && i
        ? `Swapped ${o} for ${i}`
        : e.text
          ? e.text
          : e.kind === 'bridge'
            ? `Moved ${o || i} to another network`
            : `Swapped ${o || i}`;
    if (e.kind === 'clean') return i ? `Clean up: ${i} came back` : 'Clean up';
    if (e.kind === 'in') return e.about ? `Received about ${i}` : `Received ${i}`;
    if (e.kind === 'out') return `Sent ${o}`;
    return 'Permission or other call';
  }
  /** e: an entry of /api/history. byId: the networks. dated: write the day too (the wallet page has no day titles) */
  function row(e, byId, { dated = false, changed = () => {} } = {}) {
    const c = byId.get(e.chainId) || { id: e.chainId, name: e.network, symbol: '' };
    const li = el('li', `mv${e.hidden ? ' mv-hidden' : ''}`);
    const d = el('details');
    const s = el('summary');
    d.append(s);
    li.append(d);
    const main = e.moves.find((m) => m.dir === (e.kind === 'in' || e.kind === 'clean' ? 'in' : 'out')) || e.moves[0];
    const mark = el('span', `mv-ic mv-${e.status === 'failed' ? 'bad' : e.kind}`);
    mark.setAttribute('aria-hidden', 'true');
    if (main && !e.hidden)
      mark.append(FW.tokenMark({ chain: c, address: main.token === 'native' ? null : main.token, symbol: main.symbol }));
    else {
      const ic = FW.netIcon(c, 20);
      if (ic) mark.append(ic);
    }
    s.append(mark);
    const text = el('span', 'mv-text');
    text.append(el('strong', '', title(e)));
    const sub = el('span', 'small muted');
    if (e.who && ['in', 'out'].includes(e.kind)) {
      sub.append(el('span', 'mv-who', `${e.kind === 'in' ? 'From' : 'To'} ${name(e.who)}`), document.createTextNode(' · '));
    }
    sub.append(
      FW.netLabel(c, c.name, 14),
      document.createTextNode(
        ` · ${dated ? new Date(e.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : time(e.at)}`
      )
    );
    text.append(sub);
    s.append(text);
    const right = el('span', 'mv-right');
    if (e.usd !== null && ['in', 'out', 'clean'].includes(e.kind))
      right.append(el('span', `mv-usd ${e.kind === 'out' ? '' : 'chg-up'}`, `${e.kind === 'out' ? '−' : '+'}${usd(e.usd)}`));
    else if (e.usd !== null) right.append(el('span', 'mv-usd', usd(e.usd)));
    if (e.hidden) right.append(el('span', 'stamp stamp-danger', 'Suspicious'));
    else if (e.status !== 'confirmed')
      right.append(
        el('span', `stamp ${e.status === 'failed' ? 'stamp-danger' : 'stamp-neutral'}`, e.status === 'failed' ? 'Failed' : 'On its way')
      );
    s.append(right);
    let drawn = false;
    d.addEventListener('toggle', () => {
      if (d.open && !drawn) {
        drawn = true;
        d.append(more(e, c, changed));
      }
    });
    return li;
  }
  function more(e, c, changed) {
    const box = el('div', 'mv-more');
    const dl = el('dl', 'sw-details');
    const line = (k, v) => {
      const w = el('div');
      const dd = el('dd');
      dd.append(v);
      w.append(el('dt', '', k), dd);
      dl.append(w);
    };
    if (e.hidden)
      box.append(
        el(
          'p',
          'note-box small',
          'A token nobody lists, or a tiny amount from a stranger. Such lines are often planted to make you copy a false address, or visit a false site. Do nothing with it.'
        )
      );
    if (e.about)
      box.append(el('p', 'note-box small', 'The network no longer keeps the details of this moment: this is the sum of what arrived.'));
    if (e.who && e.who.address) {
      const w = el('span', 'mono small-addr', FW.chunk(e.who.address));
      line(e.kind === 'in' ? 'From' : e.kind === 'out' ? 'To' : 'With', w);
    }
    line('Date', `${day(e.at)}, ${time(e.at)}`);
    line('Network', c.name);
    if (e.usd !== null) line('Value that day', usd(e.usd));
    if (e.fee) line('Network fee', `${trim(e.fee.amount)} ${e.fee.symbol}${e.fee.usd !== null ? ` (${usd(e.fee.usd)})` : ''}`);
    if (e.explorer && (e.hash || e.block)) {
      const a = el('a', '', e.hash ? 'See it on the network' : 'See the block');
      a.href = e.hash ? `${e.explorer}/tx/${e.hash}` : `${e.explorer}/block/${e.block}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      line('Transaction', a);
    }
    box.append(dl);
    if (e.who && e.who.kind === 'address' && !e.hidden && ['in', 'out'].includes(e.kind)) {
      // a name for next time
      const f = el('form', 'mv-name');
      f.noValidate = true;
      const l = el('label', 'field');
      const i = el('input');
      i.maxLength = 40;
      i.autocomplete = 'off';
      l.append(el('span', '', 'Give this address a name'), i);
      const b = el('button', 'btn btn-neutral btn-sm', 'Save');
      b.type = 'submit';
      const er = el('p', 'form-error');
      er.setAttribute('role', 'alert');
      f.append(l, b, er);
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (!i.value.trim()) return;
        b.disabled = true;
        try {
          await api('POST', '/api/contacts', { address: e.who.address, label: i.value.trim() });
          changed();
        } catch (x) {
          er.textContent = x.message;
          b.disabled = false;
        }
      });
      box.append(
        f,
        el('p', 'small muted', 'To pay someone again, use their name or ask them for their address. Never copy an address from a history.')
      );
    }
    return box;
  }
  const networks = (chains) =>
    new Map(
      [...chains.chains, ...(chains.solana ? [chains.solana] : []), ...(chains.bitcoin ? [chains.bitcoin] : [])].map((c) => [c.id, c])
    );
  window.FWMoves = { row, networks, day, el };
})();
