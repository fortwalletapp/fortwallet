'use strict';
// Envelopes (lib/xpay/drops.js): write the tweet, fill the envelope with one signature per part, take a part, take back what nobody took.
// The page signs only what it has read itself: a deposit in our contract, of the amount shown, for a seat that no X account has.
window.FWDrops = function (x) {
  const FW = window.FW;
  const { $, api, fmtUnits } = FW;
  const { ethers } = window;
  const { net, el, link, ok, oops, signBox } = x;
  const Z = ethers.ZeroAddress;
  const HOUR = 3600_000;
  const DAY = 24 * HOUR;
  const OUR = $('#x-root').dataset.handle;
  const D = new ethers.Interface([
    'function deposit(uint64 xId,address token,uint256 amount,uint64 post) payable returns (uint256)',
    'function takeBack(uint256 id)',
    'function claim(uint256[] ids,uint64 xId,address to,uint256 deadline,bytes signature)',
  ]);
  let key = '';
  let picked = new Map();
  const plain = (raw, dec) => fmtUnits(raw, dec, dec).replace(/,/g, '');

  // ---- the tweet ----
  function write() {
    const s = $('#d-coin');
    if (!s.options.length) {
      const l = x
        .st()
        .units.filter((u) => u.on.some((i) => ![1, 501].includes(i) && !(net(i).key === 'bitcoin') && x.contract(i)))
        .map((u) => u.symbol);
      s.replaceChildren(
        ...l.map((n) => {
          const o = el('option', '', n);
          o.value = n;
          return o;
        })
      );
      if (l.includes('USDC')) s.value = 'USDC';
      for (const i of ['#d-amount', '#d-coin', '#d-people', '#d-lucky']) $(i).addEventListener('input', text);
      s.addEventListener('change', text);
    }
    text();
  }
  function text() {
    const n = Math.round(Number($('#d-people').value));
    const a = $('#d-amount').value.trim().replace(',', '.');
    const good = /^\d+(\.\d+)?$/.test(a) && Number(a) > 0 && n >= 2 && n <= 20 && $('#d-coin').value;
    const t = good ? `@${OUR} drop ${a} ${$('#d-coin').value} for ${n} people${$('#d-lucky').checked ? ', random parts' : ''}` : '';
    $('#d-text').hidden = !good;
    $('#d-text').textContent = t;
    const b = $('#d-open');
    b.classList.toggle('off', !good);
    b.setAttribute('aria-disabled', String(!good));
    b.href = good ? `https://x.com/intent/post?text=${encodeURIComponent(t)}` : '#drops';
  }

  // ---- the list ----
  const head = (d, say) => {
    const h = el('div', 'x-head');
    const t = el('div');
    const b = el('p', 'x-big', d.amount);
    b.translate = false;
    t.append(b, el('p', 'x-to', say));
    h.append(t);
    return h;
  };
  const tweet = (d) => {
    const p = el('p', 'small muted');
    p.append(link(d.post, 'Tweet'), document.createTextNode(` · ${x.when(d.at)}${d.network ? ` · ${d.network}` : ''}`));
    return p;
  };
  async function mine(c, d) {
    c.append(head(d, d.lucky ? `for ${d.people} people, in parts of different sizes` : `for ${d.people} people`), tweet(d));
    const no = el('button', 'btn btn-ghost', 'Refuse');
    no.type = 'button';
    no.addEventListener('click', async () => {
      no.disabled = true;
      try {
        await api('POST', `/api/x/drops/${d.ref}/no`, {});
        key = '';
        await x.reload();
      } catch (e) {
        oops(e.message);
        no.disabled = false;
      }
    });
    if (d.state === 'ask') {
      const { ways } = await api('GET', `/api/x/drops/${d.ref}/ways`);
      const w = ways.find((v) => `${v.chainId}|${v.token}` === picked.get(d.ref)) || ways[0];
      if (!w) {
        c.append(el('p', 'form-error', 'This envelope cannot leave from here right now. Try again in a moment.'), no);
        return;
      }
      if (ways.length > 1) {
        const l = el('label', 'field');
        const s = el('select');
        s.append(
          ...ways.map((v) => {
            const o = el(
              'option',
              '',
              `${net(v.chainId).name} · ${v.symbol}${v.problem ? (v.problem === 'balance' ? ' (not enough)' : ' (not possible)') : ''}`
            );
            o.value = `${v.chainId}|${v.token}`;
            o.selected = v === w;
            return o;
          })
        );
        s.addEventListener('change', () => {
          picked.set(d.ref, s.value);
          key = '';
          draw(true).catch((e) => oops(e.message));
        });
        l.append(el('span', '', 'Pay from'), s);
        c.append(l);
        FW.decorateSelect(s, (v) => FW.netUrl(net(Number(v.split('|')[0]))));
      } else {
        const n = el('p', 'x-where');
        n.append(FW.netLabel(net(w.chainId)));
        c.append(n);
      }
      const PROBLEM = {
        balance: () => `Not enough ${w.symbol} on ${net(w.chainId).name}: you have ${fmtUnits(w.have, w.decimals, 6)}.`,
        most: () => `At most ${fmtUnits(w.most, w.decimals, 6)} ${w.symbol} for each person.`,
        least: () => `At least ${fmtUnits(w.least, w.decimals, 6)} ${w.symbol} for each person.`,
        paused: () => `Payments to people without a wallet are paused on ${net(w.chainId).name}.`,
      };
      if (w.problem) {
        c.append(el('p', 'form-error', PROBLEM[w.problem]()), no);
        return;
      }
      c.append(
        el(
          'p',
          'small',
          d.lucky
            ? `The contract gets ${d.people} parts, ${plain(w.total, w.decimals)} ${w.symbol} in all. The sizes are drawn when you sign.`
            : `The contract gets ${d.people} parts of ${plain(w.each, w.decimals)} ${w.symbol}, ${plain(w.total, w.decimals)} ${w.symbol} in all.`
        ),
        el(
          'p',
          'small muted',
          'One transaction for each part: this takes a minute or two, and each one costs a small network fee. Keep this page open.'
        )
      );
      c.append(
        signBox('Fill the envelope', (wal, say) => fill(wal, say, d, { chainId: w.chainId, token: w.token, total: w.total }), {
          extra: [no],
          id: `dpw-${d.ref}`,
        })
      );
      return;
    }
    if (d.state === 'fund') {
      const missing = d.seats - d.funded - d.flying;
      c.append(
        el(
          'p',
          'note-box small',
          d.flying
            ? `${d.funded} parts of ${d.seats} are in the contract. The others are on their way.`
            : `${d.funded} parts of ${d.seats} are in the contract.`
        )
      );
      if (!missing) return;
      const open = el('button', 'btn btn-ghost', 'Open it as it is');
      open.type = 'button';
      open.addEventListener('click', async () => {
        open.disabled = true;
        try {
          await api('POST', `/api/x/drops/${d.ref}/open`, {});
          key = '';
          await x.reload();
        } catch (e) {
          oops(e.message);
          open.disabled = false;
        }
      });
      c.append(
        signBox('Send the missing parts', (wal, say) => fill(wal, say, d, null), {
          extra: d.funded >= 2 && !d.flying ? [open] : [],
          id: `dpw-${d.ref}`,
        })
      );
      return;
    }
    c.append(
      el(
        'p',
        '',
        d.state === 'over'
          ? `This envelope is closed: ${d.taken} of ${d.seats} parts were taken.`
          : `${d.taken} of ${d.seats} parts taken. ${d.hands} people answered your tweet.`
      )
    );
    if (d.who.length) {
      const p = el('p', 'small muted', d.who.map((w) => `@${w.handle} ${w.amount}`).join(' · '));
      p.translate = false;
      c.append(p);
    }
    const now = Date.now();
    const can = d.back.filter((b) => now < b.since + HOUR || now >= b.since + 30 * DAY);
    if (!d.back.length) return;
    if (!can.length) {
      c.append(
        el('p', 'small muted', `You can take back what is left from ${x.when(Math.min(...d.back.map((b) => b.since)) + 30 * DAY)}.`)
      );
      return;
    }
    const b = el('button', 'btn btn-neutral btn-sm', 'Take back what is left');
    b.type = 'button';
    c.append(b);
    b.addEventListener('click', () => {
      b.replaceWith(
        signBox('Take back what is left', async (w, say) => {
          let i = 0;
          for (const s of can) {
            i += 1;
            say(`Part ${i} of ${can.length}…`);
            try {
              await (await x.sendEvm(w, d.chainId, { to: x.contract(d.chainId), data: D.encodeFunctionData('takeBack', [s.id]) })).wait();
            } finally {
              await api('POST', '/api/x/refresh', { chainId: d.chainId, id: s.id }).catch(() => {});
            }
          }
          ok('What was left is back in your wallet.');
          key = '';
          x.free();
          await x.reload();
        })
      );
    });
  }
  /** the parts still missing, one signature each. What the server proposes is read again here before anything is signed */
  async function fill(w, say, d, pay) {
    say('One moment…');
    const r = await api('POST', `/api/x/drops/${d.ref}/fund`, pay ? { chainId: pay.chainId, token: pay.token } : {});
    const to = x.contract(r.chainId);
    let sum = 0n;
    const me = x.me().address;
    const wrong = () => new Error('This is not the envelope you confirmed. Nothing was signed. Reload the page.');
    if (
      !to ||
      to.toLowerCase() !== String(r.contract).toLowerCase() ||
      (pay && (r.chainId !== pay.chainId || r.token.toLowerCase() !== pay.token.toLowerCase()))
    )
      throw wrong();
    for (const p of r.parts) {
      const [seat, token, amount] = D.decodeFunctionData('deposit', p.data);
      if (
        seat < 1n << 62n ||
        token.toLowerCase() !== r.token.toLowerCase() ||
        amount !== BigInt(p.raw) ||
        BigInt(p.value) !== (r.token === Z ? amount : 0n)
      )
        throw wrong();
      sum += amount;
    }
    if ((pay && sum > BigInt(pay.total)) || r.parts.length > 20) throw wrong();
    if (!r.parts.length) {
      key = '';
      x.free();
      return x.reload();
    }
    if (r.token !== Z) await x.allow(w, r.chainId, r.token, to, sum, () => say('Permission for this exact amount…'));
    const p = FW.provider(r.chainId);
    let nonce = await p.getTransactionCount(me, 'latest');
    const sent = [];
    let i = 0;
    try {
      for (const part of r.parts) {
        i += 1;
        say(`Part ${i} of ${r.parts.length}…`);
        sent.push(
          await x.sendEvm(w, r.chainId, { to, data: part.data, value: BigInt(part.value), nonce }, { ref: `drop-${d.ref}-${part.n}` })
        );
        nonce += 1;
      }
    } finally {
      if (sent.length) {
        say('Waiting for the network…');
        await Promise.allSettled(sent.map((t) => t.wait()));
      }
      key = '';
      x.free();
      setTimeout(() => x.reload().catch(() => {}), 1500);
    }
    ok('Your envelope is filled. It opens in a moment, and we say so under your tweet.');
    await x.reload();
    return undefined;
  }
  function theirs(c, d) {
    c.append(
      head(
        d,
        d.part ? `from @${d.from}` : d.each ? `from @${d.from}: ${d.each} for each person` : `from @${d.from}, in parts of different sizes`
      ),
      tweet(d)
    );
    if (d.part && d.part.state === 3) {
      c.append(el('p', 'form-ok', `You took ${d.part.amount}. It is in your wallet.`));
      return;
    }
    if (d.part && d.part.state === 2) {
      c.append(el('p', 'form-ok', `You took ${d.part.amount}. The contract sends it in 24 hours.`));
      return;
    }
    if (d.part && d.part.state === 4) {
      c.append(el('p', 'muted', 'Its author took this part back.'));
      return;
    }
    if (!d.part) c.append(el('p', 'small muted', `${d.left} of ${d.seats} parts left.`));
    const b = el('button', 'btn btn-safe', 'Take my part');
    b.type = 'button';
    b.disabled = !x.st().running || !!(d.part && d.part.busy);
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    c.append(err, b, el('p', 'small muted x-after', 'It goes to your wallet. You need no coin for the network fee: we pay it.'));
    b.addEventListener('click', async () => {
      b.disabled = true;
      b.textContent = 'One moment…';
      err.textContent = '';
      try {
        const r = await api('POST', `/api/x/drops/${d.ref}/take`, {});
        if (r.self) {
          const good = (() => {
            try {
              const q = D.decodeFunctionData('claim', r.self.data);
              return (
                r.self.to.toLowerCase() === String(x.contract(r.self.chainId)).toLowerCase() &&
                q[2].toLowerCase() === x.me().address.toLowerCase()
              );
            } catch {
              return false;
            }
          })();
          if (!good) throw new Error('The network refused this claim. Your money stays safe in the contract. Try again in a moment.');
          b.replaceWith(
            el('p', 'note-box small', 'We cannot pay the network fee for you this time. Your wallet can do it: it costs a few cents.'),
            signBox('Claim and pay the fee', async (w) => {
              await (await x.sendEvm(w, r.self.chainId, { to: r.self.to, data: r.self.data })).wait();
              ok(`You took ${r.amount}. It is in your wallet.`);
              key = '';
              x.free();
              await x.reload();
            })
          );
          return;
        }
        ok(r.later ? `You took ${r.amount}. The contract sends it in 24 hours.` : `You took ${r.amount}. It is in your wallet.`);
        key = '';
        await x.reload();
      } catch (e) {
        err.textContent = e.message;
        b.disabled = false;
        b.textContent = 'Take my part';
      }
    });
  }
  async function draw(force) {
    if (!x.st().link) {
      $('#drops').hidden = true;
      return;
    }
    write();
    const r = await api('GET', '/api/x/drops');
    const k = JSON.stringify([r, x.st().running, Math.floor(Date.now() / HOUR)]);
    if (!force && k === key) return;
    const typing =
      document.activeElement &&
      $('#d-list').contains(document.activeElement) &&
      document.activeElement.type === 'password' &&
      document.activeElement.value;
    if (typing && !force) return;
    key = k;
    const l = [...r.others.map((d) => [theirs, d]), ...r.mine.map((d) => [mine, d])];
    $('#drops').hidden = !l.length;
    const cards = [];
    for (const [f, d] of l) {
      const c = el('article', 'card x-pay');
      c.dataset.ref = d.ref;
      try {
        await f(c, d);
      } catch (e) {
        c.append(el('p', 'form-error', e.message));
      }
      cards.push(c);
    }
    $('#d-list').replaceChildren(...cards);
  }
  return { draw };
};
