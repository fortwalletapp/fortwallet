'use strict';
// The page of a token launched with Fort Wallet (/market/<network>/<token>, lib/launch.js): the countdown to its opening, the rule of its first minutes, what its creator chose and wrote, what was
// destroyed, and the door to say that something is wrong. The choices are those that the contract wrote. Every word was typed by a stranger: written as text only.
(function () {
  const R = document.querySelector('#token');
  const FW = window.FW;
  const L = window.FWLaunch;
  if (!R || !L) return;
  const { $, api } = FW;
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
  const C = Number(R.dataset.chain);
  const T = R.dataset.token;
  const lang = document.documentElement.lang || undefined;
  const pc = (n) => `${Number(Number(n).toFixed(2))}%`;
  const day = (s) => new Date(s * 1000).toLocaleDateString(lang, { dateStyle: 'medium' });
  const moment = (s) =>
    new Date(s * 1000).toLocaleString(lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const pad = (n) => String(n).padStart(2, '0');
  const left = (s) => {
    const n = Math.max(0, Math.floor(s));
    const d = Math.floor(n / 86_400);
    return `${d ? `${d}d ` : ''}${pad(Math.floor(n / 3600) % 24)}:${pad(Math.floor(n / 60) % 60)}:${pad(n % 60)}`;
  };
  let x = null;
  let skew = 0;
  let state = '';
  const now = () => Date.now() / 1000 + skew;

  /** on a phone, the button that buys says when it opens: it still leads to the countdown and to what the creator chose */
  let clock = null;
  const dock = (shut) => {
    const b = $('#dock-buy');
    const s = $('#dock-sell');
    if (!b || shut === !!clock) return;
    b.classList.toggle('is-wait', shut);
    if (s) s.disabled = shut;
    if (shut) {
      clock = raw('span', '', '');
      b.replaceChildren(el('span', '', 'Opens in'), ' ', clock);
    } else {
      clock = null;
      b.replaceChildren('Buy');
    }
  };
  /** for whoever has an account: a word five minutes before it opens */
  function remind() {
    if (x.wait === null || x.wait === undefined) return [];
    const b = el('button', 'btn btn-neutral btn-sm btn-block tt-rule-b');
    b.type = 'button';
    const show = () => {
      b.textContent = x.wait ? 'We will tell you five minutes before' : 'Tell me five minutes before';
      b.setAttribute('aria-pressed', String(!!x.wait));
    };
    const n = el('p', 'small muted');
    const count = () => {
      n.hidden = !(x.waiting > 1);
      n.textContent = `${x.waiting} people asked to be told.`;
    };
    show();
    count();
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        const r = await api('POST', '/api/launch/wait', { id: x.id, on: !x.wait });
        x.wait = r.wait;
        x.waiting = r.waiting;
        show();
        count();
      } catch (e) {
        n.hidden = false;
        n.textContent = e.message;
      } finally {
        b.disabled = false;
      }
    });
    return [b, n];
  }

  /** before the opening, then while one wallet can only buy a small part */
  function rule() {
    const o = x.opts;
    const box = $('#tk-rule');
    const trade = $('#trade');
    const t = now();
    const s = !o ? '' : o.opens > t ? 'wait' : o.calm > t ? 'calm' : '';
    if (s !== state) {
      const was = state;
      state = s;
      box.hidden = !s;
      box.dataset.s = s;
      if (trade) trade.classList.toggle('is-shut', s === 'wait');
      dock(s === 'wait');
      box.replaceChildren();
      if (s === 'wait')
        box.append(
          el('p', 'tt-rule-k', 'It opens in'),
          raw('strong', 'tt-rule-n', ''),
          el('p', 'small', `Nobody can buy before ${moment(o.opens)}: everybody starts together.`),
          ...(o.calm > o.opens
            ? [el('p', 'small muted', `Then one wallet buys ${pc(o.most / 100)} at most for ${L.span(o.calm - o.opens)}.`)]
            : []),
          ...remind()
        );
      else if (s === 'calm') {
        const n = L.big(o.most * 1e5, '');
        box.append(
          el('p', 'tt-rule-k', 'The rule of its first minutes'),
          raw('strong', 'tt-rule-n', ''),
          el(
            'p',
            'small',
            `Until ${moment(o.calm)}, a wallet that buys cannot hold more than ${pc(o.most / 100)} of the tokens (${n}). A larger purchase is refused by the token itself. Selling is free.`
          )
        );
      }
      if (was === 'wait' && s !== 'wait') document.dispatchEvent(new CustomEvent('fw:opened'));
    }
    if (s) box.querySelector('.tt-rule-n').textContent = left((s === 'wait' ? o.opens : o.calm) - t);
    if (s === 'wait' && clock) clock.textContent = left(o.opens - t);
  }
  const who = (a) => {
    const s = raw('span', 'mono small-addr', `${a.slice(0, 6)}…${a.slice(-4)}`);
    s.title = a;
    return s;
  };
  function draw() {
    const o = x.opts || { ...L.plain(), opens: 0, calm: 0 };
    const t = now();
    $('#tk-born').hidden = false;
    $('#tk-tab-about').hidden = false;
    $('#tk-born-words').textContent = x.words;
    $('#tk-born-words').hidden = !x.words;
    const over = o.calm > o.opens ? o.calm - o.opens : 0;
    const back = x.back === null || x.back === undefined ? o.back : x.back;
    const v = {
      first: x.share,
      until: x.until ? day(x.until) : '',
      aside: L.asideOf(o) / 100,
      days: Math.floor((Math.min(...o.asides.map((a) => a.from), 1e12) - x.made / 1000) / 86_400),
      calm: over,
      most: o.most,
      back,
      opens: o.opens ? moment(o.opens) : '',
    };
    const l = L.seen({ ...o, calm: over, back }, { first: x.share, until: x.until, now: t }).map((y) => {
      const s = L.say(y.key, v);
      const li = el('li', `is-${y.level}`);
      const i = el('span', 'ck-icon', { ok: '✓', info: 'i', warn: '!' }[y.level]);
      i.setAttribute('aria-hidden', 'true');
      const d = el('div');
      d.append(el('strong', '', s[0]), el('small', '', s[1]));
      if (y.key === 'kept' && x.lock) {
        const a = el('a', '', 'See the proof');
        a.href = `/lock/${x.lock}`;
        d.append(' ', a);
      }
      li.append(i, d);
      return li;
    });
    $('#tk-born-l').replaceChildren(...l);
    const D = $('#tk-born-d');
    const row = (k, ...y) => {
      const d = el('div');
      const b = el('dd');
      b.append(...y);
      d.append(el('dt', '', k), b);
      return d;
    };
    const rows = [
      row('Launched by', x.person ? raw('strong', '', x.person.name) : who(x.creator)),
      row('Launched on', el('span', '', new Date(x.made).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }))),
    ];
    if (x.fair && x.fair.state === 2) {
      const a = el('a', '', 'See its opening');
      a.href = `${R.dataset.in ? '/app' : ''}/launch/${R.dataset.net}/${T}`;
      rows.push(
        row(
          'Opened at one price',
          raw('b', '', `${Number((Number(BigInt(x.fair.sum) / 10n ** 12n) / 1e6).toPrecision(3))} ETH`),
          ' ',
          el('span', '', `put in by ${x.fair.people} wallets`),
          ' · ',
          a
        )
      );
    }
    if (x.burned > 0) rows.push(row('Destroyed since then', raw('span', '', `${L.big(x.burned, '')} (${pc((x.burned / 1e9) * 100)})`)));
    if (x.pot > 0) rows.push(row('Waiting to buy it back', raw('span', '', `${Number(x.pot.toPrecision(3))} ETH`)));
    for (const a of o.asides) {
      const s = [
        raw('b', '', pc(a.part / 100)),
        ...(a.label ? [' ', raw('span', '', a.label)] : []),
        ' ',
        who(a.to),
        ', ',
        el('span', '', a.parts ? `a part at a time, from ${day(a.from)} to ${day(a.until)}` : `locked until ${day(a.until)}`),
      ];
      if (a.lock) {
        const p = el('a', '', 'See the proof');
        p.href = `/lock/${a.lock}`;
        s.push(' ', p);
      }
      rows.push(row('Set aside', ...s));
    }
    if (o.people.length > 1)
      rows.push(
        row(
          'Its creators',
          ...o.people
            .filter((p) => p.part)
            .map((p) => {
              const s = el('span', 'tk-born-p');
              s.append(raw('b', '', pc(p.part / 100)), ' ', ...(p.label ? [raw('span', '', p.label), ' '] : []), who(p.to));
              return s;
            })
        )
      );
    D.replaceChildren(...rows);
    const N = $('#tk-born-news');
    $('#tk-born-n').hidden = !x.news.length;
    N.replaceChildren(
      ...x.news.map((n) => {
        const li = el('li');
        li.append(
          raw('p', '', n.words),
          raw('small', 'muted', new Date(n.at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }))
        );
        return li;
      })
    );
  }
  async function read(first) {
    try {
      x = await api('GET', `/api/launch/of/${C}/${T}`);
    } catch {
      return;
    }
    skew = (x.now - Date.now()) / 1000;
    draw();
    rule();
    if (!first) return;
    $('#tk-why').replaceChildren(
      ...Object.entries(x.reasons).map(([k, v]) => {
        const o = el('option', '', v);
        o.value = k;
        return o;
      })
    );
    $('#tk-report').addEventListener('submit', async (e) => {
      e.preventDefault();
      const m = $('#tk-report-error');
      m.textContent = '';
      try {
        await api('POST', '/api/launch/report', { id: x.id, reason: $('#tk-why').value, words: $('#tk-say').value });
        $('#tk-report').replaceChildren(el('p', 'form-ok', 'Thank you. Somebody will look at it.'));
      } catch (z) {
        m.textContent = z.message;
      }
    });
    setInterval(() => {
      if (!document.hidden) rule();
    }, 500);
    setInterval(() => {
      if (!document.hidden) read(false);
    }, 45_000);
  }
  read(true);
})();
