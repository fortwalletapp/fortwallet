'use strict';
// Pacts (lib/pacts.js, evm/src/pacts, js/pactlib.js). First, once: the risk of this test version, read, ticked and signed. Then: what concerns me, with a
// button for each thing that one of my wallets can do now; and a form for each of the seven types. Everything is tried and shown before it is signed.
(function () {
  const FW = window.FW;
  const { $, api, usd, fmtUnits, parseUnits, readNum, unclear, toast } = FW;
  const { ethers } = window;
  const P = window.FWPact;
  const V = window.FWPocket;
  const { same, low } = P;
  const I = Object.fromEntries(Object.entries(P.ABI).map(([k, v]) => [k, new ethers.Interface(v)]));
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
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const wait = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  const plain = (raw, d) => window.FWPay.dec(raw, d);
  const DAY = 86400;
  const span = (n) => (n === 1 ? '1 day' : `${n} days`);
  const btn = (text, cls, run) => {
    const b = el('button', `btn btn-sm ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => run(b));
    return b;
  };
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
  const locale = document.documentElement.lang || undefined;
  const day = (s) => {
    const d = new Date(s * 1000);
    return d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  };
  const lang = () => {
    const l = document.documentElement.lang.slice(0, 2);
    return P.LANGS.includes(l) ? l : 'en';
  };
  const said = (raw, u) => (u ? `${fmtUnits(BigInt(raw), u.decimals, 6)} ${u.symbol}` : String(raw));
  const NAMES = {
    bond: 'Anti-rug bond',
    legacy: 'Inheritance',
    deal: 'Paid when it is done',
    reward: 'Reward for holders',
    goal: 'Pot with a goal',
    circle: 'Savings circle',
    challenge: 'Hold together',
  };
  const WHAT = {
    bond: 'The maker of a token locks money. If they sell too early, it goes to those who hold the token.',
    legacy: 'If you give no sign of life for months, the people you chose can take the money.',
    deal: 'The money of a purchase or a job waits here until the buyer agrees, or the time to object is over.',
    reward: 'You put a prize. It is shared between those who keep a token here until the end.',
    goal: 'The goal is reached before the date, or everyone takes their money back.',
    circle: 'Everyone pays at each turn, and one person receives it all, each in their turn.',
    challenge: 'Everyone locks the same token. Whoever leaves early pays those who stay.',
  };
  const ORDER = ['bond', 'legacy', 'deal', 'reward', 'goal', 'circle', 'challenge'];
  let all = null;
  let loaded = 0;
  let me = null;
  let book = { contacts: [], own: [] };
  const wanted = new URLSearchParams(location.search).get('p');
  const kindName = (w) => w.label || (w.ref === 'main' ? 'Main' : `Imported wallet ${w.no}`);
  const ctx = (p) => ({ money: p.money, thing: p.thing, day, amount: said });
  const secret = () => {
    const l = el('label', 'field');
    const i = el('input');
    i.type = 'password';
    i.autocomplete = 'current-password';
    l.append(el('span', '', 'Password'), i);
    l.hidden = true;
    return {
      l,
      i,
      need: () => {
        if (i.value || FW.unlock.left()) return false;
        const was = l.hidden;
        l.hidden = false;
        FW.unlock.hint(i);
        i.focus();
        return was ? 'first' : true;
      },
    };
  };
  /** what the contract says when it refuses, in words */
  const reason = (x) => {
    const d = [x && x.data, x && x.info && x.info.error && x.info.error.data, x && x.error && x.error.data].find(
      (v) => typeof v === 'string' && v.length >= 10
    );
    let n = null;
    if (d) {
      try {
        n = (I.factory.parseError(d) || {}).name;
      } catch {
        /* another contract's */
      }
    }
    return n ? P.WRONG[n] || 'The network refuses this. Reload the page.' : null;
  };

  // ---------------------------------------------------------------- the risk: read, ticked, signed. Once
  const unsigned = () => all.most !== null && !all.signed;
  function terms() {
    const must = unsigned();
    $('#pc-terms').hidden = !must;
    $('#pc-signed').hidden = !all.signed;
    if (all.signed) {
      $('#pc-signed-text').textContent = all.signed.text;
      $('#pc-signature').textContent = all.signed.signature;
    }
    const can = all.canOpen && all.evm && !must;
    $('#pc-new').hidden = !can;
    $('#pc-closed').hidden = must || can;
    $('#pc-closed').textContent = !all.canOpen
      ? 'No new pact can be opened for now. The existing ones still work.'
      : 'To open a pact, choose a wallet with an Ethereum-type address at the top of the page.';
    if (!must) return;
    const t = P.terms(lang(), all.account, Date.now());
    $('#pc-points').replaceChildren(...t.points.map((x) => el('li', '', x)));
    $('#pc-accept-text').textContent = t.accept;
    FW.unlock.hint($('#pc-terms-pass'));
  }
  const first = () => {
    if (!unsigned()) return false;
    $('#pc-terms-error').textContent = 'Read this text, tick the box and sign it first.';
    $('#pc-terms').scrollIntoView({ block: 'start', behavior: 'smooth' });
    return true;
  };
  $('#pc-terms-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pc-terms-error');
    err.textContent = '';
    const pw = $('#pc-terms-pass').value;
    if (!$('#pc-accept').checked) {
      err.textContent = 'Tick the box first: it says that you accept this risk.';
      return;
    }
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      return;
    }
    const b = $('#pc-terms-go');
    b.disabled = true;
    b.textContent = 'Signing on this device…';
    try {
      const at = all.now + (Date.now() - loaded);
      const t = P.terms(lang(), all.account, at);
      const key = await FW.unlock.wallet(pw, all.account, { id: 'main' });
      const r = await api('POST', '/api/pacts/agree', { lang: lang(), at, signature: await key.signMessage(t.text) });
      all.signed = { at: r.at, text: r.text, signature: r.signature };
      $('#pc-terms-pass').value = '';
      terms();
      ($('#pc-new').hidden ? $('#pc-root') : $('#pc-new')).scrollIntoView({ block: 'start', behavior: 'smooth' });
    } catch (x) {
      err.textContent = x.shortMessage || x.message;
    }
    b.disabled = false;
    b.textContent = 'Sign with my wallet';
  });

  // ---------------------------------------------------------------- sending: exact approvals, a trial, then the real thing
  const f2 = (f) =>
    f.maxFeePerGas
      ? { type: 2, maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas }
      : { type: 0, gasPrice: f.gasPrice };
  /** sends a list of transactions, one after the other. each: { tx, gas, before(hash), wrong } */
  async function run(chainId, key, list, line = () => () => {}) {
    const pr = FW.provider(chainId);
    const from = await key.getAddress();
    let nonce = await pr.getTransactionCount(from, 'pending');
    const fees = f2(await pr.getFeeData());
    let sent = 0;
    for (const x of list) {
      let gas = x.gas;
      if (!gas) {
        try {
          gas = ((await pr.estimateGas({ from, ...x.tx })) * 13n) / 10n;
        } catch (e) {
          throw Object.assign(
            new Error(
              reason(e) ||
                (/insufficient|funds/i.test(e.message)
                  ? 'There is not enough money in this wallet for this and its network fee.'
                  : 'The network refuses this now. Reload the page and look again.')
            ),
            { sent }
          );
        }
      }
      const s = await key.signTransaction({ ...x.tx, chainId, nonce, gasLimit: gas, ...fees });
      const hash = ethers.Transaction.from(s).hash;
      if (x.before) await x.before(hash);
      const done = line(x.say);
      sent += 1;
      await FW.broadcast(chainId, 'eth_sendRawTransaction', [s], hash).catch((e) => {
        done(false);
        throw Object.assign(e, { sent });
      });
      const r = await pr.waitForTransaction(hash, 1, 180_000).catch(() => null);
      if (!r) throw Object.assign(new Error('The network has not answered yet. Reload the page before you try again.'), { sent });
      if (r.status !== 1) {
        done(false);
        throw Object.assign(new Error('The network refused it.'), { sent });
      }
      done();
      nonce += 1;
    }
  }
  const allowance = async (chainId, token, from, to) =>
    BigInt(await FW.provider(chainId).call({ to: token, data: I.token.encodeFunctionData('allowance', [from, to]) }));
  const approveTx = (token, to, raw) => ({ to: token, data: I.token.encodeFunctionData('approve', [to, raw]), value: 0n });

  // ---------------------------------------------------------------- one pact on the page
  const redraw = async (id, li) => {
    const p = await api('GET', `/api/pacts/${id}?fresh=1`);
    const n = card(p);
    li.replaceWith(n);
    return n;
  };
  const link = (p) => `${location.origin}/pact/${p.id}`;
  function sharing(p) {
    const w = el('div', 'rq-link');
    const q = el('div', 'qr');
    q.append(window.FWPay.qr(link(p)));
    const t = raw1('p', 'mono small rq-url', link(p));
    const row = el('div', 'cta-row');
    row.append(
      btn('Copy the link', 'btn-safe', async (b) => {
        await navigator.clipboard.writeText(link(p)).catch(() => {});
        b.textContent = 'Copied';
        setTimeout(() => {
          b.textContent = 'Copy the link';
        }, 1500);
      })
    );
    if (navigator.share)
      row.append(btn('Share', 'btn-neutral', () => navigator.share({ title: 'Fort Wallet', url: link(p) }).catch(() => {})));
    w.append(q, t, row);
    return w;
  }
  function card(p) {
    const li = el('li', 'card pk pc');
    li.dataset.id = p.id;
    const head = el('div', 'pk-head');
    const t = el('div');
    t.append(p.note ? raw1('strong', '', p.note) : el('strong', '', NAMES[p.type]));
    const sub = el('p', 'small muted');
    if (p.note) sub.append(el('span', '', NAMES[p.type]), ' · ');
    sub.append(raw1('span', '', p.network));
    if (!p.mine) {
      sub.append(' · ');
      sub.append(raw1('span', '', p.known || p.name));
    }
    t.append(sub);
    head.append(t);
    li.append(head);
    if (p.state !== 'open') {
      head.append(el('span', 'stamp stamp-neutral', 'On its way'));
      li.append(el('p', 'small muted', 'The network is opening this pact. It takes a few seconds.'));
      setTimeout(() => {
        if (li.isConnected)
          redraw(p.id, li).catch((e) => {
            if (e.status === 410 || e.status === 404) li.replaceChildren(el('p', '', e.message));
          });
      }, 3000);
      return li;
    }
    if (p.unpaid)
      li.append(
        el('p', 'risk-box small', 'This pact was opened without its price, so nobody else sees it here. Its contract works all the same.')
      );
    if (p.reported && !p.mine)
      li.append(
        el('p', 'risk-box small', 'Several people reported this pact. Read its rules with care, and do not trust the words of its owner.')
      );
    if (!p.s) {
      li.append(el('p', 'small muted', 'The network does not answer right now. Reload the page in a moment.'));
      return li;
    }
    const s = P.story(p.type, p.s, p.now, ctx(p));
    head.append(
      el('span', `stamp ${{ ok: 'stamp-safe', info: 'stamp-neutral', warn: 'stamp-warn', end: 'stamp-neutral' }[s.level]}`, s.badge)
    );
    for (const x of s.lines) li.append(el('p', 'pc-line', x));
    if (kindMine(p)) li.append(kindMine(p));
    li.append(doing(p, li), rules(p, li));
    return li;
  }
  /** what one of my wallets already has in it */
  function kindMine(p) {
    const l = [];
    for (const w of p.yours) {
      const y = w.y || {};
      const who = p.yours.length > 1 ? `${kindName(w)}: ` : '';
      if (P.kindOf(p.type) === 'hold' && BigInt(y.stake || 0) > 0n)
        l.push(`${who}${said(y.stake, p.thing)}${BigInt(y.gained || 0) > 0n ? ` + ${said(y.gained, p.thing)}` : ''}`);
      if (p.type === 'goal' && BigInt(y.gave || 0) > 0n) l.push(`${who}${said(y.gave, p.money)}`);
      if (p.type === 'circle') {
        const m = p.s.members.findIndex((x) => same(x.who, w.address));
        if (m >= 0) l.push(`${who}#${m + 1}`);
      }
    }
    if (!l.length) return null;
    const d = el('p', 'note-box small pc-mine');
    d.append(
      el('span', '', p.type === 'goal' ? 'You gave' : p.type === 'circle' ? 'Your turn is' : 'You have in it'),
      ' ',
      raw1('strong', '', l.join(' · '))
    );
    return d;
  }
  const ANYONE = new Set(['give', 'enter', 'break', 'close', 'redeem']);
  function doing(p, li) {
    const box = el('div', 'pc-do');
    const here = p.yours.find((w) => me && same(w.address, me.address)) || p.yours[0];
    const list = p.yours.flatMap((w) =>
      P.actions(p.type, p.s, w.y || {}, p.now, w.address)
        .filter((a) => !ANYONE.has(a.id) || w === here)
        .map((a) => ({ a, w }))
    );
    for (const { a, w } of list) {
      const row = el('div', 'pc-act');
      const gives = a.gives
        ? ` (${said(a.gives.raw, a.gives.unit === 'money' ? p.money : a.gives.unit)})`
        : a.costs && BigInt(a.costs) > 0n
          ? ` (${said(a.costs, p.money)})`
          : '';
      const b = btn(a.label, a.tone === 'safe' ? 'btn-safe' : a.tone === 'danger' ? 'btn-danger' : 'btn-neutral', () => {
        opened.hidden = !opened.hidden;
        b.setAttribute('aria-expanded', String(!opened.hidden));
        if (!opened.hidden && input) input.focus();
      });
      if (gives) b.append(raw1('span', '', gives));
      b.setAttribute('aria-expanded', 'false');
      row.append(b);
      const opened = el('form', 'pc-more card inset');
      opened.hidden = true;
      opened.noValidate = true;
      if (p.yours.length > 1) {
        const x = el('p', 'small muted');
        x.append(el('span', '', 'With the wallet:'), ' ', raw1('span', '', `${kindName(w)} (${short(w.address)})`));
        opened.append(x);
      }
      if (a.note) opened.append(el('p', 'small', a.note));
      let input = null;
      const unit = a.ask === 'thing' ? p.thing : a.ask === 'unit' ? a.unit : p.money;
      if (a.ask) {
        let l = el('label', 'field');
        if (a.ask === 'days') {
          input = el('select');
          for (const d of [30, 90, 180, 365]) {
            const o = el('option', '', `${d} more days`);
            o.value = String(d);
            input.append(o);
          }
          l.append(el('span', '', 'How much longer'), input);
        } else {
          input = el('input');
          l = FW.amountBox(input, {
            label: a.ask === 'split' ? `For the seller, in ${unit.symbol}` : `Amount in ${unit.symbol}`,
            unit: document.createTextNode(unit.symbol),
            small: true,
          });
          if (a.most) {
            const m = el('button', 'btn-link', `Maximum: ${said(a.most, unit)}`);
            m.type = 'button';
            m.addEventListener('click', () => {
              input.value = plain(a.most, unit.decimals);
            });
            opened.append(l, m);
          }
        }
        if (!l.isConnected && !opened.contains(l)) opened.append(l);
      }
      if (a.ask === 'split' && p.type === 'deal' && (p.s.offerOwner !== null || p.s.offerSeller !== null)) {
        const o = el('p', 'small muted');
        const say = (n, v) => {
          if (v !== null) o.append(el('span', '', n), ' ', raw1('strong', '', said(v, p.money)), ' ');
        };
        say('The buyer proposes:', p.s.offerOwner);
        say('The seller proposes:', p.s.offerSeller);
        opened.append(o);
      }
      const pass = secret();
      const err = el('p', 'form-error');
      err.setAttribute('role', 'alert');
      const go = el('button', 'btn btn-safe btn-sm', 'Sign and send');
      go.type = 'submit';
      opened.append(pass.l, err, go);
      row.append(opened);
      box.append(row);
      opened.addEventListener('submit', async (e) => {
        e.preventDefault();
        err.textContent = '';
        if (first()) return;
        const args = [...a.args];
        let raw = null;
        if (a.ask === 'days') args.push(a.from + Number(input.value) * DAY);
        else if (a.ask) {
          const text = input.value.trim();
          const n = readNum(text);
          if (n === null) {
            err.textContent = unclear(text)
              ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
              : 'Enter an amount.';
            return;
          }
          try {
            raw = parseUnits(n, unit.decimals);
          } catch {
            raw = null;
          }
          if (raw === null) {
            err.textContent = `At most ${unit.decimals} digits after the dot.`;
            return;
          }
          if (raw === 0n && a.ask !== 'split') {
            err.textContent = 'Enter an amount.';
            return;
          }
          if (a.most && raw > BigInt(a.most)) {
            err.textContent = `At most ${said(a.most, unit)}.`;
            return;
          }
          if (a.least && raw < BigInt(a.least)) {
            err.textContent = `At least ${said(a.least, unit)}.`;
            return;
          }
          args.push(raw);
          if (a.pays && all.most !== null && p.money) {
            const c = await worth(p.chainId, p.money, raw);
            if (c !== null && c > all.most) {
              err.textContent = `During the test, at most ${usd(all.most)} at a time.`;
              return;
            }
          }
        }
        const need = pass.need();
        if (need) {
          err.textContent = need === 'first' ? 'Enter your password to sign, then press the button again.' : 'Enter your password to sign.';
          return;
        }
        go.disabled = true;
        go.textContent = 'Signing on this device…';
        try {
          const key = await FW.unlock.wallet(pass.i.value, w.address, { id: w.ref });
          pass.i.value = '';
          const coin = same(p.s.token, P.COIN);
          const ap = a.approve || (a.approveAsked ? { token: a.approveAsked, raw } : a.pays && !coin ? { token: p.s.token, raw } : null);
          const value = a.value ? BigInt(a.value) : a.pays && coin ? raw : 0n;
          const steps = [];
          if (ap && (await allowance(p.chainId, ap.token, w.address, p.address)) < BigInt(ap.raw))
            steps.push({ tx: approveTx(ap.token, p.address, BigInt(ap.raw)) });
          steps.push({ tx: { to: p.address, data: I[P.kindOf(p.type)].encodeFunctionData(a.fn, args), value } });
          go.textContent = 'On its way…';
          await run(p.chainId, key, steps);
          if (['give', 'enter'].includes(a.id)) await api('POST', `/api/pacts/${p.id}/keep`, {}).catch(() => {});
          const n = await redraw(p.id, li);
          const ok = el('p', 'form-ok', 'Done.');
          ok.setAttribute('role', 'status');
          n.querySelector('.pc-do').prepend(ok);
        } catch (x) {
          err.textContent = x.shortMessage || x.message;
          go.disabled = false;
          go.textContent = 'Sign and send';
        }
      });
    }
    return box;
  }
  const coins = new Map();
  async function worth(chainId, m, raw) {
    const n = Number(plain(raw, m.decimals));
    if (m.token !== 'native') return n;
    if (!coins.has(chainId)) {
      const r = await api('GET', `/api/pacts/price?chain=${chainId}`).catch(() => null);
      coins.set(chainId, r && r.coin);
    }
    const c = coins.get(chainId);
    return c ? n * c : null;
  }
  function rules(p, li) {
    const d = el('details', 'pk-more');
    d.append(el('summary', '', 'The rules, and who is named'));
    const l = el('dl', 'sw-details');
    const s = p.s;
    const line = (k, v, mono) => {
      const x = el('div');
      const dd = mono ? raw1('dd', 'mono small-addr', v) : typeof v === 'string' ? el('dd', '', v) : el('dd');
      if (typeof v !== 'string') dd.append(v);
      x.append(el('dt', '', k), dd);
      l.append(x);
    };
    const who = (a, extra) => {
      const x = el('span');
      const n = p.names && p.names[low(a)];
      const y = p.yours.find((w) => same(w.address, a));
      if (n || y) {
        x.append(raw1('strong', '', n || kindName(y)), ' ');
      }
      x.append(raw1('span', 'mono small-addr', a));
      if (extra) x.append(' ', typeof extra === 'string' ? el('span', '', extra) : extra);
      return x;
    };
    const group = (list) => {
      const x = el('span', 'pc-who');
      x.append(...list);
      return x;
    };
    if (p.type === 'bond') {
      line('The token', p.thing.symbol);
      line('Its address', s.project, true);
      for (const k of s.keep) line('To be kept', `${said(k.least, k.unit)} (now ${said(k.now, k.unit)})`);
      line('The wallets named', group(s.wallets.map((a) => who(a))));
      line('Until', day(s.until));
      if (!p.thing.sure)
        line('Careful', 'Nobody we trust has verified this token. If its maker can create new tokens, this bond protects less.');
    }
    if (p.type === 'legacy') {
      line('Without a sign of life for', `${Math.round(s.silence / DAY)} days`);
      line('The heirs', group(s.heirs.map((a, i) => who(a, `${s.parts[i] / 100}%`))));
      for (const t of s.things) line('Inside', said(t.held, t));
    }
    if (p.type === 'deal') {
      line('The buyer', who(s.owner));
      line('The seller', who(s.seller));
      if (s.judge) line('Who decides', who(s.judge));
      line('To be done before', day(s.by));
      line('Time to object', span(Math.round(s.review / DAY)));
      if (s.part) line('For Fort Wallet', el('span', '', '0.5% of what the seller receives'));
    }
    if (p.type === 'goal') {
      line('Who receives it', who(s.to));
      line('People who gave', String(s.givers));
      line('Until', day(s.until));
      if (s.part) line('For Fort Wallet', el('span', '', '0.5% of the pot, when it is paid'));
    }
    if (P.kindOf(p.type) === 'hold') {
      line('The token', p.thing.symbol);
      line('Its address', s.kept, true);
      line('Enter before', day(s.from));
      line('Until', day(s.until));
      if (BigInt(s.least) > 0n) line('The least one can enter with', said(s.least, p.thing));
    }
    if (p.type === 'circle') {
      line(
        'The order',
        group(
          s.members.map((m, i) =>
            who(
              m.who,
              s.runs || p.now < s.from
                ? m.isIn
                  ? p.now >= s.from && i !== s.next && s.next < s.members.length
                    ? (BigInt(m.paid) >> BigInt(s.next)) & 1n
                      ? 'has paid'
                      : 'has not paid yet'
                    : 'is in'
                  : 'has not agreed yet'
                : ''
            )
          )
        )
      );
      line('A turn', `${Math.round(s.period / DAY)} days`);
    }
    line('Opened by', p.owner, true);
    line('Contract', p.address, true);
    if (p.explorer) {
      const a = el('a', '', 'See it on the explorer');
      a.href = `${p.explorer}/address/${p.address}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      line('Check it yourself', a);
    }
    d.append(l);
    if (p.mine && !p.unpaid)
      d.append(
        el(
          'p',
          'small muted',
          P.PUBLIC.includes(p.type)
            ? 'Send this link to anyone: they can read the rules without an account.'
            : 'Send this link to the people named: they see it once they are in Fort Wallet.'
        ),
        sharing(p)
      );
    const act = (path, body, then) => async (b) => {
      b.disabled = true;
      try {
        await api('POST', `/api/pacts/${p.id}/${path}`, body);
        then(b);
      } catch (x) {
        toast(x.message);
        b.disabled = false;
      }
    };
    const row = el('div', 'cta-row');
    row.append(
      btn(
        'Hide',
        'btn-ghost',
        act('keep', { hide: true }, () => li.remove())
      )
    );
    if (!p.mine) {
      row.append(
        btn(
          'Report it',
          'btn-ghost',
          act('report', {}, (b) => b.replaceWith(el('span', 'small muted', 'Reported. Thank you.')))
        )
      );
      d.append(
        el('p', 'small muted', 'The person who opened this pact typed their name and their message themselves. Only the rules above count.')
      );
    }
    d.append(row);
    return d;
  }

  // ---------------------------------------------------------------- opening one: a form for each type
  let type = null;
  let form = null;
  let plan = null;
  let price = null;
  const net = () => all.networks.find((n) => String(n.chainId) === $('#pc-net').value) || all.networks[0];
  const money = () => net().money.find((m) => m.token === $('#pc-money').value) || net().money[0];
  const nowS = () => Math.floor((all.now + (Date.now() - loaded)) / 1000);
  const known = () => {
    const l = [];
    const put = (a, name, own) => {
      if (/^0x[0-9a-fA-F]{40}$/.test(a || '') && !l.some((x) => same(x.address, a))) l.push({ address: a, name, own });
    };
    for (const w of all.wallets || []) put(w.address, w.name || (w.id === 'main' ? 'Main' : `Imported wallet ${w.no}`), true);
    for (const c of book.contacts || []) put(c.address, c.label, false);
    return l;
  };
  /** money that waits for years does not go to a copy of an address that one knows (alike.js) */ const copyOf = (a) => {
    if (
      FW.alike.find(
        a,
        known().map((x) => x.address)
      )
    )
      throw new Error('This address looks like one you know, but it is another one. Copy it again from its owner.');
  };
  /** builds the fields of a form. Each returns what reads it; an error is written under the field that has it */
  function builder(box) {
    const reads = [];
    const wrap = (label, input, hint, made) => {
      const l = made || el('label', 'field');
      if (!made) l.append(el('span', '', label), input);
      const e = el('p', 'form-error');
      e.setAttribute('role', 'alert');
      box.append(l);
      if (hint) box.append(el('p', 'small muted pc-hint', hint));
      box.append(e);
      return e;
    };
    const guard = (e, input, f) => () => {
      e.textContent = '';
      try {
        return f();
      } catch (x) {
        e.textContent = x.message;
        if (!guard.at) guard.at = input;
        throw x;
      }
    };
    const amountOf = (text, u, zero) => {
      const t = text.trim();
      if (!t && zero) return 0n;
      const n = readNum(t);
      if (n === null)
        throw new Error(
          unclear(t) ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.' : 'Enter an amount.'
        );
      let r = null;
      try {
        r = parseUnits(n, u.decimals);
      } catch {
        /* too many digits */
      }
      if (r === null) throw new Error(`At most ${u.decimals} digits after the dot.`);
      if (r === 0n && !zero) throw new Error('Enter an amount.');
      return r;
    };
    const B = {
      title: (t, hint) => {
        box.append(el('h3', '', t));
        if (hint) box.append(el('p', 'small muted', hint));
      },
      select(label, options, hint) {
        const s = el('select');
        for (const [v, t] of options) {
          const o = el('option', '', t);
          o.value = String(v);
          s.append(o);
        }
        wrap(label, s, hint);
        return () => Number(s.value);
      },
      check(label, on) {
        const l = el('label', 'check');
        const i = el('input');
        i.type = 'checkbox';
        i.checked = !!on;
        l.append(i, el('span', '', label));
        box.append(l);
        return () => i.checked;
      },
      amount(label, unit, { zero = false, hint = '', value = '' } = {}) {
        const i = el('input');
        i.value = value;
        const u = el('span');
        const f = FW.amountBox(i, { label, unit: u });
        const show = () => {
          let x = null;
          try {
            x = unit();
          } catch {
            /* the token is not known yet */
          }
          FW.amountUnit(u.parentNode, x && x.symbol, x && net().chainId, x && x.token);
        };
        /* the money can change above */ const e = wrap(label, i, hint, f);
        show();
        const tick = setInterval(() => {
          if (f.isConnected) show();
          else clearInterval(tick);
        }, 500);
        const r = guard(e, i, () => amountOf(i.value, unit(), zero));
        r.input = i;
        r.label = (t) => {
          f.name_.textContent = t;
        };
        reads.push(r);
        return r;
      },
      address(label, { empty = false, hint = '', value = '', not = () => [] } = {}) {
        const i = el('input');
        i.type = 'text';
        i.autocomplete = 'off';
        i.spellcheck = false;
        i.placeholder = '0x…';
        i.value = value;
        i.className = 'mono';
        const e = wrap(label, i, hint);
        chips(e, (a) => {
          i.value = a;
        });
        const r = guard(e, i, () => {
          const a = i.value.trim();
          if (!a && empty) return null;
          const bad = V.vetAddress(ethers, a, { known: not().filter(Boolean) });
          if (bad) throw new Error(bad === 'This address is already in the list.' ? 'This address already has another role here.' : bad);
          copyOf(a);
          return ethers.getAddress(low(a));
        });
        r.input = i;
        reads.push(r);
        return r;
      },
      /** the address of a token: what it is, and how much of it I have */
      token(label, { hint = '', changed = () => {} } = {}) {
        const i = el('input');
        i.type = 'text';
        i.autocomplete = 'off';
        i.spellcheck = false;
        i.placeholder = '0x…';
        i.className = 'mono';
        const e = wrap(label, i, hint);
        const say = el('p', 'small muted');
        box.append(say);
        let got = null;
        let n = 0;
        if (net().ours)
          e.after(
            btn(`Use $${net().ours.symbol}`, 'btn-ghost', () => {
              i.value = net().ours.address;
              ask();
            })
          );
        const ask = async (wallets = [me.address]) => {
          const a = i.value.trim();
          if (got && same(got.token, a)) return got;
          n += 1;
          const k = n;
          got = null;
          say.textContent = '';
          e.textContent = '';
          changed();
          if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return null;
          say.textContent = 'Reading the token…';
          try {
            const t = await api('GET', `/api/pacts/token?chain=${net().chainId}&address=${a}&wallets=${wallets.join()}`);
            if (k !== n) return null;
            got = t;
            say.replaceChildren(
              raw1('strong', '', t.symbol),
              ' · ',
              el('span', '', `You have ${said(t.balances[low(me.address)] || 0, t)}`),
              ' · ',
              el('span', '', t.sure ? 'Verified' : 'Not on any verified list')
            );
            changed();
            return t;
          } catch (x) {
            if (k === n) {
              say.textContent = '';
              e.textContent = x.message;
            }
            return null;
          }
        };
        i.addEventListener('change', () => {
          ask();
        });
        i.addEventListener('paste', () => setTimeout(ask, 50));
        const r = guard(e, i, () => {
          if (!got)
            throw new Error(
              say.textContent === 'Reading the token…' ? 'One second: the token is being read.' : 'Write the address of the token.'
            );
          return got;
        });
        r.now = () => got;
        r.ask = ask;
        reads.push(r);
        return r;
      },
      /** several people, in order. col: 'part' adds a percentage */
      people({ col = null, most = 10, start = 1, names = true } = {}) {
        const ul = el('ul', 'pc-people');
        box.append(ul);
        const e = el('p', 'form-error');
        e.setAttribute('role', 'alert');
        const rows = () => [...ul.children];
        const add = (address = '', name = '') => {
          if (rows().length >= most) return;
          const li = el('li');
          const mk = (cls, ph, label) => {
            const x = el('input', cls);
            x.type = 'text';
            x.autocomplete = 'off';
            x.spellcheck = false;
            x.placeholder = ph;
            x.setAttribute('aria-label', label);
            return x;
          };
          const a = mk('mono pp-a', '0x…', 'Address');
          a.value = address;
          li.append(a);
          if (names) {
            const n = mk('pp-n', 'Name', 'Name');
            n.maxLength = 24;
            n.value = name;
            li.append(n);
          }
          if (col === 'part') {
            const c = mk('pp-p', '%', 'Part in percent');
            c.inputMode = 'decimal';
            li.append(c);
          }
          const x = btn('Remove', 'btn-ghost', () => {
            li.remove();
            even();
          });
          li.append(x);
          ul.append(li);
          even();
        };
        const even = () => {
          if (col !== 'part') return;
          const l = rows().map((r) => r.querySelector('.pp-p'));
          if (l.some((c) => c.dataset.typed)) return;
          l.forEach((c, i) => {
            c.value = String(
              i < l.length - 1
                ? Math.floor(10000 / l.length) / 100
                : Math.round(10000 - Math.floor(10000 / l.length) * (l.length - 1)) / 100
            );
          });
        };
        ul.addEventListener('input', (x) => {
          if (x.target.classList.contains('pp-p')) x.target.dataset.typed = '1';
        });
        const tools = el('div', 'cta-row');
        tools.append(btn('Add a person', 'btn-neutral', () => add()));
        box.append(e, tools);
        chips(tools, (a, n) => {
          const free = rows().find((r) => !r.querySelector('.pp-a').value.trim());
          if (free) {
            free.querySelector('.pp-a').value = a;
            const x = free.querySelector('.pp-n');
            if (x && !x.value) x.value = n;
          } else add(a, n);
        });
        for (let k = 0; k < start; k += 1) add();
        const r = guard(e, ul, () => {
          const out = [];
          for (const li of rows()) {
            const a = li.querySelector('.pp-a').value.trim();
            const n = names ? li.querySelector('.pp-n').value.trim() : '';
            if (!a && !n) continue;
            const bad = V.vetAddress(ethers, a, { known: out.map((x) => x.address) });
            if (bad) throw new Error(n ? `${n}: ${bad}` : bad);
            copyOf(a);
            const y = { address: ethers.getAddress(low(a)), label: n };
            if (col === 'part') {
              const v = Number(readNum(li.querySelector('.pp-p').value) ?? NaN);
              if (!(v > 0 && v <= 100)) throw new Error('Write the part of each person, in percent.');
              y.part = v;
            }
            out.push(y);
          }
          return out;
        });
        reads.push(r);
        return r;
      },
    };
    /** the wallets and the people that this person knows, one press away */
    function chips(after, use) {
      const l = known();
      if (!l.length) return;
      const d = el('div', 'own-row');
      d.append(el('span', 'small muted', 'People and wallets you know:'), ' ');
      for (const k of l.slice(0, 12)) {
        const b = btn(k.name, 'btn-ghost', () => use(k.address, k.own && /^(Main|Imported wallet \d+)$/.test(k.name) ? '' : k.name));
        if (!(k.own && /^(Main|Imported wallet \d+)$/.test(k.name))) b.translate = false;
        d.append(b);
      }
      after.after(d);
    }
    B.all = () => {
      guard.at = null;
      for (const r of reads) {
        try {
          r();
        } catch {
          /* written under its field */
        }
      }
      if (guard.at) {
        guard.at.scrollIntoView({ block: 'center', behavior: 'smooth' });
        throw new Error('Something is missing above.');
      }
    };
    return B;
  }
  const DAYS = (l) => l.map((d) => [d, span(d)]);
  const labelsOf = (l) => Object.fromEntries(l.filter((x) => x.label).map((x) => [low(x.address), x.label]));
  const nameOf = (a, l = []) => {
    const x = l.find((y) => same(y.address, a));
    const k = known().find((y) => same(y.address, a));
    return (x && x.label) || (k && k.name) || '';
  };
  const line = (a, l) => {
    const n = nameOf(a, l);
    return n ? `${n} · ${a}` : a;
  };
  // each form: fields(B) draws it; read() -> { rules, amount, sum: [[label, value, raw?]], checks, labels, quiet }
  const FORMS = {
    bond(B) {
      B.title('The token', 'The one that you made, or that you answer for.');
      const token = B.token('Address of the token', {
        changed: () => {
          const t = token && token.now();
          if (t) {
            keep.label(`What these wallets keep, all together (${t.symbol})`);
            if (!keep.input.value) keep.input.value = plain(t.balances[low(me.address)] || 0, t.decimals);
          }
        },
      });
      B.title(
        'Your promise',
        'The wallet in use at the top of the page is named by itself. Name the others that hold this token for you, a contract that locks it for you included.'
      );
      const others = B.people({ most: 9, start: 0, names: false });
      const keep = B.amount('What these wallets keep, all together', () => token.now() || { decimals: 18 });
      const days = B.select('Until', DAYS([30, 60, 90, 180, 365]));
      const amount = B.amount('What you lock', money, {
        hint: 'If you break the promise, those who hold the token share it. If you keep it, it comes back to you.',
      });
      return async () => {
        const t = token();
        const list = others();
        const least = keep();
        const sum = list.length
          ? await api(
              'GET',
              `/api/pacts/token?chain=${net().chainId}&address=${t.token}&wallets=${[me.address, ...list.map((x) => x.address)].join()}`
            )
          : t;
        const have = Object.values(sum.balances).reduce((n, x) => n + BigInt(x), 0n);
        if (have < least) throw new Error(`These wallets hold ${said(have, t)} now: less than what you promise.`);
        const until = nowS() + days() * DAY;
        const part = Number((least * 10000n) / BigInt(sum.supply || 1)) / 100;
        return {
          rules: { project: t.token, wallets: list.map((x) => x.address), keep: [{ token: t.token, least }], until },
          amount: amount(),
          sum: [
            ['The token', `${t.symbol} · ${t.token}`, 1],
            ['You promise to keep', said(least, t), 1],
            ['With these wallets', [me.address, ...list.map((x) => x.address)].map((a) => line(a)).join('\n'), 1],
            ['Until', day(until)],
          ],
          checks: [
            [
              'warn',
              'One sale too many, and the money is gone',
              'As soon as these wallets hold less than what you promise, anyone can have it written, even if you buy the tokens back a minute later.',
            ],
            [
              'info',
              'What a holder receives',
              'Their share of the money: the tokens they give up, out of all the tokens there are. Those that you still have count too.',
            ],
            ...(part < 1 ? [['warn', 'A small promise', `You promise to keep ${part}% of all the tokens. People will see it.`]] : []),
            ...(t.sure
              ? []
              : [
                  [
                    'info',
                    'This token is not on any verified list',
                    'The page of the bond says so. If its maker can create new tokens, a bond protects less.',
                  ],
                ]),
          ],
        };
      };
    },
    legacy(B) {
      B.title('The people who inherit', 'Each one needs a wallet of their own, and its key. Write the parts in percent: together, 100.');
      const heirs = B.people({ col: 'part', most: 10, start: 2 });
      B.title('The rule');
      const months = B.select('They can come if you give no sign of life for', [
        [90, '3 months'],
        [180, '6 months'],
        [365, '1 year'],
        [730, '2 years'],
      ]);
      const amount = B.amount('What you put in now', money, {
        zero: true,
        hint: 'You can add money at any time, any token too, with an ordinary transfer to the address of the contract. You can take it back at any time.',
      });
      const quiet = B.check('Do not tell them now: they hear of it only when they can take their part', true);
      return async () => {
        const l = heirs();
        if (!l.length) throw new Error('Name at least one person.');
        if (l.some((x) => same(x.address, me.address))) throw new Error('You cannot inherit from yourself: name another wallet.');
        const parts = P.parts(l.map((x) => x.part));
        if (!parts) throw new Error('The parts do not make 100% together.');
        return {
          rules: { heirs: l.map((x) => x.address), parts, silence: months() * DAY },
          amount: amount(),
          labels: labelsOf(l),
          quiet: quiet(),
          sum: [
            ['The heirs', l.map((x) => `${x.part}% · ${x.label ? `${x.label} · ` : ''}${x.address}`).join('\n'), 1],
            ['Without a sign of life for', `${months()} days`],
          ],
          checks: [
            [
              'warn',
              'Come back before the time is up',
              `Press "I am here" on this page at least once every ${months()} days. We remind you 30 days, 7 days and 1 day before, on this site and on your phone if you switched that on.`,
            ],
            [
              'info',
              'You can change everything',
              'The money stays yours: take it back whenever you want. To name other people, take it back and open another one.',
            ],
            ['info', 'Tell someone where to look', 'The heirs need the key of the wallet that you name. A lost key is a lost part.'],
          ],
        };
      };
    },
    deal(B) {
      B.title('Who');
      const seller = B.address('The wallet of the seller', { not: () => [me.address] });
      const judge = B.address('Who decides if you disagree (optional)', {
        empty: true,
        not: () => [me.address, seller.input.value.trim()],
        hint: 'Someone that you both trust, and who agrees to it.',
      });
      B.title('The rule');
      const by = B.select('The seller has to say "it is done" within', DAYS([3, 7, 14, 30, 60, 90, 180]));
      const review = B.select('Then you can object for', DAYS([1, 2, 3, 7, 14, 30]));
      const amount = B.amount('The price', money);
      return async () => {
        const s = seller();
        const j = judge();
        const t = nowS() + by() * DAY;
        return {
          rules: { seller: s, judge: j, by: t, review: review() * DAY },
          amount: amount(),
          sum: [
            ['The seller', line(s), 1],
            ...(net().part ? [['The seller receives', said(P.netOf(amount(), net().part), money()), 1]] : []),
            ...(j ? [['Who decides', line(j), 1]] : []),
            ['To be done before', day(t)],
            ['Time to object', span(review())],
          ],
          checks: [
            ...(net().part
              ? [
                  [
                    'info',
                    '0.5% for Fort Wallet',
                    'It is taken from what the seller receives, when they are paid. Nothing is taken from money that comes back to you.',
                  ],
                ]
              : []),
            [
              'warn',
              'Look at your messages',
              `Once the seller says that it is done, you have a limited time to object: ${span(review())}. After that, they can take the money.`,
            ],
            j
              ? ['info', 'They decide alone', 'If you object, this person chooses how to share the money, and nobody can change it.']
              : [
                  'warn',
                  'Nobody to decide',
                  'If you disagree and cannot agree on a split, each of you can have the money cut in half after 90 days.',
                ],
          ],
        };
      };
    },
    reward(B) {
      return hold(B, true);
    },
    challenge(B) {
      return hold(B, false);
    },
    goal(B) {
      const to = B.address('Who receives the money', { value: me.address, hint: 'You, or someone else. It cannot be changed.' });
      const goal = B.amount('The goal', money);
      const days = B.select('Open for', DAYS([3, 7, 14, 30, 60, 90]));
      const amount = B.amount('What you put in yourself (optional)', money, { zero: true });
      return async () => {
        const w = to();
        const g = goal();
        if (all.most !== null) {
          const c = await worth(net().chainId, money(), g);
          if (c !== null && c > all.most) throw new Error(`During the test, the goal is ${usd(all.most)} at most.`);
        }
        const until = nowS() + days() * DAY;
        return {
          rules: { to: w, goal: g, until },
          amount: amount(),
          sum: [
            ['Who receives it', line(w), 1],
            ['The goal', said(g, money()), 1],
            ['Until', day(until)],
          ],
          checks: [
            ...(net().part
              ? [
                  [
                    'info',
                    '0.5% for Fort Wallet',
                    'It is taken from the pot when the person named receives it. Nothing is taken when people take their money back.',
                  ],
                ]
              : []),
            ['info', 'All or nothing', 'If the goal is not reached in time, everyone takes back exactly what they gave.'],
            [
              'info',
              'Be honest about it',
              'The person who receives the money can complete the goal with their own. People see it on the blockchain.',
            ],
            [
              'warn',
              'The law of your country can apply',
              'Collecting money from the public is regulated in many places. It is up to you to follow the rules.',
            ],
          ],
        };
      };
    },
    circle(B) {
      B.title('The people, in the order of the turns', 'The first receives first. Put yourself in the list if you take part.');
      const people = B.people({ most: 12, start: 3 });
      B.title('The rule');
      const each = B.amount('What each one pays at each turn', money);
      const period = B.select('A turn lasts', DAYS([7, 14, 30]));
      const dep = B.select(
        'The deposit that each one leaves',
        [
          [100, 'Full: nobody can lose anything'],
          [50, 'Half'],
          [0, 'None: only between people who trust each other'],
        ],
        'Without a full deposit, someone who already had their turn can leave without paying the others.'
      );
      const start = B.select('It starts in', DAYS([2, 5, 10, 20]));
      return async () => {
        const l = people();
        if (l.length < 2) throw new Error('Name at least two people.');
        const e = each();
        const n = BigInt(l.length - 1);
        const deposit = (e * n * BigInt(dep())) / 100n;
        if (all.most !== null) {
          const c = await worth(net().chainId, money(), e * n);
          if (c !== null && c > all.most) throw new Error(`During the test, a turn is ${usd(all.most)} at most.`);
        }
        const from = nowS() + start() * DAY;
        const lost = e * n - deposit;
        return {
          rules: { members: l.map((x) => x.address), each: e, deposit, period: period() * DAY, from },
          amount: 0n,
          labels: labelsOf(l),
          sum: [
            ['The order', l.map((x, i) => `${i + 1}. ${x.label ? `${x.label} · ` : ''}${x.address}`).join('\n'), 1],
            ['Each one pays', said(e, money()), 1],
            ['Each one receives, in their turn', said(e * n, money()), 1],
            ['Deposit of each one', said(deposit, money()), 1],
            ['It starts on', day(from)],
            ['A turn lasts', `${period()} days`],
          ],
          checks: [
            [
              'info',
              'Everyone has to agree',
              'Each person enters by themselves, with their own wallet. If one is missing at the start, there is no circle and the deposits come back.',
            ],
            lost > 0n
              ? ['warn', 'Someone can run away', `Whoever has the first turn could leave with ${said(lost, money())} of the others.`]
              : ['ok', 'Nobody can lose anything', 'The deposits cover every payment to come.'],
            [
              'warn',
              'The law of your country can apply',
              'Savings circles are regulated in some places. It is up to you to follow the rules.',
            ],
          ],
        };
      };
    },
  };
  function hold(B, prize) {
    B.title('The token');
    const token = B.token('Address of the token that people keep here', {
      changed: () => {
        const t = token && token.now();
        if (t) least.label(`The least one can enter with (${t.symbol}, optional)`);
      },
    });
    B.title('The rule');
    const from = B.select('People can enter for', DAYS([1, 3, 7, 14, 30]));
    const stay = B.select('Then they stay for', DAYS([7, 14, 30, 60, 90, 180]));
    const fine = prize
      ? () => 0
      : B.select('Whoever leaves early loses', [
          [5, '5%'],
          [10, '10%'],
          [20, '20%'],
          [30, '30%'],
        ]);
    const least = B.amount('The least one can enter with (optional)', () => token.now() || { decimals: 18 }, { zero: true });
    const amount = prize
      ? B.amount('The prize', money, {
          hint: 'Shared at the end between those who stayed, in proportion of their tokens. Nobody stayed: it comes back to you.',
        })
      : () => 0n;
    return async () => {
      const t = token();
      const a = nowS() + from() * DAY;
      const b = a + stay() * DAY;
      return {
        rules: { kept: t.token, from: a, until: b, penalty: fine() * 100, least: least() },
        amount: amount(),
        sum: [
          ['The token', `${t.symbol} · ${t.token}`, 1],
          ['Enter before', day(a)],
          ['Until', day(b)],
          ...(prize ? [] : [['Whoever leaves early loses', `${fine()}%`]]),
        ],
        checks: [
          [
            'info',
            'You have to enter too',
            prize
              ? 'Opening it does not put any of your tokens in it.'
              : 'Once it is open, enter with your own tokens on this page, like the others.',
          ],
          ['info', 'Tokens are safe from everyone', 'Nobody can take the tokens of someone else, not even you.'],
          ...(t.sure
            ? []
            : [
                [
                  'warn',
                  'This token is not on any verified list',
                  'If its code can block transfers, the tokens of everyone could stay stuck. The page says so.',
                ],
              ]),
        ],
      };
    };
  }

  // the price: dollars, or less in our own token
  let wantedWay = null;
  let purse = new Map();
  const fare = () => {
    const p = price && price.price;
    return p ? (p.ticket ? { ...p, ways: [] } : p) : { usd: 0, ways: [] };
  };
  const coinName = (w) => (w.ours ? `$${w.symbol}` : w.symbol);
  const amountOfWay = (w) => `${fmtUnits(BigInt(w.raw), w.decimals, 6)} ${coinName(w)}`;
  const chosen = () => {
    const l = fare().ways;
    return (
      l.find((w) => w.token === wantedWay) ||
      l.filter((w) => !w.ours).find((w) => (purse.get(low(w.token)) || 0n) >= BigInt(w.raw)) ||
      l[0] ||
      null
    );
  };
  function prices() {
    const c = fare();
    $('#pc-cost').hidden = !c.ways.length;
    FW.payElse($('#pc-cost'), {
      what: c.counter,
      title: 'Pay for one pact',
      ticket: c.ticket,
      fort: (c.ways.find((w) => w.ours) || {}).symbol ? '' : c.symbol ? `$${c.symbol}` : '',
      done: load,
    });
    if (!c.ways.length) return;
    const now = chosen();
    const one = (id, top, text, badge, state) => {
      const l = el('label', `pk-way${state.off ? ' is-off' : ''}`);
      const i = el('input');
      i.type = 'radio';
      i.name = 'pc-way';
      i.checked = !!state.on;
      i.disabled = !!state.off;
      i.addEventListener('change', () => {
        wantedWay = id;
        prices();
      });
      const b = el('span', 'pk-way-text');
      const h = el('span', 'pk-way-top');
      h.append(raw1('strong', '', top));
      if (badge) h.append(el('span', `stamp ${state.off ? 'stamp-neutral' : 'stamp-safe'}`, badge));
      b.append(h, el('small', '', text));
      l.append(i, b);
      return l;
    };
    const l = c.ways.map((w) =>
      one(
        w.token,
        amountOfWay(w),
        w.off ? `Worth ${usd(w.usd)} right now, instead of ${usd(c.usd)}` : 'In dollars, on the same network',
        w.off ? `You save ${w.off}%` : '',
        { on: w === now }
      )
    );
    if (c.soon)
      l.push(
        one('soon', '$FORT', `Coming soon: pay in our own token, ${usd(c.half)} instead of ${usd(c.usd)}`, `${c.off}% less`, { off: true })
      );
    if (c.elsewhere)
      l.push(
        one(
          'else',
          `$${c.symbol}`,
          `Our own token opens a pact on ${c.elsewhere}, for ${usd(c.half)} instead of ${usd(c.usd)}`,
          `${c.off}% less`,
          { off: true }
        )
      );
    if (c.why)
      l.push(
        one('why', `$${c.symbol}`, 'Its price cannot be read right now. Try again in a minute, or pay in dollars.', `${c.off}% less`, {
          off: true,
        })
      );
    $('#pc-ways').replaceChildren(...l);
    const have = purse.get(low(now.token));
    $('#pc-have').textContent = have === undefined ? '' : `You have ${fmtUnits(have, now.decimals, 6)} ${coinName(now)}.`;
  }
  const balance = (chainId, token) =>
    FW.provider(chainId)
      .call({ to: token, data: I.token.encodeFunctionData('balanceOf', [me.address]) })
      .then((x) => BigInt(x));
  async function load() {
    const n = net();
    price = null;
    const r = await api('GET', `/api/pacts/price?chain=${n.chainId}`);
    if (net() !== n) return;
    price = r;
    coins.set(n.chainId, r.coin);
    prices();
    const got = await Promise.all(fare().ways.map((w) => balance(n.chainId, w.token).catch(() => null)));
    purse = new Map(fare().ways.flatMap((w, i) => (got[i] === null ? [] : [[low(w.token), got[i]]])));
    if (!wantedWay) {
      const o = fare().ways.find((w) => w.ours);
      if (o && (purse.get(low(o.token)) || 0n) >= BigInt(o.raw)) wantedWay = o.token;
    }
    prices();
  }
  function choose(t) {
    type = t;
    for (const b of document.querySelectorAll('.pc-type')) b.setAttribute('aria-pressed', String(b.dataset.type === t));
    $('#pc-form').hidden = !t;
    if (!t) return;
    $('#pc-form-title').textContent = NAMES[t];
    $('#pc-money-box').hidden = t === 'challenge';
    draw();
    step('form');
  }
  function draw() {
    const box = $('#pc-fields');
    box.replaceChildren();
    const B = builder(box);
    form = { read: FORMS[type](B), all: B.all };
    $('#pc-error').textContent = '';
  }
  const step = (name) => {
    for (const s of ['form', 'review', 'work', 'done']) $(`#pc-${s}`).hidden = s !== name;
    $('#pc-types').hidden = name !== 'form';
    $('#pc-new').scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  async function examine() {
    form.all();
    const n = net();
    const m = type === 'challenge' ? n.money[0] : money();
    const x = await form.read();
    const name = $('#pc-name').value.trim();
    if (name.length < 2) throw new Error('Write your name, so that people know who opened this pact.');
    await load();
    const way = chosen();
    const to = fare().to;
    const coin = m.token === 'native';
    const token = coin ? P.COIN : m.token;
    if (all.most !== null && x.amount > 0n) {
      const c = await worth(n.chainId, m, x.amount);
      if (c !== null && c > all.most) throw new Error(`During the test, a pact holds ${usd(all.most)} at most.`);
    }
    const pr = FW.provider(n.chainId);
    const rules = P.encode(ethers, type, x.rules);
    const salt = ethers.hexlify(ethers.randomBytes(32));
    const none = [P.COIN, 0n, P.COIN];
    const call = (t, a, p) => I.factory.encodeFunctionData('open', [P.TYPES[type], t, a, rules, salt, p]);
    const [coinsHave, fees] = await Promise.all([pr.getBalance(me.address), pr.getFeeData()]);
    // the rules are tried on the network now, with a grain of coin when the money is a token: its approval is not there yet
    const grain = x.amount > 0n ? (coin ? x.amount : 1n) : 0n;
    let gas;
    if (coinsHave <= (coin ? x.amount : 0n)) throw new Error(`You need a little ${n.money[0].symbol} on ${n.name} for the network fee.`);
    try {
      gas = await pr.estimateGas({ from: me.address, to: n.factory, data: call(P.COIN, grain, none), value: grain });
    } catch (e) {
      throw new Error(
        reason(e) ||
          (/insufficient|funds/i.test(e.message)
            ? `You need a little ${n.money[0].symbol} on ${n.name} for the network fee.`
            : 'The network refuses these rules. Check them, then try again.')
      );
    }
    const allow = new Map();
    const need = (t, v) => allow.set(low(t), { token: t, raw: (allow.get(low(t)) || { raw: 0n }).raw + v });
    if (!coin && x.amount > 0n) need(token, x.amount);
    if (way) need(way.token, BigInt(way.raw));
    const permits = [];
    for (const y of allow.values()) {
      const u = same(y.token, token) ? m : way;
      const h = await balance(n.chainId, y.token);
      if (h < y.raw)
        throw new Error(
          `You have ${fmtUnits(h, u.decimals, 6)} ${u === m ? m.symbol : coinName(way)} on ${n.name}. This needs ${fmtUnits(y.raw, u.decimals, 6)} ${u === m ? m.symbol : coinName(way)}.`
        );
      if ((await allowance(n.chainId, y.token, me.address, n.factory)) < y.raw)
        permits.push({ ...y, say: `${fmtUnits(y.raw, u.decimals, 6)} ${u === m ? m.symbol : coinName(way)}` });
    }
    gas = (gas * 12n) / 10n + (way ? 70_000n : 0n) + (coin ? 0n : 70_000n) + 60_000n * BigInt(permits.length);
    const each = fees.gasPrice ?? fees.maxFeePerGas;
    const cost = gas * each;
    if (coinsHave < cost + (coin ? x.amount : 0n))
      throw new Error(`You need a little ${n.money[0].symbol} on ${n.name} for the network fee.`);
    return {
      n,
      m,
      x,
      way,
      to,
      permits,
      name,
      note: $('#pc-text').value.trim(),
      cost,
      tx: { to: n.factory, data: call(token, x.amount, way ? [way.token, BigInt(way.raw), to] : none), value: coin ? x.amount : 0n },
    };
  }
  function show() {
    const { n, m, x, way, to, permits, cost } = plan;
    const dl = $('#pc-summary');
    const put = (k, v, keep) => {
      const d = el('div');
      const dd = keep ? raw1('dd', 'pc-lines', v) : el('dd', '', v);
      d.append(el('dt', '', k), dd);
      dl.append(d);
    };
    dl.replaceChildren();
    put('Type', NAMES[type]);
    if (x.amount > 0n) put('You put in', said(x.amount, m), 1);
    for (const [k, v, keep] of x.sum) put(k, v, keep);
    put('Network', n.name, 1);
    if (way) {
      put('Price of the opening', way.off ? `${amountOfWay(way)} (${usd(way.usd)})` : amountOfWay(way), 1);
      put('Paid to Fort Wallet', to, 1);
    }
    const c = coins.get(n.chainId);
    put(
      'Your network fee (estimate)',
      `${fmtUnits(cost, 18, 8)} ${n.money[0].symbol}${c ? ` (${usd(Number(plain(cost, 18)) * c)})` : ''}`,
      1
    );
    $('#pc-checks').replaceChildren(
      check('ok', 'Trial run passed', 'The network ran these rules and accepts them right now.'),
      ...x.checks.map((y) => check(...y)),
      ...(permits.length
        ? [
            check(
              'info',
              'You allow exact amounts',
              `The contract that opens pacts may move ${permits.map((y) => y.say).join(' + ')} for you, once, and only when you open this one.`
            ),
          ]
        : []),
      check(
        'info',
        'Fixed for good',
        type === 'legacy'
          ? 'Only you can take the money back while you give signs of life. Fort Wallet can do nothing.'
          : 'Nobody can change these rules afterwards, not even you. Fort Wallet can do nothing.'
      ),
      check(
        'info',
        'Public, as always on a blockchain',
        'Anyone can read the rules, the addresses and the amounts. The names you typed are not written there.'
      ),
      check(
        'warn',
        'Test version: the risk is yours',
        'This contract is new. It was tested, and reviewed by an AI, not by an independent company. Put in only what you can afford to lose.'
      )
    );
    $('#password').value = '';
    $('#pc-sign-error').textContent = '';
    FW.unlock.hint($('#password'));
    step('review');
  }
  $('#pc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pc-error');
    err.textContent = '';
    const b = $('#pc-check');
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
  $('#pc-edit').addEventListener('click', () => step('form'));
  $('#pc-sign').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pc-sign-error');
    err.textContent = '';
    const pw = $('#password').value;
    if (!pw && !FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      return;
    }
    const go = $('#pc-go');
    go.disabled = true;
    const { n, x, way, permits, tx } = plan;
    let id = null;
    let left = false;
    const line2 = (text) => {
      step('work');
      left = true;
      const li = check('info', text);
      $('#pc-steps').append(li);
      const i = li.querySelector('.ck-icon');
      i.textContent = '…';
      return (ok = true) => {
        li.className = ok ? 'ck-ok' : 'ck-block';
        i.textContent = ok ? '✓' : '×';
      };
    };
    try {
      const words = {
        chainId: n.chainId,
        type,
        name: plan.name,
        note: plan.note,
        labels: x.labels || {},
        quiet: !!x.quiet,
        pay: way ? { token: way.token, raw: way.raw } : fare().ticket ? { ticket: true } : null,
      };
      const key = await FW.unlock.wallet(pw, me.address);
      $('#password').value = '';
      $('#pc-steps').replaceChildren();
      await api('POST', '/api/pacts', { ...words, dry: true });
      await run(
        n.chainId,
        key,
        [
          ...permits.map((y) => ({ tx: approveTx(y.token, n.factory, y.raw), gas: 90_000n, say: `Allowing exactly ${y.say}` })),
          {
            tx,
            say: way ? `Paying ${amountOfWay(way)} and opening the pact` : 'Opening the pact',
            before: async (hash) => {
              ({ id } = await api('POST', '/api/pacts', { ...words, hash }));
            },
          },
        ],
        line2
      );
      try {
        localStorage.setItem('fw-ask-name', plan.name);
      } catch {
        /* private mode */
      }
      let p = null;
      for (let k = 0; k < 20; k += 1) {
        p = await api('GET', `/api/pacts/${id}?fresh=1`).catch(() => null);
        if (p && p.state === 'open') break;
        await wait(1000);
      }
      await lists();
      $('#pc-link').replaceChildren();
      $('#pc-done-text').textContent = x.quiet
        ? 'The people you named know nothing for now. You find it on this page.'
        : P.PUBLIC.includes(type)
          ? 'Send this link to anyone: they can read the rules without an account.'
          : 'The people named who are already in Fort Wallet have a message. For the others, send this link:';
      if (p && !x.quiet) $('#pc-link').append(sharing(p));
      step('done');
      plan = null;
    } catch (y) {
      if (left) {
        $('#pc-steps').append(check('block', y.shortMessage || y.message));
        await lists().catch(() => {});
        $('#pc-steps').append(btn('Back', 'btn-neutral', () => step('form')));
      } else {
        step('review');
        err.textContent = y.shortMessage || y.message;
      }
    } finally {
      go.disabled = false;
    }
  });
  $('#pc-again').addEventListener('click', () => {
    $('#pc-text').value = '';
    choose(null);
    step('form');
    $('#pc-form').hidden = true;
  });

  // ---------------------------------------------------------------- the page
  async function lists() {
    const r = await api('GET', '/api/pacts');
    all = r;
    loaded = Date.now();
    all.wallets = (await window.FWWallets.list).wallets;
    $('#pc-wait').hidden = true;
    if (wanted && !r.mine.some((p) => p.id === wanted) && !r.forMe.some((p) => p.id === wanted)) {
      const p = await api('GET', `/api/pacts/${wanted}`).catch(() => null);
      if (p) r.forMe.unshift(p);
      else $('#pc-missing').hidden = false;
    }
    $('#pc-you').replaceChildren(...r.forMe.map(card));
    $('#pc-for').hidden = !r.forMe.length;
    $('#pc-mine').replaceChildren(...r.mine.map(card));
    $('#pc-own').hidden = !r.mine.length;
    terms();
    return r;
  }
  (async () => {
    const [m, b] = await Promise.all([api('GET', '/api/me'), api('GET', '/api/address-book').catch(() => book)]);
    me = m;
    book = b;
    const r = await lists();
    $('#pc-test').hidden = r.most === null;
    $('#pc-test').textContent = r.most === null ? '' : `During the test, at most ${usd(r.most)} in a pact.`;
    try {
      $('#pc-name').value = localStorage.getItem('fw-ask-name') || '';
    } catch {
      /* private mode */
    }
    $('#pc-types').replaceChildren(
      ...ORDER.filter((t) => r.types.includes(t)).map((t) => {
        const x = el('button', 'pc-type');
        x.type = 'button';
        x.dataset.type = t;
        x.setAttribute('aria-pressed', 'false');
        x.append(el('strong', '', NAMES[t]), el('span', 'small muted', WHAT[t]));
        x.addEventListener('click', () => choose(t));
        return x;
      })
    );
    if (r.networks.length) {
      $('#pc-net').replaceChildren(
        ...r.networks.map((n) => {
          const o = raw1('option', '', n.name);
          o.value = String(n.chainId);
          return o;
        })
      );
      const fill = () => {
        $('#pc-money').replaceChildren(
          ...net().money.map((x) => {
            const o = raw1('option', '', x.symbol);
            o.value = x.token;
            return o;
          })
        );
        load().catch((x) => {
          $('#pc-error').textContent = x.message;
        });
        if (type) draw();
      };
      fill();
      $('#pc-net').addEventListener('change', fill);
    }
    const t = new URLSearchParams(location.search).get('new');
    if (t && r.types.includes(t) && !$('#pc-new').hidden) choose(t);
    $('#pc-root').dataset.ready = '1';
    if (wanted) {
      const li = document.querySelector(`.pc[data-id="${CSS.escape(wanted)}"]`);
      if (li) li.scrollIntoView({ block: 'start' });
    }
  })().catch((x) => {
    $('#pc-wait').hidden = false;
    $('#pc-wait').textContent = x.message || 'Could not load the pacts. Reload the page.';
  });
})();
