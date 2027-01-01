'use strict';
// An agent asks to use a pocket (/app/agents/connect, lib/agents/oauth.js). Its owner reads who asks, chooses which of their agents it is, and types their password. The key of that agent is made here
// again, shut with a code drawn here, and sent shut: our server never sees the code, which goes back to the agent with this browser.
(function () {
  const R = document.querySelector('#al');
  if (!R) return;
  const FW = window.FW;
  const A = window.FWAgent;
  const B = window.FWBrands;
  const E = window.ethers;
  const { $, api } = FW;
  const q = new URLSearchParams(location.search).get('r') || '';
  const low = (a) => String(a || '').toLowerCase();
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
  const usd = (n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  let D = null;
  let asks = null;
  let busy = false;
  let picked = null;
  const stop = (t) => {
    $('#al-in').hidden = true;
    $('#al-who').hidden = true;
    $('#al-error').textContent = t;
  };
  const total = (a) =>
    a.nets.reduce(
      (n, x) => n + (x.money || []).reduce((s, m) => s + (m.usd > 0 ? (Number(BigInt(m.held)) / 10 ** m.decimals) * m.usd : 0), 0),
      0
    );
  /** where the browser goes back to: the place that the server checked. Never a line of code */ const leave = (to) => {
    const u = new URL(to);
    if (/^(javascript|data|vbscript|blob|file|about):$/.test(u.protocol)) throw new Error('This agent cannot be connected.');
    location.href = u.href;
  };
  function who() {
    const b = asks.brand ? B.byKey(asks.brand) : null;
    const box = $('#al-who');
    box.removeAttribute('aria-busy');
    const t = raw('span', 'ag-tile', b ? '' : (asks.name || '?')[0]);
    /* the mark of those that we know: a stranger has its letter */ if (b) {
      const i = el('img');
      i.src = `/img/ai/${b.key}.svg`;
      i.alt = '';
      i.width = i.height = 32;
      t.append(i);
    }
    t.dataset.k = b ? b.key : 'other';
    t.setAttribute('aria-hidden', 'true');
    const n = el('div');
    const name = el('p', 'al-name');
    name.append(raw('b', '', b ? b.name : asks.name));
    const from = el('p', 'small muted');
    if (asks.local) from.append(el('span', '', 'A program on this computer'));
    else from.append(el('span', '', 'It receives your answer at'), ' ', raw('b', '', asks.host));
    n.append(name, from);
    box.replaceChildren(t, n);
    const x = el(
      'p',
      `al-known ${b ? (asks.local ? 'is-mid' : 'is-ok') : 'is-warn'}`,
      b
        ? asks.local
          ? 'It gives this name itself: any program of this computer could. Say yes only if you have just started it.'
          : 'This address is the one of this agent.'
        : 'We do not know it. Say yes only if you started this yourself, and if you know this address.'
    );
    box.append(x);
  }
  function list() {
    const l = D.agents.filter((a) => a.kind === 'ai' && a.state === 'on');
    const box = $('#al-list');
    const again = `/app/agents?new&r=${encodeURIComponent(q)}${asks.brand ? `&b=${asks.brand}` : ''}`;
    const fit =
      l.find((a) => a.brand === asks.brand && !a.links.length) ||
      l.find((a) => a.brand === asks.brand) ||
      l.find((a) => !a.links.length) ||
      l[0];
    picked = fit ? fit.id : null;
    box.replaceChildren(
      ...l.map((a) => {
        const lab = el('label');
        const i = el('input');
        i.type = 'radio';
        i.name = 'agent';
        i.value = a.id;
        i.checked = a.id === picked;
        i.addEventListener('change', () => {
          picked = a.id;
        });
        const s = el('span');
        s.append(raw('b', '', a.name));
        const sm = el('small');
        sm.append(raw('span', '', usd(total(a))), ' ', el('span', '', 'in its pocket'));
        const m = a.nets.flatMap((n) => (n.money || []).filter((y) => y.day !== '0').map((y) => [n, y]))[0];
        if (m) {
          const [, y] = m;
          const nice = (v) => `${FW.fmtUnits(BigInt(v), y.decimals, 2)} ${y.symbol}`;
          sm.append(' · ', raw('span', '', nice(y.day)), ' ', el('span', '', 'in 24 hours at most'));
        }
        s.append(sm);
        lab.append(i, s);
        return lab;
      })
    );
    const more = $('#al-new');
    more.replaceChildren();
    const k = el('a', '', l.length ? 'Another pocket, just for this one' : 'Make its pocket');
    k.href = again;
    if (l.length) more.append(k);
    else {
      $('#al-in').querySelector('.ag-k').hidden = true;
      k.className = 'btn btn-safe';
      more.append(
        el('span', '', 'It needs a pocket first, with the money and the limits that you choose. You come back here afterwards.'),
        el('br'),
        k
      );
    }
    for (const e of [$('#al-pass-l'), $('.al-can'), $('#al-yes')]) e.hidden = !l.length;
    $('#al-in').hidden = false;
    if (l.length) {
      const pw = $('#al-pass');
      $('#al-pass-l').hidden = FW.unlock.left() > 0;
      FW.unlock.hint(pw);
    }
  }
  const refs = new Map();
  const ref = async (owner) => {
    if (!refs.size) for (const w of (await api('GET', '/api/wallets')).wallets) if (w.address) refs.set(low(w.address), w.id);
    return refs.get(low(owner)) || 'main';
  };
  $('#al-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const a = D && D.agents.find((x) => x.id === picked);
    const err = $('#al-e');
    err.textContent = '';
    if (!a) return;
    const pw = $('#al-pass');
    if (!pw.value && !FW.unlock.left()) {
      $('#al-pass-l').hidden = false;
      err.textContent = 'Enter your password to sign.';
      pw.focus();
      return;
    }
    const b = $('#al-yes');
    const text = b.textContent;
    busy = true;
    b.disabled = true;
    $('#al-no').disabled = true;
    b.textContent = 'Opening its key on this device…';
    try {
      const w = await FW.unlock.wallet(pw.value, a.owner, { id: await ref(a.owner) });
      pw.value = '';
      const key = await A.keyOf(w.privateKey, a.address, a.keyNo);
      if (low(new E.Wallet(key).address) !== low(a.key))
        throw new Error('This pocket has another key. Give it a new key on its page, then try again.');
      const code = A.secretOf('code');
      const r = await api('POST', `/api/agents/${a.id}/link`, {
        r: q,
        mark: await A.markOf(code),
        shut: await A.shut(code, key, a.id),
        key: a.key,
      });
      const u = new URL(r.to);
      u.searchParams.set('code', code);
      b.textContent = 'Going back to your agent…';
      $('#al-in').hidden = true;
      const ok = el('p', 'al-known is-ok', 'Done. It can use this pocket now.');
      const p = el(
        'p',
        'small muted',
        'If nothing happens, go back to it yourself. Its connections are on the page of your agents, where you cut them in one press.'
      );
      const l = el('a', 'btn btn-neutral', 'My agents');
      l.href = `/app/agents?a=${a.id}`;
      $('#al-who').append(ok, p, l);
      leave(u.href);
    } catch (x) {
      err.textContent = x.message;
      busy = false;
      b.disabled = false;
      $('#al-no').disabled = false;
      b.textContent = text;
    }
  });
  $('#al-no').addEventListener('click', async (e) => {
    if (busy) return;
    busy = true;
    e.target.disabled = true;
    try {
      const r = await api('POST', `/api/agents/request/${encodeURIComponent(q)}/no`, {});
      leave(r.to);
    } catch (x) {
      $('#al-e').textContent = x.message;
      busy = false;
      e.target.disabled = false;
    }
  });
  Promise.all([api('GET', `/api/agents/request/${encodeURIComponent(q)}`), api('GET', '/api/agents')]).then(
    ([r, d]) => {
      asks = r;
      D = d;
      who();
      if (!r.may) {
        stop('Agents are not open yet.');
        return;
      }
      list();
    },
    (x) => stop(x.status === 404 ? 'This request is too old. Start again from your agent.' : x.message)
  );
})();
