'use strict';
// Is a token really locked? (/lock): every lock of a token made here, read on the blockchain (lib/locks.js). For anyone, without an account.
(function () {
  const { $, api, fmtUnits } = window.FW;
  const L = window.FWLock;
  const form = $('#lf-form');
  if (!form) return;
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const raw1 = (t, c, x) => {
    const e = el(t, c, x);
    e.translate = false;
    return e;
  };
  const oops = (t) => {
    $('#lf-error').textContent = t || '';
  };
  let turn = 0;
  const day = (s) => new Date(s * 1000).toLocaleDateString(document.documentElement.lang || undefined, { dateStyle: 'medium' });
  const said = (raw, t) => `${fmtUnits(BigInt(raw), t.decimals, 2)} ${t.symbol}`;
  function draw(r) {
    const box = $('#lf-result');
    box.hidden = false;
    const now = Math.floor(Date.now() / 1000);
    if (!r.locks.length) {
      box.replaceChildren(
        el(
          'p',
          'note-box',
          'We know no lock of this token made here. It may be locked elsewhere, or not at all: ask its creator for the proof.'
        )
      );
      return;
    }
    const out = [];
    for (const n of r.nets) {
      if (!n.token || !n.held) continue;
      const p = el('p', 'lede');
      const share = L.share(n.held, n.token.supply);
      p.append(
        raw1('strong', '', said(n.held, n.token)),
        ' ',
        el('span', '', share ? `are in the locker, ${share} of all the tokens that exist.` : 'are in the locker.')
      );
      out.push(p);
      if (BigInt(n.others) > 0n) {
        const o = el('p', 'small muted');
        o.append(
          raw1('span', '', said(n.others, n.token)),
          ' ',
          el('span', '', 'of them were locked without this site: they have no page here.')
        );
        out.push(o);
      }
    }
    const ul = el('ul', 'lk-list');
    for (const l of r.locks) {
      const s = L.story(l, now, { day, amount: (x) => said(x, l.token) });
      const li = el('li');
      const a = el('a', 'lk-row');
      a.href = `/lock/${l.n}`;
      const sub = el('small');
      sub.append(el('span', '', L.WHYS[l.why] || 'Other'), ' · ', el('span', '', `until ${day(l.until)}`));
      a.append(
        raw1('strong', '', said(l.amount, l.token)),
        sub,
        el('span', `stamp ${{ ok: 'stamp-safe', info: 'stamp-neutral', end: 'stamp-neutral' }[s.level]}`, s.badge)
      );
      li.append(a);
      ul.append(li);
    }
    out.push(ul);
    box.replaceChildren(...out);
  }
  async function go(text) {
    oops('');
    const m = /0x[0-9a-fA-F]{40}/.exec(text);
    if (!m) {
      oops('Paste the contract address of the token. It starts with 0x and has 42 characters.');
      return;
    }
    const mine = (turn += 1);
    $('#lf-go').disabled = true;
    $('#lf-result').hidden = true;
    try {
      const r = await api('GET', `/api/locks/find?token=${m[0]}`);
      if (mine === turn) draw(r);
    } catch (e) {
      if (mine === turn) oops(e.message);
    } finally {
      if (mine === turn) $('#lf-go').disabled = false;
    }
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    go($('#lf-address').value.trim());
  });
  const q = new URLSearchParams(location.search).get('token');
  if (q) {
    $('#lf-address').value = q.slice(0, 60);
    go(q);
  }
})();
