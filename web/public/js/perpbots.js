'use strict';
// The automatic bots of Fort Perps (/app/perps/bots): our model with its numbers, the desk where one builds a bot, its test on the past, the bots at work, and the steps that come before real money.
// The rules of a bot and its test are in botlib.js, the same file as on our server: what the test shows is what the bot does. The candles of the test come from Hyperliquid, straight to this page.
(function () {
  const U = window.FWPerpUI;
  const P = window.FWPerp;
  const B = window.FWBot;
  const FW = window.FW;
  const { R, $, el, raw, btn, word, usd, signed, pct, tone, when, info, post, ico, open, shut, work, road, M } = U;
  const { api } = FW;
  const LEV = Number(R.dataset.lev) || 1;
  const FORT = Math.min(B.LIMITS.fort, LEV);
  /* our model: the leverage of its tests */ const low = P.low;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, a = {}, text) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(a)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const wait = (ms) =>
    new Promise((ok) => {
      setTimeout(ok, ms);
    });
  let me = null;
  let bots = [];
  let model = null;
  let mode = 'balanced';
  let one = null;
  const top = (m) => {
    $('#pb-error').textContent = m || '';
  };
  const TFN = { '15m': '15 minutes', '1h': '1 hour', '4h': '4 hours', '1d': '1 day' };

  // ---- drawings ----
  /** a line of money over time. pts: [[t, dollars]]. under: the distance from the top is drawn below, in red. log: what doubles takes the same height everywhere */
  function curve(pts, { w = 560, h = 210, under = true, log = false, ticks = null, bare = false } = {}) {
    const s = svg('svg', {
      viewBox: `0 0 ${w} ${h}`,
      preserveAspectRatio: bare ? 'none' : 'xMidYMid meet',
      role: 'img',
      'aria-label': 'Money over time',
    });
    if (pts.length < 2) return s;
    const n = Math.max(1, Math.floor(pts.length / 400));
    const l = pts.filter((_, i) => i % n === 0 || i === pts.length - 1);
    const f = (v) => (log ? Math.log(Math.max(1e-6, v)) : v);
    const lo = Math.min(...l.map((p) => f(p[1])));
    const hi = Math.max(...l.map((p) => f(p[1])));
    const t0 = l[0][0];
    const t1 = l[l.length - 1][0];
    const up = under ? h * 0.68 : h - (bare ? 2 : 6);
    const x = (t) => ((t - t0) / (t1 - t0 || 1)) * (bare ? w : w - 6);
    const y = (v) => 6 + (1 - (f(v) - lo) / (hi - lo || 1)) * (up - 10);
    const g = l[l.length - 1][1] >= l[0][1];
    if (ticks)
      for (const [t, name] of ticks) {
        s.append(svg('line', { class: 'g', x1: x(t), x2: x(t), y1: 0, y2: h }));
        void name;
      }
    s.append(svg('line', { class: 'pb-zero', x1: 0, x2: w, y1: y(l[0][1]), y2: y(l[0][1]) }));
    const p = svg('path', { class: 'pb-line', d: `M${l.map(([t, v]) => `${x(t).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}` });
    p.style.setProperty('--c', g ? '#4FD18B' : '#F0646B');
    s.append(p);
    if (under) {
      let top2 = -Infinity;
      const d = pts
        .map(([t, v]) => {
          top2 = Math.max(top2, v);
          return [t, v / top2 - 1];
        })
        .filter((_, i) => i % n === 0 || i === pts.length - 1);
      const worst = Math.min(-0.01, ...d.map((q) => q[1]));
      const base = up + 14;
      const room = h - base - 4;
      const y2 = (v) => base + (v / worst) * room;
      s.append(
        svg('path', {
          class: 'pb-under',
          d: `M0 ${base}L${d.map(([t, v]) => `${x(t).toFixed(1)} ${y2(v).toFixed(1)}`).join('L')}L${x(t1).toFixed(1)} ${base}Z`,
        }),
        svg('text', { x: 4, y: base + 12 }, word('Fall from the top'))
      );
    }
    return s;
  }
  const num = (k, v, cls = '') => {
    const d = el('div');
    d.append(el('dt', '', k), v instanceof Node ? v : raw('dd', cls, v));
    return d;
  };

  // ================================================================ our model
  function fort() {
    if (!model || !model.modes) {
      $('#pb-fort').hidden = true;
      return;
    }
    const box = $('#pb-modes');
    box.replaceChildren(
      ...Object.entries(B.MODES).map(([k, m]) => {
        const x = model.modes[k];
        const b = btn('', '', () => {
          mode = k;
          fort();
        });
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(k === mode));
        const y = el('span');
        y.append(el('span', '', 'A year'), raw('b', tone(x.year), pct(x.year, 0)));
        const w = el('span');
        w.append(el('span', '', 'Worst fall'), raw('b', 'is-down', pct(x.worst, 0)));
        b.append(el('strong', '', m.name), y, w);
        return b;
      })
    );
    const x = model.modes[mode];
    const Y = Object.entries(x.years);
    const pts = x.curve.map(([d, v]) => [d * B.DAY, v]);
    const room = $('#pb-curve').clientWidth;
    $('#pb-curve').replaceChildren(
      curve(pts, {
        log: true,
        w: room > 200 ? room : 560,
        h: room > 200 ? Math.round(room * 0.45) : 250,
        ticks: Y.map(([y]) => [Math.max(pts[0][0], Date.UTC(Number(y), 0, 1)), '']),
      })
    );
    const yr = el('ul', 'pb-yrs');
    yr.setAttribute('aria-label', 'Each year');
    yr.append(
      ...Y.map(([y, v]) => {
        const li = raw('li');
        li.append(el('b', tone(v), pct(v, 0)), el('span', '', y));
        return li;
      })
    );
    $('#pb-curve').append(yr);
    $('#pb-nums').replaceChildren(
      num('Periods of 30 days that lost', `${x.lost30}%`),
      num('Trades that win', `${x.wins}%`),
      num('Average win, average loss', `${pct(x.win)} / ${pct(x.loss)}`),
      num('Trades a month', String(x.perMonth)),
      num('Money it needs, at least', usd(x.least, 0))
    );
  }
  $('#pb-try').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    top('');
    b.disabled = true;
    try {
      await make({ kind: 'fort', name: `Fort model, ${B.MODES[mode].name.toLowerCase()}`, ...B.MODES[mode].set, lev: FORT });
    } catch (z) {
      top(z.message);
    }
    b.disabled = false;
  });
  /** a new bot, on paper, and on */
  async function make(conf) {
    const b = await api('POST', '/api/perps/bots', { conf });
    const s = await api('POST', `/api/perps/bots/${b.id}/start`, {});
    await list();
    show(s);
    FW.toast('Your bot works with paper money.', true);
  }

  // ================================================================ one's bots
  const lamp = (b) => el('i', `pb-lamp${b.on ? (b.mode === 'live' ? ' is-on' : ' is-paper') : ''}`);
  const kind = (b) => el('span', `stamp ${b.mode === 'live' ? 'stamp-safe' : ''}`, b.mode === 'live' ? 'Real money' : 'Paper');
  async function list() {
    const r = await api('GET', '/api/perps/bots');
    bots = r.list;
    $('#pb-mine').hidden = !bots.length;
    $('#pb-cards').replaceChildren(
      ...bots.map((b) => {
        const c = btn('', 'pb-card', () => load(b.id, true));
        c.setAttribute('aria-current', String(!!one && one.id === b.id));
        const t = el('span', 'pb-card-t');
        t.append(lamp(b), raw('strong', '', b.conf.name), kind(b));
        const n = raw('span', `px-pnl ${tone(b.pnl)}`, signed(b.pnl));
        const s = el(
          'span',
          'small muted',
          !b.on
            ? 'Off'
            : b.positions.length === 1
              ? '1 position open'
              : b.positions.length
                ? `${b.positions.length} positions open`
                : 'It waits for its signals'
        );
        c.append(
          t,
          n,
          curve(
            b.curve.length > 1
              ? b.curve
              : [
                  [0, 0],
                  [1, b.pnl],
                ],
            { w: 260, h: 46, under: false, bare: true }
          ),
          s
        );
        return c;
      })
    );
    permission();
  }
  async function load(id, go = false) {
    try {
      show(await api('GET', `/api/perps/bots/${id}`), go);
    } catch (e) {
      top(e.message);
    }
  }
  /** everything about one bot */
  function show(b, go = false) {
    one = b;
    const box = $('#pb-one');
    box.hidden = false;
    const live = b.mode === 'live';
    const c = el('article', 'tk-card pb-one');
    const h = el('header', 'pb-one-t');
    const h2 = el('h2');
    h2.append(raw('span', '', b.conf.name));
    h.append(lamp(b), h2, kind(b), el('span', 'stamp', b.on ? 'On' : 'Off'));
    c.append(h);
    if (b.why && !b.on) c.append(el('p', 'muted small', b.why));
    if (b.stopped && b.on) c.append(el('p', 'pb-warn', 'It lost the most that you allow in a day. It starts again tomorrow (UTC).'));
    const d = el('dl', 'pb-nums');
    d.append(
      num('Result so far', signed(b.pnl), tone(b.pnl)),
      num('Finished trades', String(b.trades)),
      num('Trades that won', b.trades ? `${Math.round((b.wins / b.trades) * 100)}%` : '—'),
      num('What it can use', b.budget ? usd(b.budget, 0) : '—'),
      num('Next decision', when(b.next))
    );
    c.append(d);
    const acts = el('div', 'pb-acts');
    const a = (t, cls, f) => {
      const x = btn(t, `btn btn-sm ${cls}`, f);
      acts.append(x);
      return x;
    };
    if (b.on) a('Switch it off', 'btn-danger', () => off(b));
    else if (live) a('Switch it on', 'btn-safe', () => real(b));
    else a('Switch it on, with paper money', 'btn-safe', () => run(async () => api('POST', `/api/perps/bots/${b.id}/start`, {})));
    if (!live) a('Use real money', 'btn-neutral', () => real(b));
    else if (!b.on && !b.positions.length)
      a('Back to paper money', 'btn-neutral', () => run(async () => api('POST', `/api/perps/bots/${b.id}`, { mode: 'paper' })));
    a('Change its settings', 'btn-neutral', () => edit(b));
    a(b.loud ? 'Stop the alerts of each trade' : 'An alert for each trade', 'btn-ghost', () =>
      run(async () => api('POST', `/api/perps/bots/${b.id}`, { loud: !b.loud }))
    );
    if (!live && !b.on && b.trades)
      a('Start again from zero', 'btn-ghost', () => run(async () => api('POST', `/api/perps/bots/${b.id}/fresh`, {})));
    if (!b.on)
      a('Delete', 'btn-ghost', () =>
        sure('Delete this bot', 'Its settings and its trades are erased.', 'Delete it', async () => {
          await api('POST', `/api/perps/bots/${b.id}/delete`, {});
          one = null;
          box.hidden = true;
          await list();
        })
      );
    c.append(acts);
    if (b.positions.length) {
      const w = el('div', 'pb-held');
      for (const p of b.positions) {
        const x = el('article', 'px-pos');
        const t = el('header', 'px-pos-t');
        const g = raw('span', `px-pnl ${tone(p.pnl)}`, signed(p.pnl));
        const s = el('span', `stamp ${p.side > 0 ? 'stamp-safe' : ''}`);
        s.append(el('span', '', p.side > 0 ? 'Long' : 'Short'), ' ', raw('span', '', `${p.lev}×`));
        t.append(ico(p.coin), raw('strong', '', p.coin), s, g);
        const f = el('div', 'px-pos-b');
        f.append(
          btn('Close it', 'btn btn-neutral btn-sm', () =>
            sure(
              `Close ${p.coin}`,
              'This position is closed at the price of now. The bot does not open it again at once.',
              'Close it',
              async () => {
                const r = await api('POST', `/api/perps/bots/${b.id}/close`, { coin: p.coin });
                show(r);
                if (!r.done) throw new Error('Hyperliquid did not close it at this moment. Its stop is still there. Try again.');
              }
            )
          )
        );
        x.append(
          t,
          road({ side: p.side, entry: p.entry, stop: p.stop, take: p.take, now: p.price }),
          el('p', 'small muted', `Worth ${usd(p.value)}, open since ${when(p.at)}.`),
          f
        );
        w.append(x);
      }
      c.append(w);
    }
    const two = el('div', 'pb-two');
    const left = el('div');
    left.append(el('h3', '', 'Its result over time'));
    const cv = el('div', 'pb-curve');
    if (b.curve.length > 1)
      cv.append(
        curve(
          b.curve.map(([t, v]) => [t, v + (b.start || Math.max(1, b.budget))]),
          { w: Math.min(720, Math.max(280, R.clientWidth - 90)), h: 190 }
        )
      );
    else cv.append(el('p', 'muted small', 'The line begins after its first hours.'));
    left.append(cv);
    if (b.list.length) {
      const s = el('div', 'pb-scroll');
      const t = el('table', 'pb-trades');
      const hd = el('tr');
      for (const x of ['Trade', 'Closed', 'Why', 'Result']) hd.append(el('th', '', x));
      t.append(
        hd,
        ...b.list.map((x) => {
          const r = el('tr');
          const q = el('td');
          q.append(raw('strong', '', x.coin), ' ', el('span', tone(x.side), x.side > 0 ? 'Long' : 'Short'));
          r.append(q, raw('td', '', when(x.closed)), el('td', '', WHY[x.why] || x.why), raw('td', tone(x.pnl), signed(x.pnl)));
          return r;
        })
      );
      s.append(t);
      left.append(el('h3', '', 'Its trades'), s);
    }
    const right = el('div');
    right.append(el('h3', '', 'What it did'));
    const ul = el('ul', 'pb-notes');
    ul.append(
      ...(b.notes.length
        ? b.notes.map((n) => {
            const li = el('li');
            li.append(raw('time', '', when(n.at)), el('span', '', n.text));
            return li;
          })
        : [el('li', 'muted', 'Nothing yet.')])
    );
    right.append(ul);
    two.append(left, right);
    c.append(two);
    box.replaceChildren(c);
    for (const x of $('#pb-cards').children) x.setAttribute('aria-current', 'false');
    const i = bots.findIndex((x) => x.id === b.id);
    if (i >= 0 && $('#pb-cards').children[i]) $('#pb-cards').children[i].setAttribute('aria-current', 'true');
    if (go) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const WHY = {
    stop: 'Stop',
    trail: 'Stop that followed',
    take: 'Target',
    flip: 'Signals turned',
    end: 'Signals gone',
    time: 'Time over',
    day: 'Limit of the day',
    drop: 'Limit from the top',
    you: 'By you',
    off: 'Switched off',
    liq: 'Too near a forced closing',
    guard: 'No stop possible',
    hand: 'By hand',
  };
  const run = async (f) => {
    top('');
    try {
      show(await f());
      await list();
    } catch (e) {
      top(e.message);
      $('#pb-error').scrollIntoView({ block: 'center' });
    }
  };

  // ---- one question before something that cannot be undone ----
  let doing = null;
  function sure(title, say, go, f, more = null, cls = 'btn-danger') {
    doing = f;
    $('#pb-act-t').textContent = title;
    $('#ba-say').textContent = say;
    $('#ba-more').replaceChildren(...(more ? [more] : []));
    $('#ba-err').textContent = '';
    const b = $('#ba-go');
    b.className = `btn ${cls} btn-block`;
    b.textContent = go;
    open('pb-act');
  }
  $('#ba-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#ba-err').textContent = '';
    try {
      await work(e.target, $('#ba-go'), 'One moment…', () => doing());
      shut($('#pb-act'));
    } catch (z) {
      $('#ba-err').textContent = z.message;
    }
  });
  function off(b) {
    if (b.mode === 'paper' || !b.positions.length) {
      sure(
        'Switch it off',
        b.positions.length ? 'Its paper positions are closed.' : 'It opens nothing any more.',
        'Switch it off',
        async () => {
          show(await api('POST', `/api/perps/bots/${b.id}/stop`, { close: true }));
          await list();
        }
      );
      return;
    }
    const w = el('div');
    w.className = 'pb-row';
    const pick = (v, t) => {
      const l = el('label', 'check');
      const i = el('input');
      i.type = 'radio';
      i.name = 'ba-how';
      i.value = v;
      i.checked = v === '1';
      l.append(i, el('span', '', t));
      return l;
    };
    w.append(
      pick('1', 'Close its positions now, at the market'),
      pick('0', 'Keep them: the bot leaves them alone, and their stop stays on Hyperliquid')
    );
    sure(
      'Switch it off',
      'This bot has positions open with real money.',
      'Switch it off',
      async () => {
        const r = await api('POST', `/api/perps/bots/${b.id}/stop`, { close: w.querySelector('input:checked').value === '1' });
        show(r);
        await list();
        if (r.left.length)
          throw new Error(
            `Hyperliquid did not close ${r.left.join(', ')} at this moment. The bot is off and goes on trying; the stop is still there.`
          );
      },
      w
    );
  }
  /** the permission that the bots of this wallet have */
  function permission() {
    const old = $('#pb-perm');
    if (old) old.remove();
    if (!me || !me.agent || !bots.some((b) => b.mode === 'live')) return;
    const p = el('p', 'small muted');
    p.id = 'pb-perm';
    const soon = me.agent.until - Date.now() < 14 * B.DAY;
    p.append(
      el(
        'span',
        soon ? 'is-down' : '',
        `Your bots may trade with this wallet until ${when(me.agent.until)}. They can never withdraw your money.`
      ),
      ' ',
      btn('Renew', 'sw-link', () => sign('on')),
      ' · ',
      btn('Take it back', 'sw-link', () => sign('off'))
    );
    $('#pb-mine').append(p);
  }

  // ================================================================ before real money
  const key = async (i) => {
    if (!i.value && !FW.unlock.left()) {
      i.focus();
      throw new Error('Enter your password to sign.');
    }
    const w = await FW.unlock.wallet(i.value, me.address);
    i.value = '';
    return w;
  };
  const pass = () => {
    const l = el('label', 'field');
    const i = el('input');
    i.type = 'password';
    i.autocomplete = 'current-password';
    l.append(el('span', '', 'Password'), i);
    return [l, i];
  };
  /** one signature gives a bot the right to trade, and never to withdraw. A second one, the first time, allows our part of the orders */
  async function allow(w) {
    const k = await api('POST', '/api/perps/agent/new', {});
    const t = P.Mine.agent(k.agent, k.nonce, k.days, me.main);
    P.explain(t);
    const s = await P.sign(w, t);
    await api('POST', '/api/perps/agent/signed', { signature: window.ethers.Signature.from(s.signature).serialized });
    if (me.fee && P.num(await info({ type: 'maxBuilderFee', user: me.address, builder: me.fee.to }).catch(() => 0)) < me.fee.f) {
      const f = P.Mine.fee(me.fee.to, me.fee.rate, Date.now(), me.main);
      const r = await post('/exchange', await P.sign(w, f));
      if (!r || r.status !== 'ok') throw new Error(P.say(r && r.response));
    }
    me = await api('GET', '/api/perps');
  }
  function sign(what) {
    const [l, i] = pass();
    const on = what === 'on';
    sure(
      on ? 'Allow your bots again' : 'Take the permission back',
      on
        ? 'A new key replaces the old one, for 180 days. It can open and close positions for you. It can never withdraw your money or send it.'
        : 'Your bots with real money are switched off. What is open stays with its stop.',
      on ? 'Sign' : 'Take it back',
      async () => {
        const w = await key(i);
        if (on) await allow(w);
        else {
          const k = await api('POST', '/api/perps/agent/off', {});
          const s = await P.sign(w, P.Mine.noAgent(k.nobody, k.nonce, me.main));
          await api('POST', '/api/perps/agent/signed', { signature: window.ethers.Signature.from(s.signature).serialized });
          me.agent = null;
        }
        await list();
        if (one) await load(one.id);
        FW.toast(on ? 'Your bots are allowed for 180 days.' : 'The permission is taken back.', true);
      },
      l,
      on ? 'btn-safe' : 'btn-danger'
    );
    FW.unlock.hint(i);
  }
  /** the way to real money, one step at a time: the country and the risks, the key, the money, the permission, and the switch */
  async function real(b) {
    if (low(b.address) !== low(me.address)) {
      sure(
        'Another wallet',
        'This bot belongs to another wallet of your account. Choose this wallet at the top of the page first.',
        'I understand',
        async () => {},
        null,
        'btn-safe'
      );
      return;
    }
    const d = open('pb-real');
    const S = $('#pb-steps');
    const at = $('#pb-step');
    at.replaceChildren(el('p', 'muted', 'One moment…'));
    const paint = (now) =>
      S.replaceChildren(
        ...['Your country, and the risks', 'The key of the bots', 'Money on Hyperliquid', 'Your permission', 'Switch it on'].map((t, i) =>
          el('li', i < now ? 'is-ok' : i === now ? 'is-now' : '', t)
        )
      );
    let have = null;
    const ask = async () => {
      const user = low(me.address);
      const [s, m] = await Promise.all([info({ type: 'clearinghouseState', user }), info({ type: 'userAbstraction', user })]);
      return P.account(s, await info({ type: 'spotClearinghouseState', user }), m);
    };
    const next = async () => {
      try {
        if (!me.said.bot || !me.ok.bot) {
          paint(0);
          at.replaceChildren($('#pb-gate').content.cloneNode(true));
          U.gate(me, 'bot', next);
          return;
        }
        if (!me.key.has) {
          me = await api('GET', '/api/perps?key=1');
          if (!me.key.has) {
            paint(1);
            const g = btn('Get the key', 'btn btn-safe btn-block', async () => {
              if (!FW.counter)
                await new Promise((ok) => {
                  const x = document.createElement('script');
                  x.src = '/js/counter.js';
                  x.onload = x.onerror = ok;
                  document.head.append(x);
                });
              d.close();
              FW.counter({
                what: 'perpkey',
                title: 'The key of the automatic bots',
                done: async () => {
                  me = await api('GET', '/api/perps?key=1');
                  real(b);
                },
              });
            });
            at.replaceChildren(
              el(
                'p',
                '',
                `One payment of $${me.key.usd}, once, opens the automatic bots with real money for your whole account. Half of it when you pay in our token.`
              ),
              ...(me.key.hold
                ? [el('p', 'muted small', `Whoever holds ${me.key.hold.toLocaleString('en-US')} of our token has it for free.`)]
                : []),
              g
            );
            return;
          }
        }
        const a = await ask();
        have = b.conf.budget.how === 'part' ? (a.equity * b.conf.budget.v) / 100 : Math.min(a.equity, b.conf.budget.v);
        if (have < b.least) {
          paint(2);
          const go = el('a', 'btn btn-safe btn-block', 'Make a deposit');
          go.href = '/app/perps?deposit=1';
          at.replaceChildren(
            el(
              'p',
              '',
              a.beside >= 1
                ? `${usd(a.beside)} wait on the spot side of your Hyperliquid account: move them to the trading side first.`
                : `With these settings, this bot needs at least ${usd(b.least, 0)}. It has ${usd(have)} to work with.`
            ),
            go,
            btn('I have made it', 'btn btn-neutral btn-block', next)
          );
          return;
        }
        if (!me.agent || !me.agent.ok) {
          paint(3);
          const f = el('form');
          f.noValidate = true;
          const [l, i] = pass();
          const err = el('p', 'form-error');
          err.setAttribute('role', 'alert');
          const g = el('button', 'btn btn-safe btn-block', 'Allow the bot');
          g.type = 'submit';
          f.append(l, err, g);
          f.addEventListener('submit', async (e) => {
            e.preventDefault();
            err.textContent = '';
            try {
              await work(f, g, 'Signing on this device…', async () => allow(await key(i)));
              next();
            } catch (z) {
              err.textContent = z.message;
            }
          });
          at.replaceChildren(
            el(
              'p',
              '',
              'You sign once. It gives a key to the bot, for 180 days: this key can open and close positions for you. Hyperliquid never lets it withdraw your money or send it.'
            ),
            el(
              'p',
              'muted small',
              `This key is made and kept on our server, locked, because the bot works while you sleep. If somebody stole it, they could make bad trades, and nothing else. You take it back whenever you want.${me.fee ? ` Fort Wallet takes ${me.fee.rate} of each order.` : ''}`
            ),
            f
          );
          FW.unlock.hint(i);
          return;
        }
        paint(4);
        const g = btn('Switch it on, with real money', 'btn btn-safe btn-block', async () => {
          err.textContent = '';
          try {
            await work(at, g, 'One moment…', async () => {
              let x = await api('GET', `/api/perps/bots/${b.id}`);
              if (x.mode === 'paper') {
                if (x.on) await api('POST', `/api/perps/bots/${b.id}/stop`, { close: true });
                x = await api('POST', `/api/perps/bots/${b.id}`, { mode: 'live' });
              }
              const s = await api('POST', `/api/perps/bots/${b.id}/start`, {});
              show(s);
              await list();
            });
            d.close();
            FW.toast('Your bot trades with real money.', true);
          } catch (z) {
            err.textContent = z.message;
          }
        });
        const err = el('p', 'form-error');
        err.setAttribute('role', 'alert');
        at.replaceChildren(
          el(
            'p',
            '',
            `It can use ${usd(have, 0)}. It stops for the day after a loss of ${b.conf.day}% (${usd((have * b.conf.day) / 100, 0)}), and for good after a fall of ${b.conf.drop}% (${usd((have * b.conf.drop) / 100, 0)}). A jump of the price can cost more than that.`
          ),
          ...(b.on && b.mode === 'paper' ? [el('p', 'muted small', 'Its paper positions are closed first.')] : []),
          err,
          g
        );
      } catch (e) {
        at.replaceChildren(el('p', 'form-error', e.message), btn('Try again', 'btn btn-neutral btn-block', next));
      }
    };
    await next();
  }

  // ================================================================ the desk where one builds a bot
  const F = $('#pb-form');
  const EMPTY = () => ({
    kind: 'own',
    name: '',
    coins: ['BTC', 'ETH', 'SOL'],
    tf: '1h',
    side: 'both',
    signals: [{ k: 'trend', a: 14, b: 28, c: 56 }],
    need: 'all',
    fresh: false,
    filters: [],
    stop: { how: 'pct', v: 5 },
    take: { how: 'none' },
    trail: { v: 0, after: 0 },
    even: 0,
    leave: 'flip',
    bars: 0,
    size: { how: 'risk', v: 1 },
    lev: 1,
    most: 3,
    trades: 0,
    row: 0,
    cool: 0,
    day: 5,
    drop: 25,
    slip: 0.5,
    budget: { how: 'part', v: 100 },
  });
  let c = EMPTY();
  let editing = null;
  let asked = false;
  let soon = null;
  const COIN = /^[A-Za-z0-9]{1,12}$/;
  const fields = new Map(); /* the name of a field, as botlib.js writes it in its errors -> its element */
  const changed = () => {
    check();
    clearTimeout(soon);
    if (asked) soon = setTimeout(test, 450);
  };
  /** a number. get and set speak of the draft; empty: what an empty field means */
  function number(name, { a, b, s, u = '', get, set, key: k, empty = null }) {
    const l = el('label', 'pb-f');
    const box = el('span', 'u');
    const i = el('input');
    i.type = 'text';
    i.inputMode = 'decimal';
    i.autocomplete = 'off';
    const v = get();
    i.value = v || v === 0 ? (empty !== null && v === empty ? '' : String(v)) : '';
    if (empty !== null) i.placeholder = word('None');
    i.addEventListener('input', () => {
      const t = i.value.trim().replace(',', '.');
      set(t === '' && empty !== null ? empty : Number(t));
      changed();
    });
    i.addEventListener('blur', () => {
      const n = Number(i.value.trim().replace(',', '.'));
      if (i.value.trim() && Number.isFinite(n)) {
        const w = Math.min(b, Math.max(a, n));
        if (w !== n && !(empty !== null && n === empty)) {
          i.value = String(w);
          set(w);
          changed();
        }
      }
    });
    i.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const n = Number(i.value.replace(',', '.')) || 0;
      const w = Math.min(b, Math.max(a, Number((n + (e.key === 'ArrowUp' ? s : -s)).toFixed(3))));
      i.value = String(w);
      set(w);
      changed();
    });
    box.append(i);
    if (u) box.append(raw('i', '', u));
    l.append(el('span', '', name), box);
    if (k) fields.set(k, l);
    return l;
  }
  function choice(name, list, { get, set, key: k }) {
    const l = el('label', 'pb-f');
    const s = el('select');
    for (const [v, t] of list) {
      const o = el('option', '', t);
      o.value = v;
      s.append(o);
    }
    s.value = String(get());
    s.addEventListener('change', () => {
      set(s.value);
      changed();
    });
    l.append(el('span', '', name), s);
    if (k) fields.set(k, l);
    return l;
  }
  function seg(name, list, { get, set, again = true }) {
    const w = el('div', 'pb-f');
    const g = el('div', 'pb-seg');
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', name);
    for (const [v, t] of list) {
      const b = btn(t, '', () => {
        set(v);
        if (again) draw();
        else for (const x of g.children) x.setAttribute('aria-pressed', String(x === b));
        changed();
      });
      b.setAttribute('aria-pressed', String(get() === v));
      g.append(b);
    }
    w.append(el('span', '', name), g);
    return w;
  }
  const section = (title, say, ...kids) => {
    const s = el('section', 'pb-sec');
    s.append(el('h3', '', title), el('p', '', say), ...kids);
    return s;
  };
  const line = (...k) => {
    const r = el('div', 'pb-row');
    r.append(...k);
    return r;
  };
  /** a signal or a filter, with its own fields. They come from botlib.js: what is added there appears here */
  function rule(x, all, where, i) {
    const D = all[x.k];
    const d = el('div', 'pb-rule');
    const t = el('div', 'pb-rule-t');
    const w = el('div');
    w.append(el('strong', '', D.name), el('small', '', D.what));
    const del = btn('×', 'pb-rule-x', () => {
      c[where].splice(i, 1);
      if (c.need !== 'all' && c.need > c.signals.length) c.need = 'all';
      draw();
      changed();
    });
    del.setAttribute('aria-label', 'Remove');
    t.append(w, del);
    d.append(t);
    if (D.f.length)
      d.append(
        line(
          ...D.f.map((f) =>
            f.c
              ? choice(f.w, f.list, {
                  get: () => x[f.k] ?? f.d,
                  set: (v) => {
                    x[f.k] = v;
                  },
                  key: `${where}-${i}-${f.k}`,
                })
              : number(f.w, {
                  a: f.a,
                  b: f.b,
                  s: f.s,
                  u: f.u,
                  get: () => x[f.k] ?? f.d,
                  set: (v) => {
                    x[f.k] = v;
                  },
                  key: `${where}-${i}-${f.k}`,
                })
          )
        )
      );
    return d;
  }
  const adder = (all, where, name, most) => {
    const w = el('div', 'pb-add');
    const used = new Set(c[where].map((x) => x.k));
    const l = Object.entries(all).filter(([k]) => where === 'signals' || !used.has(k));
    if (c[where].length >= most || !l.length) return w;
    const box = el('div', 'pb-add');
    box.hidden = true;
    box.append(
      ...l.map(([k, D]) =>
        btn(D.name, '', () => {
          c[where].push({ k, ...Object.fromEntries(D.f.map((f) => [f.k, f.d])) });
          draw();
          changed();
        })
      )
    );
    const b = btn(name, '', () => {
      box.hidden = !box.hidden;
      b.setAttribute('aria-expanded', String(!box.hidden));
    });
    b.setAttribute('aria-expanded', 'false');
    w.append(b);
    const all2 = el('div');
    all2.append(w, box);
    box.style.marginTop = '8px';
    return all2;
  };
  function coinsBox() {
    const w = el('div', 'pb-coins');
    for (const x of c.coins) {
      const b = btn('', '', () => {
        c.coins = c.coins.filter((y) => y !== x);
        draw();
        changed();
      });
      b.append(ico(x), raw('span', '', x));
      b.setAttribute('aria-label', `${word('Remove')} ${x}`);
      w.append(b);
    }
    if (c.coins.length < B.LIMITS.coins) {
      const s = el('select', 'add');
      s.setAttribute('aria-label', 'Add a crypto');
      const o = el('option', '', 'Add a crypto');
      o.value = '';
      s.append(
        o,
        ...M.list
          .filter((m) => !c.coins.includes(m.coin) && COIN.test(m.coin))
          .map((m) => {
            const q = raw('option', '', `${m.coin} · ${P.big(m.volume)}`);
            q.value = m.coin;
            return q;
          })
      );
      s.addEventListener('change', () => {
        if (s.value) {
          c.coins.push(s.value);
          draw();
          changed();
        }
      });
      const f = el('label', 'pb-f');
      f.append(s);
      w.append(f);
    }
    fields.set('coins', w);
    return w;
  }
  function draw() {
    fields.clear();
    const Z = B.SIZES[c.size.how];
    const own = (k) => ({
      get: () => c[k],
      set: (v) => {
        c[k] = v;
      },
      key: k,
    });
    const name = el('label', 'pb-f');
    const ni = el('input');
    ni.type = 'text';
    ni.maxLength = 30;
    ni.value = c.name;
    ni.placeholder = word('My bot');
    ni.autocomplete = 'off';
    ni.addEventListener('input', () => {
      c.name = ni.value;
    });
    name.append(el('span', '', 'Its name'), ni);
    const need =
      c.signals.length > 1
        ? [
            seg(
              'How many must say the same thing',
              [['all', 'All of them'], ...Array.from({ length: c.signals.length - 1 }, (_, i) => [i + 1, String(i + 1)])],
              {
                get: () => c.need,
                set: (v) => {
                  c.need = v;
                },
              }
            ),
          ]
        : [];
    F.replaceChildren(
      section(
        'The market',
        'What it trades, and how often it looks.',
        coinsBox(),
        line(
          seg(
            'One candle lasts',
            Object.keys(B.TF).map((k) => [k, k]),
            {
              get: () => c.tf,
              set: (v) => {
                c.tf = v;
              },
            }
          ),
          seg(
            'It may',
            [
              ['both', 'Buy and sell short'],
              ['long', 'Only buy'],
              ['short', 'Only sell short'],
            ],
            {
              get: () => c.side,
              set: (v) => {
                c.side = v;
              },
            }
          )
        )
      ),
      section(
        'It opens when',
        'Each signal says up, down, or nothing, at the end of a candle.',
        ...c.signals.map((x, i) => rule(x, B.SIGNALS, 'signals', i)),
        ...need,
        seg(
          'When',
          [
            [false, 'As long as the signals agree'],
            [true, 'Only at the moment when they appear'],
          ],
          {
            get: () => c.fresh,
            set: (v) => {
              c.fresh = v;
            },
          }
        ),
        adder(B.SIGNALS, 'signals', '+ Add a signal', B.LIMITS.signals)
      ),
      section(
        'Only if',
        'Filters keep it out of bad moments. They never close a position.',
        ...c.filters.map((x, i) => rule(x, B.FILTERS, 'filters', i)),
        adder(B.FILTERS, 'filters', '+ Add a filter', 99)
      ),
      section(
        'It closes when',
        'The stop waits on Hyperliquid from the first second. The rest is up to you.',
        line(
          seg(
            'The stop is measured',
            [
              ['pct', 'In percent'],
              ['atr', 'In average moves (ATR)'],
            ],
            {
              get: () => c.stop.how,
              set: (v) => {
                c.stop = v === 'pct' ? { how: v, v: 5 } : { how: v, v: 3, len: 14 };
              },
            }
          ),
          number('Distance of the stop', {
            a: 0.5,
            b: c.stop.how === 'pct' ? 25 : 10,
            s: 0.5,
            u: c.stop.how === 'pct' ? '%' : '×',
            get: () => c.stop.v,
            set: (v) => {
              c.stop.v = v;
            },
            key: 'stop',
          }),
          ...(c.stop.how === 'atr'
            ? [
                number('Length of the ATR', {
                  a: 2,
                  b: 100,
                  s: 1,
                  get: () => c.stop.len,
                  set: (v) => {
                    c.stop.len = v;
                  },
                }),
              ]
            : [])
        ),
        line(
          seg(
            'The target',
            [
              ['none', 'None'],
              ['pct', 'In percent'],
              ['r', 'In times the stop'],
            ],
            {
              get: () => c.take.how,
              set: (v) => {
                c.take = v === 'none' ? { how: v } : { how: v, v: v === 'pct' ? 10 : 2 };
              },
            }
          ),
          ...(c.take.how === 'none'
            ? []
            : [
                number('Distance of the target', {
                  a: c.take.how === 'pct' ? 0.5 : 0.2,
                  b: c.take.how === 'pct' ? 90 : 20,
                  s: 0.5,
                  u: c.take.how === 'pct' ? '%' : '×',
                  get: () => c.take.v,
                  set: (v) => {
                    c.take.v = v;
                  },
                  key: 'take',
                }),
              ])
        ),
        line(
          number('Stop that follows the price, at', {
            a: 0.3,
            b: 25,
            s: 0.5,
            u: '%',
            get: () => c.trail.v,
            set: (v) => {
              c.trail.v = v;
            },
            key: 'trail',
            empty: 0,
          }),
          number('It starts after a gain of', {
            a: 0,
            b: 50,
            s: 0.5,
            u: '%',
            get: () => c.trail.after,
            set: (v) => {
              c.trail.after = v;
            },
            empty: 0,
          }),
          number('Stop at the entry after a gain of', {
            a: 0.3,
            b: 50,
            s: 0.5,
            u: '%',
            get: () => c.even,
            set: (v) => {
              c.even = v;
            },
            key: 'even',
            empty: 0,
          }),
          number('Closed after so many candles', {
            a: 1,
            b: 1000,
            s: 1,
            get: () => c.bars,
            set: (v) => {
              c.bars = v;
            },
            key: 'bars',
            empty: 0,
          })
        ),
        choice('And on the signals', B.LEAVE, { ...own('leave') })
      ),
      section(
        'How much',
        'What each position weighs, and what the bot may use. It takes less leverage by itself when your stop is far: the forced closing stays twice as far as the stop, at least.',
        line(
          choice(
            'Size of a position',
            Object.entries(B.SIZES).map(([k, x]) => [k, x[0]]),
            {
              get: () => c.size.how,
              set: (v) => {
                c.size = { how: v, v: B.SIZES[v][4] };
                draw();
              },
            }
          ),
          number('Amount', {
            a: Z[1],
            b: Z[2],
            s: Z[3],
            u: Z[5],
            get: () => c.size.v,
            set: (v) => {
              c.size.v = v;
            },
            key: 'size',
          })
        ),
        line(
          number('Highest leverage', { a: 1, b: LEV, s: 1, u: '×', ...own('lev') }),
          number('Positions at the same time', { a: 1, b: 10, s: 1, ...own('most') }),
          seg(
            'What it may use',
            [
              ['part', 'A part of the account'],
              ['usd', 'A fixed amount'],
            ],
            {
              get: () => c.budget.how,
              set: (v) => {
                c.budget = v === 'part' ? { how: v, v: 100 } : { how: v, v: 100 };
              },
            }
          ),
          number(c.budget.how === 'part' ? 'Part of the account' : 'Dollars', {
            a: c.budget.how === 'part' ? 5 : 20,
            b: c.budget.how === 'part' ? 100 : 1_000_000,
            s: 5,
            u: c.budget.how === 'part' ? '%' : '$',
            get: () => c.budget.v,
            set: (v) => {
              c.budget.v = v;
            },
            key: 'budget',
          })
        )
      ),
      section(
        'Its limits',
        'When it has lost enough, it stops by itself.',
        line(
          number('Most it may lose in a day', { a: 1, b: 50, s: 0.5, u: '%', ...own('day') }),
          number('Most it may fall from its top', { a: 5, b: 80, s: 1, u: '%', ...own('drop') }),
          number('Trades in a day, at most', { a: 1, b: 100, s: 1, ...own('trades'), empty: 0 }),
          number('Stops after losses in a row', { a: 1, b: 20, s: 1, ...own('row'), empty: 0 }),
          number('Candles to wait after a stop', { a: 1, b: 200, s: 1, ...own('cool'), empty: 0 }),
          number('Slippage accepted', { a: 0.1, b: 3, s: 0.1, u: '%', ...own('slip') })
        ),
        name
      )
    );
    for (const s of F.querySelectorAll('.pb-coins select')) s.className = 'add';
    check();
  }
  /** is the draft whole? Its words are written, or what is wrong, beside the field */
  let good = null;
  function check() {
    for (const f of fields.values()) f.classList.remove('is-bad');
    try {
      good = B.clean(c, { lev: LEV, known: M.by.size ? new Set(M.by.keys()) : null });
      say();
      return true;
    } catch (e) {
      good = null;
      const f = e.field && (fields.get(e.field) || fields.get(e.field.replace(/-\w+$/, '')));
      if (f) f.classList.add('is-bad');
      say(e.message);
      return false;
    }
  }
  const and = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} ${word('and')} ${l[l.length - 1]}`);
  const names = (l, all) => and(l.map((x) => word(all[x.k].name)));

  // ---- the bot in words, and its test on the past ----
  const RES = $('#pb-res');
  const words = el('div', 'tk-card pb-words');
  const result = el('div', 'tk-card');
  result.id = 'pb-result';
  const dock = el('button', 'pb-dock');
  dock.type = 'button';
  dock.hidden = true;
  dock.addEventListener('click', () => result.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  RES.append(words, result);
  R.append(dock);
  function say(wrong = '') {
    words.replaceChildren(el('h3', '', editing ? 'What it will do' : 'What it does'));
    const p = (t) => words.append(el('p', '', t));
    if (wrong) {
      words.append(el('p', 'form-error', wrong));
      return;
    }
    const b = good;
    p(`It looks at ${and(b.coins)} at the end of each candle of ${word(TFN[b.tf])}.`);
    p(
      b.signals.length === 1
        ? `It opens when this signal speaks: ${names(b.signals, B.SIGNALS)}.`
        : b.need === 'all'
          ? `It opens when all of these agree: ${names(b.signals, B.SIGNALS)}.`
          : `It opens when ${b.need} of these agree: ${names(b.signals, B.SIGNALS)}.`
    );
    if (b.side !== 'both') p(b.side === 'long' ? 'It only buys: it never sells short.' : 'It only sells short: it never buys.');
    if (b.filters.length) p(`It stays out unless these say yes: ${names(b.filters, B.FILTERS)}.`);
    p(
      b.stop.how === 'pct' ? `Its stop is ${b.stop.v}% away from the entry.` : `Its stop is ${b.stop.v} average moves away from the entry.`
    );
    if (b.take.how !== 'none')
      p(b.take.how === 'pct' ? `Its target is ${b.take.v}% away.` : `Its target is ${b.take.v} times as far as the stop.`);
    if (b.trail.v) p(`The stop follows the price at ${b.trail.v}%.`);
    p(
      b.size.how === 'risk'
        ? `If its stop is met, a position costs about ${b.size.v}% of what the bot may use.`
        : b.size.how === 'part'
          ? `Each position is worth ${b.size.v}% of what the bot may use.`
          : b.size.how === 'usd'
            ? `Each position is worth $${b.size.v}.`
            : 'Its positions are smaller when the market moves more.'
    );
    p(`It stops for the day after a loss of ${b.day}%, and for good after a fall of ${b.drop}%.`);
    words.append(el('p', 'small muted', `With real money, it needs at least ${usd(B.least(b), 0)}.`));
    const go = btn(editing ? 'Save the changes' : 'Save it, and start on paper', 'btn btn-safe btn-block', save);
    words.append(go);
    if (editing)
      words.append(
        btn('Leave it as it was', 'btn btn-ghost btn-block', () => {
          editing = null;
          c = EMPTY();
          draw();
          say();
        })
      );
    if (!asked)
      result.replaceChildren(
        el('h3', '', 'Test it on the past'),
        el(
          'p',
          'muted small',
          'The same rules, played on the last candles of Hyperliquid, with the fees and the slippage. It takes a few seconds.'
        ),
        btn('Test it on the past', 'btn btn-neutral btn-block', () => {
          asked = true;
          test();
        })
      );
  }
  const held = new Map();
  let turn = 0;
  let days = null;
  let see = null;
  let shown = null;
  /** the candles of a test: six years of days for the three large ones, else the last five thousand of Hyperliquid. Kept while the page is open */
  async function past(coin, tf) {
    const k = `${coin}|${tf}`;
    if (held.has(k)) return held.get(k);
    if (tf === '1d' && B.MAJORS.includes(coin)) {
      days = days || (await (await FW.net('/api/perps/days')).json()).coins;
      const l = days[coin].map(([d, o, h, lo, cl, v, f]) => ({ t: d * B.DAY, o, h, l: lo, c: cl, v, f }));
      held.set(k, l);
      return l;
    }
    for (let i = 0; ; i += 1) {
      try {
        const l = (await U.candles(coin, tf, 5000)).slice(0, -1);
        held.set(k, l);
        await wait(120);
        return l;
      } catch (e) {
        if (i === 2) throw e;
        await wait(e.message.includes('busy') ? 12_000 : 1200);
      }
    }
  }
  async function test() {
    if (!good) return;
    const my = (turn += 1);
    const b = good;
    const busy = (t) => {
      const p = result.querySelector('.busy') || el('p', 'small muted busy');
      p.textContent = t;
      if (!p.isConnected) result.prepend(p);
    };
    busy('Reading the past…');
    try {
      const D = {};
      const need = [...new Set([...b.coins, ...(b.filters.some((f) => f.k === 'btc') ? ['BTC'] : [])])];
      for (const [i, x] of need.entries()) {
        if (!held.has(`${x}|${b.tf}`)) busy(`Reading the past… ${i + 1} / ${need.length}`);
        D[x] = await past(x, b.tf);
        if (my !== turn) return;
      }
      await wait(0);
      const btc = D.BTC || null;
      const own = Object.fromEntries(b.coins.map((x) => [x, D[x]]));
      const r = B.halves(b, own, {
        start: B.PAPER,
        btc,
        ours: me && me.fee ? me.fee.f / 1e5 : Number(R.dataset.rate) / 100,
        maxLev: Object.fromEntries(b.coins.map((x) => [x, (M.by.get(x) || { maxLev: 10 }).maxLev])),
      });
      if (my === turn) tell(b, r, own);
    } catch (e) {
      if (my === turn) result.replaceChildren(el('p', 'form-error', e.message), btn('Try again', 'btn btn-neutral btn-block', test));
    }
  }
  function tell(b, r, D) {
    const a = r.all;
    const box = [el('h3', '', 'On the past')];
    if (!a.curve.length) {
      result.replaceChildren(
        ...box,
        el('p', 'muted', 'There is not enough history for these settings. Choose shorter lengths, or shorter candles.')
      );
      dock.hidden = true;
      return;
    }
    const n = Math.round(a.days);
    box.push(el('p', 'small muted', `The last ${n} days, from $1,000, with all the costs.`));
    const g = el('div', 'pb-big');
    const put = (k, v, cls) => {
      const d = el('div');
      d.append(el('span', '', k), raw('strong', cls, v));
      g.append(d);
    };
    put('Result', pct(a.total), tone(a.total));
    put('Worst fall', pct(a.worst), 'is-down');
    box.push(g);
    const cv = el('div', 'pb-curve');
    {
      const room = result.clientWidth - 38;
      cv.append(curve(a.curve, { w: room > 200 ? room : 420, h: 210 }));
    }
    box.push(cv);
    const dl = el('dl', 'pb-nums');
    dl.append(
      num('Trades', String(a.trades)),
      num('Trades that win', a.trades ? `${Math.round(a.wins)}%` : '—'),
      num('Average win, average loss', a.trades ? `${pct(a.win)} / ${pct(a.loss)}` : '—'),
      num('Losses in a row', String(a.row)),
      num('Fees and holding', usd(a.fees + a.funding)),
      num('Buying and waiting gave', pct(a.hold), tone(a.hold))
    );
    box.push(dl);
    if (r.before && r.after && r.after.trades > 0) {
      const h = el('div', 'pb-half');
      const side = (t, x) => {
        const d = el('div');
        d.append(el('span', '', t), raw('b', tone(x.total), pct(x.total)), raw('span', 'muted', `${x.trades} · ${pct(x.worst)}`));
        return d;
      };
      h.append(side('The first 70% of this time', r.before), side('The last 30%', r.after));
      box.push(h);
    }
    const W = [];
    if (a.off) W.push('It would have reached its limit and switched itself off.');
    if (a.trades < 30) W.push('Fewer than 30 trades: this result may be only luck.');
    if (r.before && r.after && r.before.total > 0 && r.after.total < 0)
      W.push('It won at first, then lost: these settings may only fit the past.');
    if (b.filters.some((f) => f.k === 'funding')) W.push('The filter on the cost of holding is not in this test.');
    W.push('A good past promises nothing. The more you turn the knobs until it looks good, the less it says about tomorrow.');
    const w = el('div', 'pb-warn');
    w.append(...W.map((t) => el('p', '', t)));
    w.lastChild.style.margin = '0';
    box.push(w);
    if (a.list.length) {
      const l = el('div', 'pb-seg');
      l.style.marginTop = '14px';
      const plot = el('div', 'pb-see');
      if (!shown || !b.coins.includes(shown)) shown = b.coins[0];
      const paint = () => {
        for (const x of l.children) x.setAttribute('aria-pressed', String(x.dataset.coin === shown));
        if (see) see.chart.remove();
        plot.replaceChildren();
        see = U.chart(plot);
        const k = D[shown];
        see.set(k);
        const m = a.list
          .filter((t) => t.coin === shown)
          .flatMap((t) => [
            {
              time: see.T(t.from),
              position: t.side > 0 ? 'belowBar' : 'aboveBar',
              shape: t.side > 0 ? 'arrowUp' : 'arrowDown',
              color: t.side > 0 ? see.UP : see.DOWN,
              size: 1,
            },
            {
              time: see.T(Math.min(t.to, k[k.length - 1].t)),
              position: t.side > 0 ? 'aboveBar' : 'belowBar',
              shape: 'circle',
              color: t.pnl > 0 ? see.UP : see.DOWN,
              size: 0.6,
            },
          ])
          .sort((x, y) => x.time - y.time);
        see.LC.createSeriesMarkers(see.bars, m);
        see.chart.timeScale().setVisibleLogicalRange({ from: k.length - 260, to: k.length + 5 });
      };
      l.append(
        ...b.coins.map((x) => {
          const q = raw('button', '', x);
          q.type = 'button';
          q.dataset.coin = x;
          q.addEventListener('click', () => {
            shown = x;
            paint();
          });
          return q;
        })
      );
      box.push(el('h3', '', 'Where it bought and sold'), l, plot);
      result.replaceChildren(...box);
      paint();
    } else result.replaceChildren(...box);
    result.dataset.ready = String(turn);
    dock.hidden = false;
    dock.replaceChildren(
      el('span', '', 'On the past'),
      raw('b', tone(a.total), pct(a.total)),
      el('span', '', 'Worst fall'),
      raw('b', 'is-down', pct(a.worst))
    );
  }
  async function save() {
    if (!check()) return;
    top('');
    try {
      if (editing) {
        const r = await api('POST', `/api/perps/bots/${editing}`, { conf: c.kind === 'fort' ? c : good });
        editing = null;
        c = EMPTY();
        draw();
        show(r, true);
        await list();
        FW.toast('Saved.', true);
      } else {
        await make(good);
        $('#pb-one').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (e) {
      top(e.message);
      $('#pb-error').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
  /** its settings again. Our model has few of them, in a window; a bot of one's own goes back on the desk */
  function edit(b) {
    if (b.conf.kind === 'own') {
      editing = b.id;
      c = JSON.parse(JSON.stringify(b.conf));
      draw();
      $('#pb-make').scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (asked) test();
      return;
    }
    const k = JSON.parse(JSON.stringify(b.conf));
    const w = el('div', 'pb-form');
    const paint = () =>
      w.replaceChildren(
        seg(
          'How much risk',
          Object.entries(B.MODES).map(([m, x]) => [m, x.name]),
          {
            get: () => (Object.entries(B.MODES).find(([, x]) => x.set.risk === k.risk) || [''])[0],
            set: (v) => Object.assign(k, B.MODES[v].set),
            again: false,
          }
        ),
        seg(
          'It may',
          [
            ['both', 'Buy and sell short'],
            ['long', 'Only buy'],
          ],
          {
            get: () => k.side,
            set: (v) => {
              k.side = v;
            },
            again: false,
          }
        ),
        seg(
          'It looks at',
          [
            ['standard', '2, 4 and 8 weeks'],
            ['fast', '1, 2 and 4 weeks'],
          ],
          {
            get: () => k.speed,
            set: (v) => {
              k.speed = v;
            },
            again: false,
          }
        ),
        seg(
          'Highest leverage',
          Array.from({ length: FORT }, (_, i) => [i + 1, `${i + 1}×`]),
          {
            get: () => k.lev,
            set: (v) => {
              k.lev = v;
            },
            again: false,
          }
        ),
        number('Part of the account it may use', {
          a: 5,
          b: 100,
          s: 5,
          u: '%',
          get: () => (k.budget.how === 'part' ? k.budget.v : 100),
          set: (v) => {
            k.budget = { how: 'part', v };
          },
        })
      );
    paint();
    const old = changed;
    void old;
    sure(
      'The settings of our model',
      'They count from the next decision.',
      'Save',
      async () => {
        const r = await api('POST', `/api/perps/bots/${b.id}`, { conf: k });
        show(r);
        await list();
      },
      w,
      'btn-safe'
    );
  }
  $('#pb-from').append(
    el('span', 'muted small', 'Begin with'),
    ...[...Object.entries(B.MODELS).map(([k, m]) => [k, m.name, m.what]), ['', 'Nothing', '']].map(([k, n, w]) => {
      const b = btn(n, '', () => {
        editing = null;
        const keep = c.name;
        c = k ? { ...EMPTY(), ...JSON.parse(JSON.stringify(B.MODELS[k].bot)), name: keep } : { ...EMPTY(), signals: [], name: keep };
        c.lev = Math.min(c.lev, LEV);
        draw();
        changed();
      });
      b.title = w;
      return b;
    })
  );

  // ================================================================ a word to the team
  async function asks() {
    const r = await api('GET', '/api/perps/asks');
    $('#pb-asks').replaceChildren(
      ...r.list.map((a) => {
        const li = el('li');
        li.append(
          raw('p', '', a.text),
          el('p', 'small muted', a.answer ? 'The team answered:' : `Sent on ${when(a.at)}. The team will answer.`)
        );
        if (a.answer) li.append(raw('p', 'a', a.answer));
        return li;
      })
    );
  }
  $('#pb-ask').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pb-askerr');
    err.textContent = '';
    const go = e.target.querySelector('button');
    go.disabled = true;
    try {
      await api('POST', '/api/perps/ask', { text: $('#pb-text').value, reach: $('#pb-reach').value });
      $('#pb-text').value = '';
      await asks();
      FW.toast('Sent. The answer will arrive in your alerts.', true);
    } catch (z) {
      err.textContent = z.message;
    }
    go.disabled = false;
  });

  // ================================================================ the start
  (async () => {
    U.start((e) => top(e.message)).then(() => {
      draw();
    });
    draw();
    try {
      [me, model] = await Promise.all([api('GET', '/api/perps'), api('GET', '/api/perps/model')]);
      fort();
      await list();
      asks().catch(() => {});
      const id = Number(new URLSearchParams(location.search).get('bot'));
      if (id && bots.some((b) => b.id === id)) await load(id, true);
      else if (bots.length === 1) await load(bots[0].id);
      if (location.hash === '#team') $('#team').scrollIntoView();
    } catch (e) {
      top(e.message);
    }
    R.dataset.ready = '1';
    FW.every(async () => {
      if (document.querySelector('dialog[open]')) return;
      try {
        await list();
        if (one) {
          const b = await api('GET', `/api/perps/bots/${one.id}`);
          if (
            one &&
            b.id === one.id &&
            JSON.stringify([b.pnl, b.positions, b.on, b.notes[0]]) !== JSON.stringify([one.pnl, one.positions, one.on, one.notes[0]])
          )
            show(b);
        }
      } catch {
        /* the next time */
      }
    }, 20_000);
  })();
})();
