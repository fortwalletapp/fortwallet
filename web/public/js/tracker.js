'use strict';
// Wallet tracker (lib/track.js): what any wallet gained or lost on the tokens it bought in the last days, and its best buys. The same script for two pages: /app/tracker, with the
// wallets of this account and those that one follows, and /pnl, for anyone. The address travels in the body of a request; it goes in a link only when somebody shares it.
(function () {
  const FW = window.FW;
  const { $, api, usd } = FW;
  const root = $('#tr-root');
  if (!root) return;
  const IN = root.dataset.mode === 'in';
  const box = $('#tr-address');
  let days = 7;
  let now = null;
  let turn = 0;
  let follows = [];
  let mine = [];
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
    $('#tr-error').textContent = t || '';
  };
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const locale = document.documentElement.lang || undefined;
  const day = (ms) => new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  /** words, a key, a key file: a secret never leaves this page, not even towards us */
  const secret = (t) =>
    t.split(/\s+/).length >= 11 ||
    /^(0x)?([0-9a-fA-F]{64}|[0-9a-fA-F]{128})$/.test(t) ||
    /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(t) ||
    /^\[\s*\d{1,3}(\s*,\s*\d{1,3}){20,}/.test(t);
  const money = (n) => usd(Math.abs(n) < 0.005 ? 0 : Math.abs(n));
  const signed = (n) => `${n < -0.005 ? '−' : n > 0.005 ? '+' : ''}${money(n)}`;
  const pct = (v) => {
    const p = v * 100;
    const a = Math.abs(p);
    return `${p < 0 ? '−' : '+'}${a >= 10_000 ? `${Math.round(a / 100).toLocaleString('en-US')}x`.replace(/x$/, '×') : a >= 100 ? Math.round(a).toLocaleString('en-US') : a >= 10 ? a.toFixed(0) : a.toFixed(1)}${a >= 10_000 ? '' : '%'}`;
  };
  const tone = (n) => (n > 0.005 ? 'up' : n < -0.005 ? 'down' : 'flat');
  const price = (n) => (n >= 1 ? usd(n) : n > 0 ? `$${n.toFixed(Math.min(18, 3 - Math.floor(Math.log10(n)))).replace(/\.?0+$/, '')}` : '—');
  const link = (href, text, cls = '') => {
    const a = el('a', cls, text);
    a.href = href;
    if (/^https:/.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    return a;
  };
  const SLUG = {
    4663: 'robinhood',
    1: 'ethereum',
    8453: 'base',
    56: 'bsc',
    42161: 'arbitrum',
    10: 'optimism',
    137: 'polygon',
    501: 'solana',
  };

  // ---- the picture of the week: one column for each token bought, from the best to the worst ----
  function skyline(bars) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    const W = 640;
    const H = 170;
    const up = Math.max(0, ...bars.map((x) => Math.sqrt(Math.max(0, x))));
    const low = Math.max(0, ...bars.map((x) => Math.sqrt(Math.max(0, -x))));
    const all = up + low || 1;
    const zero = 8 + (H - 16) * (up / all);
    const step = Math.min(46, W / bars.length);
    const w = Math.max(2, step * 0.72);
    const x0 = (W - step * bars.length) / 2;
    s.setAttribute('viewBox', `0 0 ${W} ${H}`);
    s.setAttribute('class', 'tr-sky');
    s.setAttribute('aria-hidden', 'true');
    bars.forEach((x, i) => {
      const h = Math.max(2, (H - 16) * (Math.sqrt(Math.abs(x)) / all));
      const r = document.createElementNS(NS, 'rect');
      r.setAttribute('x', String(x0 + i * step + (step - w) / 2));
      r.setAttribute('width', String(w));
      r.setAttribute('height', String(h));
      r.setAttribute('y', String(x >= 0 ? zero - h : zero));
      r.setAttribute('rx', String(Math.min(5, w / 2)));
      r.setAttribute('class', x >= 0 ? 'is-up' : 'is-down');
      r.style.setProperty('--i', String(i));
      s.append(r);
    });
    const l = document.createElementNS(NS, 'path');
    l.setAttribute('d', `M0 ${zero}H${W}`);
    l.setAttribute('class', 'tr-zero');
    s.append(l);
    return s;
  }
  function row(x, i, most) {
    const li = el('li', `tr-row is-${tone(x.gain)}`);
    const d = el('details');
    const s = el('summary');
    s.append(
      raw1('span', 'tr-rank', String(i + 1)),
      FW.tokenMark({ chain: { id: x.chainId, key: x.key, short: x.network }, address: x.token, symbol: x.symbol, unverified: x.ad })
    );
    const who = el('span', 'tr-who');
    who.append(raw1('strong', '', x.symbol), raw1('small', '', x.network));
    const sum = el('span', 'tr-num');
    sum.append(raw1('strong', '', signed(x.gain)), raw1('small', '', pct(x.pct)));
    s.append(who, sum);
    const bar = el('span', 'tr-bar');
    const f = el('span');
    f.style.width = `${Math.max(2, Math.sqrt(Math.abs(x.gain) / (most || 1)) * 100)}%`;
    bar.append(f);
    s.append(bar);
    d.append(s);
    const dl = el('dl', 'sw-details');
    const line = (k, v, note) => {
      const g = el('div');
      const dd = raw1('dd', '', v);
      if (note) dd.append(' ', note);
      g.append(el('dt', '', k), dd);
      dl.append(g);
    };
    line('Put in', `${money(x.spent)}`);
    line(x.buys === 1 ? 'Bought on' : `Bought ${x.buys} times, since`, day(x.first));
    if (x.got > 0.005) line('Got back', money(x.got));
    if (x.held > 0.001) line('Still holds', `${Math.round(x.held * 100)}%`);
    if (x.held > 0.001) line('Worth now', x.dead ? '$0.00' : money(x.value));
    line('Price paid, on average', price(x.avg));
    if (x.price) line('Price now', price(x.price));
    d.append(dl);
    const say = (t) => d.append(el('p', 'small tr-careful', t));
    if (x.fake) say('This token uses the name of a famous one, and it is not that one.');
    if (x.ad) say('The name of this token sends people to a site: we do not repeat it. Never go there.');
    if (x.dead) say('Nobody buys this token any more, as far as we know: what is left counts for nothing.');
    else if (x.thin) say('Hardly any money is behind this token: its price is easy to manipulate, and a sale would bring less.');
    if (x.rough) say('A part was exchanged against another token: that part is an estimate.');
    const go = el('div', 'cta-row');
    if (IN && root.dataset.trade === '1' && !x.fake && !x.ad && !x.dead)
      go.append(link(`/app/buy?chain=${x.chainId}&ca=${x.token}`, 'Look at it', 'btn btn-neutral btn-sm'));
    go.append(link(`/check?token=${x.token}`, 'Is it a trap?', 'btn btn-ghost btn-sm'));
    if (SLUG[x.chainId]) go.append(link(`https://dexscreener.com/${SLUG[x.chainId]}/${x.token}`, 'Chart', 'btn btn-ghost btn-sm'));
    d.append(go);
    li.append(d);
    return li;
  }
  const known = (a) => mine.find((w) => w.list.includes(a)) || follows.find((f) => f.address === a) || null;
  function draw(r) {
    now = r;
    $('#tr-result').hidden = false;
    const name = known(r.address);
    $('#tr-name').hidden = !name;
    $('#tr-name').textContent = name ? name.name : '';
    $('#tr-who').textContent = r.address;
    const t = tone(r.gain);
    $('#tr-result').dataset.tone = r.count ? t : 'flat';
    $('#tr-sum').textContent = r.count ? signed(r.gain) : '—';
    $('#tr-pct').textContent = r.count ? pct(r.gain / (r.spent || 1)) : '';
    $('#tr-sub').textContent = r.count
      ? `on the ${money(r.spent)} it put in tokens`
      : {
          1: 'This wallet bought no token in the last 24 hours.',
          7: 'This wallet bought no token in the last 7 days.',
          30: 'This wallet bought no token in the last 30 days.',
        }[r.days];
    $('#tr-stats').hidden = !r.count;
    $('#tr-n').textContent = String(r.count);
    $('#tr-up').textContent = `${Math.round((r.up / (r.count || 1)) * 100)}%`;
    $('#tr-held').textContent = r.value >= 100 ? `$${Math.round(r.value).toLocaleString('en-US')}` : money(r.value);
    const sky = $('#tr-sky');
    sky.hidden = !(r.bars || []).length;
    sky.replaceChildren(...((r.bars || []).length ? [skyline(r.bars)] : []));
    const most = Math.max(...r.best.map((x) => Math.abs(x.gain)), ...r.worst.map((x) => Math.abs(x.gain)), 0.01);
    $('#tr-best-box').hidden = !r.best.length;
    let sort = 'gain';
    const list = () => $('#tr-best').replaceChildren(...[...r.best].sort((a, b) => b[sort] - a[sort]).map((x, i) => row(x, i, most)));
    list();
    for (const b of document.querySelectorAll('[data-sort]')) {
      b.setAttribute('aria-pressed', String(b.dataset.sort === sort));
      b.onclick = () => {
        sort = b.dataset.sort;
        for (const y of document.querySelectorAll('[data-sort]')) y.setAttribute('aria-pressed', String(y === b));
        list();
      };
    }
    $('#tr-sorts').hidden = r.best.length < 2;
    $('#tr-worst-box').hidden = !r.worst.length;
    $('#tr-worst').replaceChildren(...r.worst.map((x, i) => row(x, i, most)));
    const notes = [];
    if (r.cut) notes.push(`This wallet is very busy: only what it did since ${day(r.since)} is counted.`);
    if (r.silent.length) notes.push(`These networks did not answer, and are missing here: ${r.silent.join(', ')}.`);
    if (r.missed) notes.push('Some prices could not be read: the result may be too low.');
    if (r.others > 1)
      notes.push(
        `It also sold ${money(r.others)} of tokens that it had before, or received without paying: nobody knows what they cost, so they are not in the result.`
      );
    $('#tr-notes').replaceChildren(...notes.map((x) => el('li', '', x)));
    $('#tr-notes').hidden = !notes.length;
    $('#tr-share').hidden = $('#tr-copy').hidden = !r.count;
    follow();
  }
  // ---- the wallets that one follows ----
  function follow() {
    const b = $('#tr-follow');
    if (!b) return;
    const own = now && mine.some((w) => w.list.includes(now.address));
    const f = now && follows.find((x) => x.address === now.address);
    b.hidden = !now || own;
    b.textContent = f ? 'Stop following' : 'Follow this wallet';
    b.dataset.id = f ? f.id : '';
    $('#tr-name-form').hidden = true;
  }
  function chips() {
    const put = (id, l) => {
      const e = $(id);
      if (!e) return;
      e.parentElement.hidden = !l.length;
      e.replaceChildren(
        ...l.map((w) => {
          const b = raw1('button', 'btn btn-ghost btn-sm', w.name);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(!!now && w.list.includes(now.address)));
          b.addEventListener('click', () => {
            box.value = w.list[0];
            go(w.list[0]);
          });
          return b;
        })
      );
    };
    put('#tr-mine', mine);
    put(
      '#tr-follows',
      follows.map((f) => ({ name: f.name, list: [f.address] }))
    );
  }
  async function go(text) {
    oops('');
    if (secret(text)) {
      box.value = '';
      oops('Stop: this looks like a secret, not an address. Never paste your key or your words anywhere. Nothing was sent.');
      return;
    }
    const a = (/0x[0-9a-fA-F]{40}(?![0-9a-zA-Z])/.exec(text) || /[1-9A-HJ-NP-Za-km-z]{32,44}/.exec(text) || [''])[0];
    if (!a) {
      oops('Paste the address of a wallet. It starts with 0x, or it is a Solana address.');
      box.focus();
      return;
    }
    const n = (turn += 1);
    $('#tr-result').hidden = true;
    $('#tr-wait').hidden = false;
    $('#tr-go').disabled = true;
    try {
      const r = await api('POST', '/api/track', { address: a, days });
      if (n !== turn) return;
      $('#tr-wait').hidden = true;
      draw(r);
      chips();
      $('#tr-result').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    } catch (e) {
      if (n === turn) oops(e.message);
    } finally {
      if (n === turn) {
        $('#tr-wait').hidden = true;
        $('#tr-go').disabled = false;
      }
    }
  }
  $('#tr-form').addEventListener('submit', (e) => {
    e.preventDefault();
    go(box.value.trim());
  });
  for (const b of document.querySelectorAll('.tr-days [data-days]'))
    b.addEventListener('click', () => {
      days = Number(b.dataset.days);
      for (const x of document.querySelectorAll('.tr-days [data-days]')) x.setAttribute('aria-pressed', String(x === b));
      const a = box.value.trim() || (now && now.address);
      if (a) go(a);
    });
  // ---- sharing: here the address is in the link, and the page says so ----
  const url = () => `https://www.fortwallet.app/pnl/${now.address}${now.days === 7 ? '' : `?days=${now.days}`}`;
  const over = { 1: 'in 24 hours', 7: 'in 7 days', 30: 'in 30 days' }; // the words of a post are in English
  $('#tr-share').addEventListener('click', () => {
    const own = mine.some((w) => w.list.includes(now.address));
    const best = now.best[0];
    const u = new URL('https://x.com/intent/post');
    u.searchParams.set(
      'text',
      `${own ? 'My wallet' : `This wallet (${short(now.address)})`}: ${signed(now.gain)} ${over[now.days]}, ${pct(now.gain / (now.spent || 1))} on what it bought.${best && !best.ad && !best.fake ? ` Best buy: ${best.symbol}, ${pct(best.pct)}.` : ''} Check any wallet, no account needed:`
    );
    u.searchParams.set('url', url());
    window.open(u.href, '_blank', 'noopener,noreferrer');
  });
  $('#tr-copy').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    await navigator.clipboard.writeText(url()).catch(() => {});
    b.textContent = 'Copied';
    setTimeout(() => {
      b.textContent = 'Copy the link';
    }, 1500);
  });
  if (IN) {
    $('#tr-follow').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      if (b.dataset.id) {
        try {
          follows = (await api('POST', '/api/track/unfollow', { id: Number(b.dataset.id) })).follows;
          follow();
          chips();
        } catch (x) {
          oops(x.message);
        }
        return;
      }
      $('#tr-name-form').hidden = false;
      $('#tr-name-in').value = '';
      $('#tr-name-in').focus();
    });
    $('#tr-name-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        follows = (await api('POST', '/api/track/follow', { address: now.address, name: $('#tr-name-in').value })).follows;
        draw(now);
        chips();
      } catch (x) {
        oops(x.message);
      }
    });
  }
  (async () => {
    const first = root.dataset.address || new URLSearchParams(location.search).get('wallet') || '';
    const d = Number(root.dataset.days);
    if ([1, 30].includes(d)) {
      days = d;
      for (const x of document.querySelectorAll('.tr-days [data-days]'))
        x.setAttribute('aria-pressed', String(Number(x.dataset.days) === d));
    }
    if (IN) {
      const [c, w] = await Promise.all([api('GET', '/api/track'), api('GET', '/api/wallets')]);
      follows = c.follows || [];
      mine = w.wallets.flatMap((x) => {
        const l = [];
        const name = x.name || (x.id === 'main' ? 'Main' : `Imported wallet ${x.no}`);
        if (x.address) l.push({ name, list: [x.address.toLowerCase()] });
        if (x.solAddress && c.solana) l.push({ name: `${name} · Solana`, list: [x.solAddress] });
        return l;
      });
      chips();
    }
    root.dataset.ready = '1';
    if (first) {
      box.value = first;
      await go(first);
    }
  })().catch((e) => oops(e.message));
})();
