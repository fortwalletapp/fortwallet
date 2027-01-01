'use strict';
// Pockets to claim from (lib/claims.js, evm/src/FortClaim.sol, solana/pocket), the side of the person who opens one, on the page of the shared pockets: any coin or token of the wallet goes in, a
// maximum for each wallet, and whoever comes first takes it. The page tries the contract first, and shows everything before anything is signed. The key of a link is made here, from the key of
// the wallet that opens the pocket (claimlib.js): it is written after the # of the link, and never leaves this device in any other way.
(function () {
  const FW = window.FW;
  const { $, api, usd, fmtUnits, parseUnits, readNum, unclear, toast } = FW;
  const { ethers } = window;
  const C = window.FWClaim;
  if (!C || !$('#cl-new')) return;
  const SP = window.FWPocketSol;
  const S = window.FWSol;
  const M = window.FWWallets;
  const ABI = new ethers.Interface(C.ABI);
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const low = (a) => (/^0x/i.test(a || '') ? String(a).toLowerCase() : String(a || ''));
  const same = (a, b) => low(a) === low(b);
  const ICONS = { ok: '✓', info: 'i', warn: '!', block: '×' };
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
  const btn = (text, cls, run) => {
    const b = el('button', `btn btn-sm ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
  const wait = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  const plain = (raw, d) => window.FWPay.dec(raw, d);
  const day = (t) => new Date(t).toLocaleDateString(document.documentElement.lang || undefined, { dateStyle: 'medium' });
  const when = (t) => new Date(t).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const said = (raw, p) => `${fmtUnits(BigInt(raw), p.decimals, 6)} ${p.symbol}`;
  const copy = async (b, text) => {
    await navigator.clipboard.writeText(text);
    const t = b.textContent;
    b.textContent = 'Copied';
    setTimeout(() => {
      b.textContent = t;
    }, 1500);
  };
  const ZERO = { token: C.COIN, amount: 0n, to: C.COIN };
  const n0 = (x) => Number(x).toLocaleString(document.documentElement.lang || 'en-US');
  const mintOf = (t) => (t === 'native' ? S.xpay.SYSTEM : t);
  const tpOf = (n) => (Number(n) === 22 ? S.xpay.TOKEN22 : S.xpay.TOKEN);

  let all = null;
  let me = null;
  let bag = new Map();
  let price = null;
  let plan = null;
  let wanted = null;
  let hold = null;
  let value = () => {};
  /* writes what the amount is worth again */ const net = () =>
    all.networks.find((n) => n.chainId === Number($('#cl-net').value)) || all.networks[0];
  const have = () => {
    const l = bag.get(net().chainId) || [];
    const o = net().ours;
    const m = o && l.find((x) => same(x.token, o.token));
    if (!m) return l;
    m.ours = true;
    return [m, ...l.filter((x) => x !== m)];
  };
  /* our own token first, for someone who has some */ const money = () =>
    have().find((m) => m.token === $('#cl-money').value) || have()[0] || null;
  const raw = (text, d) => {
    const n = readNum(text);
    if (n === null) return null;
    try {
      const v = parseUnits(n, d);
      return v > 0n ? v : null;
    } catch {
      return null;
    }
  };
  const TWO = 'This amount can be read two ways (one, or one thousand). Write it without a comma.';

  // ---------------------------------------------------------------- the link
  const page = (p) => `${location.origin}/claim/${p.id}`;
  /** the key of the link of this pocket, made from the key of the wallet that opened it: { secret, address } */
  function keyFor(w, chainSol, salt) {
    const secret = C.linkKey(ethers, chainSol ? FW.unlock.sol(w).secret : w.privateKey, salt);
    return { secret, address: chainSol ? S.xpay.addressOf(ethers.getBytes(secret)) : ethers.computeAddress(secret) };
  }
  function sharing(url) {
    const w = el('div', 'rq-link');
    const q = el('div', 'qr');
    q.append(window.FWPay.qr(url));
    const t = el('p', 'mono small rq-url', url);
    t.translate = false;
    const row = el('div', 'cta-row');
    row.append(btn('Copy the link', 'btn-safe', (b) => copy(b, url).catch(() => {})));
    if (navigator.share) row.append(btn('Share', 'btn-neutral', () => navigator.share({ title: 'Fort Wallet', url }).catch(() => {})));
    w.append(q, t, row);
    return w;
  }

  // ---------------------------------------------------------------- the form
  const fare = () => {
    const p = price && price.price;
    return p ? (p.ticket ? { ...p, ways: [] } : p) : { usd: 0, ways: [] };
  };
  const coinName = (w) => (w.ours ? `$${w.symbol}` : w.symbol);
  const amountOf = (w) => `${fmtUnits(BigInt(w.raw), w.decimals, 6)} ${coinName(w)}`;
  const holds = (t) => {
    const m = have().find((x) => same(x.token, t));
    return m ? BigInt(m.balance) : 0n;
  };
  const chosen = () => {
    const l = fare().ways;
    const m = money();
    const can = (w) => holds(w.token) >= BigInt(w.raw) + (m && same(w.token, m.token) ? raw($('#cl-amount').value, m.decimals) || 0n : 0n);
    return l.find((w) => w.token === wanted) || l.find((w) => w.ours && can(w)) || l.find((w) => !w.ours && can(w)) || l[0] || null;
  };
  function ways() {
    const c = fare();
    $('#cl-cost').hidden = !c.ways.length;
    FW.payElse($('#cl-cost'), {
      what: c.counter,
      title: 'Pay for one pocket',
      ticket: c.ticket,
      fort: (c.ways.find((w) => w.ours) || {}).symbol ? '' : c.symbol ? `$${c.symbol}` : '',
      done: load,
    });
    if (!c.ways.length) return;
    const now = chosen();
    $('#cl-ways').replaceChildren(
      ...c.ways.map((w) => {
        const l = el('label', 'pk-way');
        const i = el('input');
        i.type = 'radio';
        i.name = 'cl-way';
        i.value = w.token;
        i.checked = w === now;
        i.addEventListener('change', () => {
          wanted = w.token;
          ways();
        });
        const b = el('span', 'pk-way-text');
        const h = el('span', 'pk-way-top');
        const t = el('strong', '', amountOf(w));
        t.translate = false;
        h.append(t);
        if (w.off) h.append(el('span', 'stamp stamp-safe', `You save ${w.off}%`));
        b.append(h, el('small', '', w.off ? `Worth ${usd(w.usd)} right now, instead of ${usd(c.usd)}` : 'In dollars, on the same network'));
        l.append(i, b);
        return l;
      })
    );
    const h = holds(now.token);
    const m = money();
    const need = BigInt(now.raw) + (m && same(now.token, m.token) ? raw($('#cl-amount').value, m.decimals) || 0n : 0n);
    $('#cl-have').textContent =
      `You have ${fmtUnits(h, now.decimals, 6)} ${coinName(now)}.${h < need ? ` You need ${fmtUnits(need, now.decimals, 6)}.` : ''}`;
  }
  /** what the numbers mean, said under them */
  function sum() {
    const m = money();
    const a = m && raw($('#cl-amount').value, m.decimals);
    const b = m && raw($('#cl-most').value, m.decimals);
    const t = $('#cl-sum');
    t.textContent = '';
    if (a && b) {
      const k = C.places(a, b);
      const part = C.partOf(b);
      t.append(
        el(
          'span',
          '',
          k > 0
            ? k === 1
              ? 'Enough for one wallet that takes its maximum.'
              : `Enough for ${n0(k)} wallets that take their maximum.`
            : 'This is less than the maximum of one wallet.'
        ),
        ' ',
        el('span', '', `A wallet that takes ${said(b, m)} receives ${said(b - part, m)}: 0.25% goes to Fort Wallet.`)
      );
    }
    value();
    ways();
  }
  async function load() {
    const m = money();
    price = null;
    const n = net();
    $('#cl-hold-box').hidden = !!n.sol;
    if (!m) {
      $('#cl-error').textContent = '';
      sum();
      return;
    }
    for (const id of ['#cl-unit', '#cl-unit2']) FW.amountUnit($(id), m.symbol, n.chainId, m.token);
    $('#cl-error').textContent = '';
    sum();
    try {
      const t = await api('GET', `/api/claims/terms?chain=${n.chainId}&token=${m.token}`);
      if (money() === m) {
        price = t;
        known(m, t);
      }
    } catch (x) {
      if (money() === m) $('#cl-error').textContent = x.message;
    }
    sum();
  }
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  /** a token that no list knows is shown by its address, until the network has said its name */ const label = (m) =>
    `${m.known === false ? short(m.token) : m.ours ? `$${m.symbol}` : m.symbol} · ${fmtUnits(BigInt(m.balance), m.decimals, 6)}`;
  /** what the network says of this token counts, not what a list says */
  function known(m, t) {
    if (t.usd) m.usd = t.usd;
    if (!t.coin || m.token === 'native') return;
    Object.assign(m, { symbol: t.coin.symbol, decimals: t.coin.decimals, tp: t.coin.tp || 0, known: true });
    const o = [...$('#cl-money').options].find((x) => x.value === m.token);
    if (o) o.textContent = label(m);
    for (const id of ['#cl-unit', '#cl-unit2']) FW.amountUnit($(id), m.symbol, net().chainId, m.token);
  }
  function moneys(keep = '') {
    const l = have();
    $('#cl-money').replaceChildren(
      ...l.map((m) => {
        const o = el('option', '', label(m));
        o.value = m.token;
        o.translate = false;
        return o;
      })
    );
    if (l.some((m) => m.token === keep)) $('#cl-money').value = keep;
    $('#cl-nothing').hidden = l.length > 0;
    $('#cl-fields').hidden = !l.length;
    return load();
  }
  /** the coins and the tokens of this wallet, by network: the ones worth the most first */
  function sort(r, whole = true) {
    const was = bag;
    if (whole) bag = new Map();
    for (const c of (r && r.chains) || []) {
      const old = new Map((was.get(c.chainId) || []).map((m) => [m.token, m]));
      const l = c.assets
        .filter((a) => BigInt(a.balance || 0) > 0n)
        .map((a) => ({
          token: a.token || 'native',
          symbol: a.symbol,
          name: a.name,
          decimals: a.decimals,
          balance: a.balance,
          known: a.symbol !== 'Unknown token',
          usd: a.usd || null,
          worth: a.usd ? (Number(a.balance) / 10 ** a.decimals) * a.usd : 0,
        }))
        .map((n) => {
          const o = old.get(n.token);
          if (!o) return n;
          /* the same object when it was already there: what was read about it stays */ o.balance = n.balance;
          o.worth = n.worth;
          if (n.usd) o.usd = n.usd;
          return o;
        });
      l.sort((a, b) => b.worth - a.worth || (a.token === 'native' ? -1 : 0));
      bag.set(c.chainId, l);
    }
  }
  const who = () => (document.querySelector('input[name="cl-who"]:checked') || {}).value || 'link';
  const step = (name) => {
    for (const s of ['form', 'review', 'work', 'done']) $(`#cl-${s}`).hidden = s !== name;
    $('#cl-new').scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  /** a token that one must hold to claim: read on the network when its address is complete */
  async function needing() {
    const a = $('#cl-hold').value.trim();
    hold = null;
    const say = $('#cl-hold-say');
    say.textContent = '';
    if (!a) return;
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) {
      say.textContent = 'This is not the address of a token.';
      return;
    }
    try {
      const t = await api('GET', `/api/claims/token?chain=${net().chainId}&address=${a}`);
      if ($('#cl-hold').value.trim() === a) {
        hold = t;
        say.textContent = `This token is ${t.symbol}.`;
        FW.amountUnit($('#cl-unit3'), t.symbol, net().chainId, t.token);
      }
    } catch (x) {
      say.textContent = x.message;
    }
  }

  async function examine() {
    // -> everything that will be signed, and what has to be said about it
    await now();
    const n = net();
    const m = money();
    if (!m) throw new Error('There is nothing in this wallet on this network.');
    {
      const t = await api('GET', `/api/claims/terms?chain=${n.chainId}&token=${m.token}`);
      price = t;
      known(m, t);
      ways();
    }
    const num = (id, words) => {
      const v = raw($(id).value, m.decimals);
      if (v === null) throw new Error(unclear($(id).value) ? TWO : words);
      return v;
    };
    const amount = num('#cl-amount', 'Write how much you put in.');
    const most = num('#cl-most', 'Write the most that one wallet can take.');
    if (most > amount) throw new Error('One wallet cannot take more than what you put in.');
    if (all.most !== null && price.usd && Number(plain(amount, m.decimals)) * price.usd > all.most)
      throw new Error(`During the test, a pocket holds ${usd(all.most)} at most.`);
    const name = $('#cl-name').value.trim();
    if (name.length < 2) throw new Error('Write your name, so that people know who opened this pocket.');
    let from = 0;
    if ($('#cl-from').value === 'date') {
      const t = new Date($('#cl-date').value).getTime();
      if (!Number.isFinite(t)) throw new Error('Choose the day and the time when it starts.');
      if (t < Date.now()) throw new Error('This date has passed. Choose another one.');
      from = Math.floor(t / 1000);
    }
    const days = Number($('#cl-back').value);
    const start = from || Math.floor(Date.now() / 1000);
    const backFrom = days ? start + days * 86400 : 0;
    const link = who() === 'link';
    let need = null;
    if (!n.sol && $('#cl-hold').value.trim()) {
      if (!hold) await needing();
      if (!hold) throw new Error('The token that people must hold was not found. Check its address, or leave it empty.');
      const v = raw($('#cl-atleast').value, hold.decimals);
      if (v === null) throw new Error('Write how much of this token people must hold.');
      need = { ...hold, atLeast: v };
    }
    const way = chosen();
    const to = fare().to;
    const salt = BigInt(ethers.hexlify(ethers.randomBytes(n.sol ? 8 : 32)));
    const o = {
      n,
      m,
      amount,
      most,
      from,
      backFrom,
      link,
      need,
      way,
      to,
      salt,
      name,
      note: $('#cl-text').value.trim(),
      coin: m.token === 'native',
    };
    const dollar = way ? BigInt(way.raw) : 0n;
    const both = way && same(way.token, m.token);
    const inside = holds(m.token);
    if (!o.coin && inside < amount + (both ? dollar : 0n))
      throw new Error(`You have ${said(inside, m)} on ${n.name}: not enough for this pocket${both ? ' and its price' : ''}.`);
    if (way && !both && holds(way.token) < dollar)
      throw new Error(
        `You have ${fmtUnits(holds(way.token), way.decimals, 6)} ${coinName(way)} on ${n.name}. Opening a pocket costs ${amountOf(way)}.`
      );
    if (n.sol)
      return {
        ...o,
        ...(await SP.examineClaim({
          program: n.factory,
          till: n.till,
          me: me.solAddress,
          ...o,
          key: link ? S.xpay.addressOf(ethers.randomBytes(32)) : null,
          terms: price.sol,
        })),
      };
    const pr = FW.provider(n.chainId);
    const rules = {
      token: o.coin ? C.COIN : m.token,
      most,
      from,
      backFrom,
      key: link ? ethers.Wallet.createRandom().address : C.COIN,
      hold: need ? need.token : C.COIN,
      atLeast: need ? need.atLeast : 0n,
    };
    const s = ethers.toBeHex(salt, 32);
    const trial = { to: n.factory, data: ABI.encodeFunctionData('open', [rules, s, 0n, ZERO]), value: o.coin ? amount : 0n };
    let pocket;
    let gas;
    try {
      [pocket, gas] = await Promise.all([
        pr.call({ from: me.address, ...trial }).then((x) => ABI.decodeFunctionResult('open', x)[0]),
        pr.estimateGas({ from: me.address, ...trial }),
      ]);
    } catch (x) {
      throw new Error(
        /insufficient|funds/i.test(x.message)
          ? `You need a little ${n.symbol} on ${n.name} for the network fee.`
          : 'The network refuses this pocket. Check it, then try again.'
      );
    }
    const moves = [...(o.coin ? [] : [[m.token, pocket, amount]]), ...(way ? [[way.token, to, dollar]] : [])];
    const allow = new Map();
    for (const [t, , v] of moves) allow.set(low(t), (allow.get(low(t)) || 0n) + v);
    let more = 0n;
    try {
      for (const g of await Promise.all(
        moves.map(([t, a, v]) => pr.estimateGas({ from: me.address, to: t, data: ABI.encodeFunctionData('transfer', [a, v]) }))
      ))
        more += g;
    } catch {
      throw new Error('The network refuses this payment. Is there enough money in your wallet?');
    }
    const allowed = new Map(
      await Promise.all(
        [...allow.keys()].map(async (t) => [
          t,
          BigInt(await pr.call({ to: t, data: ABI.encodeFunctionData('allowance', [me.address, n.factory]) })),
        ])
      )
    );
    const permits = [...allow]
      .filter(([t, v]) => allowed.get(t) < v)
      .map(([t, v]) => ({ token: t, raw: v, tx: { to: t, data: ABI.encodeFunctionData('approve', [n.factory, v]), value: 0n } }));
    const [coins, fees] = await Promise.all([pr.getBalance(me.address), pr.getFeeData()]);
    gas = ((gas + more + 40_000n) * 13n) / 10n;
    const gas2 = 80_000n * BigInt(permits.length);
    const each = fees.maxFeePerGas ?? fees.gasPrice;
    if (coins < (gas + gas2) * each + (o.coin ? amount : 0n))
      throw new Error(
        o.coin && coins > amount
          ? `Keep a little ${n.symbol} for the network fee: put in less.`
          : o.coin
            ? `You have ${fmtUnits(coins, 18, 6)} ${n.symbol} on ${n.name}: not enough for this pocket.`
            : `You need a little ${n.symbol} on ${n.name} for the network fee.`
      );
    /** the real transaction, once the key of the link is known */ const make = (key) => ({
      to: n.factory,
      value: trial.value,
      data: ABI.encodeFunctionData('open', [
        { ...rules, key: key || C.COIN },
        s,
        o.coin ? 0n : amount,
        way ? { token: way.token, amount: dollar, to } : ZERO,
      ]),
    });
    return { ...o, make, permits, fees, cost: (gas + gas2) * (fees.gasPrice ?? each) };
  }
  function show() {
    const { n, m, amount, most, from, backFrom, link, need, way, to, cost, permits = [] } = plan;
    const worth = (x) => (price.usd ? ` (${usd(Number(plain(x, m.decimals)) * price.usd)})` : '');
    const small = n.sol ? 9 : 18;
    const native = have().find((x) => x.token === 'native');
    $('#cr-put').textContent = `${said(amount, m)}${worth(amount)}`;
    $('#cr-most').textContent = `${said(most, m)}${worth(most)}`;
    $('#cr-net').textContent = n.name;
    $('#cr-who').textContent = link ? 'Only those who have the link' : 'Everyone';
    $('#cr-hold-row').hidden = !need;
    if (need) $('#cr-hold').textContent = `${fmtUnits(need.atLeast, need.decimals, 6)} ${need.symbol}`;
    $('#cr-from').textContent = from ? when(from * 1000) : 'As soon as it is open';
    $('#cr-back').textContent = backFrom ? `From ${day(backFrom * 1000)}` : 'At any time';
    $('#cr-cost-row').hidden = !way;
    if (way) {
      $('#cr-cost').textContent = amountOf(way);
      $('#cr-to').textContent = to;
    }
    $('#cr-fee').textContent =
      `${fmtUnits(cost, small, 8)} ${n.symbol}${native && native.usd ? ` (${usd(Number(plain(cost, small)) * native.usd)})` : ''}`;
    $('#cr-checks').replaceChildren(
      check('ok', 'Trial run passed', 'The network ran this and it succeeds right now.'),
      ...(way
        ? [
            check(
              'info',
              'The price is paid once, and not given back',
              'It leaves with the opening itself: if the network refuses the pocket, nothing is paid.'
            ),
          ]
        : []),
      ...(permits.length
        ? [
            check(
              'info',
              'You allow exact amounts',
              `The contract that opens pockets may move ${permits
                .map((x) => {
                  const k = same(x.token, m.token) ? m : way;
                  return `${fmtUnits(x.raw, k.decimals, 6)} ${k === m ? m.symbol : coinName(way)}`;
                })
                .join(' + ')} for you, once, and only when you open this one.`
            ),
          ]
        : []),
      ...(n.sol
        ? [
            check(
              'info',
              'A deposit that comes back',
              `${fmtUnits(plan.deposit, 9, 6)} SOL keeps the pocket open on Solana. You get it back when you close it.`
            ),
          ]
        : []),
      check('info', 'Fixed for good', 'Nobody can change the maximum, the dates or who can claim afterwards, not even you.'),
      check(
        'info',
        '0.25% of what is taken goes to Fort Wallet',
        'The contract counts it on each claim. The people who claim also pay the network fee themselves.'
      ),
      check(
        'warn',
        'One wallet is not one person',
        link
          ? 'Somebody who has the link can come with several wallets, or pass the link on. Send it only to the people you want.'
          : 'Anybody can come with several wallets, and robots watch the blockchain. To choose who comes, use a link or ask to hold a token.'
      ),
      ...(price.coin && !m.usd ? [check('warn', 'This token has no price that we know', 'We cannot say what this pocket is worth.')] : []),
      check(
        'warn',
        'Test version: the risk is yours',
        'This contract is new. It was tested, and reviewed by an AI, not by an independent company. Put in only what you can afford to lose.'
      )
    );
    $('#cl-pass').value = '';
    $('#cl-sign-error').textContent = '';
    FW.unlock.hint($('#cl-pass'));
    step('review');
  }
  $('#cl-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#cl-error');
    err.textContent = '';
    const b = $('#cl-check');
    b.disabled = true;
    b.textContent = 'Checking…';
    try {
      plan = await examine();
      show();
    } catch (x) {
      err.textContent = x.shortMessage || x.message;
    }
    b.disabled = false;
    b.textContent = 'Check before opening';
  });
  $('#cl-edit').addEventListener('click', () => step('form'));
  $('#cl-again').addEventListener('click', () => {
    $('#cl-amount').value = $('#cl-most').value = $('#cl-text').value = '';
    sum();
    step('form');
  });
  $('#cl-sign').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#cl-sign-error');
    err.textContent = '';
    const pw = $('#cl-pass').value;
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      return;
    }
    const go = $('#cl-go');
    go.disabled = true;
    const { n, m, permits, way, fees, link, salt } = plan;
    let id = null;
    let opened = false;
    const line = (text) => {
      const li = check('info', text);
      $('#cl-steps').append(li);
      const i = li.querySelector('.ck-icon');
      i.textContent = '…';
      return (ok = true, detail = '') => {
        li.className = ok ? 'ck-ok' : 'ck-block';
        i.textContent = ok ? '✓' : '×';
        if (detail) li.querySelector('div').append(el('p', 'small', detail));
      };
    };
    const OPEN = way ? `Paying ${amountOf(way)} and opening the pocket, with the money in it` : 'Opening the pocket, with the money in it';
    const FAILED = 'The network refused it. Nothing was paid, and nothing was put in it.';
    try {
      const words = {
        chainId: n.chainId,
        name: plan.name,
        note: plan.note,
        salt: String(salt),
        pay: way ? { token: way.token, raw: way.raw } : fare().ticket ? { ticket: true } : null,
      };
      await api('POST', '/api/claims', { ...words, dry: true });
      const own = (await M.list).wallets.find((w) => (n.sol ? w.solAddress === me.solAddress : same(w.address, me.address)));
      const ref = own ? own.id : 'main';
      const w = await FW.unlock.wallet(pw, n.sol && ref === 'main' ? all.account || me.address : n.sol ? null : me.address, { id: ref });
      $('#cl-pass').value = '';
      $('#cl-steps').replaceChildren();
      const key = link ? keyFor(w, !!n.sol, salt) : null;
      if (n.sol) {
        const k = FW.unlock.sol(w);
        if (k.address !== me.solAddress) throw new Error('This password opened a different wallet. Nothing was sent.');
        const one = await SP.signed(k, plan.build(key && key.address));
        ({ id } = await api('POST', '/api/claims', { ...words, hash: one.hash }));
        step('work');
        const d = line(OPEN);
        opened = true;
        if (!(await SP.sent(one))) {
          d(false, FAILED);
          throw new Error('The network refused this pocket.');
        }
        d();
        await done(id, key);
        return;
      }
      const pr = FW.provider(n.chainId);
      const f = fees.maxFeePerGas
        ? { type: 2, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas }
        : { type: 0, gasPrice: fees.gasPrice };
      const nonce = await pr.getTransactionCount(me.address, 'pending');
      const sign = async (t, k, g) => {
        const s = await w.signTransaction({ ...t, chainId: n.chainId, nonce: nonce + k, gasLimit: g, ...f });
        return { raw: s, hash: ethers.Transaction.from(s).hash };
      };
      const sent = async (t) => {
        await FW.broadcast(n.chainId, 'eth_sendRawTransaction', [t.raw], t.hash);
        const r = await pr.waitForTransaction(t.hash, 1, 180_000).catch(() => null);
        if (!r) throw new Error('The network has not answered yet. Reload the page before you try again.');
        return r.status === 1;
      };
      if (permits.length) step('work');
      for (const [k, x] of permits.entries()) {
        const t = same(x.token, m.token) ? m : way;
        const d = line(`Allowing exactly ${fmtUnits(x.raw, t.decimals, 6)} ${t === m ? m.symbol : coinName(way)}`);
        opened = true;
        if (!(await sent(await sign(x.tx, k, 80_000n)))) {
          d(false, 'The network refused it. Nothing was paid.');
          throw new Error('The network refused this approval.');
        }
        d();
      }
      const tx = plan.make(key && key.address);
      let gas;
      try {
        gas = ((await pr.estimateGas({ from: me.address, ...tx })) * 13n) / 10n;
      } catch {
        throw new Error('The network refuses this pocket now. Nothing was paid: check it again.');
      }
      const one = await sign(tx, permits.length, gas);
      ({ id } = await api('POST', '/api/claims', { ...words, hash: one.hash }));
      step('work');
      const d = line(OPEN);
      opened = true;
      if (!(await sent(one))) {
        d(false, FAILED);
        throw new Error('The network refused this pocket.');
      }
      d();
      await done(id, key);
    } catch (x) {
      if (opened) {
        $('#cl-steps').append(check('block', x.shortMessage || x.message));
        await lists().catch(() => {});
        $('#cl-steps').append(btn('Back', 'btn-neutral', () => step('form')));
      } else {
        step('review');
        err.textContent = x.shortMessage || x.message;
      }
    } finally {
      go.disabled = false;
    }
  });
  async function done(id, key) {
    try {
      localStorage.setItem('fw-ask-name', plan.name);
    } catch {
      /* private mode */
    }
    let p = null;
    for (let k = 0; k < 20; k += 1) {
      p = await api('GET', `/api/claim/${id}?fresh=1`).catch(() => null);
      if (p && p.state === 'open') break;
      await wait(1000);
    }
    const url = `${location.origin}/claim/${id}${key ? `#k=${C.b64(key.secret)}` : ''}`;
    $('#cl-link').replaceChildren(sharing(url));
    $('#cl-link-note').textContent = key
      ? 'Only those who have this whole link can claim. We do not have it: this page can show it again, with your password.'
      : 'Anybody can claim with this link, or by sending 0 to the address of the pocket from any wallet.';
    if (!key && p && p.sol) $('#cl-link-note').textContent = 'Anybody can claim with this link.';
    await lists();
    step('done');
    plan = null;
    purse();
  }

  // ---------------------------------------------------------------- the pockets that I opened
  function card(p) {
    const li = el('li', 'card pk');
    li.dataset.id = p.id;
    const head = el('div', 'pk-head');
    const t = el('div');
    const title = el('strong', '', p.note || 'Pocket to claim from');
    if (p.note) title.translate = false;
    t.append(title, el('p', 'small muted', `${p.network} · ${day(p.at)}`));
    head.append(t);
    li.append(head);
    if (p.state !== 'open') {
      head.append(el('span', 'stamp stamp-neutral', 'On its way'));
      li.append(el('p', 'small muted', 'The network is opening this pocket. It takes a few seconds.'));
      setTimeout(async () => {
        if (!li.isConnected) return;
        try {
          li.replaceWith(card(await api('GET', `/api/claim/${p.id}?fresh=1`)));
        } catch (e) {
          if (e.status === 410) li.replaceChildren(el('p', '', e.message));
        }
      }, 3000);
      return li;
    }
    if (p.closed) {
      li.append(el('p', 'small muted', 'You closed this pocket: what was left came back to your wallet.'));
      li.append(hide(p, li));
      return li;
    }
    const held = el('div', 'pk-held');
    held.append(el('span', 'small muted', 'In the pocket now'), el('strong', '', p.held === null ? '…' : said(p.held, p)));
    head.append(held);
    if (p.unpaid)
      li.append(
        el('p', 'risk-box small', 'This pocket was opened without its price: its page is not shown. You can take back what is in it.')
      );
    const total = BigInt(p.given || 0) + BigInt(p.held || 0);
    const k = total > 0n ? Number((BigInt(p.given || 0) * 1000n) / total) / 10 : 0;
    const bar = el('div', 'cl-bar');
    bar.append(el('i'));
    bar.firstChild.style.width = `${k}%`;
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `${k}%`);
    li.append(
      bar,
      el(
        'p',
        '',
        p.people
          ? p.people === 1
            ? `One wallet took ${said(p.given, p)}.`
            : `${n0(p.people)} wallets took ${said(p.given, p)}.`
          : 'Nobody has come yet.'
      ),
      el(
        'p',
        'small muted',
        `${said(p.most, p)} at most for each wallet${p.hold ? `, for those who hold ${fmtUnits(BigInt(p.hold.atLeast), p.hold.decimals, 6)} ${p.hold.symbol}` : ''}.${p.stage === 'soon' ? ` It starts on ${when(p.from * 1000)}.` : ''}`
      )
    );
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const form = el('div', 'pk-ask');
    const row = el('div', 'cta-row');
    const early = p.backFrom * 1000 > Date.now();
    const own = async () => (await M.list).wallets.find((w) => same(p.sol ? w.solAddress : w.address, p.owner));
    const open = async (pw) => {
      const w = await own();
      if (!w) throw new Error('This pocket was opened with a wallet that is not in your account any more.');
      if (!pw && !FW.unlock.left()) throw new Error('Enter your password to sign.');
      return FW.unlock.wallet(pw, p.sol ? (w.id === 'main' ? all.account : null) : w.address, { id: w.id });
    };
    const ask = (kind, make) => {
      if (form.dataset.kind === kind) {
        form.replaceChildren();
        form.dataset.kind = '';
        return;
      }
      form.dataset.kind = kind;
      err.textContent = '';
      const l = el('label', 'field');
      const i = el('input');
      i.type = 'password';
      i.autocomplete = 'current-password';
      l.append(el('span', '', 'Password'), i);
      l.hidden = FW.unlock.left() > 0;
      FW.unlock.hint(i);
      form.replaceChildren(...make(i, l));
    };
    const act = async (b, pw, tx, closing = false) => {
      err.textContent = '';
      const was = b.textContent;
      b.disabled = true;
      b.textContent = 'Signing on this device…';
      try {
        const w = await open(pw);
        if (p.sol) {
          const k = FW.unlock.sol(w);
          const s = await SP.signed(k, await tx());
          b.textContent = 'On its way…';
          if (!(await SP.sent(s))) throw new Error('The network refused this transaction.');
          if (closing) {
            li.replaceWith(card({ ...p, closed: true, stage: 'closed' }));
            purse();
            return;
          }
        } else {
          const pr = FW.provider(p.chainId);
          const x = await tx();
          const gas = await pr.estimateGas({ from: p.owner, ...x }).catch(() => {
            throw new Error('The network refuses this for now. Is there enough money, and a little coin for the network fee?');
          });
          const s = await w.connect(pr).sendTransaction({ ...x, gasLimit: (gas * 13n) / 10n, chainId: p.chainId });
          b.textContent = 'On its way…';
          const r = await pr.waitForTransaction(s.hash, 1, 120_000);
          if (!r || r.status !== 1) throw new Error('The network refused this transaction.');
        }
        await wait(500);
        li.replaceWith(card(await api('GET', `/api/claim/${p.id}?fresh=1`)));
        purse();
      } catch (x) {
        err.textContent = x.shortMessage || x.message;
        b.disabled = false;
        b.textContent = was;
      }
    };
    row.append(
      p.link
        ? btn('Show the link', 'btn-safe', () =>
            ask('link', (i, l) => {
              const go = btn('Show the link', 'btn-neutral', async (b) => {
                err.textContent = '';
                b.disabled = true;
                try {
                  const w = await open(i.value);
                  const k = keyFor(w, !!p.sol, p.salt);
                  if (!same(k.address, p.link)) throw new Error('This password opened a different wallet.');
                  form.replaceChildren(sharing(`${page(p)}#k=${C.b64(k.secret)}`));
                } catch (x) {
                  err.textContent = x.shortMessage || x.message;
                  b.disabled = false;
                }
              });
              return [el('p', 'small', 'The key of this link is made again from your wallet, on this device. We do not have it.'), l, go];
            })
          )
        : btn('The link to send', 'btn-safe', () => {
            if (form.dataset.kind === 'link') {
              form.replaceChildren();
              form.dataset.kind = '';
              return;
            }
            form.dataset.kind = 'link';
            form.replaceChildren(sharing(page(p)));
          })
    );
    row.append(
      btn('Add money', 'btn-neutral', () =>
        ask('more', (i, l) => {
          const a = el('input');
          const box = FW.amountBox(a, { label: `How much ${p.symbol} to add`, unit: document.createTextNode(p.symbol), small: true });
          const b = btn('Add it', 'btn-safe', () => {
            const v = raw(a.value, p.decimals);
            if (v === null) {
              err.textContent = unclear(a.value) ? TWO : 'Enter an amount.';
              return;
            }
            if (all.most !== null && p.usd && Number(plain(v + BigInt(p.held || 0), p.decimals)) * p.usd > all.most) {
              err.textContent = `During the test, a pocket holds ${usd(all.most)} at most.`;
              return;
            }
            act(b, i.value, async () =>
              p.sol
                ? SP.add(p, v)
                : p.token === 'native'
                  ? { to: p.address, value: v, data: '0x' }
                  : { to: p.token, data: ABI.encodeFunctionData('transfer', [p.address, v]) }
            );
          });
          return [box, l, b];
        })
      )
    );
    const back = btn(p.sol ? 'Close it, and take back what is left' : 'Take back what is left', 'btn-neutral', () =>
      ask('rest', (i, l) => {
        const b = btn(`Take back ${said(p.held || 0, p)}`, 'btn-danger', () =>
          act(
            b,
            i.value,
            async () => (p.sol ? SP.close(p.factory, p) : { to: p.address, data: ABI.encodeFunctionData('takeBack', [ethers.MaxUint256]) }),
            !!p.sol
          )
        );
        return [el('p', 'small', 'Nobody will be able to claim any more, unless you add money again.'), l, b];
      })
    );
    back.disabled = early || p.held === null || (p.held === '0' && !p.sol);
    row.append(back);
    if (p.explorer) {
      const x = el('a', 'btn btn-sm btn-ghost', 'See the contract');
      x.href = `${p.explorer}/${p.sol ? 'account' : 'address'}/${p.address}`;
      x.target = '_blank';
      x.rel = 'noopener noreferrer';
      row.append(x);
    }
    li.append(row, form);
    if (early) li.append(el('p', 'small muted', `You can take back what is left from ${day(p.backFrom * 1000)}.`));
    if (p.held === '0') li.append(hide(p, li));
    li.append(err);
    return li;
  }
  function hide(p, li) {
    const r = el('div', 'cta-row');
    r.append(
      btn('Hide', 'btn-ghost', async (b) => {
        b.disabled = true;
        try {
          await api('POST', `/api/claims/${p.id}/hide`, {});
          li.remove();
        } catch (x) {
          toast(x.message);
          b.disabled = false;
        }
      })
    );
    return r;
  }
  function seen(p) {
    const li = el('li', 'card pk');
    const a = el('a', 'pk-head');
    a.href = `/claim/${p.id}`;
    const t = el('div');
    const n = el('strong', '', p.name);
    n.translate = false;
    t.append(n);
    if (p.note) {
      const x = el('p', 'pk-note', p.note);
      x.translate = false;
      t.append(x);
    }
    a.append(t);
    const h = el('div', 'pk-held');
    h.append(el('span', 'small muted', 'You took'), el('strong', '', p.me ? said(BigInt(p.me.taken) - C.partOf(p.me.taken), p) : '…'));
    a.append(h);
    li.append(a);
    return li;
  }

  // ---------------------------------------------------------------- the page
  async function lists() {
    const [r, k] = await Promise.all([api('GET', '/api/claims'), api('GET', '/api/pockets').catch(() => null)]);
    all = { ...r, most: k && k.most !== undefined ? k.most : null, account: k && k.account, signed: k && k.signed, test: k && k.test };
    $('#cl-mine').replaceChildren(...r.mine.map(card));
    $('#cl-own').hidden = !r.mine.length;
    $('#cl-came').replaceChildren(...r.came.map(seen));
    $('#cl-seen').hidden = !r.came.length;
    return all;
  }
  async function purse() {
    const r = await api('GET', '/api/portfolio').catch(() => null);
    if (!r) return;
    sort(r);
    if (all.networks.length) {
      await moneys($('#cl-money').value);
      await now();
    }
  }
  /** what this wallet has at this very moment, on the network of the form */
  async function now() {
    const id = net().chainId;
    const r = await api('GET', `/api/portfolio?only=${id}&fresh=1`).catch(() => null);
    if (!r || !r.chains.length) return;
    const was = JSON.stringify(bag.get(id) || []);
    sort(r, false);
    if (net().chainId === id && JSON.stringify(bag.get(id) || []) !== was) await moneys($('#cl-money').value);
  }
  /** which of the two forms: for a list of wallets, or for the first who come */
  function kind() {
    const v = (document.querySelector('input[name="pk-kind"]:checked') || {}).value;
    const can = all && all.networks.length && !(all.test && !all.signed);
    $('#cl-new').hidden = v !== 'claim' || !can;
    document.body.dataset.pocket = v || 'list';
  }
  (async () => {
    const [m] = await Promise.all([api('GET', '/api/me'), lists()]);
    me = m;
    $('#pk-kinds').hidden = !all.networks.length;
    for (const i of document.querySelectorAll('input[name="pk-kind"]')) i.addEventListener('change', kind);
    if (/^#claim/.test(location.hash) || !document.querySelector('#pk-new')) {
      const i = document.querySelector('input[name="pk-kind"][value="claim"]');
      if (i) i.checked = true;
    }
    kind();
    window.addEventListener('hashchange', () => {
      const i = /^#claim/.test(location.hash) && document.querySelector('input[name="pk-kind"][value="claim"]');
      if (i) {
        i.checked = true;
        kind();
      }
    });
    document.addEventListener('fw-pocket-terms', () => {
      lists().then(kind);
    });
    if (!all.networks.length) {
      $('#cl-root').dataset.ready = '1';
      return;
    }
    try {
      $('#cl-name').value = localStorage.getItem('fw-ask-name') || '';
    } catch {
      /* private mode */
    }
    $('#cl-test').hidden = all.most === null;
    $('#cl-test').textContent = all.most === null ? '' : `During the test, a pocket holds ${usd(all.most)} at most.`;
    $('#cl-net').replaceChildren(
      ...all.networks.map((n) => {
        const o = el('option', '', n.name);
        o.value = String(n.chainId);
        return o;
      })
    );
    sort(await api('GET', '/api/portfolio?quick=1').catch(() => null));
    const first = all.networks.find((n) => (bag.get(n.chainId) || []).length);
    if (first) $('#cl-net').value = String(first.chainId);
    moneys().catch(() => {});
    purse().catch(() => {});
    value = FW.amounts('#cl-amount', {
      part: (n) => {
        const m = money();
        if (!m) return null;
        const h = BigInt(m.balance);
        return plain((h * BigInt(n)) / 100n, m.decimals);
      },
      worth: (t) => {
        const m = money();
        const v = m && raw(t, m.decimals);
        return v && m.usd ? usd(Number(plain(v, m.decimals)) * m.usd) : '';
      },
    });
    $('#cl-net').addEventListener('change', () => {
      hold = null;
      $('#cl-hold').value = '';
      $('#cl-hold-say').textContent = '';
      moneys()
        .then(now)
        .catch(() => {});
    });
    $('#cl-money').addEventListener('change', () => {
      load().catch(() => {});
    });
    for (const id of ['#cl-amount', '#cl-most']) $(id).addEventListener('input', sum);
    $('#cl-form').addEventListener('input', () => {
      if (price) $('#cl-error').textContent = '';
    });
    /* what was wrong is being corrected */ $('#cl-hold').addEventListener('change', needing);
    $('#cl-hold').addEventListener('input', () => {
      if (/^0x[0-9a-fA-F]{40}$/.test($('#cl-hold').value.trim())) needing();
    });
    $('#cl-from').addEventListener('change', () => {
      $('#cl-date-row').hidden = $('#cl-from').value !== 'date';
    });
    $('#cl-root').dataset.ready = '1';
  })().catch((x) => {
    $('#cl-error').textContent = x.message;
  });
})();
