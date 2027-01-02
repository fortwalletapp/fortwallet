'use strict';
// The page where a member makes and follows their token bots (/app/bots, views/tradebots.js, lib/tradebots). The settings are drawn from the list of public/js/tradebotlib.js, which checks them here as the
// server does. Nothing is signed for a bot with pretend money. What goes with real money, its pocket and its signatures, is in tradebotreal.js.
(function () {
  const R = document.querySelector('#tb');
  if (!R) return;
  const U = window.FWTraderUI;
  const L = window.FWTrader;
  const FW = window.FW;
  const { $, api } = FW;
  const { el, raw, usd, pct, tone, ago } = U;
  const btn = (text, cls, run) => {
    const b = el('button', `btn ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
  const LOOKS = ['#86A6E6', '#E3B04B', '#4FD18B', '#F2786A', '#C79BFF', '#5CC8D7', '#F29AC0', '#B7C36B'];
  const KIND = { careful: 'Cautious', balanced: 'Balanced', bold: 'Bold' };
  let D = null;
  let now = null;
  /* the bot that is open */ let skew = 0;
  let edit = null;
  /* the sheet of settings that is open: { kind, id, sheet } */ const tz = () => -new Date().getTimezoneOffset();
  const say = (t) => {
    $('#tb-error').textContent = t || '';
  };
  const Real = window.FWTraderReal || null;
  const isReal = (b) => b.mode === 'real';
  const ICON = Object.fromEntries([...document.querySelectorAll('.tb-k')].map((c) => [c.dataset.kind, c.querySelector('.tb-ic svg')]));
  const tile = (b) => {
    const s = el('span', 'tb-tile');
    s.style.setProperty('--look', LOOKS[b.look % 8]);
    if (ICON[b.kind]) s.append(ICON[b.kind].cloneNode(true));
    s.setAttribute('aria-hidden', 'true');
    return s;
  };
  const stateOf = (b) => (b.halted ? 'Stopped' : b.state === 'on' ? 'At work' : b.state === 'draft' ? 'Not open yet' : 'Resting');

  // ---------------- the settings: one line for each, in four groups ----------------
  /** key: [what it is, unit, what one should know about it]. '%', '$', 'h', '' */
  const WORD = {
    per: ['For one purchase, at most', '$'],
    open: ['Tokens at the same time, at most', ''],
    day: ['Purchases in 24 hours, at most', '$'],
    loss: ['Buys nothing more after losing, in 24 hours', '$'],
    again: ['Before it buys the same token again', 'h'],
    pick: [
      'Only among the best of the day',
      '%',
      'A token gets its mark when it is first seen, then again six hours later. 1% keeps one out of a hundred. 100% keeps them all.',
    ],
    size: [
      'Average trade of the last five minutes, at least',
      '$',
      'Large trades are often people. A crowd of tiny ones is often one program.',
    ],
    fell: ['It fell in 24 hours by at least', '%'],
    mark: ['Fort Check gives it at least', '/100', 'Fort Check buys and sells the token in a simulation, and looks at who holds it.'],
    capMin: ['Value of all its tokens, at least', '$'],
    capMax: ['and at most', '$'],
    liqMin: ['Money in its pool, at least', '$', 'Below $10K, a purchase of $50 already moves the price by 1%.'],
    volMin: ['Traded in 24 hours, at least', '$'],
    ageMin: ['Age, at least', 'h'],
    ageMax: ['and at most', 'h'],
    holders: ['Holders, at least', ''],
    top10: ['The ten largest wallets hold at most', '%'],
    dev: ['Its maker holds at most', '%'],
    bundle: ['Bought in its first second by tied wallets, at most', '%'],
    tax: ['It takes a tax of at most', '%'],
    calm: ['It moved in 24 hours by at most', '%'],
    up: ['It moved in the last hour by at least', '%'],
    upMax: ['and by at most', '%', 'So that it does not buy what has just jumped.'],
    flow: ['Purchases for one sale, in the last hour', '×'],
    smart: ['Known good wallets that hold it, at least', ''],
    locked: ['Only when nobody can take its pool away', 'yes'],
    links: ['Only with a site or an account on X', 'yes'],
    t1: ['First target', '%'],
    s1: ['there it sells', '%'],
    t2: ['Second target', '%'],
    s2: ['there it sells', '%'],
    t3: ['Third target', '%'],
    s3: ['there it sells', '%'],
    stop: [
      'Sells everything when it has lost',
      '%',
      'A stop is not a promise: when a pool is emptied in a second, the sale is made much lower.',
    ],
    from: ['Follows the price once it has won', '%'],
    trail: ['and sells when it falls from its highest by', '%'],
    hold: ['Never keeps a token longer than', 'h'],
    flat: ['Leaves a token that does not move after', 'h'],
    drop: ['Leaves when its pool has lost', '%'],
    safe: ['After its first target, leaves if the price comes back to what it paid', 'yes'],
    slip: ['Gives up when the price moves by more than', '%', 'Between its decision and its purchase, its own purchase included.'],
    share: ['Never takes more than this part of a pool', '%'],
    h0: ['Works from', ':00'],
    h1: ['until', ':00', 'The same hour twice: day and night.'],
  };
  /* two by two: what goes together stays side by side, on a phone too */ const PART = [
    ['money', 'Money', ['per', 'open', 'day', 'loss', 'again']],
    [
      'what',
      'What it buys',
      [
        'pick',
        'mark',
        'size',
        'fell',
        'capMin',
        'capMax',
        'liqMin',
        'volMin',
        'ageMin',
        'ageMax',
        'up',
        'upMax',
        'calm',
        'flow',
        'holders',
        'top10',
        'dev',
        'bundle',
        'tax',
        'smart',
        'locked',
        'links',
      ],
    ],
    ['sell', 'When it sells', ['t1', 's1', 't2', 's2', 't3', 's3', 'from', 'trail', 'stop', 'drop', 'hold', 'flat', 'safe']],
    ['how', 'How it trades', ['slip', 'share', 'h0', 'h1']],
  ];
  /** "300K", "1.5M", "2,000" -> a number */ const num = (t) => {
    const m = /^([-−]?)([\d.,\s\u202f\u00a0]+)([kmb]?)$/i.exec(String(t).trim());
    if (!m) return NaN;
    const v = Number(
      m[2]
        .replace(/[\s\u202f\u00a0]/g, '')
        .replace(/,(?=\d{3}\b)/g, '')
        .replace(',', '.')
    );
    return (m[1] ? -1 : 1) * v * ({ k: 1e3, m: 1e6, b: 1e9 }[m[3].toLowerCase()] || 1);
  };
  const nice = (v, u) =>
    u === '$' && v >= 1e6 ? `${L.round(v / 1e6, 5)}M` : u === '$' && v >= 1e4 ? `${L.round(v / 1e3, 5)}K` : String(L.round(v, 8));
  /** a small token is held for minutes, a large one for hours: the same number, said as people say it. -> [unit, how many of them in an hour] */ const clock =
    (kind, k) => (kind !== 'careful' && (k === 'hold' || k === 'flat') ? ['min', 60] : [WORD[k][1], 1]);
  /** the same settings in a few sentences, each one whole: they are translated as they are */
  function tell(kind, o) {
    const m = (v) => `$${nice(v, '$')}`;
    const p = (x) => el('p', '', x);
    const T = [
      [o.t1, o.s1],
      [o.t2, o.s2],
      [o.t3, o.s3],
    ]
      .filter(([x, y]) => x > 0 && y > 0)
      .map(([x, y]) => [nice(x), y]);
    return [
      p(
        o.pick >= 100
          ? 'It looks at every token.'
          : kind === 'careful'
            ? `It looks at the ${o.pick}% of the large tokens that fell the most.`
            : `It buys among the best ${o.pick}% of the day.`
      ),
      ...(o.fell ? [p(`It buys after a fall of ${nice(o.fell)}% in a day.`)] : []),
      ...(o.size ? [p(`It buys where a trade is worth ${m(o.size)} on average.`)] : []),
      ...(o.ageMax
        ? [
            p(
              o.ageMax < 2
                ? `It only buys tokens less than ${nice(o.ageMax * 60)} minutes old.`
                : `It only buys tokens less than ${nice(o.ageMax)} hours old.`
            ),
          ]
        : []),
      ...(o.ageMin
        ? [
            p(
              o.ageMin < 2
                ? `It only buys tokens more than ${nice(o.ageMin * 60)} minutes old.`
                : `It only buys tokens more than ${nice(o.ageMin)} hours old.`
            ),
          ]
        : []),
      p(
        o.capMin && o.capMax
          ? `Worth ${m(o.capMin)} to ${m(o.capMax)}, with ${m(o.liqMin)} in the pool at least.`
          : o.capMin
            ? `Worth ${m(o.capMin)} at least, with ${m(o.liqMin)} in the pool.`
            : o.capMax
              ? `Worth ${m(o.capMax)} at most, with ${m(o.liqMin)} in the pool.`
              : `With ${m(o.liqMin)} in the pool at least.`
      ),
      p(`${m(o.per)} at a time, ${o.open} tokens at once at most.`),
      ...(T.length === 3
        ? [
            p(
              `It sells ${T[0][1]}% at +${T[0][0]}%, then ${T[1][1]}% of the rest at +${T[1][0]}%, then ${T[2][1]}% of the rest at +${T[2][0]}%.`
            ),
          ]
        : T.length === 2
          ? [p(`It sells ${T[0][1]}% at +${T[0][0]}%, then ${T[1][1]}% of the rest at +${T[1][0]}%.`)]
          : T.length
            ? [p(`It sells ${T[0][1]}% at +${T[0][0]}%.`)]
            : []),
      p(
        !o.hold
          ? `It sells everything at −${o.stop}%.`
          : kind === 'careful'
            ? `It sells everything at −${o.stop}%, or after ${nice(o.hold)} hours.`
            : `It sells everything at −${o.stop}%, or after ${nice(o.hold * 60)} minutes.`
      ),
    ];
  }
  /** the sheet: { box, read() -> { opts } or { why }, mark(why) } */
  function sheet(kind, opts) {
    const box = el('div', 'tb-sheet');
    const I = {};
    const o = { ...opts };
    const sum = el('div', 'tb-tell');
    const again = () => {
      const c = read();
      if (c.opts) sum.replaceChildren(...tell(kind, c.opts));
    };
    const nets = el('div', 'tb-nets');
    nets.setAttribute('role', 'group');
    nets.setAttribute('aria-label', 'Networks');
    const on = new Set(o.nets);
    for (const n of L.NETS) {
      const b = raw('button', '', U.NET[n]);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(on.has(n)));
      b.addEventListener('click', () => {
        if (on.has(n)) on.delete(n);
        else on.add(n);
        b.setAttribute('aria-pressed', String(on.has(n)));
        again();
      });
      nets.append(b);
    }
    const first = el('fieldset', 'tb-part');
    first.append(
      el('legend', '', 'Where'),
      nets,
      ...(kind === 'careful'
        ? []
        : [
            el(
              'small',
              'muted',
              'We learned on Solana. On Robinhood Chain the same rules lost money, and we have no past of Base and Ethereum yet.'
            ),
          ])
    );
    box.append(sum, first, el('p', 'small muted', 'Write 0 where you want no limit.'));
    PART.forEach(([g, title, keys], i) => {
      const d = el('details', 'tb-part');
      d.open = i === 0;
      d.append(el('summary', '', title));
      const grid = el('div', 'tb-grid');
      d.append(grid);
      for (const k of keys) {
        const [name, , hint] = WORD[k];
        const [unit, per] = clock(kind, k);
        const f = el('label', `tb-f${unit === 'yes' ? ' is-yes' : ''}`);
        f.dataset.key = k;
        const i2 = el('input');
        i2.name = k;
        if (unit === 'yes') {
          i2.type = 'checkbox';
          i2.checked = !!o[k];
          f.append(i2, el('span', 'tb-f-n', name));
        } else {
          i2.type = 'text';
          i2.inputMode = 'decimal';
          i2.autocomplete = 'off';
          i2.value = nice(o[k] * per, unit);
          const w = el('span', 'tb-in');
          if (unit === '$') w.append(raw('i', '', '$'));
          w.append(i2);
          if (unit && unit !== '$') w.append(raw('i', '', unit));
          f.append(el('span', 'tb-f-n', name), w);
          if (L.NONE.has(k)) {
            const z = el('em', '', /^t[123]$/.test(k) ? 'off' : 'no limit');
            w.append(z);
            const see = () => {
              z.hidden = num(i2.value) !== 0 && i2.value.trim() !== '';
            };
            i2.addEventListener('input', see);
            see();
          }
        }
        if (hint) f.append(el('small', 'muted', hint));
        i2.addEventListener('input', () => {
          f.classList.remove('is-bad');
          again();
        });
        I[k] = i2;
        grid.append(f);
      }
      box.append(d);
    });
    const d = el('details', 'tb-part');
    d.append(el('summary', '', 'Its lists'));
    const g = el('div', 'tb-grid');
    d.append(g);
    for (const [k, name, hint] of [
      ['never', 'Never these tokens', 'Their addresses, one on each line.'],
      ['only', 'Only these tokens', 'Left empty, it looks at all of them.'],
    ]) {
      const f = el('label', 'tb-f is-wide');
      f.dataset.key = k;
      const a = el('textarea');
      a.rows = 2;
      a.spellcheck = false;
      a.value = (o[k] || []).join('\n');
      a.translate = false;
      f.append(el('span', 'tb-f-n', name), a, el('small', 'muted', hint));
      a.addEventListener('input', () => f.classList.remove('is-bad'));
      I[k] = a;
      g.append(f);
    }
    box.append(d);
    function read() {
      const x = { nets: [...on] };
      for (const k of Object.keys(WORD)) {
        const i = I[k];
        x[k] = WORD[k][1] === 'yes' ? (i.checked ? 1 : 0) : i.value.trim() === '' ? 0 : num(i.value) / clock(kind, k)[1];
        if (Number.isNaN(x[k])) return { why: k };
      }
      x.tip = o.tip;
      for (const k of ['never', 'only']) x[k] = I[k].value.split(/[\s,;]+/).filter(Boolean);
      return L.check(kind, x);
    }
    /** the line that is wrong is shown, with what it accepts */ function mark(why) {
      const f = box.querySelector(`[data-key="${why}"]`);
      const e = $('#tb-sheet-e');
      if (!f) {
        if (e) e.textContent = why === 'nets' ? 'Choose one network at least.' : 'One of the settings does not fit.';
        return;
      }
      const d2 = f.closest('details');
      if (d2) d2.open = true;
      f.classList.add('is-bad');
      f.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      const a = L.ASK[why];
      if (e)
        e.replaceChildren(
          el('span', '', 'This setting does not fit:'),
          ' ',
          el('span', '', (WORD[why] || [why === 'only' || why === 'never' ? 'an address is not complete' : why])[0]),
          ...(a
            ? [
                ' ',
                raw(
                  'span',
                  '',
                  `(${nice(a[2] * (clock(kind, why) || [0, 1])[1], '$')} – ${nice(a[3] * (clock(kind, why) || [0, 1])[1], '$')})`
                ),
              ]
            : [])
        );
    }
    again();
    return { box, read, mark };
  }

  // ---------------- a new one, or the rules of one that exists ----------------
  const looks = (cur, set) => {
    const g = el('div', 'tb-looks');
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', 'Its colour');
    LOOKS.forEach((c, i) => {
      const b = el('button');
      b.type = 'button';
      b.style.setProperty('--look', c);
      b.setAttribute('aria-label', `${i + 1}`);
      b.setAttribute('aria-pressed', String(i === cur));
      b.addEventListener('click', () => {
        for (const x of g.children) x.setAttribute('aria-pressed', String(x === b));
        set(i);
      });
      g.append(b);
    });
    return g;
  };
  function field(name, input, unit) {
    const f = el('label', 'tb-f');
    const w = el('span', 'tb-in');
    if (unit) w.append(raw('i', '', unit));
    w.append(input);
    f.append(el('span', 'tb-f-n', name), w);
    return f;
  }
  function make(kind, opts = null) {
    $('#tb-pick').hidden = true;
    const rest = $('#tb-rest');
    rest.hidden = false;
    $('#tb-make-t').textContent = 'Its rules';
    const S = sheet(kind, opts || L.first(kind));
    let look = L.KINDS.indexOf(kind) === 0 ? 0 : L.KINDS.indexOf(kind) === 1 ? 2 : 3;
    const n = el('input');
    n.type = 'text';
    n.maxLength = 24;
    n.value = KIND[kind];
    n.id = 'tb-name';
    const m = el('input');
    m.type = 'text';
    m.inputMode = 'decimal';
    m.value = String(L.PAPER);
    m.id = 'tb-put';
    const head = el('div', 'tb-grid tb-first');
    head.append(field('Its name', n), field('Pretend money to begin with', m, '$'));
    const c = el('div', 'tb-f');
    c.append(
      el('span', 'tb-f-n', 'Its colour'),
      looks(look, (i) => {
        look = i;
      })
    );
    head.append(c);
    const e = el('p', 'form-error');
    e.id = 'tb-sheet-e';
    e.setAttribute('role', 'alert');
    const go = btn('Put it to work', 'btn-safe btn-block', async () => {
      e.textContent = '';
      const x = S.read();
      if (x.why) {
        S.mark(x.why);
        return;
      }
      const put = num(m.value);
      if (!(put >= 20 && put <= 1e6)) {
        e.textContent = 'Pretend money: from $20 to $1,000,000.';
        m.focus();
        return;
      }
      go.disabled = true;
      try {
        const r = await api('POST', '/api/bots', { kind, name: n.value, look, put, opts: x.opts, tz: tz() });
        shut();
        await load();
        show(r.bot.id);
      } catch (er) {
        if (er.field) S.mark(er.field);
        else e.textContent = er.message;
      } finally {
        go.disabled = false;
      }
    });
    go.id = 'tb-go';
    const back = btn('Choose another one', 'btn-ghost btn-sm', () => {
      rest.hidden = true;
      $('#tb-pick').hidden = false;
      $('#tb-make-t').textContent = 'A new bot';
    });
    rest.replaceChildren(
      head,
      S.box,
      past(kind, S),
      e,
      go,
      el('p', 'small muted', 'It begins at once, and it works while this page is closed.'),
      back
    );
    edit = { kind, sheet: S };
    rest.scrollIntoView({ block: 'nearest' });
  }
  /** what these settings would have given on the tokens of the past */
  function past(kind, S) {
    const box = el('div', 'tb-past');
    const out = el('div');
    const b = btn('Try these rules on the past', 'btn-neutral', async () => {
      const x = S.read();
      if (x.why) {
        S.mark(x.why);
        return;
      }
      b.disabled = true;
      out.replaceChildren(el('p', 'small muted', 'Playing the past…'));
      try {
        const r = await api('POST', '/api/bots/past', { kind, opts: x.opts });
        if (r.none) {
          out.replaceChildren(el('p', 'small muted', 'The past is not ready yet.'));
          return;
        }
        const c = el('div', 'tb-curve');
        const dl = el('dl', 'tb-facts');
        if (r.curve && r.curve.length > 1) U.curve(c, r.curve, r.put);
        const row = (k, v, t2) => {
          const d = el('div');
          d.append(el('dt', '', k), raw('dd', t2 || '', v));
          return d;
        };
        const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
        const p2 = (...l) => {
          const x2 = el('p', 'small muted');
          x2.append(...l.flatMap((q) => [q, ' ']));
          return x2;
        };
        dl.append(
          row('Tokens of this past', r.tokens.toLocaleString('en-US')),
          row('Trades', String(r.n)),
          ...(r.n
            ? [
                row('Won', `${Math.round((r.won / r.n) * 100)}%`),
                row('On average, one trade', pct(r.avg), tone(r.avg)),
                row('In the middle', pct(r.mid), tone(r.mid)),
                row('The best, the worst', `${pct(r.best, 0)} / ${pct(r.worst, 0)}`),
                row(
                  r.large ? 'Month by month' : 'Week by week',
                  r.parts
                    .filter((y) => y.n)
                    .map((y) => pct(y.avg, 0))
                    .join('  ')
                ),
              ]
            : [])
        );
        out.replaceChildren(
          ...(r.curve && r.curve.length > 1 && r.n ? [c] : []),
          dl,
          p2(
            el('span', '', 'From'),
            raw('span', '', day(r.from)),
            el('span', '', 'to'),
            raw('span', '', `${day(r.to)}.`),
            el(
              'span',
              '',
              r.large
                ? 'These tokens are the large ones of today. Those that died are not here: it flatters the result.'
                : 'We know what each one did in the hour that followed, and nothing after it.'
            )
          ),
          p2(
            el(
              'span',
              '',
              'Our first settings were chosen on this same past: it flatters them. A past that looks good is easy to find by changing the rules until it does. It promises nothing.'
            )
          ),
          ...(r.unread.length
            ? [
                p2(
                  el('span', '', 'This past does not say it, so it was not checked:'),
                  ...r.unread.flatMap((k, q) => [
                    ...(q ? ['·'] : []),
                    el('span', '', (WORD[k] || [k === 'never' ? 'Never these tokens' : 'Only these tokens'])[0]),
                  ])
                ),
              ]
            : [])
        );
      } catch (e) {
        out.replaceChildren(el('p', 'form-error', e.message));
      } finally {
        b.disabled = false;
      }
    });
    box.append(b, out);
    return box;
  }
  const shut = () => {
    edit = null;
    $('#tb-make').hidden = true;
    $('#tb-rest').hidden = true;
    $('#tb-rest').replaceChildren();
    $('#tb-pick').hidden = false;
    $('#tb-make-t').textContent = 'A new bot';
    $('#tb-new').hidden = !D || !D.list.length;
    if (/[?&]new/.test(location.search)) history.replaceState(null, '', location.pathname);
  };
  const fresh = () => {
    close();
    $('#tb-make').hidden = false;
    $('#tb-new').hidden = true;
    $('#tb-make').scrollIntoView({ block: 'start' });
  };

  // ---------------- the list ----------------
  function cards() {
    const box = $('#tb-cards');
    box.removeAttribute('aria-busy');
    box.replaceChildren(
      ...D.list.map((b) => {
        const c = el('button', `tb-card${b.state === 'on' && !b.halted ? '' : ' is-rest'}`);
        c.type = 'button';
        c.style.setProperty('--look', LOOKS[b.look % 8]);
        c.setAttribute('aria-pressed', String(!!now && now.id === b.id));
        const h = el('span', 'tb-card-h');
        const t = el('span', 'tb-card-t');
        t.append(raw('b', '', b.name), el('small', '', `${KIND[b.kind]}`));
        if (isReal(b)) t.append(el('small', 'tb-real-tag', 'real money'));
        h.append(tile(b), t, el('small', `tb-state${b.state === 'on' && !b.halted ? ' is-on' : ''}`, stateOf(b)));
        const v = el('span', 'tb-card-v');
        v.append(raw('b', '', usd(b.worth)), raw('em', tone(b.pct), pct(b.pct)));
        const s = el('span', 'tb-card-s');
        s.append(
          raw('b', '', String(b.open)),
          ' ',
          el('span', '', 'held'),
          ' · ',
          raw('b', '', String(b.deals)),
          ' ',
          el('span', '', 'finished')
        );
        c.append(h, v, s);
        if (b.last) {
          const w = el('span', 'tb-card-l');
          w.append(...U.words(b.last, isReal(b)).childNodes);
          c.append(w);
        }
        c.addEventListener('click', () => (now && now.id === b.id ? close() : show(b.id)));
        return c;
      })
    );
    box.hidden = !D.list.length;
  }
  function house() {
    for (const b of D.house) {
      const c = document.querySelector(`#tb-kinds [data-kind="${b.kind}"]`);
      if (!c) continue;
      const p = c.querySelector('.tb-pct');
      p.textContent = pct(b.pct);
      p.className = `tb-pct ${tone(b.pct)}`;
      c.querySelector('.tb-since').replaceChildren(
        el('span', '', 'since'),
        ' ',
        raw('span', '', new Date(b.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))
      );
    }
    $('#tb-kinds').removeAttribute('aria-busy');
  }
  async function records() {
    try {
      const r = await api('GET', '/api/bots/record');
      for (const b of r.list) {
        const c = document.querySelector(`#tb-kinds [data-kind="${b.kind}"]`);
        if (c) {
          U.curve(c.querySelector('.tb-curve'), b.curve, b.put);
          U.facts(c.querySelector('.tb-facts'), b.sum, b.open, b.opts);
        }
      }
    } catch {
      /* the page lives without it */
    }
  }
  const sight = () => U.sight($('#tb-sight'), D.sight);
  async function load() {
    try {
      D = await api('GET', '/api/bots');
      skew = D.now - Date.now();
      say(D.on ? '' : 'The bots are resting. Try again later.');
    } catch (e) {
      say(e.message);
      return;
    }
    cards();
    house();
    sight();
    if (!edit) $('#tb-new').hidden = !D.list.length || !$('#tb-make').hidden;
    if (!D.list.length && $('#tb-make').hidden) {
      $('#tb-make').hidden = false;
    }
  }

  // ---------------- one of them ----------------
  const close = () => {
    now = null;
    wants = false;
    $('#tb-one').hidden = true;
    $('#tb-one').replaceChildren();
    if (D) cards();
    if (/[?&]b=/.test(location.search)) history.replaceState(null, '', location.pathname);
  };
  async function show(id) {
    try {
      const r = await api('GET', `/api/bots/one/${id}`);
      now = r.bot;
      wants = false;
      draw();
      cards();
      $('#tb-one').scrollIntoView({ block: 'start', behavior: 'auto' });
    } catch (e) {
      say(e.message);
    }
  }
  async function act(path, body, b) {
    if (b) b.disabled = true;
    try {
      const r = await api('POST', `/api/bots/one/${now.id}/${path}`, body || {});
      if (r.bot) {
        now = r.bot;
        draw();
      }
      await load();
      return true;
    } catch (e) {
      FW.toast ? FW.toast(e.message) : say(e.message);
      return false;
    } finally {
      if (b) b.disabled = false;
    }
  }
  function draw() {
    const b = now;
    const box = $('#tb-one');
    box.hidden = false;
    const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.dataset.k));
    const h = el('header', 'tb-one-h');
    const t = el('div');
    t.append(
      raw('h2', '', b.name),
      (() => {
        const p = el('p', 'small muted');
        p.append(
          el('span', '', KIND[b.kind]),
          ' · ',
          el('span', '', stateOf(b)),
          ' · ',
          el('span', isReal(b) ? 'tb-real-tag' : '', isReal(b) ? 'real money' : 'pretend money')
        );
        return p;
      })()
    );
    h.append(tile(b), t, btn('Close', 'btn-ghost btn-sm', close));
    if (b.state === 'draft' && Real && Real.on) {
      wants = true;
      /* the same for a pocket left half open */ box.replaceChildren(h, Real.opening(b, opened, null), gone(b));
      return;
    }
    const sum = el('div', 'card tb-c');
    const v = el('div', 'tb-big');
    v.append(raw('b', '', usd(b.worth)), raw('em', tone(b.pct), pct(b.pct)));
    const c = el('div', 'tb-curve');
    U.curve(c, b.curve, isReal(b) ? 0 : b.put || b.worth, b.put || b.worth);
    const dl = el('dl', 'tb-facts');
    U.facts(dl, b.sum, b.open);
    const row = (k, x) => {
      const d = el('div');
      d.append(el('dt', '', k), raw('dd', '', x));
      return d;
    };
    if (isReal(b)) dl.append(row('Won or lost by its trades', `${b.gains >= 0 ? '+' : ''}${usd(b.gains)}`));
    dl.append(
      row(isReal(b) ? 'Coin in its pocket' : 'Money left', usd(b.cash)),
      row('Bought in 24 hours', `${usd(b.spent)}${b.opts.day ? ` / ${usd(b.opts.day)}` : ''}`)
    );
    if (b.lost > 0) dl.append(row('Lost in 24 hours', `${usd(b.lost)}${b.opts.loss ? ` / ${usd(b.opts.loss)}` : ''}`));
    const acts = el('div', 'cta-row tb-acts');
    acts.append(
      btn(b.state === 'on' ? 'Let it rest' : 'Back to work', b.state === 'on' ? 'btn-neutral' : 'btn-safe', (x) =>
        act('state', { on: b.state !== 'on' }, x)
      ),
      btn('Change its rules', 'btn-neutral', rules)
    );
    if (b.list.some((d) => d.state === 'open')) acts.append(btn('Sell everything', 'btn-ghost', (x) => act('sell', {}, x)));
    sum.append(v, c, dl, acts);
    const proof = (d) => {
      const x = isReal(b) && Real ? Real.proofs(b, d.id) : null;
      return x && x.childNodes.length ? [' ', x] : [];
    };
    const has = el('div', 'card tb-c');
    has.append(el('h3', '', 'What it holds'));
    if (!b.list.length)
      has.append(el('p', 'muted', b.state === 'on' ? 'Nothing now. It buys when a token fits all its rules.' : 'Nothing.'));
    const ul = el('ul', 'tb-list');
    for (const d of b.list) {
      const li = el('li');
      const w = el('span', 'tb-list-w');
      w.append(U.token(d, true), ' ', raw('small', 'muted', U.NET[d.c] || ''), ...proof(d));
      const g = d.state === 'open' ? ((d.got + d.value) / d.usd) * 100 - 100 : null;
      const y = el('small', 'muted tb-list-y');
      if (d.state === 'wait') y.append('is being bought');
      else if (d.leaving) y.append('is being sold');
      else if (d.moving) y.append('is being sold');
      else if (d.trouble) y.append(U.TROUBLE[d.trouble] || 'its sale was refused: it tries again');
      else {
        y.append(
          el('span', '', 'paid'),
          ' ',
          raw('span', '', usd(d.usd)),
          ...(d.left < 0.999 ? [' · ', raw('span', '', `${Math.round(d.left * 100)}%`), ' ', el('span', '', 'left')] : [])
        );
      }
      li.append(w, raw('b', g === null ? '' : tone(g), g === null ? usd(d.usd) : pct(g)), y);
      if (d.state === 'open' && !d.leaving) li.append(btn('Sell', 'btn-ghost btn-sm', (x) => act('sell', { deal: d.id }, x)));
      else li.append(raw('small', 'muted tb-list-t', ago(d.at, Date.now() + skew)));
      ul.append(li);
    }
    if (b.list.length) has.append(ul);
    const done = el('div', 'card tb-c');
    done.append(el('h3', '', 'Its finished trades'));
    if (!b.past.length) done.append(el('p', 'muted', 'None yet.'));
    else {
      const u2 = el('ul', 'tb-list');
      for (const d of b.past.slice(0, 30)) {
        const li = el('li');
        const w = el('span', 'tb-list-w');
        w.append(U.token(d, true), ' ', raw('small', 'muted', U.NET[d.c] || ''), ...proof(d));
        li.append(
          w,
          raw('b', tone(d.pct), pct(d.pct)),
          el('small', 'muted tb-list-y', U.OUT[d.why] || ''),
          raw('small', 'muted tb-list-t', ago(d.end, Date.now() + skew))
        );
        u2.append(li);
      }
      done.append(u2);
    }
    const story = el('div', 'card tb-c');
    story.append(el('h3', '', 'What it says'));
    const s = el('ul', 'tb-story');
    s.append(
      ...b.moves.map((m) => {
        const li = el('li');
        li.append(U.words(m, isReal(b)), raw('small', 'muted', ago(m.at, Date.now() + skew)));
        return li;
      })
    );
    story.append(s);
    const th = el('div', 'card tb-c');
    th.append(el('h3', '', 'What it just looked at'));
    if (!b.thoughts.length)
      th.append(el('p', 'muted', 'It is looking. The tokens that come close to its rules show here, with the reason of each no.'));
    else {
      const u3 = el('ul', 'tb-list is-thin');
      for (const x of b.thoughts) {
        const li = el('li');
        const w = el('span', 'tb-list-w');
        w.append(U.token(x, true), ' ', raw('small', 'muted', U.NET[x.c] || ''));
        li.append(
          w,
          el('small', x.why === 'bought' ? 'is-up' : 'muted', U.NOT[x.why] || x.why),
          raw('small', 'muted tb-list-t', ago(x.at, Date.now() + skew))
        );
        u3.append(li);
      }
      th.append(u3);
    }
    const care = el('details', 'card tb-c tb-care');
    care.dataset.k = 'care';
    care.append(el('summary', '', 'Its name, a new start, its end'));
    const n = el('input');
    n.type = 'text';
    n.maxLength = 24;
    n.value = b.name;
    let look = b.look;
    const f = el('div', 'tb-grid');
    f.append(field('Its name', n));
    const lk = el('div', 'tb-f');
    lk.append(
      el('span', 'tb-f-n', 'Its colour'),
      looks(b.look, (i) => {
        look = i;
      })
    );
    f.append(lk);
    const r = el('div', 'cta-row');
    r.append(
      btn('Save', 'btn-neutral btn-sm', (x) => act('name', { name: n.value, look }, x)),
      ...(isReal(b)
        ? []
        : [
            btn('Begin again from zero', 'btn-ghost btn-sm', (x) => {
              if (x.dataset.sure) act('again', {}, x);
              else {
                x.dataset.sure = '1';
                x.textContent = 'Its record will be erased: press again';
              }
            }),
          ]),
      gone(b)
    );
    care.append(f, r);
    if (isReal(b) && Real && Real.admin) {
      const s2 = el('label', 'tb-real-yes');
      const i2 = el('input');
      i2.type = 'checkbox';
      i2.checked = !!b.shown;
      i2.addEventListener('change', () => act('show', { on: i2.checked }, i2));
      s2.append(
        i2,
        el('span', '', 'Show this bot to everybody, on the public page, with the address of its pocket and the proof of each trade')
      );
      care.append(s2);
    }
    const left = el('div');
    left.append(
      sum,
      ...(isReal(b) && Real && b.pockets && b.pockets.length
        ? [
            Real.pockets(b, async () => {
              await show(b.id);
            }),
          ]
        : []),
      has,
      done
    );
    if (!isReal(b) && Real && Real.on) {
      const c2 = el('div', 'card tb-c tb-real-door');
      c2.append(
        el('h3', '', 'With real money'),
        el(
          'p',
          'muted',
          'When you have seen enough, the same bot can work with real money, in a pocket of its own that you can close at any moment.'
        ),
        btn('This bot, with real money', 'btn-neutral', () => {
          const o = Real.opening(b, opened, () => {
            o.replaceWith(c2);
            wants = false;
          });
          c2.replaceWith(o);
          o.scrollIntoView({ block: 'start' });
          wants = true;
        })
      );
      left.append(c2);
    }
    const right = el('div');
    right.append(story, th, care);
    const g = el('div', 'tb-two-c');
    g.append(left, right);
    if (box.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    box.replaceChildren(h, g);
    for (const d of box.querySelectorAll('details')) if (open.has(d.dataset.k)) d.open = true;
    if (edit && edit.id === b.id) rules();
  }
  /** while somebody fills the opening of a pocket, the page is not drawn again under their fingers */ let wants = false;
  const opened = async (id) => {
    wants = false;
    await load();
    await show(id);
  };
  const gone = (b) =>
    btn('Remove this bot', 'btn-ghost btn-sm', async (x) => {
      if (!x.dataset.sure) {
        x.dataset.sure = '1';
        x.textContent = 'It and its record go: press again';
        return;
      }
      x.disabled = true;
      try {
        await api('POST', `/api/bots/one/${b.id}/gone`, {});
        wants = false;
        close();
        await load();
      } catch (e) {
        FW.toast(e.message);
        x.disabled = false;
      }
    });
  /** the rules of one that works: they count from the next token that it looks at */
  function rules() {
    const b = now;
    const box = $('#tb-one');
    const c = el('div', 'card tb-c');
    const S = sheet(b.kind, b.opts);
    const e = el('p', 'form-error');
    e.id = 'tb-sheet-e';
    e.setAttribute('role', 'alert');
    const go = btn('Save its rules', 'btn-safe', async () => {
      e.textContent = '';
      const x = S.read();
      if (x.why) {
        S.mark(x.why);
        return;
      }
      edit = null;
      if (!(await act('opts', { opts: x.opts, tz: tz() }, go))) edit = { kind: b.kind, id: b.id };
    });
    const r = el('div', 'cta-row tb-acts');
    r.append(
      go,
      btn('As they were at first', 'btn-ghost', () => {
        b.opts = { ...L.first(b.kind), tz: b.opts.tz };
        rules();
      }),
      btn('Close', 'btn-ghost', () => {
        edit = null;
        draw();
      })
    );
    c.append(el('h3', '', 'Its rules'), S.box, past(b.kind, S), e, r);
    edit = { kind: b.kind, id: b.id, sheet: S };
    const h = box.querySelector('.tb-one-h');
    box.replaceChildren(h, c);
    c.scrollIntoView({ block: 'start' });
  }

  $('#tb-new').addEventListener('click', fresh);
  $('#tb-make-x').addEventListener('click', shut);
  $('#tb-make').addEventListener('submit', (e) => e.preventDefault());
  for (const b of document.querySelectorAll('[data-take]')) b.addEventListener('click', () => make(b.dataset.take));
  Promise.all([load(), Real ? Real.load() : null]).then(() => {
    records();
    const u = new URLSearchParams(location.search);
    const id = u.get('b');
    if (id && D && D.list.some((b) => b.id === id)) show(id);
    else if (u.has('new')) {
      fresh();
      if (L.KINDS.includes(u.get('new'))) make(u.get('new'));
    }
  });
  FW.every(async () => {
    if (!D) return;
    await load();
    const free = () => now && !edit && !document.querySelector('.tb-work:not(:empty)');
    const at = now;
    if (!free() || (wants && at.state !== 'draft')) return;
    try {
      const b = (await api('GET', `/api/bots/one/${at.id}`)).bot;
      /* somebody fills a form: nothing is drawn again, except a pocket that was waited for and is there at last */ if (
        now !== at ||
        !free() ||
        (wants && b.state === 'draft')
      )
        return;
      now = b;
      wants = false;
      draw();
    } catch {
      /* the next time */
    }
  }, 6000);
  FW.every(() => {
    if (!$('#tb-make').hidden) records();
  }, 60_000);
})();
