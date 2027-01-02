'use strict';
// "Is this token a trap?" (/check): the answer of lib/analysis.js in plain words: a mark, its market, who holds it, what its contract lets its owner do. It never says "safe".
(function () {
  const { $, api, usd } = window.FW;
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
  const pct = (v) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0).replace(/\.0$/, '')}%`;
  const form = $('#ck-form');
  /* absent beside a chart (views/market.js): the token is already known */ const oops = (t) => {
    $('#ck-error').textContent = t || '';
  };
  const lang = document.documentElement.lang || undefined;
  const TITLE = {
    ok: ['No trap found right now', 'neutral', 'no trap found'],
    warn: ['Be careful with this one', 'warn', 'careful'],
    danger: ['Dangerous signs', 'danger', 'danger'],
    trap: ['This is a trap', 'danger', 'trap'],
    unknown: ['We could not check it', 'neutral', 'no answer'],
  };
  const count = (n) => Number(n).toLocaleString('en-US');
  const big = (n) => {
    if (!(n >= 1000)) return usd(n);
    const [k, s] = n >= 999.5e9 ? [1e12, 'T'] : n >= 999.5e6 ? [1e9, 'B'] : n >= 999.5e3 ? [1e6, 'M'] : [1e3, 'K'];
    return `$${(n / k).toPrecision(3).replace(/\.?0+$/, '')}${s}`;
  };
  const day = (ms) => new Date(ms).toLocaleDateString(lang, { dateStyle: 'medium' });
  const back = (liq) => usd((1000 * (liq / 2)) / (liq / 2 + 1000));
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const price = (n) =>
    n >= 1000
      ? `$${count(Math.round(n))}`
      : n >= 1
        ? `$${n.toFixed(2)}`
        : n > 0
          ? `$${n.toFixed(Math.min(14, 2 - Math.floor(Math.log10(n)))).replace(/\.?0+$/, '')}`
          : '';
  const soon = (s) =>
    new Date(s * 1000).toLocaleString(lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const NOTE = {
    'sim-stuck': () => 'We simulated a purchase then a sale on the blockchain: the purchase works, the sale fails.',
    'sim-ok': () => 'We simulated a purchase then a sale on the blockchain just now: both work.',
    'no-sim': () => 'The sale could not be simulated here: this rests on a public security database only.',
    honeypot: () => 'Listed as a honeypot by GoPlus Security: people can buy it but not sell it.',
    'cannot-sell': () => 'This token cannot be transferred, so it cannot be sold.',
    'cannot-sell-all': () => 'Holders cannot sell everything they own.',
    'buy-tax': (v) => `A tax of ${pct(v)} is taken when you buy.`,
    'sell-tax': (v) => `A tax of ${pct(v)} is taken when you sell.`,
    'tax-change': () => 'Its owner can raise the tax at any time.',
    closed: () => 'The code of the contract is not public: nobody can check what it does.',
    balances: () => 'Its owner can change the balance of holders.',
    'hidden-owner': () => 'The contract hides an owner, or can take ownership back.',
    pausable: () => 'Its owner can stop all transfers.',
    blacklist: () => 'Its owner can stop chosen wallets from selling.',
    mintable: () => 'New tokens can still be created, which can crash the price.',
    hook: () => 'A program chosen by its creator runs at every transfer, and can refuse it.',
    'not-open': (v) => `It is not open yet: nobody can buy it before ${soon(v)}.`,
    'small-part': (v) => `Until ${soon(v.until)}, a wallet that buys cannot hold more than ${v.most}% of it.`,
    'no-market': () => 'We found no market for it: you may never find a buyer.',
    emptied: () => 'Its market was emptied. No money is left in it, so nobody can sell.',
    elsewhere: () => 'It trades on large exchanges, not in the markets that we read.',
    'no-market-news': () => 'We could not read its market this time.',
    thin: (v) => `There is only ${big(v)} in its largest market: a small sale crashes the price.`,
    young: (v) =>
      v === 1
        ? 'Its market is one hour old or less. Most traps are very young.'
        : `Its market is ${v} hours old. Most traps are very young.`,
    proxy: () => 'The code of its contract can be replaced by another one.',
    'creator-rugs': (v) => `Its creator already made tokens that crashed, according to ${v}.`,
    issuer: () => 'It follows the price of a share, and is not the share. Robinhood, which issues it, can stop it or create more.',
    small: (v) => `Its markets are small: whoever sells $1,000 of it gets about ${back(v)}.`,
    dry: (v) => `Its markets hold only ${pct(v)} of what all the tokens are said to be worth.`,
    days: (v) => (v === 1 ? 'Its market is one day old.' : `Its market is ${v} days old.`),
    fell: (v) => `It lost ${Math.round(-v)}% in 24 hours.`,
    rose: (v) => `It already rose ${count(Math.round(v))}% in 24 hours: many people buy too late.`,
    quiet: (v) => `Only ${usd(v)} were traded in 24 hours: it may be hard to sell.`,
    top: (v, r) => `The ${r.people.of} largest wallets hold ${pct(v)} of it: they can crash the price.`,
    whale: (v) => `One single wallet holds ${pct(v)} of it.`,
    creator: (v) => `Its creator still holds ${pct(v)} of it.`,
    few: (v) => `Only ${count(v)} wallets hold it.`,
    'lp-free': (v) => `${pct(v)} of the money in its market can be taken away at any time by those who put it there.`,
    twin: (v) => `A much larger token has the same name, on ${v.net}: ${short(v.address)}. This one could be a copy.`,
    'no-tax': () => 'No tax is taken when you buy or sell.',
    'no-mint': () => 'Nobody can create more tokens.',
    'no-freeze': () => 'Nobody can freeze your tokens.',
    'born-here': () => 'Launched on Fort Wallet: nobody can take its liquidity out, not even its creator.',
    'lp-shut': (v) => `${pct(v)} of the money in its market is locked or burned.`,
    locked: () => 'A part of its tokens is locked by contract.',
    held: (v) => `${pct(v)} of the tokens are in a locker.`,
    spread: (v, r) => `The ${r.people.of} largest wallets hold only ${pct(v)} of it.`,
    rank: (v) => `Number ${v} in the world by market value, according to CoinGecko.`,
    old: (v) => (v < 730 ? `Its market is ${Math.round(v / 30.4)} months old.` : `Its market is ${Math.floor(v / 365)} years old.`),
  };
  let now = null;
  let turn = 0;
  /** the price of the last days. A drawing, no library */
  function chart(points) {
    const box = $('#ck-chart');
    box.replaceChildren();
    if (!points || points.length < 8) return;
    const v = points.map((p) => p[1]);
    const lo = Math.min(...v);
    const span = Math.max(...v) - lo || 1;
    const at = (i) => `${((i / (v.length - 1)) * 600).toFixed(1)} ${(114 - ((v[i] - lo) / span) * 106).toFixed(1)}`;
    const line = v.map((x, i) => `${i ? 'L' : 'M'}${at(i)}`).join('');
    const up = v[v.length - 1] >= v[0];
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 600 120');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Price of the last days');
    for (const [d, fill, stroke] of [
      [`${line}L600 120L0 120Z`, up ? 'rgba(79,209,139,.14)' : 'rgba(240,100,107,.14)', 'none'],
      [line, 'none', up ? '#4FD18B' : '#F0646B'],
    ]) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', fill);
      p.setAttribute('stroke', stroke);
      p.setAttribute('stroke-width', '2');
      svg.append(p);
    }
    box.append(svg, el('p', 'small muted', `Price since ${day(points[0][0] * 1000)}`));
  }
  function numbers(r) {
    const m = r.market;
    const w = r.world;
    const p = r.people;
    const box = $('#ck-now');
    const v = (m && !m.dry && m.usd) || (w && w.usd);
    /* the price that is left in an emptied market says anything */ box.hidden = !v;
    if (v) {
      const h = m && m.change && m.change.h24 !== null ? m.change.h24 : w ? w.change.h24 : null;
      $('#ck-price').textContent = price(v);
      const s = $('#ck-move');
      s.textContent =
        h === null || h === undefined
          ? ''
          : `${h > 0 ? '+' : h < 0 ? '−' : ''}${Math.abs(h) >= 10 ? count(Math.round(Math.abs(h))) : Math.abs(h).toFixed(1)}% · 24 h`;
      s.className = h >= 0 ? 'is-up' : 'is-down';
      chart(r.chart);
    }
    const l = [];
    const put = (k, x) => {
      if (x) l.push([k, x]);
    };
    put('Market cap', (w && w.cap && big(w.cap)) || (m && !m.dry && m.cap && big(m.cap)));
    put('Money in its markets', m && m.dry ? '$0' : m && m.liq ? big(m.liq) : r.liq ? big(r.liq) : '');
    put('Traded in 24 hours', (w && w.vol && big(w.vol)) || (m && big(m.vol || 0)));
    put('Purchases / sales', m && (m.buys || m.sells) ? `${count(m.buys)} / ${count(m.sells)}` : '');
    put('Wallets that hold it', p && p.count ? count(p.count) : '');
    put('Held by the largest ones', p && p.of >= 3 ? pct(p.top) : '');
    put('First traded', r.born ? day(r.born) : '');
    put('Highest price ever', w && w.ath ? price(w.ath) : '');
    const d = $('#ck-stats');
    d.hidden = !l.length;
    d.replaceChildren(
      ...l.map(([k, x]) => {
        const e = el('div');
        e.append(el('dt', '', k), raw1('dd', '', x));
        return e;
      })
    );
  }
  function draw(r) {
    now = r;
    $('#ck-result').hidden = false;
    $('#ck-who').textContent = r.address;
    const share = $('#ck-share');
    const link = $('#ck-explorer');
    const ring = $('#ck-ring');
    const good = $('#ck-good');
    ring.hidden = true;
    $('#ck-bad-h').hidden = $('#ck-good-h').hidden = true;
    good.replaceChildren();
    numbers(r.found ? r : {});
    if (!r.found) {
      $('#ck-result').dataset.level = 'unknown';
      $('#ck-result').dataset.word = '';
      $('#ck-stamp').className = 'stamp stamp-neutral';
      $('#ck-stamp').textContent = 'not found';
      $('#ck-title').textContent = 'No token at this address';
      $('#ck-name').textContent = '';
      $('#ck-net').textContent = '';
      $('#ck-notes').replaceChildren(
        el('li', '', 'We found no token there on the networks we read. Is it the address of a wallet, or a network we do not know?')
      );
      $('#ck-fine').textContent = '';
      share.hidden = true;
      link.hidden = true;
      return;
    }
    const word = r.word && r.level !== 'unknown' ? r.word : r.level;
    const [title, kind, stamp] = r.stock ? ['A stock token of Robinhood', 'neutral', 'stock token'] : TITLE[word] || TITLE.unknown;
    $('#ck-result').dataset.level = word;
    $('#ck-result').dataset.word = word;
    $('#ck-stamp').className = `stamp stamp-${kind}`;
    $('#ck-stamp').textContent = stamp;
    $('#ck-title').textContent = title;
    $('#ck-name').textContent = [r.symbol, r.name]
      .filter(Boolean)
      .filter((x, i, l) => l.indexOf(x) === i)
      .join(' · ');
    $('#ck-net').textContent = `· ${r.network}`;
    if (r.mark && r.level !== 'unknown') {
      ring.hidden = false;
      $('#ck-mark').textContent = r.mark;
      requestAnimationFrame(() => {
        $('#ck-arc').style.strokeDasharray = `${r.mark} 100`;
      });
    }
    const lk = $('#ck-lock');
    lk.hidden = !r.locked;
    if (r.locked) {
      const on = (s) => day(s * 1000);
      const a = el('a', '', 'See the proof');
      a.href = r.locked.count > 1 ? `/lock?token=${r.address}` : `/lock/${r.locked.n}`;
      const x = `${Number(r.locked.share.toFixed(2))}%`;
      lk.replaceChildren(
        el(
          'span',
          '',
          r.locked.next < r.locked.until
            ? `${x} of all the tokens are locked by contract. They leave between ${on(r.locked.next)} and ${on(r.locked.until)}.`
            : `${x} of all the tokens are locked by contract until ${on(r.locked.until)}.`
        ),
        ' ',
        a
      );
    }
    const say = ([k, x, tone]) => {
      const li = el('li', '', NOTE[k](x, r));
      if (tone) li.dataset.tone = tone;
      return li;
    };
    const all = (r.points || r.notes).filter(([k]) => NOTE[k] && !(k === 'locked' && r.locked));
    const bad = all.filter((x) => x[2] !== 'good' && !(x.length < 3 && x[0] === 'sim-ok'));
    const fine = all.filter((x) => !bad.includes(x));
    $('#ck-notes').replaceChildren(...bad.map(say));
    good.replaceChildren(...fine.map(say));
    $('#ck-bad-h').hidden = !bad.length;
    $('#ck-good-h').hidden = !fine.length;
    $('#ck-fine').textContent =
      r.level === 'unknown'
        ? 'No answer is not a good sign: do not buy what nobody can check.'
        : r.ours
          ? 'This is our own token. It gets the same questions and the same marks as any other.'
          : 'Anyone can copy the name and the logo of a famous token. Only the address counts: compare it with the one on its official site.';
    share.hidden = r.level === 'unknown';
    link.hidden = !r.explorer;
    if (r.explorer) link.href = `${r.explorer}/token/${r.address}`;
  }
  async function go(text) {
    oops('');
    if (!text) {
      oops('Paste the contract address of the token, or a link that holds it.');
      return;
    }
    const mine = (turn += 1);
    $('#ck-result').hidden = true;
    $('#ck-wait').hidden = false;
    if (form) $('#ck-go').disabled = true;
    try {
      const r = await api('POST', '/api/check', { address: text });
      if (mine === turn) {
        $('#ck-wait').hidden = true;
        draw(r);
        document.dispatchEvent(new CustomEvent('fw:check', { detail: r }));
      }
    } catch (e) {
      if (mine === turn) oops(e.message);
    } finally {
      if (mine === turn) {
        $('#ck-wait').hidden = true;
        if (form) $('#ck-go').disabled = false;
      }
    }
  }
  if (!form) {
    go($('#check').dataset.auto);
  }
  const asked = !form
    ? ''
    : new URLSearchParams(location.search).get('token') || (/^\/check\/([0-9A-Za-z]{32,66})$/.exec(location.pathname) || [])[1] || '';
  if (/^[0-9A-Za-z]{32,66}$/.test(asked)) {
    $('#ck-address').value = asked;
    go(asked);
  } // from the page of another tool, or a shared link
  if (form)
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      go($('#ck-address').value.trim());
    });
  $('#ck-share').addEventListener('click', () => {
    const name = /^[A-Za-z0-9]{1,12}$/.test(now.symbol || '') ? now.symbol : short(now.address);
    const word = now.word && now.level !== 'unknown' ? now.word : now.level;
    const mark = now.mark ? ` ${now.mark}/100.` : '';
    const say = {
      ok: `I checked ${name} on ${now.network}:${mark} No trap found right now. That is not a promise.`,
      warn: `I checked ${name} on ${now.network}:${mark} Be careful, there are warnings.`,
      danger: `I checked ${name} on ${now.network}:${mark} Dangerous signs.`,
      trap: `I checked ${name} on ${now.network}: it is a trap.`,
    }[word];
    const u = new URL('https://x.com/intent/post');
    u.searchParams.set('text', `${say} Check yours, free, no account.`);
    u.searchParams.set(
      'url',
      now.mark || now.stock ? `https://www.fortwallet.app/check/${now.address}` : 'https://www.fortwallet.app/check'
    );
    window.open(u.href, '_blank', 'noopener,noreferrer');
  });
})();
