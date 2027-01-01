'use strict';
// "What do you send?": one button with the coin, its network and what one has of it, and a sheet with everything that the wallet holds, on every network, with its logo. The token of the platform
// comes first, then the largest amounts, then what nobody checked, then the coins that one does not have. The page keeps its two lists (network and asset): this only chooses in them.
(function () {
  const FW = window.FW;
  const { $, usd, fmtUnits, toNum } = FW;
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
  const has = (x) => x.raw !== null && x.raw > 0n;
  const worth = (x) => (has(x) && x.usd > 0 ? toNum(String(x.raw), x.decimals) * x.usd : null);
  const many = (x) => (x.raw === null ? '…' : fmtUnits(x.raw, x.decimals, 6));
  const short = (n) =>
    n >= 1e9
      ? `${(n / 1e9).toFixed(2)}B`
      : n >= 1e6
        ? `${(n / 1e6).toFixed(2)}M`
        : n >= 1e4
          ? `${(n / 1e3).toFixed(1)}K`
          : n >= 1
            ? String(Number(n.toFixed(2)))
            : String(Number(n.toPrecision(3)));
  const mark = (x, c) => FW.tokenMark({ chain: x.c, address: x.address, symbol: x.symbol, extraClass: c || '' }); // the server gives letters to whatever copies a known token
  const rank = (x) => (x.ours ? 0 : x.raw === null || (has(x) && !x.found) ? 1 : has(x) ? 2 : 3);
  const order = (a, b) => rank(a) - rank(b) || (worth(b) || 0) - (worth(a) || 0) || Number(b.key === 'native') - Number(a.key === 'native');

  /** o: { items() -> [{ c: network, key, symbol, name, decimals, address, raw: bigint or null, usd, ours, found }], value() -> the one in use, pick(item) } */
  FW.coinPick = (o) => {
    const sheet = $('#sp-sheet');
    const find = $('#sp-find');
    let net = null;
    const text = (x) => {
      const s = el('span', 'sw-tk-txt');
      const b = raw('strong', '', x.symbol);
      if (x.found) {
        const t = el('span', 'sp-tag', 'not checked');
        t.translate = true;
        b.append(t);
      }
      s.append(b, raw('span', '', x.c.name));
      return s;
    };
    const row = (x) => {
      const li = el('li');
      const b = el('button');
      b.type = 'button';
      b.dataset.key = `${x.c.id}|${x.key}`;
      const now = o.value();
      if (now && now.c.id === x.c.id && now.key === x.key) b.setAttribute('aria-current', 'true');
      const r = raw('span', 'sw-tk-bal');
      const v = worth(x);
      r.append(el('strong', '', many(x)), el('span', '', v === null ? '' : usd(v)));
      b.append(mark(x, 'sp-m'), text(x), r);
      b.addEventListener('click', () => {
        shut();
        o.pick(x);
      });
      li.append(b);
      return li;
    };
    function list() {
      const all = o.items();
      const q = find.value.trim().toLowerCase();
      const nets = [...new Map(all.filter(has).map((x) => [x.c.id, x.c])).values()];
      if (net !== null && !nets.some((c) => c.id === net)) net = null;
      const chip = (id, name, c) => {
        const b = el('button', 'sp-chip');
        b.type = 'button';
        b.setAttribute('aria-pressed', String(net === id));
        const i = c && FW.netIcon(c, 16);
        if (i) b.append(i);
        b.append(c ? raw('span', '', name) : el('span', '', name));
        b.addEventListener('click', () => {
          net = id;
          list();
        });
        return b;
      };
      $('#sp-nets').hidden = nets.length < 2;
      $('#sp-nets').replaceChildren(chip(null, 'All networks'), ...nets.map((c) => chip(c.id, c.name, c)));
      const l = all
        .filter(
          (x) =>
            (net === null || x.c.id === net) &&
            (!q ||
              x.symbol.toLowerCase().includes(q) ||
              String(x.name || '')
                .toLowerCase()
                .includes(q) ||
              x.c.name.toLowerCase().includes(q) ||
              String(x.address || '').toLowerCase() === q)
        )
        .sort(order);
      const out = [];
      let was = null;
      for (const x of l) {
        const k = rank(x);
        if (k >= 2 && k !== was)
          out.push(
            el(
              'li',
              'sp-h',
              k === 2 ? 'Received from somebody. Nobody checked these tokens, and they are not in your total.' : 'You have none of these'
            )
          );
        was = k;
        out.push(row(x));
      }
      $('#sp-list').replaceChildren(...out);
      $('#sp-none').hidden = l.length > 0;
    }
    const open = () => {
      find.value = '';
      net = null;
      list();
      sheet.hidden = false;
      if (matchMedia('(hover: hover)').matches) find.focus();
      else $('#sp-shut').focus();
    };
    function shut() {
      if (sheet.hidden) return;
      sheet.hidden = true;
      $('#sp-b').focus();
    }
    $('#sp-b').addEventListener('click', open);
    $('#sp-coin').addEventListener('click', open);
    $('#sp-shut').addEventListener('click', shut);
    sheet.addEventListener('click', (e) => {
      if (e.target === sheet) shut();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') shut();
    });
    let t;
    find.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(list, 120);
    });
    let last = '';
    /** what is chosen now, and the other ones that one has, one press away */ function draw() {
      const x = o.value();
      if (!x) return;
      const v = worth(x);
      const key = `${x.c.id}|${x.key}`;
      if (key !== last) {
        last = key;
        $('#sp-mark').replaceChildren(mark(x));
        const i = el('img', 'sp-i');
        i.src = FW.tokenUrl(x.c.id, x.address, x.symbol);
        i.alt = '';
        i.width = 26;
        i.height = 26;
        $('#sp-coin').replaceChildren(i, raw('b', '', x.symbol));
        $('#sp-coin').setAttribute('aria-label', x.symbol);
      }
      $('#sp-sym').textContent = x.symbol;
      $('#sp-net').textContent = x.c.name;
      $('#sp-bal').textContent = many(x);
      $('#sp-usd').textContent = v === null ? '' : usd(v);
      if (!sheet.hidden) list();
      const l = o
        .items()
        .filter((y) => has(y) && !y.found && !(y.c.id === x.c.id && y.key === x.key))
        .sort(order)
        .slice(0, 5);
      $('#sp-quick').hidden = !l.length;
      $('#sp-quick').replaceChildren(
        ...l.map((y) => {
          const b = el('button', 'sp-q');
          b.type = 'button';
          b.dataset.key = `${y.c.id}|${y.key}`;
          b.title = y.c.name;
          b.append(mark(y, 'sp-qm'), raw('strong', '', y.symbol), raw('span', '', short(toNum(String(y.raw), y.decimals))));
          b.addEventListener('click', () => o.pick(y));
          return b;
        })
      );
    }
    return { draw, open, shut };
  };
})();
