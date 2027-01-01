'use strict';
// Fort Sale, for a member (/app/sale, lib/sales.js, evm/src/FortSale.sol, js/salelib.js): opens a sale, buys from one, closes one. What is signed is made here from what is on the screen, and
// signed on this device: a permission for the exact number of tokens, then the sale and its price in one transaction. The server believes only what the network says.
(function () {
  const FW = window.FW;
  const { $, api, usd, readNum, unclear, parseUnits } = FW;
  const { ethers } = window;
  const L = window.FWSale;
  const U = L.ui(FW);
  const { el, raw, row, dd } = U;
  const { low, same } = L;
  if (!$('#sl-root')) return;
  const SHOP = new ethers.Interface(L.SHOP);
  const SALE = new ethers.Interface(L.SALE);
  const TOKEN = new ethers.Interface(L.TOKEN);
  const big = BigInt;
  const nap = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  const oops = (k, t) => {
    $(`#sl-e-${k}`).textContent = t || '';
  };
  const go = (e) =>
    e.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  const plain = (r, d) => window.FWPay.dec(r, d);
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
  const copy = (text, label, cls = 'btn-neutral') =>
    btn(label, cls, async (b) => {
      try {
        await navigator.clipboard.writeText(text);
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Copy it by hand';
      }
      setTimeout(() => {
        b.textContent = label;
      }, 1600);
    });
  let conf = null;
  let me = null;
  let skew = 0;
  const refs = new Map();
  const now = () => Math.floor(Date.now() / 1000) + skew;
  const net = (id) => conf.networks.find((x) => x.chainId === Number(id));
  const chain = () => Number($('#sl-net').value);
  const LINK = (n) => `https://www.fortwallet.app/sale/${n}`;
  const POOR = 'There is not enough money in this wallet for this and its network fee.';
  const LATE = 'The network has not answered yet. Reload the page before you try again.';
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
    if (!d) return null;
    for (const I of [SALE, SHOP]) {
      try {
        const x = I.parseError(d);
        if (x && L.WRONG[x.name]) return L.WRONG[x.name];
      } catch {
        /* not its own */
      }
    }
    return null;
  };
  const words = (x) => reason(x) || (/insufficient|funds/i.test(x.message) && !x.status ? POOR : x.shortMessage || x.message);
  const fee = (f) =>
    f.maxFeePerGas
      ? { type: 2, maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas }
      : { type: 0, gasPrice: f.gasPrice };
  /** signs a list of transactions on this device and sends them one after the other. each: { to, data, value, say, before(hash) } -> the receipts */
  async function send(id, from, key, list, line) {
    const pr = FW.provider(id);
    let nonce = await pr.getTransactionCount(from, 'pending');
    const f = fee(await pr.getFeeData());
    const out = [];
    for (const x of list) {
      const tx = { to: x.to, data: x.data || '0x', value: x.value || 0n };
      let gas;
      for (let k = 0; ; k += 1) {
        try {
          gas = ((await pr.estimateGas({ from, ...tx })) * 13n) / 10n;
          break;
        } catch (e) {
          if (out.length && k < 5 && !reason(e)) {
            await nap(1200);
            continue;
          }
          /* a node that has not seen the step before yet */ throw e;
        }
      }
      const s = await key.signTransaction({ ...tx, chainId: id, nonce, gasLimit: gas, ...f });
      const hash = ethers.Transaction.from(s).hash;
      if (x.before) await x.before(hash);
      if (line) line(x.say);
      await FW.broadcast(id, 'eth_sendRawTransaction', [s], hash);
      const r = await pr.waitForTransaction(hash, 1, 180_000).catch(() => null);
      if (!r) throw new Error(LATE);
      if (r.status !== 1) throw new Error('The network refused it.');
      out.push(r);
      nonce += 1;
    }
    return out;
  }
  const keyOf = (address, field) => FW.unlock.wallet(field.value, address, { id: refs.get(low(address)) || 'main' });
  const asks = (field, box, err) => {
    if (field.value || FW.unlock.left()) return false;
    if (box) box.hidden = false;
    err.textContent = 'Enter your password to sign.';
    field.focus();
    return true;
  };
  /** the contract on this network is the one that was tested */
  async function sure(id, sale = null, shop = net(id).contract) {
    const pr = FW.provider(id);
    const known = L.shopOf(shop);
    if (!known || ethers.keccak256(await pr.getCode(shop)) !== known.code)
      throw new Error('This is not the contract that was tested. Nothing was signed. Reload the page, and tell us if it happens again.');
    if (sale) {
      const [ok] = SHOP.decodeFunctionResult('made', await pr.call({ to: shop, data: SHOP.encodeFunctionData('made', [sale]) }));
      if (!ok) throw new Error('This address is not a sale of this contract. Nothing was signed.');
    }
  }

  // ---------------------------------------------------------------- buying from a sale
  let b = null;
  const bWei = () => {
    const t = $('#sb-send').value.trim();
    if (!t) return 0n;
    const v = readNum(t);
    if (v === null) return null;
    try {
      return parseUnits(v, 18);
    } catch {
      return null;
    }
  };
  let bWorth = null;
  function bSum() {
    const v = bWei();
    const get = $('#sb-get');
    const more = $('#sb-get-more');
    more.replaceChildren();
    get.textContent = '—';
    b.plan = null;
    const q = v === null || v === 0n ? null : L.quote(b, v, b.left, b.wallet_ ? b.wallet_.bought : 0n);
    if (v === null)
      more.textContent = unclear($('#sb-send').value)
        ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
        : 'Enter an amount.';
    else if (q && q.amount === 0n)
      more.textContent = big(b.most) > 0n && b.wallet_ && big(b.wallet_.bought) >= big(b.most) ? L.WRONG.Enough : L.WRONG.TooLittle;
    else if (q) {
      get.textContent = U.tokens(q.amount, b);
      b.plan = q;
      if (q.cost < v)
        more.append(
          el('span', '', 'You cannot buy more than this. Only this part will leave your wallet:'),
          ' ',
          raw('strong', '', U.coins(q.cost, b))
        );
    }
    for (const x of $('#sb-amounts').children) x.setAttribute('aria-pressed', String(v !== null && x.dataset.v === String(v)));
  }
  async function bLoad(n) {
    const s = await api('GET', `/api/sales/of/${n}?fresh=1${me ? `&wallet=${me.address}` : ''}`);
    s.stage = L.stage(s, now());
    b = s;
    if (s.mine) {
      const c = document.querySelector(`.sl-card[data-n="${s.n}"]`);
      if (c) {
        c.classList.add('is-here');
        go(c);
      }
      return;
    }
    /* the seller does not buy from himself: his own card is what he came for */ $('#sl-buy').hidden = false;
    $('#sb-pic').src = FW.tokenUrl(s.chainId, s.token.address, s.token.symbol);
    $('#sb-title').textContent = `${U.tokens(s.gives, s)} = ${U.coins(s.asks, s)}`;
    U.stamp($('#sb-stage'), s);
    const l = $('#sb-left');
    l.replaceChildren(el('span', '', 'Left:'), ' ', raw('span', '', U.tokens(s.left, s)));
    $('#sb-page').href = `/sale/${s.n}`;
    FW.amountUnit($('#sb-coin'), s.coin.symbol, s.chainId, 'native');
    const w = s.wallet_;
    const have = $('#sb-have');
    have.replaceChildren();
    if (w) have.append(el('span', '', 'You have'), ' ', raw('span', '', U.coins(w.coins, s)));
    const room = w && big(s.most) > 0n ? big(s.most) - big(w.bought) : null;
    const left = room !== null && room < big(s.left) ? room : big(s.left);
    const chips = left > 0n ? L.table({ ...s, most: room !== null && room > 0n ? room : s.most }, left) : [];
    $('#sb-amounts').replaceChildren(
      ...chips.map((c) => {
        const x = raw('button', 'btn btn-ghost btn-sm', U.coins(c.pay, s));
        x.type = 'button';
        x.dataset.v = String(c.pay);
        x.addEventListener('click', () => {
          $('#sb-send').value = plain(c.pay, 18);
          bSum();
        });
        if (c.most) {
          const m = el('small', '', 'the most');
          m.translate = true;
          x.append(' ', m);
        }
        return x;
      })
    );
    if (!$('#sb-send').value)
      $('#sb-send').value = plain(
        chips.length && big(s.asks) > chips[chips.length - 1].pay ? chips[chips.length - 1].pay : big(s.asks),
        18
      );
    const c = [];
    const t = s.token;
    if (t.fake) c.push(check('block', 'This token uses the name of a famous one', 'It is not that one. Do not buy it.'));
    if (t.ad) c.push(check('block', 'The name of this token sends people to a site', 'Never go there, and do not buy it.'));
    const [way, text] = U.against(s);
    c.push(check(way === 'over' ? 'warn' : 'info', text, 'Check the token before you buy it: a low price is not a reason to buy.'));
    if (big(s.need) > 0n && w && big(w.has) < big(s.need))
      c.push(
        check(
          'block',
          'This sale is for those who already hold some',
          `Your wallet needs at least ${U.tokens(s.need, s)}. It has ${U.tokens(w.has, s)}.`
        )
      );
    if (!t.sure && !t.ours && !t.fake && !t.ad)
      c.push(
        check(
          'warn',
          'This token is on no verified list',
          'Anyone can create a token with any name: compare its address with the official one.'
        )
      );
    $('#sb-checks').replaceChildren(...c);
    const open = s.stage === 'open' && !t.fake && !t.ad && !(big(s.need) > 0n && w && big(w.has) < big(s.need));
    $('#sb-go').disabled = !open;
    $('#sb-error').textContent =
      {
        soon: `It opens on ${U.when(s.from)}.`,
        out: 'Everything is sold.',
        over: 'This sale is over.',
        closed: 'The seller closed this sale.',
      }[s.stage] || '';
    if (!bWorth)
      bWorth = FW.amounts('#sb-send', {
        worth: () => {
          const v = bWei();
          return v && b.coin.usd > 0 ? `≈ ${usd(L.dec(v, 18) * b.coin.usd)}` : '';
        },
      });
    bSum();
    bWorth();
    FW.unlock.hint($('#sb-password'));
  }
  $('#sb-send').addEventListener('input', () => {
    if (b) bSum();
  });
  $('#sb-more').addEventListener('click', () => {
    $('#sb-done').hidden = true;
    $('#sb-form').hidden = false;
    bLoad(b.n).catch(() => {});
  });
  $('#sb-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#sb-error');
    err.textContent = '';
    bSum();
    if (!b.plan) {
      err.textContent = $('#sb-get-more').textContent || 'Enter an amount.';
      return;
    }
    const pass = $('#sb-password');
    if (asks(pass, null, err)) return;
    const x = $('#sb-go');
    const p = b.plan;
    x.disabled = true;
    x.textContent = 'Checking…';
    try {
      await sure(b.chainId, b.address, b.shop);
      const pr = FW.provider(b.chainId);
      const q = SALE.decodeFunctionResult(
        'quote',
        await pr.call({ to: b.address, data: SALE.encodeFunctionData('quote', [me.address, p.cost]) })
      );
      if (big(q[0]) === 0n) {
        await bLoad(b.n);
        throw new Error($('#sb-error').textContent || $('#sb-get-more').textContent || 'This sale changed a moment ago. Look at it again.');
      }
      if (big(q[0]) < p.amount) {
        await bLoad(b.n);
        throw new Error('Somebody bought at the same moment: less is left. Look at the new amount, then sign.');
      }
      const key = await keyOf(me.address, pass);
      pass.value = '';
      x.textContent = 'Signing on this device…';
      const [r] = await send(b.chainId, me.address, key, [{ to: b.address, value: p.cost, say: '' }], () => {
        x.textContent = 'On its way…';
      });
      let got = p.amount;
      for (const l of r.logs)
        if (same(l.address, b.address)) {
          try {
            const y = SALE.parseLog(l);
            if (y && y.name === 'Bought') got = y.args.amount;
          } catch {
            /* another event */
          }
        }
      const t = $('#sb-done-t');
      t.replaceChildren(el('span', '', 'You received'), ' ', raw('span', '', U.tokens(got, b)));
      const d = $('#sb-done-p');
      d.replaceChildren(
        el('span', '', 'You paid'),
        ' ',
        raw('strong', '', U.coins(p.cost, b)),
        '. ',
        el('span', '', 'The tokens are in your wallet.')
      );
      $('#sb-form').hidden = true;
      $('#sb-done').hidden = false;
      go($('#sl-buy'));
    } catch (y) {
      err.textContent = words(y);
    } finally {
      x.disabled = false;
      x.textContent = 'Sign and send';
    }
  });

  // ---------------------------------------------------------------- my sales
  function act(s, text, cls, note, run) {
    const box = el('div', 'pc-act');
    const f = el('form', 'pc-more card inset');
    f.hidden = true;
    f.noValidate = true;
    const o = btn(text, cls, () => {
      f.hidden = !f.hidden;
      o.setAttribute('aria-expanded', String(!f.hidden));
      FW.unlock.hint(pw);
    });
    o.setAttribute('aria-expanded', 'false');
    f.append(el('p', 'small', note));
    const lab = el('label', 'field');
    const pw = el('input');
    pw.type = 'password';
    pw.autocomplete = 'current-password';
    lab.append(el('span', '', 'Password'), pw);
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const ok = el('button', 'btn btn-safe btn-sm', 'Sign and send');
    ok.type = 'submit';
    f.append(lab, err, ok);
    box.append(o, f);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (asks(pw, lab, err)) return;
      ok.disabled = true;
      ok.textContent = 'Signing on this device…';
      try {
        const key = await keyOf(s.owner, pw);
        pw.value = '';
        await run(key, () => {
          ok.textContent = 'On its way…';
        });
        await refresh(true);
      } catch (x) {
        err.textContent = words(x);
        ok.disabled = false;
        ok.textContent = 'Sign and send';
      }
    });
    return box;
  }
  /** coins sent to this address on a network where the sale was never opened: only its seller can take them out */
  async function astray(s, box) {
    for (const x of conf.networks) {
      if (x.chainId === s.chainId) continue;
      try {
        const pr = FW.provider(x.chainId);
        const v = await pr.getBalance(s.address);
        if (v === 0n || (await pr.getCode(s.address)) !== '0x' || (await pr.getCode(s.shop)) === '0x') continue;
        const n = el('div', 'note-box small');
        const p = el('p');
        p.append(
          raw('strong', '', `${L.short(v, 18)} ${x.symbol}`),
          ' ',
          el(
            'span',
            '',
            `was sent to this address on ${x.name}, where this sale does not exist. Only you can take it out, to give it back to the person who sent it.`
          )
        );
        n.append(
          p,
          act(
            s,
            'Take it out',
            'btn-neutral',
            'It goes to the wallet that opened this sale. Then send it back to the address it came from.',
            async (key, say) => {
              await sure(x.chainId, null, s.shop);
              await send(
                x.chainId,
                s.owner,
                key,
                [
                  {
                    to: s.shop,
                    data: SHOP.encodeFunctionData('recover', [
                      s.index,
                      [s.token.address, s.from, s.until, s.payee, s.gives, s.asks, s.most, s.need],
                      s.amount,
                    ]),
                  },
                ],
                say
              );
            }
          )
        );
        box.append(n);
      } catch {
        /* this network does not answer now */
      }
    }
  }
  function mine(s) {
    const li = el('li', 'card ln-own sl-card');
    li.dataset.n = s.n;
    const top = el('div', 'ln-own-top');
    const id = el('div', 'ln-tok-id');
    id.append(
      raw('strong', '', `${U.tokens(s.gives, s)} = ${U.coins(s.asks, s)}`),
      raw('span', 'muted small', `${s.network}${s.wallet ? ` · ${s.wallet}` : ''}`)
    );
    top.append(U.pic(s, 48), id, U.stamp(el('span'), s));
    li.append(top, U.bar(s));
    const n = el('dl', 'ln-tok-n');
    for (const [k, v] of [
      ['Left', L.short(s.left, s.token.decimals)],
      ['Sold', L.short(s.sold, s.token.decimals)],
      ['Received', U.coins(big(s.raised) - L.ours(s.part, s.raised), s)],
      ['Wallets', String(s.buyers)],
    ]) {
      const d = el('div');
      d.append(el('dt', '', k), raw('dd', '', v));
      n.append(d);
    }
    li.append(n);
    if (s.hidden)
      li.append(
        el(
          'p',
          'risk-box small',
          'Its page was taken down after reports. The sale itself does not depend on us. Write to us if this is a mistake.'
        )
      );
    const a = raw('p', 'mono small-addr', s.address);
    const bar = el('div', 'cta-row');
    const page = el('a', 'btn btn-safe btn-sm', 'Open its page');
    page.href = `/sale/${s.n}`;
    bar.append(
      page,
      copy(s.address, 'Copy the address'),
      btn('Post it on X', 'btn-ghost', () => post(s))
    );
    li.append(a, bar);
    if (big(s.waits || 0) > 0n)
      li.append(
        act(
          s,
          'Collect what waits',
          'btn-neutral',
          `${U.coins(s.waits, s)} wait in this sale: the wallet that receives the coins did not accept them in time.`,
          async (key, say) => {
            await send(s.chainId, s.owner, key, [{ to: s.address, data: SALE.encodeFunctionData('collect') }], say);
          }
        )
      );
    if (!s.closed)
      li.append(
        act(
          s,
          'Close this sale',
          'btn-ghost',
          big(s.left) > 0n
            ? `${U.tokens(s.left, s)} come back to your wallet. Nobody can buy any more, and there is no way to open it again.`
            : 'Everything is sold. Closing it changes nothing more: a payment would be refused all the same.',
          async (key, say) => {
            await send(s.chainId, s.owner, key, [{ to: s.address, data: SALE.encodeFunctionData('close') }], say);
          }
        )
      );
    else if (big(s.left) > 0n)
      li.append(
        act(
          s,
          'Take back what is left',
          'btn-neutral',
          'The token refused to move when the sale was closed. Try again now.',
          async (key, say) => {
            await send(
              s.chainId,
              s.owner,
              key,
              [{ to: s.address, data: SALE.encodeFunctionData('rescue', [s.token.address, s.left]) }],
              say
            );
          }
        )
      );
    if (refs.has(low(s.owner))) astray(s, li).catch(() => {});
    return li;
  }
  const post = (s) => {
    const u = new URL('https://x.com/intent/post');
    /* the words of a post are in English */ u.searchParams.set(
      'text',
      `I am selling ${s.token.symbol} from an address on ${s.network}. Send ${s.coin.symbol}, the tokens come back in the same transaction. ${U.coins(s.asks, s)} = ${U.tokens(s.gives, s)}.${big(s.most) > 0n ? ` At most ${U.tokens(s.most, s)} for one wallet.` : ''} Send from your own wallet, never from an exchange:`
    );
    u.searchParams.set('url', LINK(s.n));
    window.open(u.href, '_blank', 'noopener,noreferrer');
  };
  /** fresh: something was just done, what was read a few seconds ago is wrong */
  async function refresh(fresh) {
    const c = await api('GET', `/api/sales${fresh ? '?fresh=1' : ''}`);
    conf = { ...conf, ...c };
    skew = c.now - Math.floor(Date.now() / 1000);
    $('#sl-own').hidden = !c.mine.length;
    $('#sl-mine').replaceChildren(...c.mine.map((s) => mine({ ...s, stage: L.stage(s, now()) })));
  }

  // ---------------------------------------------------------------- the form
  let tok = null;
  let bar = undefined;
  let price = null;
  let how = 'coin';
  let asked = '';
  let turn = 0;
  let plan = null;
  let busy = false;
  const show = (what) => {
    for (const id of ['form', 'review', 'work', 'done']) $(`#sl-${id}`).hidden = id !== what;
  };
  /** a number that was typed -> its smallest units; 0n: nothing, null: it cannot be read (and it says why) */
  function num(id, d, k) {
    const t = $(id).value.trim();
    if (!t) return 0n;
    const v = readNum(t);
    if (v === null) {
      oops(k, unclear(t) ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.' : 'Enter an amount.');
      return null;
    }
    try {
      return parseUnits(v, d);
    } catch {
      oops(k, `At most ${d} digits after the dot.`);
      return null;
    }
  }
  const mineOf = (c) => big(c) - L.ours(net(chain()).part, c);
  /* what the seller receives of it */ const percent = (n) => `${n / 100}%`;
  const terms = () => ({
    gives: tok ? num('#sl-gives', tok.decimals, 'price') : 0n,
    asks: num('#sl-asks', 18, 'price'),
    most: tok ? num('#sl-most', tok.decimals, 'most') : 0n,
    need: tok ? num('#sl-need', tok.decimals, 'need') : 0n,
    amount: tok ? num('#sl-amount', tok.decimals, 'amount') : 0n,
  });
  const date = (id) => {
    const v = $(id).value;
    if (!v) return 0;
    const t = Math.floor(new Date(v).getTime() / 1000);
    return Number.isFinite(t) ? t : null;
  };
  const fake = () => ({ token: tok, coin: { symbol: net(chain()).symbol, usd: price ? price.coin : tok ? tok.coin : null } });
  const coinUsd = () => (price && price.coin) || (tok && tok.coin) || null;
  const cash = (n) => (tok && tok.usd > 0 && n > 0n ? `≈ ${usd(L.dec(n, tok.decimals) * tok.usd)}` : '');
  function draw() {
    for (const k of ['amount', 'price', 'most', 'need']) oops(k);
    const t = terms();
    const s = fake();
    $('#pv-asks').textContent = t.asks > 0n ? U.coins(t.asks, s) : `0.001 ${s.coin.symbol}`;
    $('#pv-gives').textContent = tok && t.gives > 0n ? U.tokens(t.gives, s) : `100,000${tok ? ` ${tok.symbol}` : ''}`;
    const says = $('#sl-says');
    says.hidden = true;
    const dl = $('#pv-dl');
    dl.replaceChildren();
    if (!tok) return;
    if (t.amount > 0n && tok.balance !== null && t.amount > big(tok.balance)) oops('amount', `You have ${U.tokens(tok.balance, s)}.`);
    if (t.amount > 0n) row(dl, 'For sale', U.tokens(t.amount, s));
    if (t.amount > 0n && t.gives > 0n && t.asks > 0n) {
      row(dl, 'You receive, once all is sold', U.coins(mineOf(L.cost(t, t.amount)), s));
      const k = net(chain()).part;
      if (k) row(dl, 'For Fort Wallet', dd('', raw('span', '', percent(k)), ' ', el('span', '', 'of what you sell')));
    }
    row(dl, 'Most for one wallet', t.most > 0n ? U.tokens(t.most, s) : dd('', el('span', '', 'No maximum')));
    if (t.gives > 0n && t.asks > 0n) {
      const x = { ...t, ...s };
      const cap = L.capOf(t, tok.decimals, tok.supply, coinUsd());
      const each = L.usdEach(t, tok.decimals, coinUsd());
      const p = el('p', 'small');
      if (each) {
        p.append(
          el('span', '', 'One token costs'),
          ' ',
          raw(
            'strong',
            '',
            each >= 0.01
              ? usd(each)
              : `$${Number(each.toPrecision(3)).toLocaleString('en-US', { maximumSignificantDigits: 3, maximumFractionDigits: 18 })}`
          ),
          '. '
        );
        if (cap > 0) p.append(el('span', '', 'All the tokens together would be worth'), ' ', raw('strong', '', usd(cap)), '.');
      }
      const [way, text] = U.against(x);
      const q = el('p', `small so-vs-${way}`, text);
      says.replaceChildren(p, q);
      says.hidden = false;
      if (how === 'coin' && cap > 0 && document.activeElement !== $('#sl-cap')) $('#sl-cap').value = String(Math.round(cap));
    }
    const most = $('#sl-most').value.trim();
    for (const c of $('#sl-mosts').children) {
      const m = c.dataset.most;
      c.setAttribute('aria-pressed', String(m === '0' ? !most : t.gives > 0n && t.most === t.gives * big(m.slice(1))));
    }
  }
  /** the price from a market cap: how many tokens for the coins that are written */
  function byCap() {
    oops('price');
    if (!tok) return;
    const v = readNum($('#sl-cap').value.trim() || '');
    const a = num('#sl-asks', 18, 'price');
    if (!v || !a) return;
    const g = L.fromCap(Number(v), { decimals: tok.decimals, supply: tok.supply, coinUsd: coinUsd(), asks: a });
    if (g === null) {
      oops(
        'price',
        coinUsd()
          ? 'This price is too far from what can be written. Choose another one.'
          : 'The price of the coin cannot be read right now. Write the number of tokens instead.'
      );
      return;
    }
    $('#sl-gives').value = plain(g, tok.decimals);
    draw();
  }
  FW.amounts('#sl-cap', {
    worth: () => {
      if (!tok || !(tok.usd > 0)) return '';
      const c = tok.usd * L.dec(tok.supply, tok.decimals);
      return c > 0 ? `now: ${usd(c)}` : '';
    },
  });
  FW.amounts('#sl-amount', {
    worth: () => {
      const v = tok ? readNum($('#sl-amount').value.trim()) : null;
      try {
        return v ? cash(parseUnits(v, tok.decimals)) : '';
      } catch {
        return '';
      }
    },
  });
  FW.amounts('#sl-most', {
    worth: () => {
      if (!tok) return '';
      const t = {
        gives: readNum($('#sl-gives').value.trim() || ''),
        asks: readNum($('#sl-asks').value.trim() || ''),
        most: readNum($('#sl-most').value.trim() || ''),
      };
      try {
        return t.gives && t.asks && t.most
          ? `= ${U.coins(L.cost({ gives: parseUnits(t.gives, tok.decimals), asks: parseUnits(t.asks, 18) }, parseUnits(t.most, tok.decimals)), fake())}`
          : '';
      } catch {
        return '';
      }
    },
  });
  $('#sl-how').addEventListener('click', (e) => {
    const x = e.target.closest('[data-how]');
    if (!x) return;
    how = x.dataset.how;
    for (const y of $('#sl-how').children) y.setAttribute('aria-selected', String(y === x));
    $('#sl-by-cap').hidden = how !== 'cap';
    if (how === 'cap') {
      if (!$('#sl-cap').value) $('#sl-cap').value = '6000';
      byCap();
      $('#sl-cap').focus();
    }
  });
  $('#sl-caps').addEventListener('click', (e) => {
    const x = e.target.closest('[data-cap]');
    if (!x || !tok) return;
    const c =
      x.dataset.cap === 'now' ? (tok.usd > 0 ? Math.round(tok.usd * L.dec(tok.supply, tok.decimals)) : null) : Number(x.dataset.cap);
    if (!c) {
      oops('price', 'No market price was found for this token.');
      return;
    }
    $('#sl-cap').value = String(c);
    byCap();
  });
  $('#sl-cap').addEventListener('input', byCap);
  $('#sl-asks').addEventListener('input', () => {
    if (how === 'cap') byCap();
    else draw();
  });
  for (const id of ['#sl-gives', '#sl-amount', '#sl-most', '#sl-need']) $(id).addEventListener('input', draw);
  $('#sl-mosts').addEventListener('click', (e) => {
    const x = e.target.closest('[data-most]');
    if (!x) return;
    const m = x.dataset.most;
    const g = tok ? num('#sl-gives', tok.decimals, 'price') : 0n;
    $('#sl-most').value = m === '0' || !g ? '' : plain(g * big(m.slice(1)), tok.decimals);
    draw();
  });
  $('#sl-parts').addEventListener('click', (e) => {
    const x = e.target.closest('[data-part]');
    if (!x || !tok) return;
    $('#sl-amount').value = plain((big(tok.balance || 0) * big(x.dataset.part)) / 100n, tok.decimals);
    draw();
  });
  async function token(again = false) {
    const a = $('#sl-token').value.trim();
    const key = `${chain()}|${low(a)}`;
    if (!again && key === asked) return;
    asked = key;
    const mineNow = (turn += 1);
    tok = null;
    bar = undefined;
    oops('token');
    $('#sl-what').hidden = true;
    $('#sl-parts').hidden = true;
    for (const id of ['#sl-unit', '#sl-unit2', '#sl-unit3']) FW.amountUnit($(id), '');
    if (!a) {
      draw();
      return;
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) {
      oops('token', 'This is not the address of a token. It starts with 0x and has 42 characters.');
      return;
    }
    $('#sl-what').hidden = false;
    $('#sl-what').replaceChildren(el('p', 'small muted', 'Reading the token…'));
    try {
      const t = await api('GET', `/api/sales/token?chain=${chain()}&address=${a}&wallet=${me.address}`);
      if (mineNow !== turn) return;
      tok = t;
      const w = $('#sl-what');
      const h = el('p');
      h.append(raw('strong', '', t.symbol));
      if (t.name) h.append(' ', raw('span', 'muted', t.name));
      h.append(
        ' ',
        t.ours
          ? el('span', 'stamp stamp-safe', 'Our token')
          : t.sure
            ? el('span', 'stamp stamp-safe', 'Verified')
            : el('span', 'stamp stamp-neutral', 'Not on any verified list')
      );
      const p = el('p', 'small muted');
      p.append(el('span', '', 'You have'), ' ', raw('span', '', U.tokens(t.balance || 0, fake())));
      w.replaceChildren(h, p);
      for (const id of ['#sl-unit', '#sl-unit2', '#sl-unit3']) FW.amountUnit($(id), t.symbol, t.chainId, t.address);
      $('#sl-parts').hidden = !(big(t.balance || 0) > 0n);
      if (how === 'cap') byCap();
      else draw();
      if (t.fake || t.ad) {
        bar = 'name';
        oops('token', BAR.name);
        return;
      }
      api('GET', `/api/sales/risks?chain=${t.chainId}&address=${t.address}`)
        .then((r) => {
          if (tok !== t) return;
          bar = r.refused;
          t.notes = r.notes;
          if (r.refused) oops('token', BAR[r.refused] || BAR.token);
        })
        .catch(() => {});
    } catch (e) {
      if (mineNow !== turn) return;
      asked = '';
      $('#sl-what').hidden = true;
      oops('token', e.message);
    }
  }
  const BAR = {
    name: 'This token uses the name of a famous one, or its name is an advertisement: it cannot be sold here.',
    trap: 'This token cannot be sold again by those who buy it: it cannot be sold here.',
    token: 'This contract does not answer like a token: it cannot be sold here.',
  };
  $('#sl-token').addEventListener('change', () => {
    token();
  });
  $('#sl-token').addEventListener('paste', () =>
    setTimeout(() => {
      token();
    }, 50)
  );
  $('#sl-net').addEventListener('change', () => {
    coinName();
    if ($('#sl-token').value.trim()) token();
    cost().catch((e) => oops('form', e.message));
  });
  const coinName = () => {
    $('#sl-asks-l').textContent = net(chain()).symbol;
    $('#sl-asks-l').translate = false;
    draw();
  };
  async function holdings() {
    const { tokens } = await api('GET', '/api/sales/tokens');
    const box = $('#sl-holdings');
    if (!tokens.length) return;
    box.hidden = false;
    const all = tokens.map((t) => {
      const x = btn('', 'btn-ghost lk-tok', () => {
        $('#sl-net').value = String(t.chainId);
        $('#sl-token').value = t.address;
        for (const y of box.querySelectorAll('.lk-tok')) y.setAttribute('aria-pressed', String(y === x));
        coinName();
        token();
        cost().catch(() => {});
      });
      x.setAttribute('aria-pressed', 'false');
      x.append(raw('strong', '', t.symbol), raw('small', 'muted', `${L.short(t.balance, t.decimals)} · ${net(t.chainId).name}`));
      return x;
    });
    box.replaceChildren(el('p', 'small muted', 'In this wallet. If yours is not here, paste its address below:'), ...all.slice(0, 12));
    if (all.length > 12)
      box.append(
        btn(`Show more (${all.length - 12} left)`, 'btn-neutral', (x) => {
          x.replaceWith(...all.slice(12));
        })
      );
  }
  async function cost() {
    const id = chain();
    const t = await api('GET', `/api/sales/terms?chain=${id}`);
    if (chain() !== id) return;
    price = t;
    const p = $('#sl-cost');
    p.hidden = !t.usd;
    p.replaceChildren();
    FW.payElse(p, { what: t.counter || (t.ticket ? 'sale' : null), title: 'Pay for one sale', ticket: t.ticket, fort: t.name, done: cost });
    if (t.ticket) p.hidden = true;
    if (t.free)
      p.append(
        el('span', 'stamp stamp-safe', 'Free'),
        ' ',
        el('span', '', t.need ? `You hold at least ${t.need.toLocaleString('en-US')} ${t.name}: this sale is free.` : 'This sale is free.')
      );
    else if (t.ways[0]) {
      p.append(
        el('span', '', 'Opening it costs'),
        ' ',
        raw('strong', '', usd(t.usd)),
        ' ',
        raw('span', 'muted', `(${L.short(t.ways[0].raw, 18)} ${t.ways[0].symbol})`),
        '. '
      );
      if (t.need) p.append(el('span', 'muted', `Free for whoever holds ${t.need.toLocaleString('en-US')} ${t.name}, at that very moment.`));
    } else p.append(el('span', '', 'The price cannot be read right now. Try again in a moment.'));
    draw();
  }

  // ---------------------------------------------------------------- read, then sign
  $('#sl-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    for (const k of ['form', 'date', 'payee']) oops(k);
    const bad = (k, t, at) => {
      if (['date', 'need', 'payee'].includes(k)) document.querySelector('#sl-form .ln-more').open = true;
      oops(k, t);
      if (at) $(at).focus();
      go($(`#sl-e-${k}`).previousElementSibling || $('#sl-box'));
    };
    if (!tok) {
      bad(
        'token',
        $('#sl-e-token').textContent ||
          ($('#sl-token').value.trim() ? 'One second: the token is being read.' : 'Write the address of the token.'),
        '#sl-token'
      );
      return;
    }
    if (bar) {
      bad('token', BAR[bar] || BAR.token, '#sl-token');
      return;
    }
    draw();
    const t = terms();
    if (Object.values(t).some((x) => x === null)) return;
    if ($('#sl-e-amount').textContent) {
      bad('amount', $('#sl-e-amount').textContent, '#sl-amount');
      return;
    }
    if (!(t.amount > 0n)) {
      bad('amount', 'Write how many tokens you put for sale.', '#sl-amount');
      return;
    }
    if (!(t.gives > 0n) || !(t.asks > 0n)) {
      bad('price', 'Write the price: how many tokens, for how much.', '#sl-gives');
      return;
    }
    const from = date('#sl-from');
    const until = date('#sl-until');
    if (from === null || until === null) {
      bad('date', 'Choose dates in the future, the end after the start.');
      return;
    }
    const to = $('#sl-payee').value.trim();
    if (to && (!/^0x[0-9a-fA-F]{40}$/.test(to) || same(to, tok.address) || same(to, net(chain()).contract))) {
      bad('payee', 'This is not an address that can receive the coins.', '#sl-payee');
      return;
    }
    let payee = me.address;
    if (to) {
      try {
        payee = ethers.getAddress(/[A-F]/.test(to.slice(2)) && /[a-f]/.test(to.slice(2)) ? to : low(to));
      } catch {
        bad('payee', 'One letter of this address is wrong. Copy it again.', '#sl-payee');
        return;
      }
    }
    const p = { ...t, token: tok.address, payee, from: from && from > now() + 60 ? from : 0, until };
    const wrong = L.vet(p, now());
    if (wrong) {
      bad(/start|end/.test(wrong) ? 'date' : 'form', wrong);
      return;
    }
    const x = $('#sl-check');
    busy = true;
    x.disabled = true;
    x.textContent = 'Checking…';
    try {
      await cost();
      if (!price.free && !price.ways[0]) throw new Error('The price cannot be read right now. Try again in a moment.');
      if (bar === undefined) {
        const r = await api('GET', `/api/sales/risks?chain=${tok.chainId}&address=${tok.address}`);
        bar = r.refused;
        tok.notes = r.notes;
        if (bar) {
          bad('token', BAR[bar] || BAR.token, '#sl-token');
          return;
        }
      }
      await sure(chain());
      const pr = FW.provider(chain());
      const has = await pr.getBalance(me.address);
      const f = await pr.getFeeData();
      const pay = price.free ? 0n : big(price.ways[0].raw);
      const gas = 620_000n * (f.maxFeePerGas || f.gasPrice || 0n);
      plan = { p, tok, net: net(chain()), pay, payTo: price.to, poor: has < pay + gas, gas };
      review();
      show('review');
      go($('#sl-box'));
    } catch (y) {
      oops('form', words(y));
    } finally {
      busy = false;
      x.disabled = false;
      x.textContent = 'Check before opening';
    }
  });
  function review() {
    const { p, pay, gas } = plan;
    const s = { ...p, ...fake() };
    const dl = $('#sl-summary');
    dl.replaceChildren();
    row(dl, 'You put for sale', U.tokens(p.amount, s));
    row(dl, 'The token', p.token, 'mono small-addr');
    row(dl, 'Network', plan.net.name);
    row(dl, 'Price', `${U.tokens(p.gives, s)} = ${U.coins(p.asks, s)}`);
    row(dl, 'You receive, once all is sold', U.coins(mineOf(L.cost(p, p.amount)), s));
    if (plan.net.part)
      row(
        dl,
        'For Fort Wallet',
        dd(
          '',
          raw('span', '', percent(plan.net.part)),
          ' ',
          el('span', '', 'of each payment, taken by the contract. The buyer pays nothing more.')
        )
      );
    row(
      dl,
      'Most for one wallet',
      p.most > 0n
        ? dd('', raw('span', '', `${U.tokens(p.most, s)} (${U.coins(L.cost(p, p.most), s)})`))
        : dd('', el('span', '', 'No maximum'))
    );
    if (p.need > 0n) row(dl, 'Only for wallets that hold', U.tokens(p.need, s));
    if (p.from) row(dl, 'Starts', U.when(p.from));
    if (p.until) row(dl, 'Ends', U.when(p.until));
    row(dl, 'The coins go to', same(p.payee, me.address) ? dd('', el('span', '', 'This wallet')) : raw('dd', 'mono small-addr', p.payee));
    if (price.usd)
      row(dl, 'To open it', pay === 0n ? dd('', el('span', 'stamp stamp-safe', 'Free')) : `${U.coins(pay, s)} (${usd(price.usd)})`);
    row(dl, 'Network fee', dd('', el('span', '', 'less than'), ' ', raw('span', '', U.coins(gas, s))));
    const c = [];
    if (plan.poor)
      c.push(check('block', 'There is not enough money in this wallet', `It needs ${U.coins(pay + gas, s)}, network fee included.`));
    const v = L.versus(p, plan.tok, coinUsd());
    if (v && v.way === 'under' && v.n >= 5)
      c.push(
        check(
          'warn',
          `You sell ${v.n}% under the price of the market`,
          'Programs can buy everything in a few seconds, with many wallets, and sell it at once on the market. That can also pull the price of your token down.'
        )
      );
    else if (v && v.way === 'over')
      c.push(check('info', `You sell ${v.n}% over the price of the market`, 'People can find it cheaper elsewhere at this moment.'));
    else if (!v) c.push(check('info', 'No market price was found for this token', 'We cannot tell you if your price is low or high.'));
    if (p.most === 0n) c.push(check('warn', 'One wallet can buy everything', 'You chose no maximum.'));
    else
      c.push(
        check(
          'info',
          'The maximum is for one wallet, not for one person',
          'The same person can use several wallets: nobody can prevent it.'
        )
      );
    c.push(
      check(
        'info',
        'The price is written for ever',
        'It is kept in the coin of the network: in dollars, it moves with this coin. To change it, close this sale and open another one.'
      ),
      check('ok', 'You can close it whenever you want', 'What is not sold comes back to your wallet.')
    );
    if (p.amount === big(plan.tok.balance || 0)) c.push(check('info', 'You put all the tokens of this wallet for sale'));
    if (!same(p.payee, me.address))
      c.push(check('warn', 'The coins go to another address', 'Check it letter by letter: what is paid there cannot be taken back by us.'));
    $('#sl-checks').replaceChildren(...c);
    $('#sl-go').disabled = plan.poor;
    $('#sl-accept').checked = false;
    $('#sl-sign-error').textContent = '';
    FW.unlock.hint($('#password'));
  }
  $('#sl-edit').addEventListener('click', () => {
    show('form');
    go($('#sl-box'));
  });
  $('#sl-sign').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !plan) return;
    const err = $('#sl-sign-error');
    err.textContent = '';
    if (!$('#sl-accept').checked) {
      err.textContent = 'Read and tick the box first.';
      return;
    }
    const pass = $('#password');
    if (asks(pass, null, err)) return;
    const { p, pay, payTo } = plan;
    const id = plan.net.chainId;
    const at = plan.net.contract;
    const line = $('#sl-now');
    busy = true;
    $('#sl-go').disabled = true;
    let hash = null;
    let on = null;
    try {
      const late = L.vet(p, now());
      if (late) throw new Error(late);
      /* a review that waited */ const key = await keyOf(me.address, pass);
      pass.value = '';
      show('work');
      line.textContent = 'Signing on this device…';
      await sure(id);
      const pr = FW.provider(id);
      const [had] = TOKEN.decodeFunctionResult(
        'allowance',
        await pr.call({ to: p.token, data: TOKEN.encodeFunctionData('allowance', [me.address, at]) })
      );
      const approve = (n, say) => ({ to: p.token, data: TOKEN.encodeFunctionData('approve', [at, n]), say });
      const steps =
        big(had) >= p.amount
          ? []
          : [
              ...(big(had) > 0n ? [approve(0n, 'An older permission is cleared…')] : []),
              approve(p.amount, 'Permission for exactly these tokens…'),
            ];
      const data = SHOP.encodeFunctionData('open', [
        [p.token, p.from, p.until, p.payee, p.gives, p.asks, p.most, p.need],
        p.amount,
        pay > 0n ? payTo : L.ZERO,
      ]);
      const out = await send(
        id,
        me.address,
        key,
        [
          ...steps,
          {
            to: at,
            data,
            value: pay,
            say: 'The sale is being opened…',
            before: async (h) => {
              hash = h;
              await api('POST', '/api/sales/sent', { chainId: id, hash: h });
            },
          },
        ],
        (say) => {
          line.textContent = say;
        }
      );
      for (const l of out[out.length - 1].logs)
        if (same(l.address, at)) {
          try {
            const y = SHOP.parseLog(l);
            if (y && y.name === 'Opened') on = y.args.sale;
          } catch {
            /* another event */
          }
        }
      await finish(id, hash, on, line);
    } catch (x) {
      if (hash && x.message === LATE) {
        await finish(id, hash, on, line).catch(() => {});
        return;
      }
      show('review');
      err.textContent = words(x);
      $('#sl-go').disabled = false;
    } finally {
      busy = false;
    }
  });
  async function finish(id, hash, address, line) {
    line.textContent = 'Its page is being made…';
    let a = { state: 'sent' };
    for (let k = 0; k < 40 && a.state === 'sent'; k += 1) {
      a = await api('GET', `/api/sales/sent?chain=${id}&hash=${hash}`).catch(() => a);
      if (a.state === 'sent') await nap(1200);
    }
    const say = $('#sl-done-say');
    const to = $('#sl-done-to');
    const d = $('#sl-done-do');
    to.replaceChildren();
    d.replaceChildren();
    say.textContent =
      a.state === 'on'
        ? 'Give this address, or better its page: it says the network, the price and what never to do.'
        : a.state === 'unpaid'
          ? 'It is open, but the price of the page did not reach us: it has no page here. Write to us with the number of the transaction.'
          : a.state === 'refused'
            ? 'It is open on the network, but this token cannot have a page here.'
            : 'It is on its way, and the network is slow to tell us the rest. Its page will be in the list above in a few minutes.';
    if (address) {
      const q = el('div', 'qr so-qr');
      q.append(window.FWPay.qr(`ethereum:${address}@${id}`));
      const i = el('div', 'so-to-in');
      i.append(raw('p', 'mono so-addr', address));
      to.append(q, i);
      d.append(copy(address, 'Copy the address', 'btn-safe'));
    }
    if (a.state === 'on') {
      const l = el('a', 'btn btn-neutral btn-sm', 'Open its page');
      l.href = `/sale/${a.n}`;
      d.append(l);
      const s = await api('GET', `/api/sales/of/${a.n}`).catch(() => null);
      if (s) d.append(btn('Post it on X', 'btn-ghost', () => post(s)));
    }
    d.append(btn('Open another one', 'btn-ghost', () => location.assign('/app/sale')));
    show('done');
    go($('#sl-box'));
    plan = null;
    refresh().catch(() => {});
  }

  // ---------------------------------------------------------------- at the start
  (async () => {
    const q = new URLSearchParams(location.search);
    const wanted = Number(q.get('n')) || null;
    const [c, w] = await Promise.all([api('GET', '/api/sales'), api('GET', '/api/wallets')]);
    conf = c;
    skew = c.now - Math.floor(Date.now() / 1000);
    for (const x of w.wallets) if (x.address) refs.set(low(x.address), x.id);
    const cur = w.wallets.find((x) => x.id === w.now) || w.wallets[0];
    $('#sl-wait0').hidden = true;
    const say = (t) => {
      $('#sl-closed').hidden = false;
      $('#sl-closed').textContent = t;
    };
    if (!c.on || !c.networks.length) {
      say('Fort Sale is not open yet.');
      $('#sl-root').dataset.ready = '1';
      return;
    }
    if (!cur.address) {
      say('To buy or sell here, choose a wallet with an Ethereum-type address at the top of the page.');
      $('#sl-root').dataset.ready = '1';
      return;
    }
    me = { address: ethers.getAddress(low(cur.address)) };
    $('#sl-net').replaceChildren(
      ...c.networks.map((n) => {
        const o = raw('option', '', n.name);
        o.value = String(n.chainId);
        return o;
      })
    );
    FW.decorateSelect($('#sl-net'));
    $('#sl-netbox').hidden = c.networks.length < 2;
    if (net(q.get('chain'))) $('#sl-net').value = q.get('chain');
    await refresh();
    if (wanted) {
      try {
        await bLoad(wanted);
      } catch (e) {
        say(e.message);
      }
    }
    $('#sl-new').hidden = !c.canOpen || !!(wanted && b && !b.mine);
    if (!c.canOpen) say('No new sale can be opened from here for now. The existing ones do not depend on us.');
    if (!$('#sl-new').hidden) {
      coinName();
      if (/^0x[0-9a-fA-F]{40}$/.test(q.get('token') || '')) $('#sl-token').value = q.get('token');
      await Promise.all([cost().catch((e) => oops('form', e.message)), $('#sl-token').value ? token() : null, holdings().catch(() => {})]);
    }
    $('#sl-root').dataset.ready = '1';
  })().catch((e) => {
    $('#sl-wait0').hidden = false;
    $('#sl-wait0').textContent = e.message;
  });
})();
