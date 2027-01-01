'use strict';
// A member launches a token, and takes what their tokens earn (/app/launch, lib/launch.js, evm/src/FortLaunch.sol, js/launchlib.js; or one that opens at one price: evm/src/FortFair.sol, js/fairlib.js). The address is searched on this device, the transaction
// is made here from what is on the screen, and signed here. The server keeps the picture and the words, and believes only what the network says.
(function () {
  const FW = window.FW;
  const { $, api, usd, fmtUnits, readNum, unclear } = FW;
  const { ethers } = window;
  const L = window.FWLaunch;
  const { low, same } = L;
  if (!$('#ln-root')) return;
  const I = new ethers.Interface(L.ABI);
  const F = window.FWFair;
  const IF = new ethers.Interface(F.ABI);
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
  const nap = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  const oops = (k, t) => {
    $(`#ln-e-${k}`).textContent = t || '';
  };
  const go = (e) =>
    e.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  const locale = document.documentElement.lang || undefined;
  const day = (s) => new Date(s * 1000).toLocaleDateString(locale, { dateStyle: 'medium' });
  const moment = (s) =>
    new Date(s * 1000).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const btn = (text, cls, run) => {
    const b = el('button', `btn btn-sm ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
  const row = (dl, k, v, cls = '') => {
    const d = el('div');
    d.append(el('dt', '', k), v && v.nodeType ? v : raw('dd', cls, v));
    dl.append(d);
  };
  const dd = (cls, ...x) => {
    const e = el('dd', cls);
    e.append(...x);
    return e;
  };
  const ICONS = { ok: '✓', info: 'i', warn: '!' };
  const check = (level, title, detail) => {
    const li = el('li', `ck-${level}`);
    const i = el('span', 'ck-icon', ICONS[level]);
    i.setAttribute('aria-hidden', 'true');
    const b = el('div');
    b.append(el('strong', '', title));
    if (detail) b.append(el('p', 'small', detail));
    li.append(i, b);
    return li;
  };
  /** the hour of the site, not the one of this device: a clock that is five minutes late would choose dates that the contract refuses */ let skew = 0;
  const clock = () => Date.now() + skew;
  let conf = null;
  let me = null;
  const refs = new Map();
  let pic = null;
  let terms = null;
  let plan = null;
  let busy = false;
  const net = () => conf.networks.find((n) => n.chainId === Number($('#ln-net').value)) || conf.networks[0];
  const coin = () => net().symbol;
  const show = (what) => {
    for (const id of ['form', 'review', 'work', 'done']) $(`#ln-${id}`).hidden = id !== what;
    $('.ln-side').hidden = what === 'done';
  };
  const reason = (e) => {
    const dig = (x, n = 0) => {
      if (!x || n > 5) return null;
      if (typeof x === 'string') {
        const m = /0x[0-9a-f]{8,}/i.exec(x);
        return m && m[0].length % 2 === 0 ? m[0] : null;
      }
      if (typeof x !== 'object') return null;
      for (const k of ['data', 'error', 'info', 'cause']) {
        const d = dig(x[k], n + 1);
        if (d) return d;
      }
      return null;
    };
    const d = dig(e);
    try {
      const n = d && ((I.parseError(d) || {}).name || (IF.parseError(d) || {}).name);
      return n ? L.WRONG[n] || F.WRONG[n] || null : null;
    } catch {
      return null;
    }
  };
  const wrong = (x) =>
    reason(x) ||
    (/insufficient|funds/i.test(x.message) && !x.status
      ? 'There is not enough money in this wallet for this and its network fee.'
      : x.shortMessage || x.message);
  const pc = (n) => `${Number(Number(n).toFixed(2))}%`;
  const press = (box, on) => {
    for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(on(b)));
  };

  // ---------------- the picture: a square of 256 pixels, made on this device ----------------
  const SIDE = 256;
  async function open(file) {
    let src = null;
    try {
      src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* a format it only knows as a picture */
    }
    if (!src)
      src = await new Promise((ok, no) => {
        if (file.size > 40e6) {
          no(new Error('big'));
          return;
        }
        const r = new FileReader();
        r.onerror = no;
        r.onload = () => {
          const i = new Image();
          i.onload = () => ok(i);
          i.onerror = no;
          i.src = r.result;
        };
        r.readAsDataURL(file);
      });
    const w = src.naturalWidth || src.width;
    const h = src.naturalHeight || src.height;
    if (!(w >= 64 && h >= 64)) throw new Error('small');
    return { src, w, h };
  }
  function square({ src, w, h }) {
    const s = Math.min(w, h);
    let c = document.createElement('canvas');
    let size = Math.min(s, 2048);
    c.width = c.height = size;
    let x = c.getContext('2d');
    const fill = () => {
      x.fillStyle = '#14181D';
      x.fillRect(0, 0, c.width, c.height);
      x.imageSmoothingQuality = 'high';
    };
    fill();
    x.drawImage(src, (w - s) / 2, (h - s) / 2, s, s, 0, 0, size, size); // by halves: made much smaller at once, a picture looks rough
    while (size > SIDE) {
      const n = Math.max(SIDE, Math.ceil(size / 2));
      const o = document.createElement('canvas');
      o.width = o.height = n;
      const y = o.getContext('2d');
      y.imageSmoothingQuality = 'high';
      y.drawImage(c, 0, 0, n, n);
      c = o;
      size = n;
    }
    if (size < SIDE) {
      const o = document.createElement('canvas');
      o.width = o.height = SIDE;
      x = o.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(c, 0, 0, SIDE, SIDE);
      c = o;
    }
    for (const q of [0.92, 0.85, 0.75, 0.6, 0.45]) {
      const u = c.toDataURL('image/jpeg', q);
      if (u.split(',')[1].length < 60_000) return u;
    }
    return c.toDataURL('image/jpeg', 0.3);
  }
  const image = (url, n) => {
    const i = el('img');
    i.alt = '';
    i.width = n;
    i.height = n;
    i.src = url;
    return i;
  };
  const wear = (u) => {
    pic = u;
    oops('photo');
    $('#ln-pic-in').replaceChildren(image(pic, 96));
    $('#pv-pic').replaceChildren(image(pic, 72));
    draw();
  };
  const take_ = async (f) => {
    try {
      wear(square(await open(f)));
    } catch (x) {
      oops(
        'photo',
        x.message === 'small'
          ? 'This picture is too small. Choose one of at least 64 pixels.'
          : 'This picture could not be read here. Choose a JPEG or PNG file.'
      );
    }
  };
  for (const id of ['#ln-pick', '#ln-pick2'])
    $(id).addEventListener('click', () => {
      oops('photo');
      $('#ln-file').click();
    });
  $('#ln-file').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) take_(f);
  });
  {
    const box = $('#ln-pick');
    for (const t of ['dragover', 'dragenter'])
      $('#ls-face').addEventListener(t, (e) => {
        if (![...e.dataTransfer.types].includes('Files')) return;
        e.preventDefault();
        box.classList.add('is-over');
      });
    for (const t of ['dragleave', 'drop']) $('#ls-face').addEventListener(t, () => box.classList.remove('is-over'));
    $('#ls-face').addEventListener('drop', (e) => {
      const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
      if (!f) return;
      e.preventDefault();
      take_(f);
    });
    document.addEventListener('paste', (e) => {
      const f = [...(e.clipboardData || { files: [] }).files].find((x) => x.type.startsWith('image/'));
      if (f && !$('#ln-form').hidden) {
        e.preventDefault();
        take_(f);
      }
    });
  }

  // ---------------- or drawn here ----------------
  const M = window.FWMascot;
  let spec = null;
  const dlg = $('#ln-mascot');
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-shut]')) dlg.close();
  });
  function paint() {
    M.draw($('#ms-c').getContext('2d'), 512, spec);
    for (const c of $('#ms-r').querySelectorAll('canvas')) {
      const { k, v } = c.dataset;
      const g = c.getContext('2d');
      M.draw(g, c.width, { ...spec, [k]: Number(v) });
      c.parentElement.setAttribute('aria-pressed', String(spec[k] === Number(v)));
    }
  }
  function mascot() {
    if (!spec) {
      spec = M.random();
      $('#ms-r').replaceChildren(
        ...M.ROWS.map((r) => {
          const f = el('fieldset');
          f.append(el('legend', '', r.name));
          const b = el('div', 'ms-row');
          for (let v = 0; v < r.n; v += 1) {
            const x = el('button');
            x.type = 'button';
            x.setAttribute('aria-label', `${r.name} ${v + 1}`);
            const c = el('canvas');
            c.width = c.height = 112;
            c.dataset.k = r.key;
            c.dataset.v = v;
            x.append(c);
            x.addEventListener('click', () => {
              spec[r.key] = v;
              paint();
            });
            b.append(x);
          }
          f.append(b);
          return f;
        })
      );
    }
    dlg.showModal();
    paint();
  }
  $('#ln-draw').addEventListener('click', mascot);
  $('#ms-dice').addEventListener('click', () => {
    spec = M.random();
    paint();
  });
  $('#ms-ok').addEventListener('click', () => {
    const c = $('#ms-c');
    wear(square({ src: c, w: 512, h: 512 }));
    dlg.close();
  });

  // ---------------- what one chooses ----------------
  const NONE = () => ({
    way: 'now',
    tag: '',
    size: L.SIZE,
    opens: 'now',
    at: '',
    calm: 'none',
    months: 0,
    pace: 'once',
    asides: [],
    back: 0,
    people: [],
    begin: 'now',
    from: '',
    long: 86_400,
    least: 26,
  });
  const one = () => S.way === 'one';
  let S = NONE();
  let preset = 'plain';
  const later = (m, from = clock()) => {
    const d = new Date(from);
    const at = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + m);
    d.setDate(Math.min(at, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return Math.floor(d.getTime() / 1000);
  };
  const typed = () => ({
    name: $('#ln-name').value,
    symbol: $('#ln-symbol').value,
    words: $('#ln-words').value,
    ...Object.fromEntries(L.LINKS.map((k) => [k, $(`#ln-${k}`).value])),
  });
  const wei = () => {
    const t = $('#ln-spend').value.trim();
    if (!t) return 0n;
    const n = readNum(t);
    if (n === null) return null;
    try {
      return ethers.parseUnits(String(n), 18);
    } catch {
      return null;
    }
  };
  const money = (w) => (terms && terms.coin > 0 ? (Number(w) / 1e18) * terms.coin : null);
  const coins = (w, d = 6) => `${fmtUnits(BigInt(w), 18, d)} ${coin()}`;
  const parts = (t) => {
    const n = readNum(
      String(t || '')
        .replace('%', '')
        .trim()
    );
    return n > 0 ? Math.round(n * 100) : 0;
  };
  /** the choices as the contract wants them, counted from this moment */
  function choices() {
    const now = Math.floor(clock() / 1000);
    const o = L.plain();
    const HOURS = { '1h': 3600, '6h': 6 * 3600, day: 86_400 };
    if (one()) {
      const from = S.begin === 'now' ? 0 : S.begin === 'own' ? Math.floor(new Date(S.from).getTime() / 1000) || 1 : now + HOURS[S.begin];
      o.fair = { from, until: (from || now) + S.long, least: S.least };
    }
    const zero = o.fair ? o.fair.until : now;
    /* what is locked is counted from its opening */ o.size = S.size;
    if (one()) {
      /* no size, no first minutes: one price for all */
    } else {
      if (S.opens === '1h') o.opens = now + 3600;
      if (S.opens === '6h') o.opens = now + 6 * 3600;
      if (S.opens === 'day') o.opens = now + 86_400;
      if (S.opens === 'own') o.opens = Math.floor(new Date(S.at).getTime() / 1000) || 1;
      if (S.calm === 'own') {
        o.calm = Math.round((readNum($('#ln-calm-m').value) || 0) * 60) || 1;
        o.most = parts($('#ln-calm-p').value);
      } else if (S.calm !== 'none') [o.calm, o.most] = S.calm.split(':').map(Number);
    }
    o.back = S.back * 100;
    if (S.months && wei() > 0n) {
      const until = later(S.months, zero * 1000);
      o.keep = { from: S.pace === 'month' ? zero : until, until, parts: S.pace === 'month' ? S.months : 0 };
    }
    o.asides = S.asides.map((a) => {
      const from = Math.max(later(a.wait, zero * 1000), zero + L.WAIT + 7200);
      return { to: a.to.trim(), part: parts(a.pct), from, until: a.over ? later(a.over, from * 1000) : from, parts: a.over };
    });
    if (S.people.length) {
      const given = S.people.reduce((n, p) => n + parts(p.pct), 0);
      const mine = L.WHOLE - o.back - given;
      o.people = [
        ...(mine > 0 && me ? [{ to: me.address, part: mine, me: true }] : []),
        ...S.people.map((p) => ({ to: p.to.trim(), part: parts(p.pct) })),
      ];
      if (mine < 0) o.over = true;
    }
    return o;
  }
  const where = () => ({
    size: S.size,
    aside: Math.min(
      L.MOST_ASIDE,
      S.asides.reduce((n, a) => n + parts(a.pct), 0)
    ),
  });
  const cap = (c) => (terms && terms.coin > 0 ? `≈ ${L.big(c * terms.coin)}` : `${c.toFixed(2)} ${coin()}`);
  /** what buyers will read, in the order of L.seen */
  const facts = (o, got, until) =>
    L.seen(o, { first: got > 0n ? 1 : 0, until }).map((x) => ({
      ...x,
      say: L.say(x.key, {
        first: Number((got * 1_000_000n) / L.SUPPLY) / 1e4,
        until: until ? day(until) : '',
        aside: L.asideOf(o) / 100,
        days: (Math.floor(Math.min(...o.asides.map((a) => a.from), 1e12) - clock() / 1000) / 86_400) | 0,
        calm: o.calm,
        most: o.most,
        back: o.back,
        opens: o.opens ? moment(o.opens) : '',
      }),
    }));
  const seen = (list) =>
    list.map((x) => {
      const li = el('li', `is-${x.level}`);
      const i = el('span', 'ck-icon', ICONS[x.level]);
      i.setAttribute('aria-hidden', 'true');
      const d = el('div');
      d.append(el('strong', '', x.say[0]), el('small', '', x.say[1]));
      li.append(i, d);
      return li;
    });

  function draw() {
    if (!conf) return;
    const w = typed();
    const name = L.tidy(w.name);
    const symbol = L.tidy(w.symbol).replace(/^\$/, '').toUpperCase();
    const o = choices();
    const at = where();
    $('#pv-name').textContent = name || 'Moon Cat';
    $('#pv-symbol').textContent = symbol || 'MOON';
    $('#pv-words').textContent = L.tidy(w.words);
    $('#pv-tag').textContent = S.tag ? `· ${L.KINDS[S.tag]}` : '';
    const leastCap = F.capOf(F.level(S.least), L.asideOf(o));
    $('#pv-cap').textContent = cap(one() ? leastCap : L.startCap(S.size));
    $('#pv-when').textContent = one() ? 'at least, when it opens' : 'at the first second';
    ways();
    const v = wei();
    const most = one() ? 10n ** 27n : L.mostFirst(at);
    oops(
      'spend',
      v === null
        ? unclear($('#ln-spend').value)
          ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
          : 'Enter an amount.'
        : v > most
          ? `At most ${fmtUnits(most, 18, 4)} ${coin()}: a tenth of all the tokens.`
          : ''
    );
    const got = one() ? v || 0n : v && v > 0n && v <= most ? L.firstBuy(v, at) : 0n;
    const say = $('#ln-gets');
    say.replaceChildren();
    if (one()) {
      if (got > 0n) say.append(el('span', '', 'You buy at the price of all the others. How many tokens it makes is known at the opening.'));
    } else if (got > 0n) {
      const m = money(v);
      say.append(
        el('span', '', 'You receive about'),
        ' ',
        raw('strong', '', `${L.big(Number(got) / 1e18, '')} ${symbol || 'MOON'}`),
        ' ',
        raw('span', 'muted', `(${L.part(got)}${m ? `, ${usd(m)}` : ''})`)
      );
    }
    $('#ln-keep').hidden = !(got > 0n);
    $('#ln-pacebox').hidden = S.months < 2;
    press($('#ln-begin'), (b) => b.dataset.v === S.begin);
    press($('#ln-long'), (b) => Number(b.dataset.v) === S.long);
    press($('#ln-least'), (b) => Number(b.dataset.v) === S.least);
    $('#ln-frombox').hidden = S.begin !== 'own';
    press($('#ln-amounts'), (b) =>
      b.dataset.w
        ? v !== null && v === ethers.parseUnits(b.dataset.w, 18)
        : b.dataset.v === '0'
          ? v === 0n
          : v !== null && v > 0n && v === tenth(Number(b.dataset.v), at)
    );
    press($('#ln-tag'), (b) => b.dataset.v === S.tag);
    press($('#ln-size'), (b) => Number(b.dataset.v) === S.size);
    press($('#ln-opens'), (b) => b.dataset.v === S.opens);
    press($('#ln-calm'), (b) => b.dataset.v === S.calm);
    press($('#ln-until'), (b) => Number(b.dataset.m) === S.months);
    press($('#ln-pace'), (b) => b.dataset.v === S.pace);
    press($('#ln-presets'), (b) => b.dataset.p === (one() ? 'one' : preset));
    $('#ln-atbox').hidden = S.opens !== 'own';
    $('#ln-calmbox').hidden = S.calm !== 'own';
    $('#ln-back').value = String(S.back);
    $('#ln-back').style.setProperty('--p', `${S.back}%`);
    $('#ln-back-v').textContent = `${S.back}%`;
    $('#ln-opens-say').hidden = S.opens === 'now';
    const said = (k, ...x) => {
      const box = $(`#ls-say-${k}`);
      const t = x.map((y) => y.textContent).join(' · ');
      if (box.dataset.t === t) return;
      /* what is under a finger is not replaced for nothing: the press would be lost */ box.dataset.t = t;
      box.replaceChildren(...x.flatMap((y, i) => (i ? [' · ', y] : [y])));
    };
    const s = (t) => el('span', '', t);
    const until = o.keep ? o.keep.until : 0;
    if (name || symbol) said('face', raw('span', '', [name, symbol].filter(Boolean).join(' · ')), ...(pic ? [] : [s('no picture yet')]));
    else said('face', s('A picture, a name, a symbol'));
    if (one())
      said(
        'start',
        s('one price for everybody'),
        s(S.begin === 'own' && !S.from ? 'choose the moment' : `opens ${moment(o.fair.until)}`),
        raw('span', '', `≥ ${cap(leastCap).replace('≈ ', '')}`)
      );
    else
      said(
        'start',
        raw('span', '', cap(L.startCap(S.size))),
        s(o.opens ? (S.opens === 'own' && !S.at ? 'choose the moment' : `opens ${moment(o.opens)}`) : 'opens right away'),
        s(o.calm ? `${pc(o.most / 100)} for one wallet, for ${L.span(o.calm)}` : 'no rule')
      );
    if (got > 0n)
      said(
        'first',
        raw('span', '', one() ? coins(v, 4) : `${L.part(got)} · ${coins(v, 4)}`),
        s(!until ? 'not locked' : S.pace === 'month' ? `a part each month until ${day(until)}` : `locked until ${day(until)}`)
      );
    else said('first', s('Nothing: you begin like everybody else'));
    const a = L.asideOf(o);
    if (S.asides.length)
      said('aside', raw('span', '', pc(a / 100)), s(S.asides.length === 1 ? 'one line, locked' : `${S.asides.length} lines, locked`));
    else said('aside', s(one() ? 'Nothing' : 'Nothing: all the tokens are for sale'));
    const mine = o.people.length ? o.people.filter((p) => p.me).reduce((n, p) => n + p.part, 0) : L.WHOLE - o.back;
    if (S.back || S.people.length)
      said(
        'earn',
        s(`${pc(mine / 100)} for you`),
        ...(S.back ? [s(`${S.back}% buys it back`)] : []),
        ...(S.people.length ? [s(S.people.length === 1 ? 'one person with you' : `${S.people.length} people with you`)] : [])
      );
    else said('earn', s('All of the creator’s part is for you'));
    const list = facts(o, got, until);
    $('#pv-seen').replaceChildren(...seen(list));
    const good = list.filter((x) => x.level === 'ok').length;
    const m = $('#pv-mark');
    m.textContent = `${good} / ${list.length}`;
    m.className = good === list.length ? 'is-up' : list.some((x) => x.level === 'warn') ? 'is-warn' : '';
    $('#ln-mini').replaceChildren(
      ...(pic ? [image(pic, 40)] : []),
      raw('b', '', symbol || 'MOON'),
      raw('small', m.className, m.textContent)
    );
    pay(o, mine);
    whatIf();
  }
  const tenth = (n, at) => {
    const cut = 10n ** 14n;
    if (n >= 10) return (L.mostFirst(at) / cut) * cut;
    const want_ = (L.SUPPLY * BigInt(Math.round(n * 100))) / 10_000n;
    let a = 0n;
    let b = L.mostFirst(at);
    while (b - a > 10n ** 12n) {
      const m = (a + b) / 2n;
      if (L.firstBuy(m, at) < want_) a = m;
      else b = m;
    }
    return ((b + cut - 1n) / cut) * cut;
  };
  const worth = FW.amounts('#ln-spend', {
    worth: () => {
      const v = wei();
      const m = v ? money(v) : null;
      return m ? `≈ ${usd(m)}` : '';
    },
  });
  /** the two ways of opening: what the form asks is not the same */ let shown = '';
  function ways() {
    const k = `${one()}|${coin()}`;
    if (k === shown) return;
    shown = k;
    $('#ln-way-now').hidden = one();
    $('#ln-way-one').hidden = !one();
    $('#ln-first-now').hidden = one();
    $('#ln-first-one').hidden = !one();
    $('#ln-first-t').textContent = one() ? 'What you put in' : 'Your first purchase';
    $('#if-t').textContent = one() ? 'If people put in' : 'If people buy for';
    $('#if-say').textContent = one()
      ? 'Everything that buys goes in its market, with as many tokens: that is why it is worth twice as much.'
      : 'This is the sum of its market when nobody sells. A sale brings the price down the same way.';
    $('#ln-amounts').replaceChildren(
      ...(one() ? ['', '0.05', '0.2', '0.5', '1'] : ['0', '1', '3', '5', '10']).map((x) => {
        const b = el('button', '', one() ? x || 'Nothing' : { 0: 'Nothing', 10: 'The most' }[x] || `${x}%`);
        b.type = 'button';
        if (/^\d/.test(b.textContent)) b.translate = false;
        if (one() && x) b.dataset.w = x;
        else b.dataset.v = x || '0';
        return b;
      })
    );
  }
  $('#ln-amounts').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $('#ln-spend').value = b.dataset.w ? b.dataset.w : b.dataset.v === '0' ? '' : fmtUnits(tenth(Number(b.dataset.v), where()), 18, 4);
    own();
    worth();
  });
  /** where one hundredth goes: for the creators, to buy back, for Fort Wallet */
  function pay(o, mine) {
    const box = $('#ln-flowbar');
    const l = [
      [mine * 0.7, 'me', 'You'],
      [S.people.reduce((n, p) => n + parts(p.pct), 0) * 0.7, 'them', 'Others'],
      [o.back * 0.7, 'back', 'Buys it back'],
      [3000, 'fort', 'Fort Wallet'],
    ].filter(([n]) => n > 0);
    box.replaceChildren(
      ...l.map(([n, k, t]) => {
        const i = el('i', `is-${k}`);
        i.style.flexGrow = String(n);
        i.append(el('span', '', t), raw('b', '', pc(n / 100)));
        return i;
      })
    );
  }

  // ---------------- if people buy ----------------
  const MONEY = (r) => 100 * 10 ** ((r / 100) * 3.7);
  function whatIf() {
    const usd_ = terms && terms.coin > 0 ? terms.coin : 2000;
    const at = where();
    const r = Number($('#if-r').value);
    const m = MONEY(r);
    const c = (x) =>
      one() ? (2 * x) / (1 - at.aside / L.WHOLE) : L.capAfter(BigInt(Math.round((x / usd_) * 1e12)) * 1_000_000n, at) * usd_;
    const round = (n) =>
      n >= 1e6 ? n : Math.round(n / 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1)) * 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
    const x = round(m);
    $('#if-in').textContent = L.big(x);
    $('#if-out').textContent = L.big(c(x));
    $('#if-r').style.setProperty('--p', `${r}%`);
    const top = Math.log10(c(MONEY(100)));
    const low_ = Math.log10(c(1)) - 0.12;
    const y = (v) => 86 - ((Math.log10(v) - low_) / (top - low_)) * 78;
    const pts = Array.from({ length: 41 }, (_, i) => [i * 8, y(c(MONEY(i * 2.5)))]);
    const NS = 'http://www.w3.org/2000/svg';
    const path = (d, k) => {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('class', k);
      return p;
    };
    const d = pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a} ${b.toFixed(1)}`).join('');
    const X_ = (r / 100) * 320;
    $('#if-svg').replaceChildren(path(`${d}L320 90L0 90Z`, 'a'), path(d, 'l'), path(`M${X_} 90V${y(c(m)).toFixed(1)}`, 'v'));
  }
  $('#if-r').addEventListener('input', whatIf);

  // ---------------- the sections, the choices of the page ----------------
  const own = () => {
    if (preset !== 'mine') preset = 'mine';
    draw();
  };
  const flip = (k, on) => {
    const s = $(`#ls-${k}`);
    const b = s.querySelector('.ls-h');
    const now = on === undefined ? b.getAttribute('aria-expanded') !== 'true' : on;
    b.setAttribute('aria-expanded', String(now));
    s.classList.toggle('is-open', now);
    $(`#ls-b-${k}`).hidden = !now;
  };
  for (const s of document.querySelectorAll('.ls')) s.querySelector('.ls-h').addEventListener('click', () => flip(s.dataset.s));
  const pills = (id, key, read = (b) => b.dataset.v, then = null) =>
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      S[key] = read(b);
      if (then) then();
      own();
    });
  pills(
    '#ln-tag',
    'tag',
    (b) => (b.dataset.v === S.tag ? '' : b.dataset.v),
    () => {
      const p = preset;
      Promise.resolve().then(() => {
        preset = p;
        draw();
      });
    }
  );
  pills(
    '#ln-size',
    'size',
    (b) => Number(b.dataset.v),
    () => oops('size')
  );
  pills('#ln-opens', 'opens', undefined, () => {
    oops('opens');
    if (S.opens === 'own' && !$('#ln-at').value) {
      const d = new Date(clock() + 26 * 3600_000);
      d.setHours(18, 0, 0, 0);
      S.at = $('#ln-at').value = local(d);
    }
  });
  pills('#ln-calm', 'calm', undefined, () => oops('calm'));
  pills('#ln-until', 'months', (b) => Number(b.dataset.m));
  pills('#ln-pace', 'pace');
  pills('#ln-begin', 'begin', undefined, () => {
    oops('begin');
    if (S.begin === 'own' && !$('#ln-from').value) {
      const d = new Date(clock() + 26 * 3600_000);
      d.setHours(18, 0, 0, 0);
      S.from = $('#ln-from').value = local(d);
    }
  });
  pills(
    '#ln-long',
    'long',
    (b) => Number(b.dataset.v),
    () => oops('long')
  );
  pills(
    '#ln-least',
    'least',
    (b) => Number(b.dataset.v),
    () => oops('least')
  );
  $('#ln-from').addEventListener('input', (e) => {
    S.from = e.target.value;
    oops('begin');
    own();
  });
  const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  $('#ln-at').addEventListener('input', (e) => {
    S.at = e.target.value;
    oops('opens');
    own();
  });
  for (const i of ['#ln-calm-m', '#ln-calm-p'])
    $(i).addEventListener('input', () => {
      oops('calm');
      own();
    });
  $('#ln-back').addEventListener('input', (e) => {
    S.back = Number(e.target.value);
    oops('people');
    own();
  });
  $('#ln-form').addEventListener('input', (e) => {
    const k = e.target.id.replace('ln-', '');
    if ($(`#ln-e-${k}`)) oops(k);
    if (['ln-spend'].includes(e.target.id)) own();
    else draw();
  });
  $('#ln-symbol').addEventListener('blur', (e) => {
    e.target.value = e.target.value.trim().replace(/^\$/, '').toUpperCase();
    draw();
  });
  /** the lines of what is set aside, and of who shares */
  const field = (label, value, set, more = {}) => {
    const l = el('label', `field ${more.cls || ''}`);
    const i = el('input');
    i.type = 'text';
    i.autocomplete = 'off';
    i.autocapitalize = 'none';
    i.spellcheck = false;
    i.value = value;
    Object.assign(i, more.props || {});
    i.addEventListener('input', (e) => {
      e.stopPropagation();
      set(i.value);
      own();
    });
    l.append(el('span', '', label), i);
    return l;
  };
  const chosen = (label, value, list, set) => {
    const l = el('label', 'field');
    const s = el('select');
    s.append(
      ...list.map(([v, t]) => {
        const o = el('option', '', t);
        o.value = String(v);
        return o;
      })
    );
    s.value = String(value);
    s.addEventListener('input', (e) => e.stopPropagation());
    s.addEventListener('change', () => {
      set(Number(s.value));
      own();
    });
    l.append(el('span', '', label), s);
    return l;
  };
  const bin = (run) => {
    const b = el('button', 'ln-bin', '×');
    b.type = 'button';
    b.setAttribute('aria-label', 'Take this line away');
    b.addEventListener('click', run);
    return b;
  };
  function asides() {
    $('#ln-asides').replaceChildren(
      ...S.asides.map((a, i) => {
        const d = el('div', 'ln-line');
        d.append(
          field(
            'For what',
            a.label,
            (v) => {
              a.label = v;
            },
            { props: { maxLength: 24, placeholder: 'Community' } }
          ),
          field(
            'How many, in %',
            a.pct,
            (v) => {
              a.pct = v;
              oops('asides');
            },
            { props: { inputMode: 'decimal', maxLength: 5 } }
          ),
          field(
            'Who receives them',
            a.to,
            (v) => {
              a.to = v;
              oops('asides');
            },
            { cls: 'is-wide', props: { maxLength: 42, placeholder: '0x…' } }
          ),
          chosen(
            'Locked for',
            a.wait,
            [
              [1, '1 month'],
              [3, '3 months'],
              [6, '6 months'],
              [12, '1 year'],
              [24, '2 years'],
            ],
            (v) => {
              a.wait = v;
            }
          ),
          chosen(
            'Then they leave',
            a.over,
            [
              [0, 'all at once'],
              [3, 'a part each month, for 3 months'],
              [6, 'a part each month, for 6 months'],
              [12, 'a part each month, for 1 year'],
              [24, 'a part each month, for 2 years'],
            ],
            (v) => {
              a.over = v;
            }
          ),
          bin(() => {
            S.asides.splice(i, 1);
            asides();
            own();
          })
        );
        return d;
      })
    );
    $('#ln-aside-add').hidden = S.asides.length >= L.MOST_ASIDES;
  }
  function people() {
    $('#ln-people').replaceChildren(
      ...S.people.map((p, i) => {
        const d = el('div', 'ln-line');
        d.append(
          field(
            'Their name',
            p.label,
            (v) => {
              p.label = v;
            },
            { props: { maxLength: 24, placeholder: 'The painter' } }
          ),
          field(
            'Their part, in %',
            p.pct,
            (v) => {
              p.pct = v;
              oops('people');
            },
            { props: { inputMode: 'decimal', maxLength: 5 } }
          ),
          field(
            'Their address',
            p.to,
            (v) => {
              p.to = v;
              oops('people');
            },
            { cls: 'is-wide', props: { maxLength: 42, placeholder: '0x…' } }
          ),
          bin(() => {
            S.people.splice(i, 1);
            people();
            own();
          })
        );
        return d;
      })
    );
    $('#ln-person-add').hidden = S.people.length >= L.MOST_PEOPLE - 1;
  }
  const line = () => ({ label: S.asides.length ? '' : 'Community', pct: '5', to: me ? me.address : '', wait: 3, over: 12 });
  $('#ln-aside-add').addEventListener('click', () => {
    S.asides.push(line());
    asides();
    own();
  });
  $('#ln-person-add').addEventListener('click', () => {
    S.people.push({ label: '', pct: '10', to: '' });
    people();
    own();
    $('#ln-people').lastElementChild.querySelector('input').focus();
  });
  const PRESET = {
    plain: () => NONE(),
    one: () => ({ ...NONE(), way: 'one', months: 6 }),
    fair: () => ({ ...NONE(), opens: '1h', calm: '900:100', months: 6 }),
    people: () => ({
      ...NONE(),
      calm: '900:100',
      back: 50,
      asides: [{ label: 'Community', pct: '10', to: me ? me.address : '', wait: 1, over: 12 }],
      months: 6,
    }),
  };
  $('#ln-presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    const tag = S.tag;
    S = { ...PRESET[b.dataset.p](), tag };
    preset = b.dataset.p;
    $('#ln-spend').value = '';
    for (const k of ['size', 'opens', 'calm', 'asides', 'people', 'keep', 'begin', 'long', 'least', 'spend']) oops(k);
    asides();
    people();
    draw();
  });
  function sizes() {
    $('#ln-size').replaceChildren(
      ...L.STARTS.map((_, i) => {
        const b = el('button');
        b.type = 'button';
        b.dataset.v = i;
        b.append(
          raw('span', '', cap(L.startCap(i)).replace('≈ ', '')),
          el('small', '', ['smallest', '', 'the usual one', '', '', 'largest'][i])
        );
        return b;
      })
    );
    $('#ln-least').replaceChildren(
      ...[14, 20, 26, 31, 36, 41].map((k, i) => {
        const b = el('button');
        b.type = 'button';
        b.dataset.v = k;
        b.append(
          raw('span', '', cap(F.capOf(F.level(k))).replace('≈ ', '')),
          el('small', '', ['smallest', '', 'the usual one', '', '', 'largest'][i])
        );
        return b;
      })
    );
  }

  async function cost() {
    terms = await api('GET', `/api/launch/terms?chain=${net().chainId}`);
    const p = $('#ln-cost');
    p.hidden = !terms.usd;
    p.replaceChildren();
    FW.payElse(p, {
      what: terms.counter || (terms.ticket ? 'launch' : null),
      title: 'Pay for one launch',
      ticket: terms.ticket,
      fort: terms.name,
      done: cost,
    });
    if (terms.ticket) p.hidden = true;
    if (terms.free)
      p.append(
        el('span', 'stamp stamp-safe', 'Free'),
        ' ',
        el(
          'span',
          '',
          terms.need
            ? `You hold at least ${terms.need.toLocaleString('en-US')} ${terms.name}: this launch is free.`
            : 'This launch is free.'
        )
      );
    else if (terms.ways[0]) {
      p.append(
        el('span', '', 'The launch costs'),
        ' ',
        raw('strong', '', usd(terms.usd)),
        ' ',
        raw('span', 'muted', `(${coins(terms.ways[0].raw)})`),
        '. '
      );
      if (terms.need)
        p.append(el('span', 'muted', `Free for whoever holds ${terms.need.toLocaleString('en-US')} ${terms.name}, at that very moment.`));
    } else p.append(el('span', '', 'The price cannot be read right now. Try again in a moment.'));
    FW.amountUnit($('#ln-coin'), coin(), net().chainId, 'native');
    sizes();
    draw();
    worth();
  }
  $('#ln-net').addEventListener('change', () => {
    document.querySelector('[data-p=one]').hidden = !net().fair;
    if (one() && !net().fair) document.querySelector('[data-p=plain]').click();
    cost().catch((e) => oops('form', e.message));
  });

  // ---------------- read, then sign ----------------
  const FIELD = {
    photo: ['face', '#ln-pick'],
    name: ['face', '#ln-name'],
    symbol: ['face', '#ln-symbol'],
    words: ['face', '#ln-words'],
    ...Object.fromEntries(L.LINKS.map((k) => [k, ['face', `#ln-${k}`]])),
    size: ['start', '#ln-size button'],
    opens: ['start', '#ln-opens button'],
    calm: ['start', '#ln-calm button'],
    begin: ['start', '#ln-begin button'],
    long: ['start', '#ln-long button'],
    least: ['start', '#ln-least button'],
    spend: ['first', '#ln-spend'],
    keep: ['first', '#ln-until button'],
    asides: ['aside', '#ln-asides input'],
    people: ['earn', '#ln-people input'],
    back: ['earn', '#ln-back'],
  };
  const bad = (k, t) => {
    const [s, f] = FIELD[k];
    flip(s, true);
    if (L.LINKS.includes(k)) document.querySelector('.ln-more').open = true;
    oops(k === 'back' ? 'people' : k, t);
    const e = document.querySelector(f);
    if (e) {
      e.focus({ preventScroll: true });
      e.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };
  $('#ln-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    for (const k of [...Object.keys(FIELD).filter((x) => x !== 'back'), 'form']) oops(k);
    draw();
    if (!pic) {
      bad('photo', 'Choose a picture for your token.');
      return;
    }
    const w = typed();
    const no = L.wrong(w);
    const k = Object.keys(no)[0];
    if (k) {
      for (const x of Object.keys(no)) oops(x, no[x]);
      bad(k, no[k]);
      return;
    }
    const v = wei();
    if (v === null || $('#ln-e-spend').textContent) {
      bad('spend', $('#ln-e-spend').textContent || 'Enter an amount.');
      return;
    }
    let o = choices();
    if (o.over) {
      bad('people', 'These parts are more than 100%. Lower one of them.');
      return;
    }
    const ch = { ...L.wrongChoices(o), ...(o.fair ? F.wrongChoices(o) : {}) };
    const c = Object.keys(ch)[0];
    if (c) {
      bad(c, ch[c]);
      return;
    }
    const b = $('#ln-check');
    busy = true;
    b.disabled = true;
    b.textContent = 'Checking…';
    try {
      await cost();
      if (!terms.free && !terms.ways[0]) throw new Error('The price cannot be read right now. Try again in a moment.');
      const labels = {
        people: o.people.map((p) => (p.me ? '' : (S.people[o.people.filter((x) => !x.me).indexOf(p)] || {}).label || '')),
        asides: S.asides.map((a) => a.label),
      };
      const d = await api('POST', '/api/launch/draft', {
        chainId: net().chainId,
        ...w,
        tag: S.tag,
        labels,
        jpeg: pic.split(',')[1],
        ...(one() ? { way: 'fair' } : {}),
      });
      const price = terms.free ? 0n : BigInt(terms.ways[0].raw);
      b.textContent = 'Looking for its address…';
      const found = await L.search(ethers, {
        shop: d.contract,
        who: me.address,
        words: d,
        ...(one() ? { code: F.CODE } : {}),
        look: (n) => {
          $('#pv-addr').textContent = `0xF027… ${n.toLocaleString('en-US')}`;
        },
      });
      $('#pv-addr').textContent = found.address;
      o = choices();
      plan = { d, net: net(), found, price, spend: v, o, at: where(), payTo: terms.to, free: terms.free, long: S.long };
      const pr = FW.provider(plan.net.chainId);
      const has = await pr.getBalance(me.address);
      const fees = await pr.getFeeData();
      const gas = 9_000_000n * (fees.maxFeePerGas || fees.gasPrice || 0n);
      plan.poor = has < price + v + gas;
      review(gas);
      show('review');
      go($('#ln-box'));
    } catch (x) {
      if (x.field && FIELD[x.field]) bad(x.field, x.message);
      else oops('form', x.message);
      $('#pv-addr').textContent = '0xF027…';
    } finally {
      busy = false;
      b.disabled = false;
      b.textContent = 'Check before launching';
    }
  });
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const whose = (a) => (me && same(a, me.address) ? el('span', '', 'your wallet') : raw('span', '', short(a)));
  function review(gas) {
    const p = plan;
    const o = p.o;
    const dl = $('#ln-summary');
    dl.replaceChildren();
    const got = L.firstBuy(p.spend, p.at);
    const until = o.keep ? o.keep.until : 0;
    row(dl, 'Token', `${p.d.name} (${p.d.symbol})`);
    row(dl, 'Its address', p.found.address, 'mono small-addr');
    row(dl, 'Network', p.net.name);
    if (o.fair) {
      row(dl, 'People can put coins in', dd('', el('span', '', o.fair.from ? `from ${moment(o.fair.from)}` : 'as soon as you sign')));
      row(dl, 'It opens', dd('', el('span', '', moment(o.fair.until)), ' ', el('span', 'muted', 'at one price for everybody')));
      row(
        dl,
        'The least for it to open',
        dd('', raw('span', '', `${cap(F.capOf(F.level(o.fair.least), L.asideOf(o)))} (${coins(F.level(o.fair.least), 3)})`))
      );
    } else {
      row(dl, 'Worth at the first second', cap(L.startCap(o.size)));
      row(dl, 'It opens', dd('', el('span', '', o.opens ? moment(o.opens) : 'Right away')));
      row(
        dl,
        'Its first minutes',
        dd('', el('span', '', o.calm ? `One wallet buys ${pc(o.most / 100)} at most, for ${L.span(o.calm)}` : 'No rule'))
      );
    }
    row(
      dl,
      o.fair ? 'You put in' : 'Your first purchase',
      o.fair && p.spend > 0n
        ? dd('', raw('span', '', coins(p.spend)))
        : p.spend > 0n
          ? dd('', raw('span', '', `${coins(p.spend)} → ${L.big(Number(got) / 1e18, '')} ${p.d.symbol} (${L.part(got)})`))
          : dd('', el('span', '', 'Nothing'))
    );
    if (until) row(dl, 'Locked', dd('', el('span', '', o.keep.parts ? `a part each month until ${day(until)}` : `until ${day(until)}`)));
    if (o.asides.length)
      row(
        dl,
        'Set aside',
        dd(
          '',
          ...o.asides.flatMap((a, i) => {
            const s = el('span', 'ln-each');
            s.append(
              raw('b', '', pc(a.part / 100)),
              ' ',
              raw('span', '', (S.asides[i] || {}).label || ''),
              ' ',
              whose(a.to),
              ', ',
              el('span', '', a.parts ? `from ${day(a.from)} to ${day(a.until)}` : `on ${day(a.from)}`)
            );
            return [s];
          })
        )
      );
    if (o.back || o.people.length)
      row(
        dl,
        'What it earns',
        dd(
          '',
          ...(o.people.length ? o.people : [{ to: me.address, part: L.WHOLE - o.back }])
            .filter((x) => x.part)
            .map((x) => {
              const s = el('span', 'ln-each');
              s.append(raw('b', '', pc(x.part / 100)), ' ', whose(x.to));
              return s;
            }),
          ...(o.back
            ? [
                (() => {
                  const s = el('span', 'ln-each');
                  s.append(raw('b', '', pc(o.back / 100)), ' ', el('span', '', 'buys the token back'));
                  return s;
                })(),
              ]
            : [])
        )
      );
    if (terms.usd)
      row(
        dl,
        'Price of the launch',
        p.free ? dd('', el('span', 'stamp stamp-safe', 'Free')) : dd('', raw('span', '', `${coins(p.price)} (${usd(terms.usd)})`))
      );
    row(dl, 'Network fee', dd('', el('span', '', 'about'), ' ', raw('span', '', coins(gas / 2n))));
    row(dl, 'It leaves your wallet', dd('', raw('strong', '', coins(p.price + p.spend)), ' ', el('span', 'muted', 'and the network fee')));
    const ck = [
      ...(o.fair
        ? [
            check('ok', 'One price for everybody', 'You too. Nobody can be first.'),
            check(
              'info',
              'Somebody has to open it',
              'When the time has come, the first person who takes their tokens opens its market. You can do it yourself. After seven days, it does not open any more.'
            ),
            check(
              'info',
              'It may not open',
              'If too little comes, everybody takes their coins back. The price of the launch is not given back.'
            ),
            ...(p.spend > 0n
              ? [
                  check(
                    'info',
                    'What you put in stays until the opening',
                    'The others can leave until the last minutes. You cannot, so that nobody is led by a number that disappears.'
                  ),
                ]
              : []),
          ]
        : []),
      check(
        'ok',
        'Nobody can take its liquidity out',
        o.fair
          ? 'All the coins that buy go in its market, with as many tokens, in the name of a contract without a way out.'
          : 'Its tokens go in its market, in the name of a contract without a way out. Neither you nor we can take them back.'
      ),
      check(
        'info',
        'It is for ever',
        'Nothing on this page can be changed after the launch, and a token cannot be deleted from a blockchain.'
      ),
    ];
    if (p.d.twins)
      ck.push(
        check(
          'warn',
          'Another token has this symbol',
          'A token with the same symbol was already launched here. People may take one for the other.'
        )
      );
    if (until)
      ck.push(
        check(
          'info',
          'Your tokens are locked',
          o.keep.parts
            ? `A part of them leaves each month. The last one leaves on ${day(until)}.`
            : `Nobody can take them out before ${day(until)}, not even you.`
        )
      );
    if (o.back === L.WHOLE) ck.push(check('info', 'You receive nothing', 'All of the creator’s part buys the token back.'));
    if (o.people.length || o.asides.length)
      ck.push(check('info', 'Read each address again', 'What goes to a wrong address is lost: nobody can bring it back.'));
    if (p.poor)
      ck.unshift(
        check('warn', 'There is not enough money in this wallet', `It needs ${coins(p.price + p.spend + gas)}, network fee included.`)
      );
    $('#ln-checks').replaceChildren(...ck);
    $('#ln-go').disabled = !!p.poor;
    $('#ln-accept').checked = false;
    $('#ln-sign-error').textContent = '';
    FW.unlock.hint($('#password'));
  }
  $('#ln-edit').addEventListener('click', () => {
    show('form');
  });
  /** signs on this device, sends, and waits for the network */
  async function send(key, id, tx, gas, before = null) {
    const pr = FW.provider(id);
    const from = me.address;
    const [nonce, f] = await Promise.all([pr.getTransactionCount(from, 'pending'), pr.getFeeData()]);
    const s = await key.signTransaction({
      ...tx,
      chainId: id,
      nonce,
      gasLimit: gas,
      ...(f.maxFeePerGas
        ? { type: 2, maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas }
        : { type: 0, gasPrice: f.gasPrice }),
    });
    const hash = ethers.Transaction.from(s).hash;
    if (before) await before(hash);
    await FW.broadcast(id, 'eth_sendRawTransaction', [s], hash);
    const r = await pr.waitForTransaction(hash, 1, 180_000).catch(() => null);
    if (!r) throw new Error('The network has not answered yet. Reload the page before you try again.');
    if (r.status !== 1) throw new Error('The network refused it.');
    return hash;
  }
  $('#ln-sign').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !plan) return;
    const err = $('#ln-sign-error');
    err.textContent = '';
    if (!$('#ln-accept').checked) {
      err.textContent = 'Read and tick the box first.';
      return;
    }
    const pass = $('#password');
    if (!pass.value && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      pass.focus();
      return;
    }
    const p = plan;
    const now = $('#ln-now');
    busy = true;
    $('#ln-go').disabled = true;
    try {
      if (!p.o.fair && p.o.opens && p.o.opens < clock() / 1000 + 30)
        throw new Error('The moment of the opening is past. Press Edit, and choose another one.');
      if (p.o.fair && p.o.fair.from && p.o.fair.from < clock() / 1000 - 30)
        throw new Error('The moment of the beginning is past. Press Edit, and choose another one.');
      if (p.o.fair && !p.o.fair.from) p.o.fair.until = Math.floor(clock() / 1000) + p.long;
      /* as long as it was said, from now */ const key = await FW.unlock.wallet(pass.value, me.address, {
        id: refs.get(low(me.address)) || 'main',
      });
      pass.value = '';
      show('work');
      now.textContent = 'Signing on this device…';
      const id = p.net.chainId;
      const pr = FW.provider(id);
      const say = p.o.fair ? [IF, 'announce', F.want(p.d, p.o, p.found.salt)] : [I, 'launch', L.want(p.d, p.o, p.found.salt)];
      const tx = {
        to: p.d.contract,
        data: say[0].encodeFunctionData(say[1], [say[2], p.price, p.price ? p.payTo : L.ZERO]),
        value: p.price + p.spend,
      };
      const [token] = say[0].decodeFunctionResult(say[1], await pr.call({ from: me.address, ...tx }));
      if (!same(token, p.found.address)) throw new Error('The network gives another address. Nothing was sent.');
      const gas = ((await pr.estimateGas({ from: me.address, ...tx })) * 13n) / 10n;
      await send(key, id, tx, gas, async (hash) => {
        await api('POST', '/api/launch/sent', { id: p.d.id, hash });
        now.textContent = 'On its way…';
      });
      now.textContent = 'Its page is being made…';
      let a = { state: 'sent' };
      for (let k = 0; k < 40 && a.state === 'sent'; k += 1) {
        a = await api('GET', `/api/launch/sent?id=${p.d.id}`).catch(() => a);
        if (a.state === 'sent') await nap(1200);
      }
      done(p, a);
    } catch (x) {
      show('review');
      err.textContent = wrong(x);
      $('#ln-go').disabled = false;
    } finally {
      busy = false;
    }
  });

  // ---------------- it is there: what to do now ----------------
  const early = (x) => !!x.fair && x.fair.state !== 2;
  const tradeOf = (x) => `/app/${early(x) ? 'launch' : 'market'}/${x.net}/${low(x.token)}`;
  const pageOf = (x) => `https://www.fortwallet.app/${early(x) ? 'launch' : 'market'}/${x.net}/${low(x.token)}`;
  const EN = (s) => new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const UTC = (s) =>
    new Date(s * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const words = (x) => {
    const o = x.opts || {};
    if (early(x))
      return [
        `${x.symbol} opens on Fort Wallet on ${UTC(x.fair.until)} UTC, at one price for everybody.`,
        'Nobody can be first, not even me.',
        x.until * 1000 > clock() ? `What I buy is locked until ${EN(x.until)}.` : '',
        'Everything that buys goes in its market, for ever.',
      ]
        .filter(Boolean)
        .join(' ');
    const soon = o.opens && o.opens * 1000 > clock();
    return [
      soon
        ? `${x.symbol} opens on Fort Wallet on ${new Date(o.opens * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC. Everybody starts at the same moment.`
        : `I just launched ${x.symbol} on Fort Wallet.`,
      'Nobody can take its liquidity out, not even me.',
      x.until * 1000 > clock() ? `My own tokens are locked until ${EN(x.until)}.` : '',
      o.back ? `${o.back / 100}% of what it earns buys it back.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  };
  const post = (x) => {
    const u = new URL('https://x.com/intent/post');
    u.searchParams.set('text', words(x));
    u.searchParams.set('url', pageOf(x));
    window.open(u.href, '_blank', 'noopener,noreferrer');
  }; // the words of a post are in English
  const copy = (text, label = 'Copy its address') =>
    btn(label, 'btn-neutral', async (b) => {
      await navigator.clipboard.writeText(text).catch(() => {});
      b.textContent = 'Copied';
      setTimeout(() => {
        b.textContent = label;
      }, 1500);
    });
  /** a picture for the networks: the token, and what buyers look at. In English, like the posts */
  async function poster(c, x, url) {
    const g = c.getContext('2d');
    await (document.fonts && document.fonts.ready);
    const img = await new Promise((ok) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => ok(null);
      i.src = url;
    });
    const f = (w, s) => {
      g.font = `${w} ${s}px Manrope,Inter,system-ui,sans-serif`;
    };
    const bg = g.createRadialGradient(330, 200, 40, 600, 340, 900);
    bg.addColorStop(0, '#3A2018');
    bg.addColorStop(0.42, '#15171C');
    bg.addColorStop(1, '#0B0D10');
    g.fillStyle = bg;
    g.fillRect(0, 0, 1200, 675);
    g.save();
    g.shadowColor = 'rgba(255,155,113,.55)';
    g.shadowBlur = 90;
    g.fillStyle = '#1D232A';
    g.beginPath();
    g.roundRect(80, 120, 330, 330, 74);
    g.fill();
    g.restore();
    if (img) {
      g.save();
      g.beginPath();
      g.roundRect(80, 120, 330, 330, 74);
      g.clip();
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 80, 120, 330, 330);
      g.restore();
    }
    const fit = (t, w, s, most) => {
      let n = s;
      do {
        f(w, n);
        n -= 4;
      } while (g.measureText(t).width > most && n > 26);
    };
    g.fillStyle = '#F3F5F7';
    g.textBaseline = 'alphabetic';
    fit(x.name, 800, 82, 690);
    g.fillText(x.name, 460, 206);
    g.fillStyle = '#FFB491';
    fit(`$${x.symbol}`, 700, 44, 690);
    g.fillText(`$${x.symbol}`, 460, 268);
    if (early(x)) {
      const w = g.measureText(`$${x.symbol}`).width;
      f(600, 28);
      g.fillStyle = '#F3F5F7';
      g.fillText(`opens ${UTC(x.fair.until)} UTC`, 460 + w + 26, 266, 660 - w);
    }
    const o = x.opts || L.plain();
    const list = L.seen(
      { ...o, calm: o.calm > o.opens ? o.calm - o.opens : 0 },
      { first: x.share || (x.fair && x.put) || 0, until: x.until }
    )
      .filter((y) => y.level === 'ok' && y.key !== 'opens')
      .slice(0, 5)
      .map(
        (y) =>
          L.say(y.key, {
            first: x.share,
            until: x.until ? EN(x.until) : '',
            aside: L.asideOf(o) / 100,
            days: 30,
            calm: o.calm > o.opens ? o.calm - o.opens : 0,
            most: o.most,
            back: o.back,
          })[0]
      );
    f(500, 26);
    list.forEach((t, i) => {
      const y = 330 + i * 46;
      g.fillStyle = '#4FD18B';
      g.beginPath();
      g.arc(474, y - 9, 13, 0, 7);
      g.fill();
      g.strokeStyle = '#08130D';
      g.lineWidth = 4;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(468, y - 9);
      g.lineTo(472, y - 4);
      g.lineTo(480, y - 14);
      g.stroke();
      g.fillStyle = '#D5DBE3';
      g.fillText(t, 502, y, 660);
    });
    g.strokeStyle = 'rgba(255,255,255,.12)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(80, 578);
    g.lineTo(1120, 578);
    g.stroke();
    g.fillStyle = '#9AA4B0';
    f(500, 24);
    g.fillText('Launched on Fort Wallet', 80, 624);
    g.textAlign = 'right';
    g.fillStyle = '#F3F5F7';
    f(600, 24);
    g.fillText('www.fortwallet.app', 1120, 624);
    g.textAlign = 'left';
  }
  function done(p, a) {
    const x = a.it
      ? { ...a.it, put: p.spend > 0n ? 1 : 0 }
      : {
          ...(p.o.fair ? { fair: { state: 1, until: p.o.fair.until }, put: p.spend > 0n ? 1 : 0 } : {}),
          net: p.net.key,
          token: p.found.address,
          symbol: p.d.symbol,
          name: p.d.name,
          until: p.o.keep ? p.o.keep.until : 0,
          opts: null,
          share: 0,
        };
    $('#ln-done-pic').src = pic;
    const t = $('#ln-done-t');
    t.replaceChildren(raw('span', '', p.d.symbol), ' ', el('span', '', p.o.fair ? 'is announced' : 'is launched'));
    const soon = p.o.opens && p.o.opens * 1000 > clock();
    $('#ln-done-say').textContent =
      a.state === 'on' && p.o.fair
        ? `Its page is open to everybody. It opens on ${moment(p.o.fair.until)}, at one price. Until then, people put coins in there.`
        : a.state === 'on'
          ? soon
            ? `Its page is open to everybody. It can be bought from ${moment(p.o.opens)}.`
            : 'It can be traded now. Its page is open to everybody.'
          : a.state === 'unpaid'
            ? 'It is launched, but the price did not reach us: it has no page here. Write to us with the number of the transaction.'
            : 'It is launched, and the network is slow to tell us the rest. Its page will be in the list in a few minutes.';
    $('#ln-done-a').textContent = p.found.address;
    const link = el('a', 'btn btn-safe btn-sm', 'Open its page');
    link.href = tradeOf(x);
    const c = $('#ln-poster');
    poster(c, x, pic).catch(() => {
      c.hidden = true;
    });
    const save = btn('Save this picture', 'btn-neutral', () => {
      const d = el('a');
      d.href = c.toDataURL('image/png');
      d.download = `${x.symbol.toLowerCase()}-fort-wallet.png`;
      document.body.append(d);
      d.click();
      d.remove();
    });
    $('#ln-done-do').replaceChildren(
      link,
      btn('Post it on X', 'btn-neutral', () => post(x)),
      save,
      copy(pageOf(x), 'Copy its link'),
      copy(p.found.address)
    );
    const next = $('#ln-next');
    next.replaceChildren();
    const door = (href, h, s) => {
      const d = el('a', 'ln-door');
      d.href = href;
      d.append(el('strong', '', h), el('small', '', s));
      next.append(d);
    };
    if (p.spend > 0n && !p.o.keep && !p.o.fair) door('/app/locks', 'Lock your tokens', 'People trust a creator who cannot sell.');
    if (document.querySelector('a[href="/app/claim"]') || conf.gifts)
      door('/app/claim', 'Give some away', 'A pocket that the first ones empty, with a maximum for each person.');
    door('/app/launch', 'Launch another one', 'Five a day at most.');
    next.querySelector('a:last-child').addEventListener('click', (e) => {
      e.preventDefault();
      location.reload();
    });
    show('done');
    go($('#ln-box'));
    plan = null;
    refresh().catch(() => {});
  }

  // ---------------- my tokens, and what they earned ----------------
  const call = (x, fn, args) =>
    FW.provider(x.chainId)
      .call({ to: x.contract, data: I.encodeFunctionData(fn, args) })
      .then((r) => I.decodeFunctionResult(fn, r)[0]);
  const minesOf = (x) => (x.shares || []).filter((s) => s.mine);
  /** what waits for one of my wallets in the contract, all tokens together: one signature takes it all */
  async function purse(live) {
    const by = new Map();
    for (const x of live)
      if (!early(x))
        for (const s of minesOf(x)) {
          const k = `${x.chainId}|${low(x.contract)}|${low(s.to)}`;
          const g = by.get(k) || { x, who: s.to, tokens: [] };
          if (!g.tokens.includes(x.token) && g.tokens.length < 40) g.tokens.push(x.token);
          by.set(k, g);
        }
    const l = [...by.values()];
    await Promise.all(
      l.map(async (g) => {
        g.raw = await call(g.x, 'take', [g.who, g.tokens]).then(BigInt, () => null);
      })
    );
    return l;
  }
  const sign = (text, run) => {
    const f = el('form', 'ln-take');
    f.noValidate = true;
    const lab = el('label', 'field');
    const pw = el('input');
    pw.type = 'password';
    pw.autocomplete = 'current-password';
    lab.append(el('span', '', 'Password'), pw);
    lab.hidden = true;
    const b = el('button', 'btn btn-safe btn-sm', text);
    b.type = 'submit';
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    f.append(lab, b, err);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (!pw.value && !FW.unlock.left()) {
        lab.hidden = false;
        FW.unlock.hint(pw);
        pw.focus();
        err.textContent = 'Enter your password to sign.';
        return;
      }
      b.disabled = true;
      b.textContent = 'Signing on this device…';
      try {
        const key = await FW.unlock.wallet(pw.value, me.address, { id: refs.get(low(me.address)) || 'main' });
        pw.value = '';
        await run(key, (t) => {
          b.textContent = t;
        });
      } catch (x) {
        err.textContent = wrong(x);
      } finally {
        b.disabled = false;
        b.textContent = text;
      }
    });
    return f;
  };
  const act = async (key, x, fn, args, say) => {
    const tx = { to: x.contract, data: I.encodeFunctionData(fn, args), value: 0n };
    const g = await FW.provider(x.chainId).estimateGas({ from: me.address, ...tx });
    say('On its way…');
    await send(key, x.chainId, tx, (g * 13n) / 10n);
  };
  function earned(g) {
    const li = el('li', 'card ln-purse');
    const m = money(g.raw);
    const p = el('p');
    p.append(
      el('span', '', 'Waiting for you:'),
      ' ',
      raw(
        'strong',
        '',
        `${fmtUnits(g.raw, 18, 6)} ${(conf.networks.find((n) => n.chainId === g.x.chainId) || {}).symbol || ''}${m ? ` (${usd(m)})` : ''}`
      )
    );
    li.append(
      p,
      el(
        'p',
        'small muted',
        g.tokens.length === 1
          ? 'What your token earned since the last time.'
          : `What your ${g.tokens.length} tokens earned since the last time.`
      )
    );
    if (g.raw > 0n && (m === null || m >= 0.05))
      li.append(
        sign('Take it', async (key, say) => {
          await act(key, g.x, 'take', [g.who, g.tokens], say);
          FW.toast('Done. The money is in your wallet.', true);
          await refresh();
        })
      );
    return li;
  } // anyone may ask: the money always goes to the person of the share, whoever signs
  function mine(x) {
    const li = el('li', 'card ln-own');
    li.dataset.id = x.id;
    const top = el('div', 'ln-own-top');
    const i = el('img', 'ln-tok-pic');
    i.alt = '';
    i.width = 56;
    i.height = 56;
    i.src = `/t/${x.id}.jpg`;
    const id = el('div', 'ln-tok-id');
    id.append(raw('strong', '', x.symbol), raw('span', 'muted small', x.name));
    top.append(i, id);
    li.append(top);
    if (x.state !== 'on') {
      li.append(
        el(
          'p',
          'small muted',
          x.state === 'unpaid' ? 'Its price did not reach us: it has no page here.' : 'On its way: the network is being read…'
        )
      );
      return li;
    }
    const fo = early(x) ? x.fair : null;
    const n = el('dl', 'ln-tok-n');
    for (const [k, v, c] of fo
      ? [
          [fo.state === 1 ? 'It would open at' : 'It did not open', fo.state === 1 ? cap(fo.cap).replace('≈ ', '') : '—'],
          ['Coins put in', `${fmtUnits(BigInt(fo.sum), 18, 4)} ${coin()}`],
          ['Wallets', String(fo.people)],
        ]
      : [
          ['Market cap', L.big(x.cap)],
          ['24 h', L.pct(x.ch), x.ch > 0 ? 'is-up' : x.ch < 0 ? 'is-down' : ''],
          ['Volume', L.big(x.vol)],
          ['Buys / sells', x.buys || x.sells ? `${x.buys} / ${x.sells}` : '—'],
        ]) {
      const d = el('div');
      d.append(el('dt', '', k), raw('dd', c || '', v));
      n.append(d);
    }
    li.append(n);
    if (x.hidden)
      li.append(el('p', 'risk-box small', 'Its picture and its words were hidden after reports. Write to us if this is a mistake.'));
    const o = x.opts;
    const now = clock() / 1000;
    if (fo)
      li.append(
        el(
          'p',
          'small',
          fo.state === 3
            ? 'Too little came, or nobody opened it in a week: everybody takes their coins back.'
            : fo.until > now
              ? `It opens on ${moment(fo.until)}, at one price for everybody.`
              : 'Its time has come: the first person who takes their tokens opens its market.'
        )
      );
    else if (o && o.opens > now) li.append(el('p', 'small', `It opens on ${moment(o.opens)}.`));
    else if (o && o.calm > now) li.append(el('p', 'small', `One wallet buys ${pc(o.most / 100)} at most until ${moment(o.calm)}.`));
    if (x.until > now) {
      const p = el('p', 'small');
      p.append(
        el('span', '', x.fair ? `What you buy is locked until ${day(x.until)}.` : `Your first purchase is locked until ${day(x.until)}.`)
      );
      if (x.lock) {
        const a = el('a', '', 'See the proof');
        a.href = `/lock/${x.lock}`;
        p.append(' ', a);
      }
      li.append(p);
    }
    const S_ = minesOf(x);
    const part = S_.reduce((s, y) => s + y.part, 0);
    const p = el('p', 'small');
    if (part) p.append(el('span', '', `You receive ${pc(part / 100)} of what its creators earn.`));
    else p.append(el('span', 'muted', x.byMe ? 'Its place belongs to another wallet now.' : 'You receive nothing from it.'));
    if (x.back) p.append(' ', el('span', '', `${pc(x.back / 100)} buys it back.`));
    li.append(p);
    const work = el('div', 'ln-work');
    const acts = el('div', 'cta-row');
    const link = el('a', 'btn btn-neutral btn-sm', 'Open its page');
    link.href = tradeOf(x);
    acts.append(
      link,
      btn('Post it on X', 'btn-ghost', () => post(x)),
      copy(x.token)
    );
    const panel = (make) => (b) => {
      const was = work.dataset.k;
      work.replaceChildren();
      work.dataset.k = '';
      if (was === b.textContent) return;
      work.dataset.k = b.textContent;
      work.append(make());
      const f = work.querySelector('input,textarea');
      if (f) f.focus();
    };
    if (x.byMe && !x.hidden)
      acts.append(
        btn(
          'Write news',
          'btn-ghost',
          panel(() => {
            const f = el('form');
            f.noValidate = true;
            const l = el('label', 'field');
            const t = el('textarea', 'ln-words');
            t.rows = 3;
            t.maxLength = 280;
            l.append(el('span', '', 'News for those who follow this token'), t);
            const err = el('p', 'form-error');
            err.setAttribute('role', 'alert');
            const b = el('button', 'btn btn-safe btn-sm', 'Write it on its page');
            b.type = 'submit';
            f.append(l, err, b);
            f.addEventListener('submit', async (e) => {
              e.preventDefault();
              err.textContent = '';
              b.disabled = true;
              try {
                await api('POST', '/api/launch/news', { id: x.id, words: t.value });
                FW.toast('It is on the page of your token.', true);
                await refresh();
              } catch (z) {
                err.textContent = z.message;
              }
              b.disabled = false;
            });
            return f;
          })
        )
      );
    const miss = L.LINKS.filter((k) => !x.links.some((l) => l.kind === k));
    if (x.byMe && !x.hidden && miss.length)
      acts.append(
        btn(
          'Add a link',
          'btn-ghost',
          panel(() => {
            const f = el('form', 'ln-addlink');
            f.noValidate = true;
            const s = el('select');
            s.setAttribute('aria-label', 'Which link');
            s.append(
              ...miss.map((k) => {
                const o_ = el(
                  'option',
                  '',
                  { site: 'Site', x: 'X account', telegram: 'Telegram', discord: 'Discord', tiktok: 'TikTok', youtube: 'YouTube' }[k]
                );
                o_.value = k;
                return o_;
              })
            );
            const t = el('input');
            t.type = 'text';
            t.maxLength = 160;
            t.autocapitalize = 'none';
            t.setAttribute('aria-label', 'The link');
            t.placeholder = 'https://';
            const err = el('p', 'form-error');
            err.setAttribute('role', 'alert');
            const b = el('button', 'btn btn-safe btn-sm', 'Add it, for good');
            b.type = 'submit';
            f.append(s, t, b, err);
            f.addEventListener('submit', async (e) => {
              e.preventDefault();
              err.textContent = '';
              b.disabled = true;
              try {
                await api('POST', '/api/launch/link', { id: x.id, kind: s.value, url: t.value });
                FW.toast('The link is on the page of your token.', true);
                await refresh();
              } catch (z) {
                err.textContent = z.message;
              }
              b.disabled = false;
            });
            return f;
          })
        )
      );
    const here = S_.filter((s) => me && same(s.to, me.address));
    if (here.length && !x.old)
      acts.append(
        btn(
          'Give up my part',
          'btn-ghost',
          panel(() => {
            const d = el('div');
            d.append(
              el(
                'p',
                'small',
                `Your part, ${pc(here[0].part / 100)} of what its creators earn, will buy the token back from now on, and destroy it. What you earned until now stays yours. There is no way back.`
              ),
              sign('Give it up, for good', async (key, say) => {
                await act(key, x, 'giveUp', [x.token, here[0].i], say);
                FW.toast('From now on, your part buys the token back.', true);
                await refresh();
              })
            );
            return d;
          })
        )
      );
    li.append(acts, work);
    return li;
  }
  /** before a token opens at one price: where my wallets have coins, or something to take */ function inside() {
    const l = conf.ins || [];
    $('#ln-in').hidden = !l.length;
    $('#ln-ins').replaceChildren(
      ...l.map((x) => {
        const li = el('li');
        const a = el('a');
        a.href = `/app/launch/${x.net}/${low(x.token)}`;
        const i = image(`/t/${x.id}.jpg`, 48);
        const d = el('div');
        const f = x.fair;
        const now = clock() / 1000;
        d.append(
          raw('strong', '', x.symbol),
          el(
            'small',
            '',
            f.state === 2
              ? 'It is open: take your tokens'
              : f.state === 3
                ? 'It did not open: take your coins back'
                : f.until <= now
                  ? 'Its time has come'
                  : `opens ${moment(f.until)}`
          )
        );
        a.append(i, d, raw('b', '', `${fmtUnits(BigInt(x.coins), 18, 4)} ${coin()}`));
        li.append(a);
        return li;
      })
    );
  }
  let turn = 0;
  async function list() {
    inside();
    const l = conf.mine;
    const t = (turn += 1);
    $('#ln-own').hidden = !l.length;
    $('#ln-mine').replaceChildren(...l.map(mine));
    const live = l.filter((x) => x.state === 'on');
    const g = await purse(live);
    if (t !== turn) return;
    const w = g.filter((x) => x.raw !== null && (x.raw > 0n || g.length === 1));
    $('#ln-mine').prepend(...w.map(earned));
  }
  async function refresh() {
    conf = { ...conf, ...(await api('GET', '/api/launch')) };
    skew = conf.now - Date.now();
    await list();
  }

  (async () => {
    const [c, w] = await Promise.all([api('GET', '/api/launch'), api('GET', '/api/wallets')]);
    conf = c;
    skew = c.now - Date.now();
    for (const x of w.wallets) if (x.address) refs.set(low(x.address), x.id);
    const cur = w.wallets.find((x) => x.id === w.now) || w.wallets[0];
    $('#ln-wait0').hidden = true;
    const shut = $('#ln-closed');
    const no = !cur.address
      ? 'To launch a token, choose a wallet with an Ethereum-type address at the top of the page.'
      : !c.on
        ? 'The launchpad is not open yet.'
        : !c.canOpen
          ? 'No new token can be launched from here for now. The existing ones do not depend on us.'
          : '';
    shut.hidden = !no;
    shut.textContent = no;
    if (cur.address) me = { address: cur.address };
    $('#ln-net').replaceChildren(
      ...c.networks.map((n) => {
        const o = raw('option', '', n.name);
        o.value = String(n.chainId);
        return o;
      })
    );
    $('#ln-netbox').hidden = c.networks.length < 2;
    document.querySelector('[data-p=one]').hidden = !net().fair;
    if (net().fair && new URLSearchParams(location.search).get('way') === 'one') document.querySelector('[data-p=one]').click();
    if (!no) {
      $('#ln-new').hidden = false;
      asides();
      people();
      await cost().catch((e) => oops('form', e.message));
    }
    if (me) list().catch(() => {});
    $('#ln-root').dataset.ready = '1';
    setInterval(() => {
      if (!document.hidden && plan === null && (S.opens !== 'now' || S.months || S.asides.length)) draw();
    }, 30_000);
  })().catch((e) => {
    $('#ln-wait0').hidden = false;
    $('#ln-wait0').textContent = e.message;
  });
})();
