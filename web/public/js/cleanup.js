'use strict';
// "Clean up" (/app/cleanup). On Solana, what token accounts keep goes back to the wallet that signs (shared/solana-cleanup.js); on the other networks, wrapped coins and small
// leftovers. The server only says what is there (lib/cleanup.js): each transaction is written here, tried on the network, compared with what the page says, then signed on this device.
(function () {
  const FW = window.FW;
  const { $, api, usd, fmtUnits } = FW;
  const root = $('#cleanup');
  if (!root) return;
  const C = window.FWSol.cleanup;
  const P = window.FWPocketSol;
  const M = window.FWWallets;
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const nap = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sol = (raw) => fmtUnits(raw, 9, raw >= 10_000_000n || raw <= -10_000_000n ? 4 : 6);
  const one = (n, a, b) => (n === 1 ? a : b);
  const PAGE = document.documentElement.dataset.wallet || 'main';
  let me;
  let chains;
  let solana;
  let price = null;
  let each = 0;
  let coin = 0n;
  let list = [];
  const pick = { extra: true, empty: true, wsol: true };
  const burn = new Set();
  const facts = new Map();
  let shown = 20;
  let back = 0n;
  let busy = false;
  const money = (raw) => {
    if (!price) return null;
    const v = (Number(raw) / 1e9) * price;
    return v > 0 && v < 0.01 ? 'less than $0.01' : `about ${usd(v)}`;
  };
  async function rpc(method, params = []) {
    let j;
    try {
      const r = await FW.net('/api/rpc/solana', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      j = await r.json();
    } catch {
      throw new Error('The network did not answer. Try again in a moment.');
    }
    if (j.error)
      throw new Error((typeof j.error === 'string' ? j.error : j.error.message) || 'The network did not answer. Try again in a moment.');
    return j.result;
  }

  // ---------------------------------------------------------------- what there is
  const wide = (x) => ({
    address: x.a,
    program: x.p ? C.TOKEN22 : C.TOKEN,
    size: x.s,
    lamports: BigInt(x.l),
    mint: x.m,
    owner: me.solAddress,
    amount: BigInt(x.q),
    decimals: x.d,
    frozen: !!x.f,
    native: !!x.n,
    closer: x.c || null,
    tax: !!x.t,
  });
  /** each account goes in one place only: closed, or lighter */
  function chosen() {
    const safe = [];
    const gone = [];
    for (const a of list) {
      if (burn.has(a.address)) gone.push({ what: 'burn', a });
      else if (a.kind === 'wsol') {
        if (pick.wsol && !a.shut) safe.push({ what: 'close', a });
      } else if (a.kind === 'empty' && !a.shut && pick.empty) safe.push({ what: 'close', a });
      else if (a.extra > 0n && pick.extra) safe.push({ what: 'extra', a });
    }
    return { safe, gone };
  }
  const sum = (l) => l.reduce((n, i) => n + C.gives(i), 0n);
  /** the number climbs to its place */
  function climb(node, to) {
    if (calm || to <= 0n) {
      node.textContent = sol(to);
      return;
    }
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 900);
      const v = BigInt(Math.round(Number(to) * (1 - (1 - k) ** 3)));
      node.textContent = sol(k < 1 ? v : to);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function bar(parts) {
    const all = parts.reduce((n, [, v]) => n + Number(v), 0);
    $('#cu-bar').replaceChildren(
      ...parts
        .filter(([, v]) => v > 0n)
        .map(([k, v]) => {
          const s = el('span', `cu-${k}`);
          s.style.flexGrow = String(Math.max(0.02, Number(v) / all));
          return s;
        })
    );
  }

  function draw(first) {
    const by = (k) => list.filter((a) => a.kind === k);
    const wsol = by('wsol').filter((a) => !a.shut);
    const empty = by('empty').filter((a) => !a.shut);
    const heavy = list.filter((a) => a.extra > 0n && !(a.kind === 'empty' && !a.shut));
    const free = heavy.reduce((n, a) => n + a.extra, 0n) + empty.reduce((n, a) => n + a.whole, 0n);
    if (first) {
      climb($('#cu-num'), free);
      $('#cu-usd').textContent = free > 0n ? money(free) || 'Its price in dollars is not known right now.' : 'Nothing sleeps here.';
      bar([
        ['extra', heavy.reduce((n, a) => n + a.extra, 0n)],
        ['empty', empty.reduce((n, a) => n + a.whole, 0n)],
      ]);
      $('#cu-total').dataset.ready = '1';
    }
    const row = (k, n, v, text) => {
      const r = $(`.cu-row[data-k=${k}]`);
      r.hidden = !n;
      r.querySelector('.cu-count').textContent = text;
      r.querySelector('b').textContent = `${sol(v)} SOL`;
      r.querySelector('input').checked = pick[k];
    };
    const stay = heavy.filter((a) => !burn.has(a.address));
    row(
      'extra',
      stay.length,
      stay.reduce((n, a) => n + a.extra, 0n),
      one(stay.length, 'One account', `${stay.length} accounts`)
    );
    row(
      'empty',
      empty.length,
      empty.reduce((n, a) => n + a.whole, 0n),
      one(empty.length, 'One account', `${empty.length} accounts`)
    );
    row(
      'wsol',
      wsol.length,
      wsol.reduce((n, a) => n + a.whole, 0n),
      one(wsol.length, 'One account, with its deposit', `${wsol.length} accounts, with their deposits`)
    );
    const can = list.filter((a) => (a.kind === 'held' || a.kind === 'piece') && !a.shut);
    $('#cu-burn').hidden = !can.length;
    $('#cu-burn-say').textContent = burn.size
      ? one(burn.size, 'One token chosen', `${burn.size} tokens chosen`)
      : one(
          can.length,
          'One token. Nothing is chosen for you: open to look at it',
          `${can.length} tokens. Nothing is chosen for you: open to look at them`
        );
    const g = [...burn].map((k) => list.find((a) => a.address === k));
    $('#cu-burn-sol').textContent = burn.size ? `${sol(g.reduce((n, a) => n + a.whole, 0n))} SOL` : '';
    const stuck = list.filter((a) => a.shut).length;
    $('#cu-left').hidden = !stuck;
    $('#cu-left').textContent = one(
      stuck,
      'One account cannot be closed: it is frozen, or somebody else has the right to close it. Only its excess comes back.',
      `${stuck} accounts cannot be closed: they are frozen, or somebody else has the right to close them. Only their excess comes back.`
    );
    total();
  }
  function total() {
    const { safe, gone } = chosen();
    const lots = [...C.lots(me.solAddress, safe), ...C.lots(me.solAddress, gone)];
    const fee = lots.reduce((n, l) => n + C.cost(l), 0n);
    const got = sum([...safe, ...gone]);
    $('#cu-back').textContent = `${sol(got)} SOL${money(got) ? ` (${money(got)})` : ''}`;
    $('#cu-fee').textContent = `about ${sol(fee)} SOL`;
    const go = $('#cu-go');
    go.textContent = got > 0n ? `Take back ${sol(got)} SOL` : 'Take it back';
    go.disabled = !(got > 0n) || busy;
    const value = [...burn].reduce((n, k) => {
      const a = list.find((x) => x.address === k);
      const f = facts.get(a.mint);
      return n + (f && f.usd ? (Number(a.amount) / 10 ** a.decimals) * f.usd : 0);
    }, 0);
    $('#cu-word').hidden = !burn.size;
    if (burn.size)
      $('#cu-word-say').textContent =
        value >= 0.01
          ? one(
              burn.size,
              `You are about to destroy one token worth about ${usd(value)}, for good. Type BURN to confirm.`,
              `You are about to destroy ${burn.size} tokens worth about ${usd(value)}, for good. Type BURN to confirm.`
            )
          : one(
              burn.size,
              'You are about to destroy one token, for good. Type BURN to confirm.',
              `You are about to destroy ${burn.size} tokens, for good. Type BURN to confirm.`
            );
    else $('#cu-word-in').value = '';
    return { safe, gone, lots, got, fee };
  }
  for (const r of root.querySelectorAll('.cu-row'))
    r.querySelector('input').addEventListener('change', (e) => {
      pick[r.dataset.k] = e.target.checked;
      draw();
    });

  // ---------------------------------------------------------------- the tokens, one by one
  const worth = (a) => {
    const f = facts.get(a.mint);
    return f && f.usd ? (Number(a.amount) / 10 ** a.decimals) * f.usd : null;
  };
  function line(a) {
    const f = facts.get(a.mint) || {};
    const v = worth(a);
    const li = el('li', 'cu-tok');
    const l = el('label');
    const i = el('input');
    i.type = 'checkbox';
    i.checked = burn.has(a.address);
    i.addEventListener('change', () => {
      if (i.checked) burn.add(a.address);
      else burn.delete(a.address);
      draw();
      $('#cu-clear').hidden = !burn.size;
    });
    const text = el('span', 'cu-what');
    const n = el('strong', '', f.symbol || f.name || 'Token without a name');
    if (f.symbol || f.name) n.translate = false;
    text.append(n);
    if (f.name && f.symbol && f.name !== f.symbol) {
      const m = el('small', '', f.name);
      m.translate = false;
      text.append(m);
    }
    if (f.ad) text.append(el('small', 'cu-ad', 'Its name sends people to a site: never go there.'));
    const q = el('small', 'cu-q');
    const amount = el('span', '', fmtUnits(a.amount, a.decimals, 4));
    amount.translate = false;
    q.append(
      amount,
      document.createTextNode(' '),
      el(
        'span',
        v !== null && v >= 0.01 ? 'cu-value' : '',
        f.mint === undefined
          ? 'Reading…'
          : f.silent
            ? 'Its price is not known right now'
            : v === null
              ? 'No market found'
              : v < 0.01
                ? 'Worth less than $0.01'
                : `Worth about ${usd(v)}`
      )
    );
    text.append(q);
    l.append(
      i,
      FW.tokenMark({ chain: solana, address: a.mint, symbol: f.symbol || '?', extraClass: 'pf-mark' }),
      text,
      el('b', 'mono', `${sol(a.whole)} SOL`)
    );
    li.append(l);
    const foot = el('p', 'cu-tok-foot small');
    const x = el('a', 'mono', `${a.mint.slice(0, 6)}…${a.mint.slice(-4)}`);
    x.href = `${solana.explorer}/token/${a.mint}`;
    x.target = '_blank';
    x.rel = 'noopener noreferrer';
    x.translate = false;
    foot.append(x);
    if (v !== null && v >= 0.01 && root.dataset.trade) {
      const s = el('a', '', 'Sell it instead');
      s.href = `/app/buy?side=sell&chain=501&ca=${a.mint}`;
      foot.append(s);
    }
    li.append(foot);
    return li;
  }
  function tokens() {
    const all = list.filter((a) => !a.shut && (a.kind === 'held' || a.kind === 'piece'));
    const lone = (a) => a.kind === 'piece' && (facts.get(a.mint) || { one: true }).one;
    const rank = (a) => {
      const v = worth(a);
      return v === null ? 0 : v + 1e-9;
    };
    const held = all.filter((a) => !lone(a)).sort((x, y) => rank(x) - rank(y));
    const pieces = all.filter(lone);
    $('#cu-list').replaceChildren(...held.slice(0, shown).map(line));
    $('#cu-more').hidden = held.length <= shown;
    $('#cu-more').textContent = `Show more (${held.length - shown} left)`;
    $('#cu-pieces').hidden = !pieces.length;
    $('#cu-pieces-title').textContent = one(pieces.length, 'One picture or collectible', `${pieces.length} pictures and collectibles`);
    $('#cu-pieces-list').replaceChildren(...pieces.slice(0, 200).map(line));
    $('#cu-clear').hidden = !burn.size;
  }
  let reading = null;
  /** names and prices, sixty at a time, only for someone who opens this part */
  function learn() {
    if (reading) return reading;
    reading = (async () => {
      const mints = [...new Set(list.filter((a) => (a.kind === 'held' || a.kind === 'piece') && !a.shut).map((a) => a.mint))].slice(0, 900);
      tokens();
      for (let i = 0; i < mints.length; i += 60) {
        const part = mints.slice(i, i + 60);
        try {
          for (const t of (await api('POST', '/api/cleanup/tokens', { mints: part })).tokens) facts.set(t.mint, t);
        } catch {
          for (const m of part)
            if (!facts.has(m))
              facts.set(m, {
                mint: m,
                silent: true,
                usd: null,
                name: '',
                symbol: '',
                one: list.some((a) => a.mint === m && a.kind === 'piece'),
              });
        }
        tokens();
      }
      $('#cu-burn').dataset.ready = '1';
    })();
    return reading;
  }
  $('#cu-burn').addEventListener('toggle', () => {
    if ($('#cu-burn').open) learn();
  });
  $('#cu-more').addEventListener('click', () => {
    shown += 40;
    tokens();
  });
  $('#cu-all').addEventListener('click', async () => {
    $('#cu-all').disabled = true;
    await learn();
    for (const a of list) {
      const f = facts.get(a.mint);
      if (a.kind === 'held' && !a.shut && f && !f.silent && f.usd === null && !f.known) burn.add(a.address);
    }
    $('#cu-all').disabled = false;
    tokens();
    draw();
  });
  $('#cu-clear').addEventListener('click', () => {
    burn.clear();
    tokens();
    draw();
  });

  // ---------------------------------------------------------------- signing and sending
  const STATE = {
    wait: ['Waiting', 'neutral'],
    check: ['Checking…', 'neutral'],
    send: ['On its way…', 'neutral'],
    done: ['Back in your wallet', 'safe'],
    left: ['Left as it is', 'danger'],
    unsure: ['Not confirmed yet', 'danger'],
  };
  function lotLine(k, n) {
    const li = el('li');
    const t = el('span', 'cu-what');
    t.append(el('strong', '', `Group ${k + 1}`), el('small', '', one(n, 'One account', `${n} accounts`)));
    const b = el('b', 'mono');
    const s = el('span', 'stamp');
    li.append(t, b, s);
    const set = (state, why, v) => {
      const [w, c] = STATE[state];
      li.dataset.state = state;
      s.textContent = w;
      s.className = `stamp stamp-${c}`;
      if (v !== undefined) b.textContent = `${sol(v)} SOL`;
      if (why) t.append(el('small', 'cu-why', why));
    };
    set('wait');
    return { li, set };
  }
  const WHY = {
    poor: 'There is not enough SOL in this wallet for the network fee.',
    other: 'The network answers something else than what this page says. Nothing was signed.',
    silent: 'The network did not answer. Nothing was signed.',
    refused: 'The network refuses it. Nothing was signed.',
  };
  /** one group: tried until the network accepts it whole, then signed. An account that cannot close gives its excess, or is set aside: the others go on */
  async function group(key, items, ui) {
    let l = items;
    let again = 1;
    let aside = 0;
    let half = 0;
    ui.set('check');
    for (let n = 0; n < 40 && l.length; n += 1) {
      const { blockhash } = (await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }])).value;
      const r = await C.rehearse({ me: me.solAddress, items: l, blockhash, rpc });
      if (!r.ok) {
        if (r.item) {
          const light = r.item.what !== 'extra' && r.item.a.extra > 0n;
          l = l.flatMap((i) => (i !== r.item ? [i] : light ? [{ what: 'extra', a: i.a }] : []));
          if (light) half += 1;
          else {
            aside += 1;
            if (r.item.a.extra > 0n && r.item.what === 'extra' && half) half -= 1;
          }
          continue;
        }
        if (again && r.why !== 'poor') {
          again -= 1;
          await nap(1500);
          continue;
        }
        ui.set('left', WHY[r.why]);
        return { back: 0n, aside: aside + l.length, poor: r.why === 'poor' };
      }
      const t = C.sign(key.secret, me.solAddress, l, blockhash);
      const seen = C.decode(t.base64);
      if (!seen || seen.owner !== me.solAddress) throw new Error('Not what was announced.');
      ui.set('send', null, r.back);
      if (!(await P.sent({ b64: t.base64, hash: t.signature }))) {
        ui.set('left', WHY.refused);
        return { back: 0n, aside: aside + l.length };
      }
      ui.set(
        'done',
        aside
          ? one(
              aside,
              'One account was refused by the network: it stays as it is.',
              `${aside} accounts were refused by the network: they stay as they are.`
            )
          : half
            ? one(
                half,
                'One account could not be closed: only its excess came back.',
                `${half} accounts could not be closed: only their excess came back.`
              )
            : null,
        r.back
      );
      return { back: r.back, aside };
    }
    ui.set('left', WHY.refused);
    return { back: 0n, aside };
  }
  $('#cu-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const err = $('#cu-error');
    err.replaceChildren();
    const { safe, gone, lots, got } = total();
    if (!(got > 0n)) {
      err.textContent = 'Choose something first.';
      return;
    }
    if (gone.length && $('#cu-word-in').value.trim().toUpperCase() !== 'BURN') {
      err.textContent = 'To destroy tokens, type the word BURN first. Or choose none of them.';
      $('#cu-burn').open = true;
      $('#cu-word-in').focus();
      return;
    }
    if (coin < C.cost(lots[0])) {
      err.append(
        el('span', '', 'There is not enough SOL in this wallet for the network fee. You need about 0.001 SOL.'),
        document.createTextNode(' ')
      );
      if (root.dataset.trade) {
        const a = el('a', '', 'Get gas');
        a.href = '/app/gas?to=501';
        err.append(a);
      }
      return;
    }
    const pw = $('#password').value;
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      $('#password').focus();
      return;
    }
    busy = true;
    FW.setBusy(e.target, true);
    let key;
    try {
      key = await P.keyOf(pw, me.solAddress, PAGE, me.main);
    } catch (x) {
      err.textContent = x.message;
      busy = false;
      FW.setBusy(e.target, false);
      draw();
      return;
    }
    $('#password').value = '';
    const ui = lots.map((l, k) => lotLine(k, l.length));
    $('#cu-lots').replaceChildren(...ui.map((u) => u.li));
    $('#cu-form').hidden = true;
    $('#cu-run').hidden = false;
    $('#cu-run').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    back = 0n;
    let aside = 0;
    let over = 0;
    let unsure = 0;
    let poor = false;
    const step = () => {
      $('#cu-track').style.width = `${Math.round((100 * over) / lots.length)}%`;
    };
    step();
    const work = async (k) => {
      try {
        if (poor) {
          ui[k].set('left', WHY.poor);
          return;
        }
        const r = await group(key, lots[k], ui[k]);
        back += r.back;
        aside += r.aside;
        poor = poor || !!r.poor;
      } catch (x) {
        if (x.unsure || /has not answered yet/.test(x.message)) {
          unsure += 1;
          ui[k].set('unsure', 'It may have left. Look again in a minute: what is left shows here again.');
        } else {
          aside += lots[k].length;
          ui[k].set('left', x.message);
        }
      } finally {
        over += 1;
        step();
      }
    };
    await work(0);
    let next = 1;
    await Promise.all(
      [0, 1, 2].map(async () => {
        while (next < lots.length) {
          const k = next;
          next += 1;
          await work(k);
        }
      })
    ); // the first one alone: it brings the SOL that pays for the others
    busy = false;
    FW.setBusy(e.target, false);
    $('#cu-run-title').textContent = back > 0n ? 'Done' : 'Nothing came back';
    $('#cu-run-say').textContent = unsure
      ? 'The network has not confirmed everything yet. Look again in a minute.'
      : aside
        ? one(aside, 'One account stays as it is: the network refused it.', `${aside} accounts stay as they are: the network refused them.`)
        : 'The deposits are in your wallet, as ordinary SOL.';
    $('#cu-after').hidden = false;
    $('#cu-share').hidden = back < 1_000_000n;
    if (back > 0n) {
      $('#cu-total').classList.add('is-done');
      $('#cu-cap').textContent = 'Back in your wallet';
      climb($('#cu-num'), back);
      $('#cu-usd').textContent = money(back) || '';
      $('#cu-bar').replaceChildren();
    }
  });
  $('#cu-again').addEventListener('click', () => location.reload());
  /** the amount alone, never the address */
  const short = (raw) => {
    const v = Number(raw) / 1e9;
    return String(v >= 1 ? Math.floor(v * 100) / 100 : Math.floor(v * 10_000) / 10_000);
  };
  $('#cu-share').addEventListener('click', () => {
    const n = short(back);
    const u = new URL('https://x.com/intent/post');
    u.searchParams.set(
      'text',
      `I just took back ${n} SOL that was sleeping in my old Solana token accounts. It was mine all along, and Fort Wallet kept nothing of it. How much sleeps in yours?`
    );
    u.searchParams.set('url', `https://www.fortwallet.app/cleanup?got=${n}`);
    window.open(u.href, '_blank', 'noopener,noreferrer');
  });

  async function load() {
    const v = await api('GET', '/api/cleanup/solana');
    price = v.usd;
    each = v.each;
    coin = BigInt(v.coin);
    list = v.accounts.map(wide).map((a) => C.sort(a, BigInt((128 + a.size) * each)));
    draw(true);
    const any = list.some((a) => a.extra > 0n || a.kind === 'wsol' || !a.shut);
    $('#cu-form').hidden = !any;
    const none = $('#cu-none');
    if (!any) {
      none.hidden = false;
      none.textContent = list.length
        ? 'Everything is already as light as it can be. Solana still has to lower this deposit twice: on that day, a message in your alerts tells you what comes back.'
        : 'This wallet has no token account on Solana, so no deposit sleeps here.';
    } else if (v.more) {
      none.hidden = false;
      none.textContent = `This wallet has ${(v.more + v.accounts.length).toLocaleString('en-US')} token accounts. The ${v.accounts.length.toLocaleString('en-US')} that give the most are here: once they are done, the others follow.`;
    }
    root.dataset.ready = '1';
  }
  async function others() {
    const { wallets } = await api('GET', '/api/cleanup/wallets');
    const l = wallets.filter((w) => w.back && BigInt(w.back) >= 1_000_000n);
    if (!l.length) return;
    $('#cu-others').hidden = false;
    $('#cu-others-list').replaceChildren(
      ...l.map((w) => {
        const li = el('li');
        const d = el('div');
        d.append(M.label(w), el('span', 'small muted', `${sol(BigInt(w.back))} SOL sleep there`));
        const b = el('button', 'btn btn-neutral btn-sm', 'Open it');
        b.type = 'button';
        b.addEventListener('click', () => {
          b.disabled = true;
          M.use(w.id, '/app/cleanup').catch((x) => {
            b.disabled = false;
            FW.toast(x.message);
          });
        });
        li.append(d, b);
        return li;
      })
    );
  }

  // ---------------------------------------------------------------- the other networks
  const E =
    window.ethers &&
    new window.ethers.Interface([
      'function withdraw(uint256)',
      'function approve(address,uint256) returns (bool)',
      'function allowance(address,address) view returns (uint256)',
    ]);
  const ZERO = `0x${'0'.repeat(40)}`;
  const jobs = [];
  const byId = new Map();
  const say = (n) => (n > 0 && n < 0.01 ? 'less than $0.01' : `about ${usd(n)}`);
  function job(net, x) {
    const c = byId.get(net.id);
    const wrap = !x.symbol;
    const cost = wrap ? net.fee.unwrap : net.fee.sell;
    const li = el('li', 'cu-tok');
    const l = el('label');
    const i = el('input');
    i.type = 'checkbox';
    i.checked = wrap;
    const poor = net.coin !== null && (Number(net.coin) / 1e18) * net.coinUsd < cost;
    const sym = wrap ? `W${net.symbol}` : x.symbol;
    const text = el('span', 'cu-what');
    const n = el('strong', '', `${fmtUnits(x.raw, wrap ? 18 : x.decimals, 6)} ${sym}`);
    n.translate = false;
    text.append(
      n,
      el('small', '', wrap ? `Becomes ordinary ${net.symbol} again, one for one` : `Sold for ${net.symbol}, at the price of the moment`)
    );
    const state = el('small', 'cu-q');
    const reset = () => {
      state.textContent = `${say(x.usd)}, and a network fee of ${say(cost)}`;
    };
    reset();
    text.append(state);
    const mark = FW.tokenMark({ chain: c, address: x.token, symbol: sym, extraClass: 'pf-mark' });
    l.append(i, mark, text);
    li.append(l);
    if (poor) {
      i.checked = false;
      i.disabled = true;
      const p = el('p', 'cu-tok-foot small');
      const a = el('a', '', 'Get gas');
      a.href = `/app/gas?to=${net.id}`;
      p.append(el('span', '', `You need a little ${net.symbol} on ${net.name} to pay the fee.`), document.createTextNode(' '), a);
      li.append(p);
    }
    const j = {
      net,
      x,
      wrap,
      c,
      sym,
      input: i,
      say: (t, cls) => {
        state.textContent = t;
        state.className = `cu-q ${cls || ''}`;
      },
      done: false,
    };
    i.addEventListener('change', tally);
    jobs.push(j);
    return li;
  }
  function tally() {
    const l = jobs.filter((j) => j.input.checked && !j.done);
    $('#cu-evm-sign').hidden = !jobs.some((j) => !j.input.disabled && !j.done);
    const b = $('#cu-evm-go');
    b.disabled = !l.length || busy;
    b.textContent = l.length ? one(l.length, 'Recover this one', `Recover these ${l.length}`) : 'Choose something first';
  }
  $('#cu-evm-look').addEventListener('click', async () => {
    const b = $('#cu-evm-look');
    b.disabled = true;
    b.textContent = 'Reading your other networks…';
    const err = $('#cu-evm-error');
    err.textContent = '';
    $('#cu-evm-form').hidden = false;
    try {
      const { networks } = await api('GET', '/api/cleanup/evm');
      jobs.length = 0;
      const out = [];
      const silent = networks.filter((n) => n.silent || n.noPrice).map((n) => n.name);
      for (const n of networks.filter((x) => !x.silent && !x.noPrice)) {
        if (!n.wrapped && !n.small.length && !n.tiny && !n.traps) continue;
        const s = el('section', 'cu-net');
        const h = el('h3');
        h.append(FW.netLabel(byId.get(n.id), n.name, 20));
        s.append(h);
        const ul = el('ul', 'cu-list');
        if (n.wrapped) ul.append(job(n, n.wrapped));
        for (const x of n.small) ul.append(job(n, x));
        if (ul.childElementCount) s.append(ul);
        if (n.tiny)
          s.append(
            el(
              'p',
              'small muted',
              one(
                n.tiny,
                'One token is worth less than the fee of its sale: left alone.',
                `${n.tiny} tokens are worth less than the fee of their sale: left alone.`
              )
            )
          );
        if (n.traps)
          s.append(
            el(
              'p',
              'small muted',
              one(
                n.traps,
                'One token may be a trap: never touched, not even to sell it.',
                `${n.traps} tokens may be traps: never touched, not even to sell them.`
              )
            )
          );
        out.push(s);
      }
      if (!jobs.length) out.push(el('p', 'note-box', 'Nothing there is worth its network fee today.'));
      if (silent.length) out.push(el('p', 'small muted', `Not read this time: ${silent.join(', ')}.`));
      $('#cu-evm-nets').replaceChildren(...out);
      b.hidden = true;
      tally();
      FW.unlock.hint($('#cu-pass2'));
      $('#cu-evm').dataset.ready = '1';
    } catch (x) {
      err.textContent = x.message;
      b.disabled = false;
      b.textContent = 'Look on the other networks';
    }
  });
  /** the coin comes back, one for one */
  async function unwrap(w, j) {
    const p = FW.provider(j.net.id);
    const tx = { to: j.x.token, data: E.encodeFunctionData('withdraw', [BigInt(j.x.raw)]) };
    const gas = await p.estimateGas({ from: me.address, ...tx }).catch(() => {
      throw new Error('The network says that this would fail. Nothing was sent.');
    });
    j.say('On its way…');
    const s = await w.connect(p).sendTransaction({ ...tx, gasLimit: (gas * 13n) / 10n, chainId: j.net.id });
    const r = await p.waitForTransaction(s.hash, 1, 180_000);
    if (!r || r.status !== 1) throw new Error('The network refused this transaction.');
    return `Done: it is ordinary ${j.net.symbol} again`;
  }
  const fresh = (j) =>
    api(
      'GET',
      `/api/trade/quote?${new URLSearchParams({ fromChain: j.net.id, toChain: j.net.id, fromToken: j.x.token, toToken: j.c.nativeAlias || ZERO, fromAmount: j.x.raw, slippage: j.x.known ? 0.01 : 0.03 })}`
    ).then((r) => r.quote);
  /** a sale: a fresh price, what is left once the fees are paid, a permission for this exact amount, then the sale */
  async function sell(w, j) {
    const id = j.net.id;
    const p = FW.provider(id);
    const nativeTo = j.c.nativeAlias || ZERO;
    const look = async () => {
      const q = await fresh(j);
      const e = q.estimate;
      if (q.direct) {
        const bad = window.FWDex.verify(q, {
          chainId: id,
          fromToken: j.x.token,
          toToken: nativeTo,
          nativeAlias: j.c.nativeAlias,
          amount: String(j.x.raw),
          slippage: q.action.slippage,
          me: me.address,
        });
        if (bad || q.direct.byUser) throw new Error('This trade is not what you asked for. Nothing was signed.');
      }
      if (String(e.fromAmount) !== String(j.x.raw)) throw new Error('This trade is not what you asked for. Nothing was signed.');
      return q;
    };
    j.say('Asking for a price…');
    let q = await look();
    const net = (y) => {
      const out = Number(y.estimate.toAmountUSD || 0);
      const gas = (y.estimate.gasCosts || []).reduce((n, g) => n + Number(g.amountUSD || 0), 0);
      return { out, left: out - gas * 1.4, lost: 1 - out / (Number(y.estimate.fromAmountUSD) || j.x.usd) };
    };
    const v = net(q);
    if (!(v.left > 0)) return { left: 'Left alone: its sale would cost more than it gives' };
    if (v.lost > 0.15) return { left: 'Left alone: too much of its value would be lost in the sale' };
    const s = w.connect(p);
    let nonce;
    const pay = q.estimate.approvalToken || j.x.token;
    const spender = q.estimate.approvalAddress;
    if (spender) {
      const now = BigInt(
        (await p.call({ to: pay, data: E.encodeFunctionData('allowance', [me.address, spender]) }).catch(() => '0x0')) || '0x0'
      );
      if (now < BigInt(j.x.raw)) {
        j.say('Permission for the exact amount…');
        const a = await s.sendTransaction({ to: pay, data: E.encodeFunctionData('approve', [spender, BigInt(j.x.raw)]), chainId: id });
        const r = await p.waitForTransaction(a.hash, 1, 180_000);
        if (!r || r.status !== 1) throw new Error('The approval failed. Nothing was traded.');
        nonce = a.nonce + 1;
        const q2 = await look();
        if (q2.estimate.approvalAddress === spender) q = q2;
      }
    }
    const t = q.transactionRequest;
    const v2 = net(q);
    if (v2.lost > 0.15) return { left: 'Left alone: too much of its value would be lost in the sale' };
    const need = await p.estimateGas({ from: me.address, to: t.to, data: t.data, value: t.value || 0 }).catch(() => {
      throw new Error('The network says that this sale would fail. Nothing was sold.');
    });
    j.say('On its way…');
    const sent = await s.sendTransaction({
      to: t.to,
      data: t.data,
      value: t.value ? BigInt(t.value) : 0n,
      gasLimit: FW.gasFor(t.gasLimit, need),
      chainId: id,
      ...(nonce === undefined ? {} : { nonce }),
    });
    const got = `${fmtUnits(q.estimate.toAmount, 18, 6)} ${j.net.symbol}`;
    api('POST', '/api/trade/record', {
      chainId: id,
      hash: sent.hash,
      label: `${fmtUnits(j.x.raw, j.x.decimals, 6)} ${j.sym} → ${got}`,
      watch: { chainId: id, token: nativeTo, symbol: j.net.symbol, decimals: 18 },
      trade: {
        from: {
          chainId: id,
          token: j.x.token,
          symbol: j.sym,
          decimals: j.x.decimals,
          amount: String(j.x.raw),
          usd: Number(q.estimate.fromAmountUSD) || null,
        },
        to: {
          chainId: id,
          token: nativeTo,
          symbol: j.net.symbol,
          decimals: 18,
          amount: String(q.estimate.toAmount),
          usd: Number(q.estimate.toAmountUSD) || null,
        },
      },
    }).catch(() => {});
    const r = await p.waitForTransaction(sent.hash, 1, 180_000);
    if (!r || r.status !== 1) throw new Error('The network refused this sale. Your tokens did not move.');
    return `Sold for ${got}`;
  }
  $('#cu-evm-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const err = $('#cu-evm-error');
    err.textContent = '';
    const l = jobs.filter((j) => j.input.checked && !j.done);
    if (!l.length) return;
    const pw = $('#cu-pass2').value;
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      $('#cu-pass2').focus();
      return;
    }
    busy = true;
    tally();
    for (const j of jobs) j.input.disabled = true;
    let w;
    try {
      w = await FW.unlock.wallet(pw, me.address);
    } catch (x) {
      err.textContent = x.message;
      busy = false;
      for (const j of jobs) j.input.disabled = j.done;
      tally();
      return;
    }
    $('#cu-pass2').value = '';
    for (const j of l) {
      try {
        const r = await (j.wrap ? unwrap(w, j) : sell(w, j));
        if (r.left) j.say(r.left);
        else j.say(r, 'cu-ok');
        j.done = true;
        j.input.checked = false;
      } catch (x) {
        j.say(x.shortMessage || x.message, 'cu-why');
        if (x.unsure) {
          j.done = true;
          j.input.checked = false;
        }
      }
    }
    busy = false;
    for (const j of jobs) j.input.disabled = j.done;
    tally();
  });

  (async () => {
    [me, chains] = await Promise.all([api('GET', '/api/me'), FW.getChains()]);
    solana = chains.solana;
    for (const c of chains.chains) byId.set(c.id, c);
    $('#cu-evm').hidden = !me.address;
    if (!solana || !me.solAddress) {
      $('#cu-total').hidden = true;
      const n = $('#cu-none');
      n.hidden = false;
      n.textContent =
        PAGE === 'main'
          ? 'Your Solana wallet is not activated yet: one press on your wallet page is enough.'
          : 'This wallet has no address on Solana. Look on its other networks below, or choose another wallet at the top of the page.';
      root.dataset.ready = '1';
    } else {
      FW.unlock.hint($('#password'));
      await load();
    }
    others().catch(() => {});
  })().catch((x) => {
    $('#cu-num').textContent = '…';
    $('#cu-usd').textContent = x.message;
    root.dataset.ready = 'error';
  });
})();
