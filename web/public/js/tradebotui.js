'use strict';
// The token bots: what the public page (tradebotsite.js), the page of a member (tradebots.js) and Fort City (world/agents.js) say and draw in the same way. The names of the tokens were chosen by
// strangers: they are written as text, never as code, and never translated.
(function () {
  const L = window.FWTrader;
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
  const NS = 'http://www.w3.org/2000/svg';
  const usd = (v) => {
    const a = Math.abs(v);
    const s =
      a >= 1e9
        ? `${(a / 1e9).toFixed(1)}B`
        : a >= 1e6
          ? `${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`
          : a >= 1e4
            ? `${Math.round(a / 1e3)}K`
            : a >= 1000
              ? a.toLocaleString('en-US', { maximumFractionDigits: 0 })
              : a.toFixed(2);
    return `${v < 0 ? '−' : ''}$${s}`;
  };
  const pct = (v, n = 1) =>
    `${v >= 0 ? '+' : '−'}${Math.abs(v) >= 1000 ? Math.round(Math.abs(v)).toLocaleString('en-US') : Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : n)}%`;
  const tone = (v) => (v > 0.005 ? 'is-up' : v < -0.005 ? 'is-down' : '');
  /** how long ago, in short */ const ago = (at, now = Date.now()) => {
    const s = Math.max(0, (now - at) / 1000);
    return s < 60
      ? `${Math.round(s)} s`
      : s < 3600
        ? `${Math.round(s / 60)} min`
        : s < 86400
          ? `${Math.round(s / 3600)} h`
          : `${Math.round(s / 86400)} d`;
  };

  /** one line, and the sum that it began with: what a bot is worth, hour after hour. With real money the line is what its trades won or lost, and begins at zero: big is then the money at stake, so that a cent is not drawn as a mountain */
  function curve(box, list, put, big = put) {
    const W = 320;
    const H = 92;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const l =
      list && list.length > 1
        ? list
        : [
            [0, put],
            [1, put],
          ];
    const v = l.map((x) => x[1]);
    const lo = Math.min(put, ...v);
    const hi = Math.max(put, ...v);
    const pad = Math.max((hi - lo) * 0.14, big * 0.004, 0.01);
    const t0 = l[0][0];
    const t1 = l[l.length - 1][0];
    const X = (t) => ((t - t0) / Math.max(1, t1 - t0)) * W;
    const Y = (x) => H - 3 - ((x - lo + pad) / (hi - lo + 2 * pad)) * (H - 6);
    const up = v[v.length - 1] >= put;
    const d = l.map((x, i) => `${i ? 'L' : 'M'}${X(x[0]).toFixed(1)} ${Y(x[1]).toFixed(1)}`).join('');
    const path = (c, q) => {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', q);
      p.setAttribute('class', c);
      svg.append(p);
    };
    path(`tb-area ${up ? 'is-up' : 'is-down'}`, `${d}L${W} ${H}L0 ${H}Z`);
    path('tb-base', `M0 ${Y(put).toFixed(1)}L${W} ${Y(put).toFixed(1)}`);
    path(`tb-line ${up ? 'is-up' : 'is-down'}`, d);
    box.replaceChildren(svg);
  }
  /** what it did, then the rules that say the most about it. o: its settings */
  function facts(dl, s, open = 0, o = null) {
    const row = (k, v, c) => {
      const d = el('div');
      d.append(el('dt', '', k), raw('dd', c || '', v));
      return d;
    };
    const n = (s && s.n) || 0;
    const short = (v) => usd(v).replace('.0', '');
    const T = o
      ? [
          [o.t1, o.s1],
          [o.t2, o.s2],
          [o.t3, o.s3],
        ]
          .filter(([x, y]) => x > 0 && y > 0)
          .map(([x]) => `+${x}%`)
          .join(', ')
      : '';
    dl.replaceChildren(
      row('Trades finished', String(n)),
      ...(n
        ? [
            row('Won', `${Math.round(((s.won || 0) / n) * 100)}%`),
            row('On average, one trade', pct(s.avg), tone(s.avg)),
            row('The best, the worst', `${pct(s.best, 0)} / ${pct(s.worst, 0)}`),
          ]
        : []),
      row('Tokens held now', String(open)),
      ...(o
        ? [
            row('Tokens worth', o.capMax ? `${short(o.capMin)} – ${short(o.capMax)}` : `${short(o.capMin)} +`),
            ...(T ? [row('Targets', T)] : []),
            row('Stop', `−${o.stop}%`),
          ]
        : [])
    );
  }

  /** how many tokens they looked at: today, and since the first one. s: what the site says (sight) */
  function sight(box, s) {
    if (!box || !s) return;
    const day = s.small + s.large;
    const all = s.ever || { n: 0 };
    const one = (n, ...words) => {
      const p = el('p');
      p.append(raw('b', '', n.toLocaleString('en-US')), ...words);
      return p;
    };
    const date = (t) =>
      new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
    box.hidden = !(day || all.n);
    box.replaceChildren(
      ...(day ? [one(day, el('span', 'is-live', 'tokens looked at in the last 24 hours'))] : []),
      ...(all.n
        ? [
            one(
              Math.max(all.n, day),
              (() => {
                const w = el('span');
                w.append(el('span', '', 'tokens looked at since'), ' ', raw('span', '', date(all.from)));
                return w;
              })()
            ),
          ]
        : [])
    );
  }

  // ---------------- its words ----------------
  /** why it sold */ const OUT = {
    t1: 'its first target',
    t2: 'its second target',
    t3: 'its third target',
    stop: 'it had lost too much',
    trail: 'it was falling from its highest',
    safe: 'it came back to what I paid',
    hold: 'I had kept it long enough',
    flat: 'it did not move',
    drop: 'its pool was being emptied',
    hand: 'you asked me to',
    gone: 'its pool is gone: nobody can sell it any more',
    taken: 'you took it back',
  };
  /** with real money: why a sale did not pass */ const TROUBLE = {
    TransferFailed: 'this token refuses to be sold',
    refused: 'this token refuses to be sold',
    OtherPool: 'its pool changed: take it back and sell it yourself',
    TooLittle: 'its price is moving too fast',
    fuel: 'no coin left for the network fee',
    pocket: 'its pocket is stopped',
    silent: 'the network does not answer',
    moving: 'pump.fun is moving it to its pool: one moment',
    pump: 'it is not traded at pump.fun any more: take it back and sell it yourself',
  };
  /** why it did not buy */ const NOT = {
    nets: 'not on my networks',
    never: 'on my black list',
    only: 'not on my list',
    asleep: 'not my hours',
    trap: 'it looks like a trap',
    price: 'nobody knows its price',
    pick: 'not among the best of the day',
    capMin: 'too small',
    capMax: 'too large',
    liqMin: 'not enough money in its pool',
    odd: 'its pool is a decor',
    volMin: 'hardly traded',
    ageMin: 'too young',
    ageMax: 'too old',
    holders: 'too few holders',
    top10: 'too much in a few hands',
    dev: 'its maker holds too much',
    bundle: 'bought by tied wallets in its first second',
    tax: 'it takes a tax',
    locked: 'its pool can be taken away',
    links: 'no site, no account on X',
    smart: 'no known good wallet holds it',
    mark: 'Fort Check gives it a low mark',
    calm: 'it moves too much',
    size: 'only tiny trades',
    fell: 'it did not fall enough',
    up: 'it did not rise enough',
    upMax: 'it has just jumped',
    flow: 'more people sell than buy',
    has: 'I have it already',
    open: 'I hold enough tokens',
    again: 'I had it a short time ago',
    loss: 'I lost enough for today',
    cash: 'no money left',
    day: 'I bought enough for today',
    share: 'its pool is too small for me',
    slip: 'its price ran away while I was buying',
    quiet: 'its price did not come',
    restart: 'the site was restarting',
    bought: 'I am buying it',
    pocket: 'my pocket is stopped',
    way: 'I found no pool that I can read',
    fuel: 'no coin left for the network fee',
    silent: 'the network did not answer',
    late: 'the network did not take it',
    pump: 'on Solana, a pocket only trades at pump.fun',
    moving: 'pump.fun was moving it to its pool',
    failed: 'the network refused it',
    refused: 'the network refused it',
    TooLittle: 'its price ran away while I was buying',
    OverDay: 'the limit of the day is reached',
    OverEach: 'more than my limit',
    IsStopped: 'my pocket is stopped',
    TooLate: 'my time is over',
    NotAllowed: 'my pocket does not know me any more',
  };
  /** one thing that it did, in the first person. -> <p> */
  function words(m, real = false) {
    const p = el('p');
    const put = (...l) => p.append(...l.flatMap((x) => [x, ' ']));
    const s = () => raw('b', '', m.s || '');
    const K = {
      born: () =>
        put(el('span', '', 'I begin, with'), raw('b', '', usd(m.usd || 0)), el('span', '', real ? 'of real money.' : 'of pretend money.')),
      in: () => put(el('span', '', 'You put'), raw('b', '', usd(m.usd || 0)), el('span', '', 'in my pocket.')),
      out: () => put(el('span', '', 'You took'), raw('b', '', usd(m.usd || 0)), el('span', '', 'back.')),
      shut: () => put(el('span', '', 'You stopped my pocket. I can do nothing.')),
      opened: () => put(el('span', '', 'My pocket is open again.')),
      limits: () => put(el('span', '', 'You signed new limits.')),
      buy: () => put(el('span', '', 'I bought'), s(), el('span', '', 'for'), raw('b', '', usd(m.usd || 0))),
      sell: () =>
        put(
          el('span', '', 'I sold'),
          s(),
          raw('b', tone(m.pct || 0), pct(m.pct || 0)),
          ...(OUT[m.why] ? [el('span', '', OUT[m.why])] : [])
        ),
      opts: () => put(el('span', '', 'You gave me new rules.')),
      rules: () => put(el('span', '', 'Fort Wallet changed its starting rules, and I follow them: I only buy tokens that were just born.')),
      stop: () => put(el('span', '', 'I rest. I still sell what I have, by my rules.')),
      go: () => put(el('span', '', 'I am back to work.')),
    };
    (K[m.kind] || (() => put(el('span', '', m.kind))))();
    return p;
  }
  /** a token: its sign, its network, its page in Fort Trade */ const NET = {
    4663: 'Robinhood Chain',
    8453: 'Base',
    1: 'Ethereum',
    501: 'Solana',
  };
  const token = (x, inside) => {
    const a = raw('a', 'tb-tok', x.s || '?');
    a.href = `${inside ? '/app' : ''}/market/${x.net}/${x.a}`;
    return a;
  };
  window.FWTraderUI = { el, raw, usd, pct, tone, ago, curve, facts, sight, words, token, OUT, NOT, TROUBLE, NET, L };
})();
