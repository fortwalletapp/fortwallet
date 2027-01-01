'use strict';
// Fort Perps, the money that comes in and the money that goes out (views/perps.js, perps.js). A deposit is paid with any crypto of the wallet: the route is prepared by lib/perps, checked and signed on
// this device, and arrives in dollars on one's own Hyperliquid account. A withdrawal is signed here and goes to one's own address on Arbitrum. Both are always possible, in every country.
(function () {
  const U = window.FWPerpUI;
  const P = window.FWPerp;
  const FW = window.FW;
  const K = window.FWPerpDesk;
  if (!K || !U.$('#px-dep')) return;
  const { $, el, raw, btn, word, usd, pct, read, open, work } = U;
  const { api } = FW;
  const { st, me, passed, refresh, key, send, nonce, row, ask, gate, wait, low } = K;
  for (const id of ['#pd-pw', '#pw-pw']) FW.unlock.hint($(id));

  // ---- what waits beside: from the spot side to the trading side of the same account ----
  $('#px-beside-go').addEventListener('click', () => {
    const n = Math.floor(st.acct.beside * 100) / 100;
    ask({
      title: 'Move it to trading',
      say: `${usd(n)} go from the spot side to the trading side of your own Hyperliquid account.`,
      go: 'Move it',
      cls: 'btn-safe',
      run: async (w) => {
        await send(w, P.Mine.toPerp(String(n), nonce(), me().main));
        await refresh();
        return 'Done.';
      },
    });
  });

  // ---- money in ----
  const D = { list: [], at: null, q: null, turn: 0, t: null };
  const NAT = '0x0000000000000000000000000000000000000000';
  const SOL = 501;
  const ERC = '0x095ea7b3';
  const pad = (h) => String(h).replace(/^0x/, '').toLowerCase().padStart(64, '0');
  let nets = null;
  const ask501 = async (method, params) => {
    const r = await (
      await FW.net('/api/rpc/solana', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
    ).json();
    if (r.error) throw new Error(r.error.message || 'The network did not answer.');
    return r.result;
  };
  $('#px-in').addEventListener('click', () => {
    if (!passed()) {
      gate();
      return;
    }
    deposit();
  });
  $('#px-in2').addEventListener('click', () => deposit());
  async function deposit() {
    $('#pd-a').hidden = false;
    $('#pd-b').hidden = true;
    $('#pd-err').textContent = '';
    $('#pd-q').hidden = true;
    $('#pd-go').disabled = true;
    $('#pd-n').value = '';
    D.q = null;
    open('px-dep');
    if (!me().deposit) {
      $('#pd-list').replaceChildren(el('p', 'muted', 'Deposits are not open on this server.'));
      return;
    }
    try {
      const ch = nets || (await FW.getChains());
      nets = ch;
      const all = [...ch.chains, ...(ch.solana ? [ch.solana] : [])];
      const read2 = (pf) =>
        pf.chains
          .flatMap((r) => r.assets.map((a) => ({ ...a, c: all.find((c) => c.id === r.chainId) })))
          .filter(
            (a) =>
              a.c &&
              (!a.c.testnet || a.c.id === 31337) /* the network of the tests */ &&
              a.usd > 0 &&
              (Number(a.balance) / 10 ** a.decimals) * a.usd >= P.IN_LEAST
          )
          .map((a) => ({ ...a, worth: (Number(a.balance) / 10 ** a.decimals) * a.usd }))
          .sort((a, b) => b.worth - a.worth)
          .slice(0, 30);
      D.list = read2(await api('GET', '/api/portfolio?quick=1'));
      if (!D.list.length) D.list = read2(await api('GET', '/api/portfolio?fresh=1'));
      /* something may have arrived a moment ago */ const box = $('#pd-list');
      if (!D.list.length) {
        box.replaceChildren(el('p', 'muted', `Nothing in this wallet is worth $${P.IN_LEAST} or more. Receive some crypto first.`));
        return;
      }
      box.replaceChildren(
        ...D.list.map((a) => {
          const b = btn('', '', () => {
            D.at = a;
            for (const x of box.children) x.setAttribute('aria-checked', String(x === b));
            FW.amountUnit($('#pd-u'), a.symbol, a.c.id, a.token || 'native');
            $('#pd-n').value = '';
            quote();
          });
          b.setAttribute('role', 'radio');
          b.setAttribute('aria-checked', 'false');
          const n = el('span');
          n.append(raw('strong', '', a.symbol), raw('small', '', a.c.name));
          b.append(FW.tokenMark({ chain: a.c, address: a.token, symbol: a.symbol }), n, raw('span', 'n', usd(a.worth)));
          return b;
        })
      );
      box.firstElementChild.click();
    } catch (e) {
      $('#pd-list').replaceChildren(el('p', 'form-error', e.message));
    }
  }
  const E = window.ethers;
  const units = () => {
    try {
      return E.parseUnits(String($('#pd-n').value).trim().replace(',', '.') || '0', D.at.decimals);
    } catch {
      return 0n;
    }
  };
  /** all of it, less what the network asks for when it is its own coin */ const most = () => {
    const v = BigInt(D.at.balance);
    return D.at.token ? v : v - (D.at.c.id === SOL ? 5_000_000n : v / 40n);
  };
  const write = (v) => E.formatUnits(v < 0n ? 0n : v, D.at.decimals);
  FW.amounts('#pd-n', {
    part: (n) => (D.at ? write((most() * BigInt(n)) / 100n) : null),
    worth: (t) => {
      const n = Number(String(t).replace(',', '.'));
      return D.at && n > 0 ? `≈ ${usd(n * D.at.usd)}` : '';
    },
  });
  $('#pd-max').addEventListener('click', () => {
    if (!D.at) return;
    const i = $('#pd-n');
    i.value = write(most());
    i.dispatchEvent(new Event('input', { bubbles: true }));
  });
  $('#pd-n').addEventListener('input', () => quote());
  function quote() {
    clearTimeout(D.t);
    D.q = null;
    $('#pd-go').disabled = true;
    $('#pd-q').hidden = true;
    $('#pd-err').textContent = '';
    const v = units();
    if (!D.at || v <= 0n) return;
    if (v > BigInt(D.at.balance)) {
      $('#pd-err').textContent = 'This wallet does not hold enough of it.';
      return;
    }
    if ((Number(v) / 10 ** D.at.decimals) * D.at.usd < P.IN_LEAST) {
      $('#pd-err').textContent = `Hyperliquid needs at least $${P.IN_LEAST}: under this, the money would be lost. Choose a larger amount.`;
      return;
    }
    D.t = setTimeout(
      () =>
        fetchQuote().catch((e) => {
          $('#pd-err').textContent = e.message;
        }),
      450
    );
  }
  async function fetchQuote() {
    const my = (D.turn += 1);
    const a = D.at;
    const v = units();
    const box = $('#pd-q');
    box.hidden = false;
    box.replaceChildren(row('You receive about', '…'));
    let r;
    try {
      r = await api(
        'GET',
        `/api/perps/in?chain=${a.c.id}&token=${encodeURIComponent(a.token || (a.c.id === SOL ? '11111111111111111111111111111111' : NAT))}&amount=${v}`
      );
    } catch (e) {
      if (my !== D.turn) return;
      box.hidden = true;
      throw e;
    }
    if (my !== D.turn) return;
    D.q = { ...r, a, v, at: Date.now() };
    const s = r.seconds;
    box.replaceChildren(
      row('You receive about', usd(r.arrives)),
      row('At least', usd(r.least)),
      row('Arrives in', word(s < 90 ? 'About a minute' : `About ${Math.round(s / 60)} minutes`)),
      row('Our fee', r.fee ? pct(r.fee * 100, 2).slice(1) : word('None'))
    );
    $('#pd-go').disabled = false;
  }
  $('#pd-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pd-err');
    err.textContent = '';
    if (!D.q) return;
    try {
      const hash = await work(e.target, $('#pd-go'), 'Checking…', async (say) => {
        const w = await key($('#pd-pw'));
        if (Date.now() - D.q.at > 30_000) {
          const was = D.q.arrives;
          await fetchQuote();
          if (D.q.arrives < was * 0.99) throw new Error('The price has changed. Check again.');
        }
        const { quote: q, a, v } = D.q;
        const tx = q.transactionRequest;
        if (a.c.id === SOL) {
          const own = FW.unlock.sol(w);
          const why = await window.FWSol.inspectSwap({
            b64: tx.data,
            me: own.address,
            from: a.token || '11111111111111111111111111111111',
            to: null,
            amount: v,
            min: BigInt(q.estimate.toAmountMin),
            rpc: ask501,
          });
          if (why.length) throw new Error(`This route does something else than what you asked: ${why.join('; ')}. Nothing was signed.`);
          say('Signing on this device…');
          return FW.broadcast('solana', 'sendTransaction', [
            window.FWSol.signPrepared(own.secret, tx.data, own.address),
            { encoding: 'base64', preflightCommitment: 'confirmed' },
          ]);
        }
        const pr = FW.provider(a.c.id);
        const s = w.connect(pr);
        let n;
        const pays = q.estimate.approvalToken || a.token;
        if (pays && low(pays) !== NAT && q.estimate.approvalAddress) {
          const had = BigInt(
            await pr
              .call({ to: pays, data: `0xdd62ed3e${pad(me().address)}${pad(q.estimate.approvalAddress)}` })
              .then((x) => (x === '0x' ? 0 : x))
          );
          if (had < v) {
            say('Approving the exact amount…');
            const t = await s.sendTransaction({
              to: pays,
              data: `${ERC}${pad(q.estimate.approvalAddress)}${pad(v.toString(16))}`,
              chainId: a.c.id,
            });
            const r = await pr.waitForTransaction(t.hash, 1, 180_000);
            if (!r || r.status !== 1) throw new Error('The approval failed. Nothing was sent.');
            n = t.nonce + 1;
          }
        }
        say('Checking the route one last time…');
        const call = { from: me().address, to: tx.to, data: tx.data, value: tx.value || 0 };
        let need;
        try {
          need = await pr.estimateGas(call);
        } catch (x) {
          throw new Error(
            /insufficient funds/i.test(x.message || '')
              ? `This wallet has too little ${a.c.symbol} to pay the network fee on ${a.c.name}.`
              : 'The network says this route would fail now. Nothing was sent. Try again, or choose another crypto.'
          );
        }
        say('Signing on this device…');
        return (
          await s.sendTransaction({
            to: tx.to,
            data: tx.data,
            value: tx.value ? BigInt(tx.value) : 0n,
            gasLimit: FW.gasFor(tx.gasLimit, need),
            chainId: a.c.id,
            ...(n === undefined ? {} : { nonce: n }),
          })
        ).hash;
      });
      const { a, v, seconds, arrives } = D.q;
      api('POST', '/api/trade/record', {
        chainId: a.c.id,
        hash,
        label: `${FW.fmtUnits(v, a.decimals, 6)} ${a.symbol} → Hyperliquid`,
      }).catch(() => {});
      $('#pd-a').hidden = true;
      $('#pd-b').hidden = false;
      $('#pd-spin').className = 'px-spin';
      $('#pd-t').textContent = 'On its way';
      $('#pd-w').textContent =
        `About ${usd(arrives)} arrive on your Hyperliquid account in ${seconds < 90 ? 'a minute' : `${Math.round(seconds / 60)} minutes`}. You can close this window: it goes on without you.`;
      const l = $('#pd-tx');
      l.hidden = !a.c.explorer;
      if (a.c.explorer) l.href = `${a.c.explorer}/tx/${hash}`;
      track(a.c.id, hash, st.acct ? st.acct.equity : 0);
    } catch (z) {
      err.textContent = z.shortMessage || z.message;
      if (z.unsure) {
        D.q = null;
        $('#pd-go').disabled = true;
      }
    }
  });
  async function track(id, hash, had) {
    for (let i = 0; i < 240; i += 1) {
      await wait(i < 20 ? 5000 : 12_000);
      const s = await api('GET', `/api/perps/in/state?chain=${id}&hash=${hash}`).then(
        (r) => r.state,
        () => 'moving'
      );
      await refresh().catch(() => {});
      if (s === 'done' || (st.acct && st.acct.equity > had + 1)) {
        $('#pd-spin').className = 'px-spin is-ok';
        $('#pd-t').textContent = 'It has arrived';
        $('#pd-w').textContent = `You have ${usd(st.acct.equity)} on Hyperliquid.`;
        FW.toast('Your deposit has arrived.', true);
        return;
      }
      if (s === 'failed' || s === 'back') {
        $('#pd-spin').hidden = true;
        $('#pd-t').textContent = s === 'back' ? 'It came back' : 'It did not work';
        $('#pd-w').textContent =
          s === 'back'
            ? 'The route could not finish: the money came back to your wallet.'
            : 'The route failed. Your money did not leave, or it comes back to your wallet.';
        return;
      }
    }
  }

  // ---- money out ----
  const O = { old: false };
  function road2() {
    $('#pw-cost').textContent = O.old ? '$1' : 'About $0.20';
    $('#pw-time').textContent = O.old ? 'About four minutes' : 'About a minute';
  }
  $('#px-out').addEventListener('click', () => {
    O.old = false;
    road2();
    $('#pw-a').hidden = false;
    $('#pw-b').hidden = true;
    $('#pw-err').textContent = '';
    $('#pw-n').value = '';
    $('#pw-free').textContent = `${usd(st.acct.free)} free`;
    $('#pw-to').textContent = `${me().address.slice(0, 8)}…${me().address.slice(-6)}`;
    open('px-wd');
  });
  $('#pw-max').addEventListener('click', () => {
    $('#pw-n').value = (Math.floor(st.acct.free * 100) / 100).toFixed(2);
  });
  FW.amounts('#pw-n', {});
  $('#pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pw-err');
    err.textContent = '';
    const n = Math.floor(read($('#pw-n')) * 100) / 100;
    if (!(n >= 2)) {
      err.textContent = 'Withdraw at least $2.';
      return;
    }
    if (n > st.acct.free + 0.001) {
      err.textContent = 'This is more than what is free. Close a position first.';
      return;
    }
    try {
      await work(e.target, $('#pw-go'), 'Signing on this device…', async () => {
        const w = await key($('#pw-pw'));
        try {
          await send(
            w,
            O.old
              ? P.Mine.out(me().address, String(n), nonce(), me().main)
              : P.Mine.leave(me().address, String(n), nonce(), st.acct.one, me().main)
          );
        } catch (z) {
          if (!O.old && !z.unsure && /^Hyperliquid refused/.test(z.message)) {
            O.old = true;
            road2();
            throw new Error('This road is closed right now. Press again to take the first bridge of Hyperliquid: $1, about four minutes.');
          }
          throw z;
        }
      });
      $('#pw-a').hidden = true;
      $('#pw-b').hidden = false;
      $('#pw-w').textContent =
        `${usd(n)} leave Hyperliquid. They arrive on Arbitrum, at your own address, in ${O.old ? 'about four minutes' : 'about a minute'}.`;
      wait(1500)
        .then(() => refresh())
        .catch(() => {});
    } catch (z) {
      err.textContent = z.message;
    }
  });
  /** the page was opened to make a deposit (from the bots) */
  document.addEventListener('fw:perps', () => {
    if (new URLSearchParams(location.search).get('deposit') && passed()) {
      try {
        history.replaceState(null, '', location.pathname);
      } catch {
        /* it opens again */
      }
      deposit();
    }
  });
})();
