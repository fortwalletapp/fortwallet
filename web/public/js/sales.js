'use strict';
// Fort Sale, for anyone (lib/sales.js): the open sales (/sale), and the page of one (/sale/<number>), where somebody types an amount, reads what comes back, and copies the address. Nothing
// is signed here and no wallet is connected: people send coins from wherever their wallet is. Every name was typed by a stranger: written as text only.
(function () {
  const FW = window.FW;
  const { $, api, usd, readNum, unclear } = FW;
  const L = window.FWSale;
  const U = L.ui(FW);
  const { el, raw } = U;
  // ---------------- the list ----------------
  const grid = $('#sa-grid');
  if (grid) {
    const load = async (quiet) => {
      try {
        const r = await api('GET', '/api/sales/list');
        grid.replaceChildren(...r.list.map(U.card));
        grid.removeAttribute('aria-busy');
        $('#sa-count').textContent = r.list.length ? String(r.list.length) : '';
        $('#sa-none').hidden = r.list.length > 0;
        $('#sa-past-box').hidden = !r.past.length;
        $('#sa-past').replaceChildren(...r.past.map(U.card));
        $('#sa-error').textContent = '';
      } catch (e) {
        if (!quiet) {
          grid.removeAttribute('aria-busy');
          $('#sa-error').textContent = e.message;
        }
      }
      grid.dataset.ready = '1';
    };
    load();
    FW.every(() => load(true), 15_000);
    return;
  }

  // ---------------- one sale ----------------
  const root = $('#so-root');
  if (!root) return;
  const n = Number((/^\/sale\/(\d{1,12})\/?$/.exec(location.pathname) || [])[1]);
  const show = (x) => {
    for (const e of document.querySelectorAll('[data-so]')) e.hidden = e.dataset.so !== x;
  };
  const big = BigInt;
  const LINK = `https://www.fortwallet.app/sale/${n}`;
  let s = null;
  let skew = 0;
  let typed = false;
  let whole = true;
  /* the code to scan says the network too */ const now = () => Math.floor(Date.now() / 1000) + skew;
  const flash = async (b, text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      b.textContent = 'Copied';
    } catch {
      b.textContent = 'Copy it by hand';
    }
    setTimeout(() => {
      b.textContent = label;
    }, 1600);
  };
  const wei = () => {
    const t = $('#so-send').value.trim();
    if (!t) return 0n;
    const v = readNum(t);
    if (v === null) return null;
    try {
      return FW.parseUnits(v, 18);
    } catch {
      return null;
    }
  };
  const NOTE = {
    mintable: 'Its owner can still create new tokens.',
    pausable: 'Its owner can stop all transfers.',
    blacklist: 'Its owner can stop chosen addresses from selling.',
    balances: 'Its owner can change the balance of anyone.',
    'hidden-owner': 'It hides an owner, or can take ownership back.',
    closed: 'The code of the token is not public.',
    'tax-change': 'Its owner can raise the tax on transfers.',
    'buy-tax': 'A part of each purchase is taken on the market.',
    'sell-tax': 'A part of each sale is taken on the market.',
    honeypot: 'It is listed as a trap: people can buy it, and cannot sell it.',
    'sim-stuck': 'It cannot be sold right now: we tried.',
    'cannot-sell': 'It cannot be transferred.',
  };
  const worth = FW.amounts('#so-send', {
    worth: () => {
      const v = wei();
      return v && s && s.coin.usd > 0 ? `≈ ${usd(L.dec(v, 18) * s.coin.usd)}` : '';
    },
  });

  /** what comes back for this amount, and what one scans */
  function sum() {
    const v = wei();
    const get = $('#so-get');
    const more = $('#so-get-more');
    more.replaceChildren();
    get.textContent = '—';
    let good = 0n;
    if (v === null)
      more.textContent = unclear($('#so-send').value)
        ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
        : 'Enter an amount.';
    else if (v > 0n) {
      const q = L.quote(s, v, s.left, 0n);
      if (q.amount === 0n) more.textContent = 'This is too little for even the smallest part of the token.';
      else {
        get.textContent = U.tokens(q.amount, s);
        good = v;
        if (q.cost < v)
          more.append(
            el('span', '', 'Only this part is kept:'),
            ' ',
            raw('strong', '', U.coins(q.cost, s)),
            '. ',
            el('span', '', 'The rest comes back to you.')
          );
        else if (big(s.most) > 0n)
          more.append(el('span', '', 'One wallet can buy at most'), ' ', raw('span', '', U.tokens(s.most, s)), '.');
      }
    }
    for (const b of $('#so-amounts').children) b.setAttribute('aria-pressed', String(v !== null && b.dataset.v === String(v)));
    const uri = `ethereum:${s.address}@${s.chainId}${good > 0n ? `?value=${good}` : ''}`;
    $('#so-app').href = uri;
    const text = whole ? uri : s.address;
    const box = $('#so-qr');
    if (box.dataset.t !== text) {
      box.dataset.t = text;
      box.replaceChildren(window.FWPay.qr(text));
    }
  }
  function draw() {
    const t = s.token;
    const open = s.stage === 'open' || s.stage === 'soon';
    document.title = `${L.short(s.gives, t.decimals)} ${t.symbol} · Fort Sale`;
    const img = $('#so-pic');
    const src = FW.tokenUrl(s.chainId, t.address, t.symbol);
    if (img.getAttribute('src') !== src) img.src = src;
    $('#so-title').textContent = `${U.tokens(s.gives, s)} = ${U.coins(s.asks, s)}`;
    U.stamp($('#so-stage'), s);
    const w = $('#so-when');
    w.replaceChildren();
    if (s.stage === 'soon') w.append(el('span', '', `It opens on ${U.when(s.from)}`));
    else if (s.stage === 'open' && s.until) w.append(el('span', '', `Until ${U.when(s.until)}`));
    else if (s.stage === 'open') w.append(el('span', '', 'Until everything is sold'));
    $('#so-buy').hidden = !open;
    $('#so-shut').hidden = open;
    if (!open) {
      $('#so-shut-t').textContent = { out: 'Everything is sold', over: 'This sale is over', closed: 'The seller closed this sale' }[
        s.stage
      ];
      $('#so-shut-p').textContent =
        'Do not send anything to its address any more. A payment would be refused, and only the network fee would be lost.';
    }
    if (open) {
      FW.amountUnit($('#so-coin'), s.coin.symbol, s.chainId, 'native');
      $('#so-net').textContent = s.network;
      $('#so-coin2').textContent = s.coin.symbol;
      $('#so-addr').textContent = s.address;
      $('#so-app').hidden = !matchMedia('(pointer: coarse)').matches;
      $('#so-fort').href = root.dataset.in ? `/app/sale?n=${n}` : `/signup?next=sale-${n}`;
      const chips = L.table(s, s.left);
      const key = chips.map((c) => c.pay).join();
      const box = $('#so-amounts');
      if (box.dataset.k !== key) {
        box.dataset.k = key;
        box.replaceChildren(
          ...chips.map((c) => {
            const b = raw('button', 'btn btn-ghost btn-sm', U.coins(c.pay, s));
            b.type = 'button';
            b.dataset.v = String(c.pay);
            b.addEventListener('click', () => {
              typed = true;
              $('#so-send').value = window.FWPay.dec(c.pay, 18);
              sum();
            });
            if (c.most) {
              const m = el('small', '', 'the most');
              m.translate = true;
              b.append(' ', m);
            }
            return b;
          })
        );
      }
      if (!typed) {
        const top = chips.length ? chips[chips.length - 1].pay : 0n;
        $('#so-send').value = window.FWPay.dec(top > 0n && top < big(s.asks) ? top : big(s.asks), 18);
      }
      /* never more, at first sight, than one wallet can buy */ sum();
      worth();
    }
    const g = L.gone(s);
    $('#so-bar').firstChild.style.width = `${g > 0 ? Math.max(1, Math.round(g * 100)) : 0}%`;
    $('#so-bar').setAttribute('aria-label', `${Math.round(g * 100)}%`);
    const c = $('#so-count');
    c.replaceChildren();
    U.row(c, 'Left', U.tokens(s.left, s));
    U.row(c, 'Already sold', `${U.tokens(s.sold, s)} (${Math.round(g * 100)}%)`);
    U.row(c, 'Wallets that bought', String(s.buyers));
    U.row(c, 'Paid to the seller', U.coins(s.raised, s));
    U.row(c, 'Most for one wallet', big(s.most) > 0n ? U.tokens(s.most, s) : U.dd('', el('span', '', 'No maximum')));
    if (big(s.need) > 0n) U.row(c, 'Only for wallets that hold', U.tokens(s.need, s));
    const p = $('#so-price');
    p.replaceChildren();
    const u = L.usdEach(s, t.decimals, s.coin.usd);
    const cap = L.capOf(s, t.decimals, t.supply, s.coin.usd);
    const small = (x) =>
      x >= 0.01
        ? usd(x)
        : `$${Number(x.toPrecision(3)).toLocaleString('en-US', { maximumSignificantDigits: 3, maximumFractionDigits: 18 })}`;
    if (u) U.row(p, 'One token', small(u));
    if (cap > 0) U.row(p, 'Market cap at this price', usd(cap));
    if (t.usd > 0) U.row(p, 'One token on the market', small(t.usd));
    const [way, text] = U.against(s);
    const vs = $('#so-vs');
    vs.textContent = text;
    vs.className = `small so-vs-${way}`;
    const f = $('#so-facts');
    f.replaceChildren();
    U.row(f, 'Name', t.name ? `${t.symbol} · ${t.name}` : t.symbol);
    U.row(f, 'Address', t.address, 'mono small-addr');
    if (t.sure || t.ours) U.row(f, 'Known', U.dd('', el('span', 'stamp stamp-safe', t.ours ? 'Our token' : 'Verified')));
    else
      U.row(
        f,
        'Careful',
        U.dd('', el('span', '', 'On no verified list. Anyone can create a token with any name: compare its address with the official one.'))
      );
    $('#so-check').href = `/check/${t.address}`;
    const ch = $('#so-chart');
    ch.hidden = !s.net;
    ch.href = `${root.dataset.in ? '/app' : ''}/market/${s.net}/${t.address.toLowerCase()}`;
    const b = $('#so-buys');
    $('#so-buys-box').hidden = !s.buys.length;
    b.replaceChildren(
      ...s.buys.map((x) => {
        const li = el('li');
        const a = s.explorer ? el('a', 'mono') : el('span', 'mono');
        a.translate = false;
        a.textContent = `${x.who.slice(0, 6)}…${x.who.slice(-4)}`;
        if (s.explorer) {
          a.href = `${s.explorer}/tx/${x.hash}`;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
        li.append(
          a,
          raw('strong', '', U.tokens(x.amount, s)),
          raw('span', 'muted', U.coins(x.paid, s)),
          raw(
            'time',
            'muted small',
            new Date(x.at).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'short', timeStyle: 'short' })
          )
        );
        return li;
      })
    );
    const d = $('#so-proof');
    d.replaceChildren();
    U.row(d, 'Address of the sale', s.address, 'mono small-addr');
    U.row(d, 'Network', `${s.network} (${s.chainId})`);
    U.row(d, 'Opened by', s.owner, 'mono small-addr');
    if (s.person) U.row(d, 'Member', s.person.name);
    if (s.payee !== s.owner) U.row(d, 'The coins go to', s.payee, 'mono small-addr');
    U.row(d, 'Put for sale on', U.when(Math.floor(s.made / 1000)));
    U.row(d, 'Tokens on that day', U.tokens(s.amount, s));
    U.row(d, 'Made by', s.shop, 'mono small-addr');
    const link = (id, path) => {
      const a = $(id);
      a.hidden = !s.explorer;
      if (s.explorer) a.href = `${s.explorer}/${path}`;
    };
    link('#so-contract', `address/${s.address}`);
    link('#so-tx', `tx/${s.hash}`);
    show('on');
    root.dataset.ready = '1';
  }
  async function load(quiet) {
    try {
      s = await api('GET', `/api/sales/of/${n}`);
      skew = s.now - Math.floor(Date.now() / 1000);
      s.stage = L.stage(s, now());
      draw();
      return true;
    } catch (e) {
      if (e.status === 404) {
        show('none');
        if (e.message && e.message !== 'There is no sale with this number.')
          document.querySelector('[data-so=none] h1').textContent = e.message;
      } else if (!quiet) document.querySelector('[data-so=wait]').replaceChildren(el('p', 'muted', e.message));
      return false;
    }
  }
  $('#so-send').addEventListener('input', () => {
    typed = true;
    if (s) sum();
  });
  $('#so-copy').addEventListener('click', (e) => flash(e.currentTarget, s.address, 'Copy the address'));
  $('#so-link').addEventListener('click', (e) => flash(e.currentTarget, LINK, 'Copy the link'));
  $('#so-plain').addEventListener('click', (e) => {
    whole = !whole;
    e.currentTarget.textContent = whole ? 'My wallet does not read this code' : 'Show the code that also names the network';
    if (s) sum();
  });
  $('#so-x').addEventListener('click', () => {
    const u = new URL('https://x.com/intent/post');
    const t = s.token;
    /* the words of a post are in English */ u.searchParams.set(
      'text',
      `Send ${s.coin.symbol} to an address on ${s.network}, receive ${t.symbol} back in the same transaction. ${U.coins(s.asks, s)} = ${U.tokens(s.gives, s)}.${big(s.most) > 0n ? ` At most ${U.tokens(s.most, s)} for one wallet.` : ''} Nothing to connect. Send from your own wallet, never from an exchange:`
    );
    u.searchParams.set('url', LINK);
    window.open(u.href, '_blank', 'noopener,noreferrer');
  });
  const why = $('#so-why');
  for (const [k, v] of Object.entries(L.REASONS)) {
    const l = el('label', 'check');
    const i = el('input');
    i.type = 'radio';
    i.name = 'so-reason';
    i.value = k;
    l.append(i, ' ', el('span', '', v));
    why.append(l);
  }
  $('#so-report').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = document.querySelector('input[name=so-reason]:checked');
    const o = $('#so-reported');
    if (!r) {
      o.textContent = 'Choose a reason first.';
      return;
    }
    try {
      await api('POST', '/api/sales/report', { n, reason: r.value });
      o.textContent = 'Thank you. We will look at it.';
    } catch (x) {
      o.textContent = x.message;
    }
  });
  (async () => {
    if (!n) {
      show('none');
      return;
    }
    if (!(await load())) return;
    FW.every(() => load(true), 8000);
    try {
      const r = await api('GET', `/api/sales/of/${n}/risks`);
      const l = (r.notes || []).map(([k]) => NOTE[k]).filter(Boolean);
      $('#so-notes').replaceChildren(
        ...l.map((x) => {
          const li = el('li', 'ck-warn');
          const i = el('span', 'ck-icon', '!');
          i.setAttribute('aria-hidden', 'true');
          const d = el('div');
          d.append(el('span', '', x));
          li.append(i, d);
          return li;
        })
      );
    } catch {
      /* nobody knows this token yet */
    }
  })();
})();
