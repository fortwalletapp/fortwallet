'use strict';
// The link of a pact (/pact/<number>), for someone who may not have an account. For a bond, a pot, a reward or a challenge: its rules and its state, read on the
// network. For the others: who asks, and how to see it; never who is named, nor how much there is.
(function () {
  const { $, api, fmtUnits } = window.FW;
  const P = window.FWPact;
  const id = (location.pathname.match(/^\/pact\/([2-9A-HJ-NP-Za-km-z]{16})\/?$/) || [])[1];
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const show = (s) =>
    document.querySelectorAll('[data-pc]').forEach((e) => {
      e.hidden = e.dataset.pc !== s;
    });
  const over = (title, text) => {
    $('#pu-over-title').textContent = title;
    $('#pu-over-text').textContent = text;
    show('over');
  };
  const NAMES = {
    bond: 'Anti-rug bond',
    legacy: 'Inheritance',
    deal: 'Paid when it is done',
    reward: 'Reward for holders',
    goal: 'Pot with a goal',
    circle: 'Savings circle',
    challenge: 'Hold together',
  };
  const day = (s) =>
    new Date(s * 1000).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const said = (raw, u) => (u ? `${fmtUnits(BigInt(raw), u.decimals, 6)} ${u.symbol}` : String(raw));
  (async () => {
    if (!id) return over('This link is not complete', 'Ask for it again, or copy it once more.');
    let p;
    try {
      p = await api('GET', `/api/pact/${id}`);
    } catch (e) {
      return e.status === 404
        ? over('This pact does not exist', 'Ask the person who sent you this link.')
        : over('No connection', e.message);
    }
    if (p.yours) {
      location.replace(`/app/pacts?p=${id}`);
      return undefined;
    }
    $('#pu-type').textContent = NAMES[p.type];
    $('#pu-title').hidden = !p.note;
    $('#pu-title').textContent = p.note || '';
    $('#pu-name').textContent = p.name;
    $('#pu-net').textContent = p.network;
    $('#pu-reported').hidden = !p.reported;
    $('#pu-go').href = `/login?next=pact-${id}`;
    $('#pu-new').href = `/signup?next=pact-${id}`;
    const open = P.PUBLIC.includes(p.type);
    $('#pu-private').hidden = open;
    $('#pu-state').hidden = !open;
    if (open && p.s) {
      const s = P.story(p.type, p.s, p.now, { money: p.money, thing: p.thing, day, amount: said });
      $('#pu-badge').textContent = s.badge;
      $('#pu-badge').className = `stamp ${{ ok: 'stamp-safe', info: 'stamp-neutral', warn: 'stamp-warn', end: 'stamp-neutral' }[s.level]}`;
      $('#pu-lines').replaceChildren(...s.lines.map((x) => el('p', 'pc-line', x)));
      const dl = $('#pu-rules');
      const line = (k, v, mono) => {
        const d = el('div');
        const dd = el('dd', mono ? 'mono small-addr pc-lines' : '', v);
        dd.translate = false;
        d.append(el('dt', '', k), dd);
        dl.append(d);
      };
      if (p.type === 'bond') {
        line('The token', p.thing.symbol);
        line('Its address', p.s.project, 1);
        line('To be kept', `${said(p.s.keep[0].least, p.thing)} (now ${said(p.s.keep[0].now, p.thing)})`);
        line('The wallets named', p.s.wallets.join('\n'), 1);
      }
      if (p.type === 'goal') line('Who receives it', p.s.to, 1);
      if (P.kindOf(p.type) === 'hold') {
        line('The token', p.thing.symbol);
        line('Its address', p.s.kept, 1);
      }
      line('Contract', p.address, 1);
      if (p.explorer) {
        const a = $('#pu-check');
        a.hidden = false;
        a.href = `${p.explorer}/address/${p.address}`;
      }
    } else if (open)
      $('#pu-lines').replaceChildren(el('p', 'muted', 'The network does not answer right now. Reload the page in a moment.'));
    show('on');
    return undefined;
  })();
})();
