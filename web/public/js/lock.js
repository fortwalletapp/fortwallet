'use strict';
// The page of one lock (/lock/<number>), for anyone: what is locked, until when, for whom, read on the blockchain (lib/locks.js). It says what a lock proves, and
// what it does not. The picture is drawn here, on this device.
(function () {
  const { $, api, usd, fmtUnits } = window.FW;
  const L = window.FWLock;
  const root = $('#lp-root');
  if (!root) return;
  const n = Number((/^\/lock\/(\d{1,12})\/?$/.exec(location.pathname) || [])[1]);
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
  const show = (s) => {
    for (const x of document.querySelectorAll('[data-lp]')) x.hidden = x.dataset.lp !== s;
  };
  const locale = document.documentElement.lang || undefined;
  const day = (s) => new Date(s * 1000).toLocaleDateString(locale, { dateStyle: 'medium' });
  const exact = (s) => new Date(s * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  let l = null;
  let skew = 0;
  const now = () => Math.floor(Date.now() / 1000) + skew;
  const said = (raw, digits = 4) => `${fmtUnits(BigInt(raw), l.token.decimals, digits)} ${l.token.symbol}`;
  const RISK = {
    mintable: 'Its owner can still create new tokens: the share above would become smaller.',
    pausable: 'Its owner can stop all transfers.',
    blacklist: 'Its owner can stop chosen addresses from selling.',
    balances: 'Its owner can change the balance of anyone.',
    'hidden-owner': 'It hides an owner, or can take ownership back.',
    closed: 'The code of the token is not public.',
    'tax-change': 'Its owner can raise the tax on transfers.',
    honeypot: 'It is listed as a trap: people can buy it, and cannot sell it.',
    'sim-stuck': 'It cannot be sold right now: we tried.',
    'cannot-sell': 'It cannot be transferred.',
  };
  let first = true;
  function clock() {
    const box = $('#lp-ring');
    const t = now();
    if (first || t % 60 === 0) {
      const c = el('div', 'lp-clock');
      c.append(raw1('strong'), el('span'), raw1('small'));
      box.replaceChildren(L.ring(l, t), c);
      first = false;
    }
    const c = box.lastChild;
    if (t >= l.until) {
      c.className = 'lp-clock';
      c.children[0].textContent = BigInt(l.claimed) < BigInt(l.amount) ? '0' : '✓';
      c.children[1].textContent = 'The time is over';
      c.children[2].textContent = '';
      return;
    }
    const x = L.clock(l.until - t);
    c.className = `lp-clock${x.big.length > 5 ? ' is-long' : ''}`;
    c.children[0].textContent = x.big;
    c.children[1].textContent = x.unit;
    c.children[2].textContent = x.small;
  }
  function draw() {
    const t = l.token;
    const at = now();
    const s = L.story(l, at, { day, amount: (r) => said(r) });
    $('#lp-why').textContent =
      `${{ team: 'Tokens of the team', liquidity: 'Liquidity', investors: 'Tokens of the investors', treasury: 'Treasury', marketing: 'Marketing', other: 'Locked tokens' }[l.why] || 'Locked tokens'}`;
    $('#lp-net').textContent = `· ${l.network}`;
    $('#lp-amount').textContent = said(l.amount, 2);
    const left = BigInt(l.amount) - L.released(l, at);
    const share = L.share(l.amount, t.supply);
    $('#lp-share').textContent = share ? `${share} of all the tokens that exist` : '';
    $('.lp-main').dataset.level = s.level;
    $('#lp-badge').textContent = s.badge;
    $('#lp-badge').className = `stamp ${{ ok: 'stamp-safe', info: 'stamp-neutral', end: 'stamp-neutral' }[s.level]}`;
    $('#lp-lines').replaceChildren(...s.lines.map((x) => el('p', '', x)));
    const w = $('#lp-worth');
    w.hidden = !(t.usd > 0 && left > 0n);
    if (!w.hidden) w.textContent = `At the price of this moment, about ${usd((Number(left) / 10 ** t.decimals) * t.usd)} are still locked.`;
    const bad = t.fake
      ? 'This token uses the name of a famous one, and it is not that one. Compare its address with the one on the official site.'
      : t.ad
        ? 'The name of this token sends people to a site: we do not repeat it. Never go there.'
        : '';
    $('#lp-careful').hidden = !bad;
    $('#lp-careful').textContent = bad;
    const slow = l.from !== l.until;
    $('#lp-curve-box').hidden = !slow;
    if (slow) {
      $('#lp-curve').replaceChildren(L.chart(l, at, day));
      const ul = $('#lp-next');
      ul.replaceChildren();
      let m = at;
      for (let k = 0; k < 4; k += 1) {
        const x = L.next(l, m);
        if (!x || x.flows) break;
        const li = el('li');
        li.append(el('span', '', day(x.at)), raw1('b', '', said(x.amount)));
        ul.append(li);
        m = x.at;
      }
    }
    const dl = $('#lp-facts');
    dl.replaceChildren();
    const row = (k, v, mono) => {
      const d = el('div');
      const dd = v && v.nodeType ? el('dd') : raw1('dd', mono ? 'mono small-addr' : '', v);
      if (v && v.nodeType) dd.append(v);
      d.append(el('dt', '', k), dd);
      dl.append(d);
    };
    row('The token', t.name ? `${t.symbol} · ${t.name}` : t.symbol);
    row('Its address', t.address, 1);
    if (!t.sure && !t.pool)
      row(
        'Careful',
        el(
          'span',
          '',
          'Not on any verified list: anyone can create a token with any name. Compare this address with the one on the official site.'
        )
      );
    if (t.pool) row('Liquidity of', `${t.pool.symbols.join(' / ')}`);
    row('Locked', said(l.amount));
    row('Already taken', said(l.claimed));
    row('Locked on', exact(l.made));
    if (slow) row('Nothing leaves before', exact(l.from));
    row(slow ? 'All of it has left on' : 'Locked until', exact(l.until));
    row('Who receives', l.to, 1);
    row('Can this person change?', el('span', '', l.fixed ? 'No, never' : 'Yes: they can give their place to someone else'));
    row('Locked by', l.by, 1);
    row('Locker', l.contract, 1);
    const link = (id, path) => {
      const a = $(id);
      a.hidden = !l.explorer;
      if (l.explorer) a.href = `${l.explorer}/${path}`;
    };
    link('#lp-contract', `address/${l.contract}`);
    link('#lp-tx', `tx/${l.hash}`);
    link('#lp-token', `token/${t.address}`);
    $('#lp-id').textContent = String(l.id);
    const o = l.others || { count: 0, list: [] };
    $('#lp-others').hidden = !o.count;
    $('#lp-list').replaceChildren(
      ...o.list.map((x) => {
        const li = el('li');
        const a = el('a', 'lk-row');
        a.href = `/lock/${x.n}`;
        const y = L.story(x, at, { day, amount: (r) => said(r) });
        const sub = el('small');
        sub.append(el('span', '', L.WHYS[x.why] || 'Other'), ' · ', el('span', '', `until ${day(x.until)}`));
        a.append(raw1('strong', '', said(x.amount, 2)), sub, el('span', 'stamp stamp-neutral', y.badge));
        li.append(a);
        return li;
      })
    );
    first = true;
    clock();
    show('on');
  }
  const link = `https://www.fortwallet.app/lock/${n}`;
  (async () => {
    if (!n) return show('none');
    try {
      l = await api('GET', `/api/locks/of/${n}`);
    } catch (e) {
      if (e.status === 404) return show('none');
      document.querySelector('[data-lp=wait]').replaceChildren(el('p', 'muted', e.message));
      return undefined;
    }
    skew = l.now - Math.floor(Date.now() / 1000);
    draw();
    setInterval(clock, 1000);
    try {
      const r = await api('GET', `/api/locks/risks?address=${l.token.address}`);
      const x = (r.notes || []).map(([k]) => RISK[k]).filter(Boolean);
      if (x.length) {
        $('#lp-risk').hidden = false;
        $('#lp-risks').replaceChildren(...x.map((y) => el('li', '', y)));
      }
    } catch {
      /* nobody knows this token yet */
    }
    return undefined;
  })();
  $('#lp-x').addEventListener('click', () => {
    const share = L.share(l.amount, l.token.supply);
    const u = new URL('https://x.com/intent/post');
    const end = new Date(l.until * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); // the words of a post are in English
    u.searchParams.set(
      'text',
      l.from === l.until
        ? `${said(l.amount, 0)} are locked until ${end}${share ? `, ${share} of all the tokens that exist` : ''}. Nobody can take them out before. Check it yourself:`
        : `${said(l.amount, 0)} leave little by little until ${end}${share ? `, ${share} of all the tokens that exist` : ''}. A contract holds them. Check it yourself:`
    );
    u.searchParams.set('url', link);
    window.open(u.href, '_blank', 'noopener,noreferrer');
  });
  $('#lp-copy').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    await navigator.clipboard.writeText(link).catch(() => {});
    b.textContent = 'Copied';
    setTimeout(() => {
      b.textContent = 'Copy the link';
    }, 1500);
  });
  $('#lp-image').addEventListener('click', async () => {
    try {
      const r = await window.FW.net(`/lock/${n}/card.png`);
      if (!r.ok) throw new Error('no picture');
      const a = el('a');
      a.href = URL.createObjectURL(await r.blob());
      a.download = `fort-wallet-lock-${n}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch {
      window.FW.toast('The picture could not be made. Try again in a moment.');
    }
  });
})();
