'use strict';
// What an agent says of what it did, in the first person: on the page of the agents (agents.js) and on its island in Fort City (world/agents.js). FWAgentSay(move) -> <p>. Every name inside was typed by
// somebody, or comes from an agent: it is written as text, never as code, and never translated.
(function () {
  const FW = window.FW;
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
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const money = (r, d, s) => {
    const v = Number(BigInt(r || 0)) / 10 ** d;
    return `${FW.fmtUnits(BigInt(r || 0), d, v >= 1 || v === 0 ? 2 : 6)} ${s}`;
  };
  const usd = (n) => (FW.price ? FW.price(n) : `$${Number(n).toFixed(2)}`); /** a token bot, on its island: what it bought and sold */
  const bot = (v) => {
    const p = el('p');
    const up = v.pct >= 0;
    const put = (...l) => p.append(...l.flatMap((x) => [x, ' ']));
    if (v.kind === 'buy') put(el('span', '', 'I bought'), raw('b', '', v.s), el('span', '', 'for'), raw('b', '', usd(v.usd)));
    else
      put(
        el('span', '', 'I sold'),
        raw('b', '', v.s),
        raw('b', up ? 'is-up' : 'is-down', `${up ? '+' : '−'}${Math.abs(v.pct || 0).toFixed(1)}%`)
      );
    return p;
  };
  window.FWAgentSay = (v) => {
    if (v.bot) return bot(v);
    const p = el('p');
    const amt = v.raw ? raw('b', '', money(v.raw, v.decimals, v.symbol)) : '';
    const who = () => raw('b', '', v.whomName || (v.whom ? short(v.whom) : ''));
    const put = (...l) => p.append(...l.flatMap((x) => [x, ' ']));
    const K = {
      made: () => put(el('span', '', 'Hello. I have my own pocket now.')),
      net: () => put(el('span', '', 'My pocket is also on'), raw('b', '', v.network)),
      linked: () => put(raw('b', '', v.whomName), el('span', '', 'can use my pocket now.')),
      unlinked: () => put(raw('b', '', v.whomName), el('span', '', 'cannot use my pocket any more.')),
      key: () => put(el('span', '', 'I have a new key. The old one is worth nothing.')),
      in: () => put(el('span', '', 'You gave me'), amt),
      back: () => put(el('span', '', 'You took back'), amt),
      stop: () => put(el('span', '', 'You stopped me.')),
      go: () => put(el('span', '', 'I can pay again.')),
      limits: () => put(el('span', '', 'You changed my limits.')),
      fill: () => put(el('span', '', 'I keep'), amt, el('span', '', 'ready for web pages.')),
      paid: () =>
        put(
          el('span', '', v.state === 'done' ? 'I paid' : v.state === 'sent' ? 'I am paying' : 'I could not pay'),
          amt,
          el('span', '', 'to'),
          who()
        ),
      web: () =>
        put(
          el('span', '', v.state === 'done' ? 'I paid' : v.state === 'failed' ? 'I could not pay' : 'I signed a payment of'),
          amt,
          el('span', '', 'to open a page of'),
          who()
        ),
      order: () =>
        put(
          el(
            'span',
            '',
            v.state === 'done' ? 'As you ordered, I paid' : v.state === 'sent' ? 'As you ordered, I am paying' : 'I could not pay'
          ),
          amt,
          el('span', '', 'to'),
          who()
        ),
      ordered: () => put(el('span', '', 'I will pay'), amt, el('span', '', 'to'), who(), el('span', '', 'as you ordered.')),
      ask: () =>
        put(
          el('span', '', v.state === 'done' ? 'You said yes, and paid' : v.state === 'no' ? 'You said no to' : 'I asked you to pay'),
          amt,
          el('span', '', 'to'),
          who()
        ),
    };
    (K[v.kind] || (() => put(el('span', '', v.kind))))();
    return p;
  };
})();
