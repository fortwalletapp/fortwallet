'use strict';
// Fort Bet (/bet, /app/bet, lib/bets.js, js/betlib.js): the cards, one's points, the ranking, and the question that a member pays for. The points move on the server; the payment is signed here.
(function () {
  const FW = window.FW;
  const B = window.FWBet;
  const rootEl = document.getElementById('bt');
  if (!rootEl || !B) return;
  const { $, api, readNum, fmtUnits, toast } = FW;
  const IN = rootEl.dataset.in === '1';
  const ONE = rootEl.dataset.one || null;
  const BASE = IN ? '/app/bet' : '/bet';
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
  const btn = (text, cls, run) => {
    const b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
  const locale = document.documentElement.lang || undefined;
  const day = (ms) =>
    new Date(ms).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const whole = B.whole;
  let data = null;
  let group = '';
  let when = 'week';
  const picks = new Map();
  let turn = 0;
  const now = () => Date.now();
  const EXPLORE = {
    btcTx: (h) => `https://mempool.space/tx/${h}`,
    btcBlock: (h) => `https://mempool.space/block/${h}`,
    btcAt: (a) => `https://mempool.space/address/${a}`,
    eth: (n) => `https://etherscan.io/block/${n}`,
    arb: (a) => `https://arbiscan.io/address/${a}#readContract`,
  };
  const out = (href, text) => {
    const a = el('a', '', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  };
  const face = (p, n = 26) => {
    const s = el('span', 'mk-face bt-face');
    s.title = p.name;
    s.translate = false;
    if (p.photo) {
      const i = el('img');
      i.alt = '';
      i.width = n;
      i.height = n;
      i.loading = 'lazy';
      i.src = `/api/bets/face/${p.photo}`;
      s.append(i);
    } else s.textContent = [...p.name][0].toUpperCase();
    return s;
  };

  // ---------------- one question ----------------
  /** what the bet looks at, now, in words */
  function live(b) {
    const s = b.s;
    const v = b.now;
    const p = el('p', 'bt-now');
    if (v === null || v === undefined) return p;
    const say = (k, x, c = '') => p.append(el('span', 'muted', k), ' ', raw('strong', c, x), ' ');
    if (s.k === 'above') {
      say('Now', B.dollars(v));
      const d = (v / s.x - 1) * 100;
      p.append(raw('span', d >= 0 ? 'is-up' : 'is-down', `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}%`));
    } else if (s.k === 'up') {
      say('Now', B.dollars(v));
      if (b.base) {
        const d = (v / b.base.usd - 1) * 100;
        say('since the bets closed', `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}%`, d >= 0 ? 'is-up' : 'is-down');
      }
    } else if (s.k === 'duel') {
      for (const [i, a] of [s.a, s.b].entries()) {
        const d = b.base ? (v[i] / b.base[i].usd - 1) * 100 : null;
        p.append(
          raw('span', 'muted', a),
          ' ',
          raw(
            'strong',
            d === null ? '' : d >= 0 ? 'is-up' : 'is-down',
            d === null ? B.dollars(v[i]) : `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}%`
          ),
          ' '
        );
      }
    } else if (s.k === 'gas') say('Now', `${v < 1 ? v.toFixed(3) : v.toFixed(1)} gwei`);
    else if (s.k === 'block' || s.k === 'hard') {
      say('Blocks left', whole(Math.max(0, s.h - v)));
    } else say('Now', whole(v));
    return p;
  }
  /** what the network answered, and where to read it again */
  function proof(b) {
    const r = b.result || {};
    const s = b.s;
    const p = el('p', 'small bt-proof');
    const add = (...x) => p.append(...x, ' ');
    const net = (x) => (x && x.net === 1 && x.block ? out(EXPLORE.eth(x.block), 'See the block') : null);
    if (b.won === null) {
      p.append(
        el(
          'span',
          '',
          r.tie
            ? 'Exactly the same number at both moments: everybody got the points back.'
            : r.cancelled
              ? 'Cancelled by Fort Wallet: everybody got the points back.'
              : 'The answer could not be read: everybody got the points back.'
        )
      );
      return p;
    }
    if (r.two)
      for (const [i, a] of [s.a, s.b].entries())
        add(
          raw(
            'span',
            '',
            `${a} ${B.dollars(r.two[i].base.usd)} → ${B.dollars(r.two[i].end.usd)} (${r.two[i].pct >= 0 ? '+' : '−'}${Math.abs(r.two[i].pct).toFixed(2)}%)`
          )
        );
    else if (r.end && r.end.usd) add(raw('span', '', `${r.base ? `${B.dollars(r.base.usd)} → ` : ''}${B.dollars(r.end.usd)}`));
    else if (r.end && r.end.v !== undefined)
      add(
        raw(
          'span',
          '',
          s.k === 'gas'
            ? `${r.end.v.toFixed(3)} gwei`
            : s.k === 'hard'
              ? `${(r.base.v / 1e12).toFixed(2)} T → ${(r.end.v / 1e12).toFixed(2)} T`
              : `${r.base ? `${whole(r.base.v)} → ` : ''}${whole(r.end.v)}`
        )
      );
    if (r.when) add(raw('span', '', day(r.when)));
    if (r.none) add(el('span', '', s.k === 'block' ? 'This block was not found in time.' : 'Nothing left these addresses.'));
    if (r.tx) add(out(EXPLORE.btcTx(r.tx), 'See the transaction'));
    if (r.hash) add(out(EXPLORE.btcBlock(r.hash), 'See the block'));
    if (Array.isArray(r.at)) add(out(EXPLORE.btcAt(r.at[0]), 'See the address'));
    const e = net(r.end);
    if (e) add(e);
    const ch = (r.two ? r.two[0].end : r.end) || {};
    if (ch.round) add(raw('span', 'muted', `Chainlink, Arbitrum, #${BigInt(ch.round) & 0xffffffffffffffffn}`));
    return p;
  }
  function stakeBox(b, side, card) {
    const box = el('form', 'bt-stake');
    box.noValidate = true;
    const names = B.sides(b.s);
    const i = el('input');
    i.inputMode = 'numeric';
    i.value = String(Math.min(100, Math.max(B.LEAST, data.me.points)));
    const room = () => Math.min(data.me.points, B.MOST - ((b.mine || {}).points || 0));
    const f = FW.amountBox(i, {
      label: 'Your points',
      small: true,
      chips: [
        ['50', '50'],
        ['100', '100'],
        ['500', '500'],
        ['all', 'All'],
      ],
    });
    f.querySelector('[data-v=all]').addEventListener('click', () => {
      i.value = String(room());
      say();
    });
    const gain = el('p', 'small');
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const go = el('button', `btn ${side ? 'bt-no' : 'bt-yes'}`, 'Bet');
    go.type = 'submit';
    const n = () => {
      const v = Number(String(i.value).replace(/[\s,.]/g, ''));
      return Number.isInteger(v) ? v : 0;
    };
    const say = () => {
      const v = n();
      const had = b.mine ? b.mine.points : 0;
      const p = [...b.pools];
      p[side] += v;
      gain.replaceChildren(
        el('span', 'muted', 'If you are right, you receive'),
        ' ',
        raw('strong', '', v > 0 ? whole(B.back(v + had, side, p)) : '—'),
        ' ',
        el('span', 'muted', 'points, with your stake. It changes as people bet.')
      );
    };
    i.addEventListener('input', say);
    say();
    const row = el('div', 'cta-row');
    row.append(
      go,
      btn('Cancel', 'btn btn-ghost btn-sm', () => {
        picks.delete(b.id);
        paint(b.id);
      })
    );
    const t = el('p', 'small');
    t.append(el('span', 'muted', 'You choose'), ' ', el('strong', '', names[side]));
    if (b.s.k === 'duel') t.lastChild.translate = false;
    box.append(t, f, gain, err, row);
    void card;
    box.addEventListener('submit', async (e) => {
      e.preventDefault();
      go.disabled = true;
      err.textContent = '';
      try {
        const r = await api('POST', '/api/bets/stake', { id: b.id, side, points: n() });
        data.me.points = r.points;
        Object.assign(b, { pools: r.pools, n: r.n, mine: r.mine });
        picks.delete(b.id);
        mine();
        paint(b.id);
        toast('Your bet is placed.', true);
      } catch (x) {
        err.textContent = x.message;
        go.disabled = false;
      }
    });
    return box;
  }
  const over = (b) => b.state === 'done' || b.state === 'void';
  function card(b, large = false) {
    const c = el('article', `card bt-card${over(b) ? ' is-over' : ''}`);
    c.dataset.id = b.id;
    const g = B.GROUPS.find((x) => x[0] === b.group) || B.GROUPS[0];
    const top = el('div', 'bt-top');
    top.append(el('span', `bt-tag bt-tag-${b.group}`, g[1]));
    const clock = el('span', 'bt-clock muted small');
    if (b.state === 'open') {
      clock.append(el('span', '', 'Bets close in'), ' ', raw('strong', '', B.left(b.close - now())));
      clock.dataset.to = String(b.close);
    } else if (b.state === 'shut') {
      if (b.end > now()) {
        clock.append(el('span', '', 'Answer in'), ' ', raw('strong', '', B.left(b.end - now())));
        clock.dataset.to = String(b.end);
      } else clock.append(el('span', 'bt-reading', 'Reading the blockchain…'));
    } else clock.append(raw('span', '', day(b.done)));
    top.append(clock);
    c.append(top);
    const pics = el('span', 'bt-pics');
    for (const a of B.about(b.s)) {
      const w = B.picture(a, b.s.n);
      if (w) {
        const i = el('img');
        i.alt = '';
        i.width = 40;
        i.height = 40;
        i.loading = 'lazy';
        i.src = FW.tokenUrl(...w);
        pics.append(i);
      } else pics.append(raw('span', 'bt-letters', a === 'XAU' ? 'Au' : a.slice(0, 4)));
    }
    if (!pics.children.length) {
      const i = el('img');
      i.alt = '';
      i.width = 40;
      i.height = 40;
      i.src = '/img/logo.svg';
      pics.append(i);
    }
    const h = el(large ? 'h1' : 'h3', 'bt-q');
    const q = B.question(b.s);
    if (large) h.textContent = q;
    else {
      const a = el('a', '', q);
      a.href = `${BASE}/${b.id}`;
      h.append(a);
    }
    const head = el('div', 'bt-head');
    head.append(pics, h);
    c.append(head);
    if (!over(b)) {
      const w = el('p', 'small muted bt-end');
      w.append(el('span', '', 'Answer on'), ' ', raw('span', '', day(b.end)));
      c.append(w, live(b));
    }
    const names = B.sides(b.s);
    const total = b.pools[0] + b.pools[1];
    const pct = B.chance(b.pools);
    const two = el('div', 'bt-two');
    names.forEach((n, i) => {
      const share = i ? 100 - pct : pct;
      const mineHere = b.mine && b.mine.side === i;
      const k = el('button', `bt-side-b ${i ? 'is-no' : 'is-yes'}${mineHere ? ' is-mine' : ''}${over(b) && b.won === i ? ' is-won' : ''}`);
      k.type = 'button';
      const nm = el('span', 'bt-side-n', n);
      if (b.s.k === 'duel') nm.translate = false;
      k.append(
        nm,
        raw('strong', '', `${share}%`),
        raw('span', 'bt-x', `×${(B.back(100, i, [b.pools[0] + (i ? 0 : 100), b.pools[1] + (i ? 100 : 0)]) / 100).toFixed(2)}`)
      );
      k.disabled = b.state !== 'open' || !!(b.mine && b.mine.side !== i) || (IN && data.me && data.me.blocked);
      k.setAttribute('aria-pressed', String(picks.get(b.id) === i));
      k.addEventListener('click', () => {
        if (!IN) {
          location.href = `/signup?next=bet`;
          return;
        }
        if (picks.get(b.id) === i) picks.delete(b.id);
        else picks.set(b.id, i);
        paint(b.id);
      });
      two.append(k);
    });
    c.append(two);
    const bar = el('div', 'bt-bar');
    const fill = el('i');
    fill.style.width = `${pct}%`;
    bar.append(fill);
    c.append(bar);
    if (IN && data.me && picks.has(b.id) && b.state === 'open') c.append(stakeBox(b, picks.get(b.id), c));
    if (b.mine) {
      const m = el('p', 'small bt-mine');
      if (over(b))
        m.append(
          b.won === null ? el('span', '', 'Your points came back.') : el('span', '', b.mine.gain > 0 ? 'You won' : 'You lost'),
          ...(b.won === null
            ? []
            : [' ', raw('strong', b.mine.gain > 0 ? 'is-up' : 'is-down', whole(Math.abs(b.mine.gain))), ' ', el('span', '', 'points')])
        );
      else {
        m.append(
          el('span', 'muted', 'You bet'),
          ' ',
          raw('strong', '', whole(b.mine.points)),
          ' ',
          el('span', 'muted', 'on'),
          ' ',
          el('strong', '', names[b.mine.side])
        );
        if (b.s.k === 'duel') m.lastChild.translate = false;
      }
      c.append(m);
    }
    if (over(b)) {
      const a = el('p', 'bt-answer');
      if (b.won !== null) {
        a.append(el('span', 'muted', 'Answer:'), ' ', el('strong', '', names[b.won]));
        if (b.s.k === 'duel') a.lastChild.translate = false;
        c.append(a);
      }
      c.append(proof(b));
    }
    const foot = el('div', 'bt-foot small muted');
    const fs = el('span', 'mk-stack');
    for (const p of b.faces.slice(0, 5)) fs.append(face(p));
    if (b.faces.length) foot.append(fs);
    foot.append(
      raw('span', '', `${whole(total)}`),
      el('span', '', 'points'),
      ...(b.n ? [' · ', raw('span', '', String(b.n)), el('span', '', b.n > 1 ? 'players' : 'player')] : [])
    );
    if (b.by) {
      foot.append(' · ');
      if (b.by.name) foot.append(el('span', '', 'asked by'), raw('strong', '', b.by.name));
      else foot.append(el('span', '', 'asked by a member'));
    }
    c.append(foot);
    if (large) {
      const r = el('div', 'bt-rules');
      r.append(el('h2', '', 'What decides'), el('p', '', B.rule(b.s)));
      if (b.s.k === 'moves') {
        const u = el('p', 'small');
        u.append(
          out(
            EXPLORE.btcAt(
              {
                satoshi: '12c6DSiU4Rq3P4ZxziKxzrL5LmMBrzjrJX',
                gox: '1FeexV6bAHb8ybZjqQMjJrcCrHGW9sb6uF',
                binance: '34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo',
                bitfinex: 'bc1qgdjqv0av3q56jvd82tkdjpy7gdp9ut8tlqmgrpmv24sq90ecnvqqjwvw97',
              }[b.s.w]
            ),
            'See the address'
          )
        );
        r.append(u);
      }
      const dl = el('dl', 'summary');
      for (const [k, v] of [
        ['Opened', b.at],
        ['Bets close', b.close],
        ['Answer', b.end],
      ]) {
        const d = el('div');
        d.append(el('dt', '', k), raw('dd', '', day(v)));
        dl.append(d);
      }
      r.append(dl);
      const sh = el('div', 'cta-row');
      sh.append(
        btn('Share on X', 'btn btn-neutral', () => {
          const u = new URL('https://x.com/intent/post');
          u.searchParams.set(
            'text',
            over(b) && b.won !== null
              ? `${q} The blockchain answered: ${names[b.won]}.`
              : `${q} ${names[0]} is at ${pct}% on Fort Bet. Free points, no money.`
          );
          u.searchParams.set('url', `https://www.fortwallet.app/bet/${b.id}`);
          window.open(u.href, '_blank', 'noopener,noreferrer');
        })
      );
      r.append(sh);
      c.append(r);
    }
    return c;
  }

  // ---------------- the page ----------------
  const all = () => (ONE ? data.open : [...data.open, ...(data.mine || []), ...data.last]);
  function paint(id) {
    const b = all().find((x) => x.id === id);
    for (const e of rootEl.querySelectorAll(`.bt-card[data-id="${id}"]`)) if (b) e.replaceWith(card(b, !!ONE));
    const i = rootEl.querySelector('.bt-stake input');
    if (i && picks.has(id)) {
      i.focus();
      i.select();
    }
  }
  function mine() {
    const m = data.me;
    if (!m || !$('#bt-me')) return;
    $('#bt-me').hidden = false;
    $('#bt-points').textContent = whole(m.points);
    const d = $('#bt-daily');
    d.hidden = !m.daily || m.blocked;
    d.textContent = `Take ${m.next} points`;
    const w = $('#bt-week');
    w.replaceChildren();
    if (m.blocked) w.append(el('span', '', 'You cannot play here any more. Write to us if this is a mistake.'));
    else if (m.played)
      w.append(
        el('span', '', 'Won'),
        ' ',
        raw('strong', '', `${m.won} / ${m.played}`),
        ' · ',
        el('span', '', '7 days:'),
        ' ',
        raw('strong', m.week >= 0 ? 'is-up' : 'is-down', `${m.week >= 0 ? '+' : '−'}${whole(Math.abs(m.week))}`)
      );
    else w.append(el('span', '', 'Choose a side below to begin.'));
    if ($('#bt-show')) $('#bt-show').checked = m.show;
  }
  function grid() {
    const typing = rootEl.querySelector('.bt-stake');
    if (typing && typing.contains(document.activeElement)) return;
    const l =
      group === 'mine' ? [...data.open.filter((b) => b.mine), ...(data.mine || [])] : data.open.filter((b) => !group || b.group === group);
    const rank = (b) => (b.state === 'open' ? 0 : 1);
    l.sort(
      (a, b) =>
        over(a) - over(b) || rank(a) - rank(b) || (over(a) ? b.done - a.done : rank(a) ? a.end - b.end : b.n - a.n || a.close - b.close)
    );
    if (!group) {
      const seen = new Map();
      const turnOf = new Map(
        l.map((b) => {
          const k = `${rank(b)}|${b.group}`;
          const n = seen.get(k) || 0;
          seen.set(k, n + 1);
          return [b.id, n];
        })
      );
      l.sort((a, b) => rank(a) - rank(b) || b.n - a.n || turnOf.get(a.id) - turnOf.get(b.id));
    }
    /* one of each theme first */ const box = $('#bt-grid');
    box.replaceChildren(...l.map((b) => card(b)));
    box.removeAttribute('aria-busy');
    $('#bt-none').hidden = l.length > 0;
  }
  function side() {
    const l = data[when];
    $('#bt-ranks').replaceChildren(
      ...l.map((x, i) => {
        const li = el('li', x.mine ? 'is-mine' : '');
        li.append(
          raw('span', `bt-rank bt-rank-${i + 1}`, String(i + 1)),
          face(x, 34),
          raw('strong', 'bt-rank-n', x.name),
          raw('span', 'is-up', `+${whole(x.gain)}`)
        );
        return li;
      })
    );
    $('#bt-ranks-none').hidden = l.length > 0;
    $('#bt-last').replaceChildren(
      ...data.last
        .filter((b) => b.won !== null)
        .slice(0, 8)
        .map((b) => {
          const li = el('li');
          const a = el('a', '', B.question(b.s));
          a.href = `${BASE}/${b.id}`;
          const r = el('strong', b.won ? 'is-down' : 'is-up', B.sides(b.s)[b.won]);
          if (b.s.k === 'duel') r.translate = false;
          li.append(a, r);
          return li;
        })
    );
  }
  function draw() {
    mine();
    if (ONE) {
      const box = $('#bt-one');
      const typing = box.querySelector('.bt-stake');
      if (!(typing && typing.contains(document.activeElement))) box.replaceChildren(card(data.open[0], true));
      box.removeAttribute('aria-busy');
    } else {
      grid();
      side();
    }
    rootEl.dataset.ready = '1';
  }
  async function load(quiet) {
    const t = (turn += 1);
    try {
      const r = ONE
        ? await api('GET', `/api/bets/one/${ONE}`).then((x) => ({ open: [x.bet], last: [], mine: [], me: x.me }))
        : await api('GET', '/api/bets');
      if (t !== turn) return;
      data = r;
      $('#bt-error').textContent = '';
      draw();
    } catch (e) {
      if (!quiet || !data) $('#bt-error').textContent = e.message;
    }
  }
  setInterval(() => {
    for (const c of rootEl.querySelectorAll('.bt-clock[data-to]')) {
      const s = c.querySelector('strong');
      if (s) s.textContent = B.left(Number(c.dataset.to) - now());
    }
  }, 1000);
  FW.every(() => load(true), 12_000);
  if (!ONE) {
    $('#bt-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-g]');
      if (!b || !data) return;
      group = b.dataset.g;
      for (const x of $('#bt-tabs').children) x.setAttribute('aria-selected', String(x === b));
      picks.clear();
      grid();
    });
    $('#bt-when').addEventListener('click', (e) => {
      const b = e.target.closest('[data-w]');
      if (!b || !data) return;
      when = b.dataset.w;
      for (const x of $('#bt-when').children) x.setAttribute('aria-selected', String(x === b));
      side();
    });
  }
  if (IN)
    $('#bt-daily').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const r = await api('POST', '/api/bets/daily', {});
        data.me = r.me;
        mine();
        toast(`${r.got} points for you.`, true);
      } catch (x) {
        toast(x.message);
      }
      e.target.disabled = false;
    });
  if (IN && $('#bt-show'))
    $('#bt-show').addEventListener('change', async (e) => {
      $('#bt-e-show').textContent = '';
      try {
        const r = await api('POST', '/api/bets/show', { on: e.target.checked });
        data.me = r.me;
        load(true);
      } catch (x) {
        e.target.checked = false;
        $('#bt-e-show').textContent = x.message;
      }
    });

  // ---------------- a question of one's own ----------------
  if (IN && !ONE)
    (function () {
      const { ethers } = window;
      const KINDS = [
        ['above', 'Above a price'],
        ['up', 'Up or down'],
        ['duel', 'A duel'],
        ['moves', 'Coins that sleep'],
        ['gas', 'Network fees'],
        ['more', 'More dollars'],
        ['block', 'A block in time'],
      ];
      let kind = 'above';
      let hours = 24;
      let pay = 'token';
      let conf = null;
      let busy = false;
      let tok = null;
      const I = new ethers.Interface([
        'function transfer(address,uint256) returns (bool)',
        'function balanceOf(address) view returns (uint256)',
      ]);
      const say = (t) => {
        $('#bt-e-form').textContent = t || '';
      };
      const opt = (v, t) => {
        const o = raw('option', '', t);
        o.value = v;
        return o;
      };
      const NAMES = { 1: '1 hour', 6: '6 hours', 24: '1 day', 72: '3 days', 168: '1 week', 720: '30 days' };
      const spec = () => {
        const a = $('#bt-a').value;
        const x = readNum($('#bt-x').value);
        if (kind === 'above' || kind === 'up') {
          const k = a === 'token' ? (tok ? tok.a : null) : a;
          if (!k) return null;
          const n = tok && a === 'token' ? { n: tok.symbol } : {};
          return kind === 'up' ? { k: 'up', a: k, ...n } : x > 0 ? { k: 'above', a: k, x: Number(x), ...n } : null;
        }
        if (kind === 'duel') return a !== $('#bt-b').value ? { k: 'duel', a, b: $('#bt-b').value } : null;
        if (kind === 'moves' || kind === 'more') return { k: kind, w: $('#bt-w').value };
        if (kind === 'gas') return x > 0 ? { k: 'gas', x: Number(x) } : null;
        return conf.tip ? { k: 'block', h: conf.tip + Math.max(3, Math.round(hours * 6)) } : null;
      };
      function fields() {
        if (!conf)
          return; /* a browser that fills boxes by itself (a saved password, a page that comes back) speaks before the form is open */
        for (const b of $('#bt-kinds').children) b.setAttribute('aria-checked', String(b.dataset.k === kind));
        const price = kind === 'above' || kind === 'up';
        const t = price && $('#bt-a').value === 'token';
        $('#bt-abox').hidden = !(price || kind === 'duel');
        $('#bt-bbox').hidden = kind !== 'duel';
        $('#bt-wbox').hidden = !(kind === 'moves' || kind === 'more');
        $('#bt-xbox').hidden = !(kind === 'above' || kind === 'gas');
        $('#bt-tbox').hidden = !t;
        $('#bt-xname').textContent = kind === 'gas' ? 'Gwei' : 'Price in dollars';
        $('#bt-xbox .amt-sign').hidden = kind === 'gas';
        const last = $('#bt-a').querySelector('[value=token]');
        if (last) last.disabled = kind === 'duel';
        if (kind === 'moves' || kind === 'more') {
          const w = $('#bt-w');
          if (w.dataset.k !== kind) {
            w.dataset.k = kind;
            w.replaceChildren(
              ...(kind === 'moves'
                ? conf.sleepers.map((s) => {
                    const o = el('option', '', s.name);
                    o.value = s.k;
                    return o;
                  })
                : conf.dollars.map((d) => opt(d, d)))
            );
          }
        }
        const n = $('#bt-now');
        n.replaceChildren();
        const show = (k, v) => n.append(el('span', '', k), ' ', raw('strong', '', v), ' ');
        if (price) {
          const u = t ? tok && tok.usd : (conf.assets.find((x) => x.k === $('#bt-a').value) || {}).usd;
          if (u) show('Now', B.dollars(u));
        } else if (kind === 'gas' && conf.gas) show('Now', `${conf.gas.toFixed(3)} gwei`);
        else if (kind === 'moves') n.append(el('span', '', (conf.sleepers.find((s) => s.k === $('#bt-w').value) || {}).line || ''));
        const s = spec();
        const p = $('#bt-preview');
        p.replaceChildren();
        if (s) {
          p.append(el('p', 'bt-q', B.question(s)), el('p', 'small muted', B.rule(s)));
        }
        for (const b of $('#bt-hours').children) b.setAttribute('aria-pressed', String(Number(b.dataset.h) === hours));
        for (const b of $('#bt-pays').children) b.setAttribute('aria-pressed', String(b.dataset.p === pay));
      }
      const suggest = () => {
        if (!conf) return;
        const u = (conf.assets.find((x) => x.k === $('#bt-a').value) || {}).usd;
        if (kind === 'above' && u) $('#bt-x').value = String(B.nice(u, 1));
        if (kind === 'gas' && conf.gas) $('#bt-x').value = String(Number((conf.gas * 1.5).toPrecision(2)));
      };
      let pays = null;
      async function start() {
        conf = await api('GET', '/api/bets/new');
        const c = conf.cost;
        if (!c.token) pay = 'coin';
        const G = new Map(B.GROUPS.map((g) => [g[0], g[1]]));
        const list = (tokens) => {
          const gs = [...new Set(conf.assets.map((a) => a.group))].map((g) => {
            const o = el('optgroup');
            o.label = G.get(g);
            o.append(...conf.assets.filter((a) => a.group === g).map((a) => opt(a.k, `${a.k} · ${a.name}`)));
            return o;
          });
          if (tokens && conf.tokens) {
            const o = el('option', '', 'Another token, by its address');
            o.value = 'token';
            gs.push(o);
          }
          return gs;
        };
        $('#bt-a').replaceChildren(...list(true));
        $('#bt-b').replaceChildren(...list(false));
        $('#bt-b').value = 'ETH';
        $('#bt-kinds').replaceChildren(
          ...KINDS.map(([k, t]) => {
            const b = btn(t, 'btn btn-ghost btn-sm', () => {
              kind = k;
              if (k !== 'above' && k !== 'up' && $('#bt-a').value === 'token') $('#bt-a').value = 'BTC';
              suggest();
              say('');
              fields();
            });
            b.dataset.k = k;
            b.setAttribute('role', 'radio');
            return b;
          })
        );
        $('#bt-hours').replaceChildren(
          ...conf.hours.map((h) => {
            const b = btn(NAMES[h], 'btn btn-ghost btn-sm', () => {
              hours = h;
              fields();
            });
            b.dataset.h = String(h);
            return b;
          })
        );
        const way = (p, w, usd, text) => {
          const b = btn('', 'bt-pay-b', () => {
            pay = p;
            fields();
          });
          b.dataset.p = p;
          b.append(
            raw('strong', '', `$${usd}`),
            raw('span', '', `${fmtUnits(BigInt(w.raw), w.decimals || 18, w.decimals ? 0 : 6)} ${w.symbol}`),
            el('span', 'small muted', text)
          );
          return b;
        };
        pays = () => {
          const c = conf.cost;
          if (pay === 'ticket' && !c.ticket) pay = c.token ? 'token' : 'coin';
          $('#bt-pays').replaceChildren(
            ...[
              c.token && way('token', c.token, c.token.usd, 'Half the price. These tokens are destroyed.'),
              c.coin && way('coin', c.coin, c.usd, 'In the coin of Robinhood Chain.'),
            ].filter(Boolean)
          );
          if (c.ticket) {
            pay = 'ticket';
            $('#bt-pays').replaceChildren();
          }
          FW.payElse($('#bt-pays'), {
            what: c.counter,
            title: 'Pay for one question',
            ticket: c.ticket,
            done: async () => {
              conf.cost = (await api('GET', '/api/bets/new')).cost;
              pays();
              fields();
            },
          });
          const pl = $('#password').closest('label');
          pl.hidden = !!c.ticket;
          const n = pl.nextElementSibling;
          if (n && n.classList.contains('unlock-note')) n.hidden = !!c.ticket;
          if (!c.ticket && !$('#bt-pays').children.length)
            $('#bt-pays').append(el('p', 'small', 'The price cannot be read right now. Try again in a moment.'));
        };
        pays();
        suggest();
        fields();
        FW.unlock.hint($('#password'));
      }
      $('#bt-ask').addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          await start();
          $('#bt-form').hidden = false;
          e.target.hidden = true;
        } catch (x) {
          toast(x.message);
        }
        e.target.disabled = false;
      });
      $('#bt-close').addEventListener('click', () => {
        $('#bt-form').hidden = true;
        $('#bt-ask').hidden = false;
      });
      for (const id of ['#bt-a', '#bt-b', '#bt-w'])
        $(id).addEventListener('change', () => {
          if (id === '#bt-a') suggest();
          say('');
          fields();
        });
      $('#bt-x').addEventListener('input', fields);
      let seek = 0;
      $('#bt-token').addEventListener('input', () => {
        tok = null;
        clearTimeout(seek);
        seek = setTimeout(async () => {
          const a = $('#bt-token').value.trim();
          say('');
          if (!/^0x[0-9a-fA-F]{40}$/.test(a)) {
            fields();
            return;
          }
          try {
            tok = await api('GET', `/api/bets/token/${a.toLowerCase()}`);
            if (kind === 'above') $('#bt-x').value = String(Number((tok.usd * 1.1).toPrecision(3)));
          } catch (x) {
            say(x.message);
          }
          fields();
        }, 350);
      });
      $('#bt-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (busy) return;
        say('');
        const s = spec();
        if (!s) {
          say(kind === 'duel' ? 'Choose two different coins.' : 'Fill in the question first.');
          return;
        }
        const pw = $('#password');
        if (pay !== 'ticket' && !pw.value && !FW.unlock.left()) {
          say('Enter your password to sign.');
          pw.focus();
          return;
        }
        const go = $('#bt-pay');
        const label = go.textContent;
        busy = true;
        go.disabled = true;
        go.textContent = 'Checking…';
        try {
          const w = await api('GET', '/api/wallets');
          const cur = w.wallets.find((x) => x.id === w.now) || w.wallets[0];
          if (!cur.address) throw new Error('Choose a wallet with an Ethereum-type address at the top of the page.');
          const { n: gone, ...clean } = s;
          void gone;
          const d = await api('POST', '/api/bets/draft', { spec: clean, hours, pay });
          if (d.twin || d.state === 'open') {
            location.href = `${BASE}/${d.twin || d.id}`;
            return;
          }
          const seen = conf.cost[pay];
          if (
            !seen ||
            d.pay !== pay ||
            BigInt(d.way.raw) * 100n > BigInt(seen.raw) * 106n ||
            d.chainId !== conf.cost.chainId ||
            (pay === 'token' && d.way.address.toLowerCase() !== seen.address.toLowerCase())
          ) {
            conf.cost = (await api('GET', '/api/bets/new')).cost;
            pays();
            throw new Error('The price has changed. Check again.');
          }
          /* never more than what is on the screen, whatever the server answers */ const id = d.chainId;
          const pr = FW.provider(id);
          const from = cur.address;
          const tx =
            d.pay === 'token'
              ? { to: d.way.address, data: I.encodeFunctionData('transfer', [d.to, BigInt(d.way.raw)]), value: 0n }
              : { to: d.to, data: '0x', value: BigInt(d.way.raw) };
          if (d.pay === 'token') {
            const has = BigInt(await pr.call({ to: d.way.address, data: I.encodeFunctionData('balanceOf', [from]) }));
            if (has < BigInt(d.way.raw)) throw new Error(`This wallet does not hold enough ${d.way.symbol}.`);
          }
          const key = await FW.unlock.wallet(pw.value, from, { id: cur.id });
          pw.value = '';
          go.textContent = 'Signing on this device…';
          const [nonce, f, gas] = await Promise.all([
            pr.getTransactionCount(from, 'pending'),
            pr.getFeeData(),
            pr.estimateGas({ from, ...tx }),
          ]);
          const raw2 = await key.signTransaction({
            ...tx,
            chainId: id,
            nonce,
            gasLimit: (gas * 13n) / 10n,
            ...(f.maxFeePerGas
              ? { type: 2, maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas }
              : { type: 0, gasPrice: f.gasPrice }),
          });
          const hash = ethers.Transaction.from(raw2).hash;
          let st = (await api('POST', '/api/bets/sent', { id: d.id, hash })).state;
          go.textContent = 'On its way…';
          await FW.broadcast(id, 'eth_sendRawTransaction', [raw2], hash);
          for (let k = 0; k < 40 && st === 'sent'; k += 1) {
            await new Promise((r) => {
              setTimeout(r, 1500);
            });
            st = (await api('POST', '/api/bets/sent', { id: d.id, hash }).catch(() => ({ state: 'sent' }))).state;
          }
          if (st === 'open') {
            location.href = `${BASE}/${d.id}`;
            return;
          }
          throw new Error(
            st === 'sent'
              ? 'The network has not answered yet. Your question opens by itself as soon as it is paid.'
              : 'The payment did not reach us as expected. Write to us with the number of the transaction.'
          );
        } catch (x) {
          say(
            /insufficient|funds/i.test(x.message) && !x.status
              ? 'There is not enough money in this wallet for this and its network fee.'
              : x.shortMessage || x.message
          );
        } finally {
          busy = false;
          go.disabled = false;
          go.textContent = label;
        }
      });
      api('GET', '/api/bets/new')
        .then((c) => {
          const t = c.cost;
          $('#bt-cost').replaceChildren(
            el('span', '', 'It costs'),
            ' ',
            raw('strong', '', `$${t.usd}`),
            ...(t.token ? [' ', el('span', '', 'or half of it in'), ' ', raw('strong', '', `$${t.token.symbol}`)] : []),
            '.'
          );
        })
        .catch(() => {});
    })();
  load();
})();
