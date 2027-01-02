'use strict';
// Send with Fort Check. Everything sensitive happens on this device: the wallet is unlocked with the
// password only at the moment of signing, the transaction is signed here, then relayed by our server
// (which only accepts transactions signed by this account's own keys).
(function () {
  const { $, api, fmtUnits, parseUnits, usd, toNum, identicon, getChains, setBusy, chunk } = window.FW;
  const { ethers } = window;
  const SOL_ID = 501;
  const SOL_FEE = 5000n;
  const SYSTEM = '11111111111111111111111111111111';
  let BTC_ID = null; // set from the network list (Bitcoin has no chain id of its own)
  const BTC = window.FWBtc;
  const root = $('#send');
  const show = (step) => {
    root.querySelectorAll('[data-step]').forEach((el) => {
      el.hidden = el.dataset.step !== step;
    });
    if (scrollY > 80) scrollTo(0, 0);
  }; // each step starts at its top
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  let me;
  let chains;
  let all = [];
  let book = { recipients: [], contacts: [] };
  let balances = new Map();
  let prices = new Map();
  const heldTokens = new Map();
  let plan = null; // the reviewed transfer

  const evmRpc = async (id, method, params = []) => {
    const r = await window.FW.net(`/api/rpc/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const j = await r.json();
    if (j.error) {
      const e = new Error(window.FW.brief(j.error.message));
      e.data = j.error.data;
      throw e;
    }
    return j.result;
  };
  const solRpc = async (method, params = []) => {
    const r = await window.FW.net('/api/rpc/solana', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const j = await r.json();
    if (j.error) throw new Error(window.FW.brief(j.error.message));
    return j.result;
  };
  const b64 = (bytes) => btoa(String.fromCharCode(...bytes));

  const chainOf = (id) => all.find((c) => c.id === Number(id));
  // a request for money opened from its link (lib/asks.js): who, how much and where to are fixed; the network and the coin are chosen among its ways
  const askId = ((new URLSearchParams(location.search).get('ask') || '').match(/^[2-9A-HJ-NP-Za-km-z]{16}$/) || [])[0];
  let ask = null;
  const wayOf = (cid, key) => ask && ask.ways.find((w) => w.chainId === cid && String(w.token).toLowerCase() === String(key).toLowerCase());
  function assetsOf(c) {
    if (ask)
      return ask.ways
        .filter((w) => w.chainId === c.id)
        .map((w) => ({ key: w.token, symbol: w.symbol, decimals: w.decimals, ...(w.token === 'native' ? {} : { address: w.token }) }));
    if (c.id === SOL_ID) {
      const base = [
        { key: 'native', symbol: 'SOL', decimals: 9 },
        ...(c.tokens || []).map((t) => ({ key: t.mint, symbol: t.symbol, decimals: t.decimals, address: t.mint })),
      ];
      return [
        ...base,
        ...(heldTokens.get(SOL_ID) || []).filter((t) => !base.some((b) => b.key === t.address)).map((t) => ({ key: t.address, ...t })),
      ];
    }
    if (c.id === BTC_ID) return [{ key: 'native', symbol: 'BTC', decimals: 8 }];
    const base = [
      { key: 'native', symbol: c.symbol, decimals: 18 },
      ...(c.tokens || []).map((t) => ({ key: t.address, symbol: t.symbol, decimals: t.decimals, address: t.address })),
    ];
    // plus every other token the wallet holds on this network (from the wallet page's holdings)
    const more = (heldTokens.get(c.id) || [])
      .filter((t) => !base.some((b) => String(b.key).toLowerCase() === t.address.toLowerCase()))
      .map((t) => ({ key: t.address, ...t }));
    return [...base, ...more];
  }
  const balKey = (cid, key) => `${cid}:${String(key).toLowerCase()}`;
  const balanceOf = (cid, key) => balances.get(balKey(cid, key)) ?? null;

  function fillAssets() {
    const c = chainOf($('#network').value);
    $('#asset').replaceChildren(
      ...assetsOf(c).map((a) => {
        const o = el('option', '', a.symbol);
        o.value = a.key;
        return o;
      })
    );
    updateBalance();
  }
  function current() {
    const c = chainOf($('#network').value);
    const a = assetsOf(c).find((x) => x.key === $('#asset').value) || assetsOf(c)[0];
    return { c, a };
  }
  // A balance the portfolio has not delivered yet is read straight from the chosen network (retried), so the user
  // never waits for every other network to answer.
  const direct = new Map(); // balKey -> pending promise
  // the token accounts of this wallet for one token, the fullest first
  async function solAccounts(mint) {
    const r = await solRpc('getTokenAccountsByOwner', [me.solAddress, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    return (r.value || [])
      .map((x) => ({
        address: x.pubkey,
        program: x.account.owner,
        amount: BigInt(x.account.data.parsed.info.tokenAmount.amount),
        decimals: x.account.data.parsed.info.tokenAmount.decimals,
        frozen: x.account.data.parsed.info.state === 'frozen',
      }))
      .sort((x, y) => (y.amount > x.amount ? 1 : -1));
  }
  async function readDirect(c, a) {
    if (c.id === BTC_ID) {
      const { utxos } = await api('GET', '/api/btc/utxos');
      return utxos.reduce((n, u) => n + BigInt(u.value), 0n);
    }
    if (c.id === SOL_ID) {
      if (a.key !== 'native') return (await solAccounts(a.address)).reduce((n, x) => n + x.amount, 0n);
      return BigInt((await solRpc('getBalance', [me.solAddress, { commitment: 'confirmed' }])).value);
    }
    if (a.key === 'native') return BigInt(await evmRpc(c.id, 'eth_getBalance', [me.address, 'latest']));
    const data = '0x70a08231' + me.address.slice(2).toLowerCase().padStart(64, '0');
    return BigInt(await evmRpc(c.id, 'eth_call', [{ to: a.address, data }, 'latest']));
  }
  function fetchDirect(c, a) {
    const k = balKey(c.id, a.key);
    if (direct.has(k)) return direct.get(k);
    const p = (async () => {
      for (let i = 0; i < 3; i++) {
        try {
          const v = await readDirect(c, a);
          balances.set(k, v);
          return v;
        } catch {
          await new Promise((ok) => setTimeout(ok, 800 * (i + 1)));
        }
      }
      return null;
    })().finally(() => direct.delete(k));
    direct.set(k, p);
    return p;
  }
  // everything that can be sent, on every network, with its logo (coinpick.js). Our own token is always there, even before the networks answered
  const itemOf = (c, a) => ({
    c,
    key: a.key,
    symbol: a.symbol,
    name: a.name || '',
    decimals: a.decimals,
    address: a.key === 'native' ? null : a.address,
    raw: balanceOf(c.id, a.key),
    usd: prices.get(balKey(c.id, a.key)) || null,
    ours: !!a.ours,
    found: !!a.found,
  });
  const coin = window.FW.coinPick({
    items: () => all.flatMap((c) => assetsOf(c).map((a) => itemOf(c, a))),
    value: () => {
      if (!all.length) return null;
      const { c, a } = current();
      return c && a ? itemOf(c, a) : null;
    },
    pick: (x) => {
      touched = true;
      if ($('#network').value !== String(x.c.id)) {
        $('#network').value = String(x.c.id);
        fillAssets();
        drawOwn();
      }
      $('#asset').value = x.key;
      updateBalance();
    },
  });
  let touched = false; // once somebody picks a network or an asset, we never change it for them
  function updateBalance() {
    const { c, a } = current();
    coin.draw();
    const b = balanceOf(c.id, a.key);
    worth();
    const way = wayOf(c.id, a.key);
    if (way) {
      $('#to').value = way.to;
      $('#amount').value = fmtUnits(way.raw, way.decimals, way.decimals).replace(/,/g, '');
    }
    feeLine(c, a);
    $('#to').placeholder = c.id === SOL_ID ? 'Solana address' : c.id === BTC_ID ? 'Bitcoin address (bc1…, 1… or 3…)' : '0x…';
    if (b !== null) {
      $('#balance-line').textContent = `Balance: ${fmtUnits(b, a.decimals, 8)} ${a.symbol} on ${c.name}`;
      return;
    }
    $('#balance-line').textContent = `Balance: checking on ${c.name}…`;
    fetchDirect(c, a).then((v) => {
      const now = current();
      if (now.c.id !== c.id || now.a.key !== a.key) return;
      coin.draw(); // the user moved on
      $('#balance-line').textContent =
        v === null
          ? `Balance: ${c.name} is not answering right now. You can still send; try again in a moment.`
          : `Balance: ${fmtUnits(v, a.decimals, 8)} ${a.symbol} on ${c.name}`;
    });
  }

  // The network fee in dollars, for whoever has none of the network's coin (gaslesslib.js, lib/gasless.js). Offered by itself, never when the coin is there.
  const GL = window.FWGasless;
  const glToken = (c, a) =>
    a.key !== 'native' && !c.custom && (GL.TOKENS[c.id] ? GL.same(GL.TOKENS[c.id].address, a.address) : c.id === 31337);
  const glOffer = (c, a) => api('GET', `/api/gasless?chain=${c.id}&token=${a.address}`).catch(() => null);
  let lineFor = '';
  async function feeLine(c, a) {
    // said before the amount is typed
    const k = `${c.id}|${a.key}`;
    lineFor = k;
    $('#fee-line').hidden = true;
    if (c.id === SOL_ID || c.id === BTC_ID || !glToken(c, a)) return;
    const nat = balanceOf(c.id, 'native') ?? (await fetchDirect(c, { key: 'native', decimals: 18, symbol: c.symbol }));
    if (lineFor !== k || nat === null || nat > 0n) return;
    const q = await glOffer(c, a);
    if (lineFor !== k || !q || !q.ok) return;
    $('#fee-line').textContent =
      `You have no ${c.symbol} on ${c.name}: no problem, the network fee is paid in ${a.symbol} (about ${usd(toNum(q.fee, q.decimals))}).`;
    $('#fee-line').hidden = false;
  }

  async function evmFees(c) {
    const [block, tip] = await Promise.all([
      evmRpc(c.id, 'eth_getBlockByNumber', ['latest', false]),
      evmRpc(c.id, 'eth_maxPriorityFeePerGas').catch(() => null),
    ]);
    if (block && block.baseFeePerGas) {
      const base = BigInt(block.baseFeePerGas);
      const t = tip ? BigInt(tip) : 1_000_000_000n;
      return { eip1559: true, maxPriorityFeePerGas: t, maxFeePerGas: base * 2n + t, likely: base + t };
    }
    const gp = BigInt(await evmRpc(c.id, 'eth_gasPrice'));
    return { eip1559: false, gasPrice: gp, likely: gp };
  }

  /** money that leaves an address in reserve shows its key: said before the first signature */
  async function reserveNote() {
    const w = await window.FWWallets.now.catch(() => null);
    if (!w || !w.reserve) return null;
    const r = await api('POST', '/api/quantum', { address: w.address || w.btcAddress }).catch(() => null);
    return r && (r.state === 'hidden' || r.state === 'unsure')
      ? {
          level: 'warn',
          title: 'This is your reserve address',
          detail:
            'Nobody can read its key yet. This payment makes it visible for ever. Send everything at once, then make a new one in Protect, Quantum check.',
        }
      : null;
  }

  // the other wallets of the same person: their address on the chosen network, one press away
  const ownOn = (w, c) => (c.id === SOL_ID ? w.solAddress : c.id === BTC_ID ? w.btcAddress : w.address);
  function drawOwn() {
    const c = chainOf($('#network').value);
    const l = c && !ask ? (book.own || []).filter((w) => ownOn(w, c)) : [];
    $('#own-row').hidden = !l.length;
    $('#own-list').replaceChildren(
      ...l.map((w) => {
        const b = window.FWWallets.label(w, 'button', 'btn btn-sm btn-ghost');
        b.type = 'button';
        b.addEventListener('click', () => {
          $('#to').value = ownOn(w, c);
          $('#to').dispatchEvent(new Event('input', { bubbles: true }));
        });
        return b;
      })
    );
  }

  $('#max').addEventListener('click', async () => {
    const { c, a } = current();
    const b = balanceOf(c.id, a.key);
    if (b === null) return;
    try {
      if (c.id === SOL_ID && a.key === 'native') {
        const v = b - SOL_FEE;
        $('#amount').value = v > 0n ? fmtUnits(v, 9, 9).replace(/,/g, '') : '0';
        return;
      }
      if (c.id === BTC_ID) {
        const [{ utxos }, fees] = await Promise.all([api('GET', '/api/btc/utxos'), api('GET', '/api/btc/fees')]);
        const p = BTC.plan({ utxos, to: me.btcAddress, amount: 'max', feeRate: fees.normal, change: me.btcAddress });
        $('#amount').value = BTC.fmtBtc(p.amount);
        return;
      }
      if (a.key !== 'native') {
        // everything, less the fee when it is paid in the same dollars
        const nat = balanceOf(c.id, 'native');
        const q = nat === 0n && glToken(c, a) ? await glOffer(c, a) : null;
        const v = q && q.ok ? b - BigInt(q.fee) : b;
        $('#amount').value = v > 0n ? fmtUnits(v, a.decimals, a.decimals).replace(/,/g, '') : '0';
        return;
      }
      const f = await evmFees(c);
      const v = b - (21500n * (f.eip1559 ? f.maxFeePerGas : f.gasPrice) * 12n) / 10n; // a wallet whose address borrows code (EIP-7702) takes a little more than 21,000
      $('#amount').value = v > 0n ? fmtUnits(v, 18, 18).replace(/,/g, '') : '0';
    } catch {
      $('#send-error').textContent = 'Could not reach the network to compute the maximum.';
    }
  });

  // what the amount is worth, and a part of the balance in one press
  const worth = window.FW.amounts('#amount', {
    worth: (t) => {
      const { c, a } = current();
      const px = prices.get(balKey(c.id, a.key));
      const n = window.FW.readNum(t);
      return px && n !== null && Number(n) > 0 ? `≈ ${usd(Number(n) * px)}` : '';
    },
    part: async (n) => {
      const { c, a } = current();
      const b = balanceOf(c.id, a.key) ?? (await fetchDirect(c, a));
      return b === null ? null : b > 0n ? fmtUnits((b * BigInt(n)) / 100n, a.decimals, a.decimals).replace(/,/g, '') : '0';
    },
  });

  // ---------------- Fort Check ----------------
  /** an address made to be taken for one that this person knows (alike.js). Who saved that one under a name reads the name */
  const copied = (twin, to) => {
    const c = book.contacts.find((x) => x.address.toLowerCase() === twin.toLowerCase());
    const own = mineAt(twin);
    const name = c ? c.label : own ? window.FWWallets.nameOf(own) : null;
    return {
      level: 'danger',
      title: 'Look-alike address',
      detail: name
        ? `It starts and ends like the address of ${name}, but the middle is different. This is how address-poisoning scams work.`
        : 'It starts and ends like an address you used before, but the middle is different. This is how address-poisoning scams work.',
      pair: { name, known: /^0x/i.test(twin) ? ethers.getAddress(twin.toLowerCase()) : twin, to },
    };
  };
  const knownTo = () => [
    ...book.recipients,
    ...book.contacts.map((x) => x.address),
    ...(book.own || []).flatMap((w) => [w.address, w.solAddress, w.btcAddress]).filter(Boolean),
  ]; // a copy that looks like one of them is caught
  /** the other wallet of this person that has this address, if any */
  const mineAt = (to) =>
    (book.own || []).find(
      (w) =>
        (w.address && w.address.toLowerCase() === to.toLowerCase()) ||
        w.solAddress === to ||
        (w.btcAddress && w.btcAddress === to.toLowerCase())
    ) || null;
  async function fortCheckEvm(c, a, toIn, amount) {
    const checks = [];
    let confirm = false;
    if (window.FWSol.isAddress(toIn)) throw new Error('This is a Solana address. Choose the Solana network.');
    if (BTC && BTC.isAddress(toIn)) throw new Error('This is a Bitcoin address. Choose the Bitcoin network.');
    if (!/^0x[0-9a-fA-F]{40}$/.test(toIn)) throw new Error(`This is not a valid ${c.name} address.`);
    let to;
    try {
      to = ethers.getAddress(toIn);
    } catch {
      checks.push({
        level: 'block',
        title: 'Typo detected',
        detail:
          'The capital letters in this address do not match its checksum. One character is probably wrong. Copy the address again from the source.',
      });
      to = ethers.getAddress(toIn.toLowerCase());
    }
    if (/^0x0{40}$/i.test(to) || /^0x0{36}dead$/i.test(to))
      checks.push({ level: 'block', title: 'Burn address', detail: 'Anything sent here is destroyed.' });
    if (to.toLowerCase() === me.address.toLowerCase())
      checks.push({ level: 'warn', title: 'This is your own address', detail: 'You would send to yourself and only pay the fee.' });
    const tokenAddrs = new Set(chains.chains.flatMap((x) => (x.tokens || []).map((t) => t.address.toLowerCase())));
    if (tokenAddrs.has(to.toLowerCase()))
      checks.push({
        level: 'block',
        title: 'This is a token contract',
        detail: "Tokens sent to their own contract are usually lost forever. Use the recipient's wallet address.",
      });
    if (c.custom)
      checks.push({
        level: 'warn',
        title: 'A network you added by hand',
        detail: `The balance, the fee and the simulation come from the network address you typed for ${c.name}. Fort Wallet does not check that network.`,
      });
    const code = await evmRpc(c.id, 'eth_getCode', [to, 'latest']).catch(() => '0x');
    if (code && code !== '0x' && !/^0xef0100[0-9a-f]{40}$/i.test(code)) {
      /* 0xef0100…: someone's wallet that borrows code, for example to let tweets pay */ checks.push({
        level: 'warn',
        title: 'The recipient is a smart contract',
        detail: 'Only continue if you know this contract accepts this asset (for example a Safe or an exchange deposit contract).',
      });
      confirm = true;
    }

    const known = knownTo();
    const twin = window.FW.alike.find(to, known);
    if (twin) {
      checks.push(copied(twin, to));
      confirm = true;
    }
    const contact = book.contacts.find((x) => x.address === to.toLowerCase());
    const sister = mineAt(to);
    if (sister) checks.push({ level: 'ok', title: `One of your wallets: ${window.FWWallets.nameOf(sister)}` });
    else if (known.map((x) => x.toLowerCase()).includes(to.toLowerCase()))
      checks.push({ level: 'ok', title: contact ? `Known recipient: ${contact.label}` : 'You have sent to this address before' });
    else {
      checks.push({
        level: 'warn',
        title: 'First transfer to this address',
        detail: 'Compare every character with the source before signing.',
      });
      confirm = true;
    }

    if (a.found)
      checks.push({
        level: 'warn',
        title: 'A token that nobody checked',
        detail:
          'Somebody sent it to you. You can send it to another address. Never open a website that this token names: that is how most of these tokens steal.',
      });
    const nat = balanceOf(c.id, 'native');
    const bal = balanceOf(c.id, a.key);
    const fees = await evmFees(c);
    let tx;
    let gas;
    let gasless = null; // the offer to take the fee in dollars, when it is used
    if (a.key === 'native') tx = { from: me.address, to, value: '0x' + amount.toString(16) };
    else
      tx = {
        from: me.address,
        to: a.address,
        data: new ethers.Interface(['function transfer(address,uint256) returns (bool)']).encodeFunctionData('transfer', [to, amount]),
      };
    let sim = null;
    try {
      gas = BigInt(await evmRpc(c.id, 'eth_estimateGas', [tx]));
      if (a.key !== 'native') {
        const r = await evmRpc(c.id, 'eth_call', [tx, 'latest']);
        if (!r || BigInt(r === '0x' ? 1 : r) !== 1n) throw new Error('the token refused the transfer');
      }
      sim = true;
    } catch (e) {
      sim = e.message;
      gas = a.key === 'native' ? 21000n : 65000n;
    }
    gas = (gas * 12n) / 10n;
    const maxFee = gas * (fees.eip1559 ? fees.maxFeePerGas : fees.gasPrice);
    const likelyFee = gas * fees.likely;

    if (bal !== null && amount > bal)
      checks.push({ level: 'block', title: 'Not enough balance', detail: `You have ${fmtUnits(bal, a.decimals)} ${a.symbol}.` });
    else if (nat !== null && (a.key === 'native' ? amount + maxFee > nat : maxFee > nat)) {
      if (glToken(c, a) && sim === true) {
        const q = await glOffer(c, a);
        if (q && q.ok && !GL.vet(q, { chainId: c.id, token: a.address, amount, balance: null, to, me: me.address })) {
          if (bal !== null && amount + BigInt(q.fee) > bal)
            checks.push({
              level: 'block',
              title: `Leave a little ${a.symbol} for the network fee`,
              detail: `You do not have enough ${c.symbol}, so the fee is paid in ${a.symbol}: ${fmtUnits(q.fee, a.decimals, 4)}. Press Max, or send a little less.`,
            });
          else gasless = q;
        }
      }
      if (!gasless && !checks.some((x) => x.level === 'block'))
        checks.push({
          level: 'block',
          title: `Not enough ${c.symbol} for the network fee`,
          detail: `The fee can reach ${fmtUnits(maxFee, 18, 8)} ${c.symbol}.`,
        });
    }
    if (sim === true) checks.push({ level: 'ok', title: 'Simulation passed', detail: 'The network ran this transfer and it succeeds.' });
    else if (!checks.some((x) => x.level === 'block'))
      checks.push({ level: 'block', title: 'Simulation failed', detail: `The network says this transfer would fail (${sim}).` });

    const px = prices.get(balKey(c.id, a.key));
    const pxNat = prices.get(balKey(c.id, 'native'));
    const amountUsd = px ? toNum(amount.toString(), a.decimals) * px : null;
    const feeUsd = pxNat ? toNum(likelyFee.toString(), 18) * pxNat : null;
    if ((bal && amount * 2n >= bal) || (amountUsd && amountUsd >= 1000)) {
      checks.push({ level: 'warn', title: 'Large transfer', detail: 'This is a large share of your balance or more than $1,000.' });
      confirm = true;
    }
    if (feeUsd && amountUsd && feeUsd > amountUsd * 0.25)
      checks.push({
        level: 'warn',
        title: 'High fee compared with the amount',
        detail: `The fee is about ${usd(feeUsd)} for ${usd(amountUsd)}.`,
      });

    if (gasless) {
      checks.push({
        level: 'ok',
        title: `The network fee is paid in ${a.symbol}`,
        detail: `You do not have enough ${c.symbol} on ${c.name}. Fort Wallet pays the network for you and takes ${fmtUnits(gasless.fee, a.decimals, 4)} ${a.symbol}. You sign both amounts here: nobody can change them.`,
      });
      return {
        kind: 'gasless',
        c,
        a,
        to,
        amount,
        checks,
        confirm,
        offer: gasless,
        feeText: `${fmtUnits(gasless.fee, a.decimals, 4)} ${a.symbol} (${usd(toNum(gasless.fee, a.decimals))})`,
        changeText: `−${fmtUnits(amount + BigInt(gasless.fee), a.decimals, 6)} ${a.symbol}`,
        amountText: `${fmtUnits(amount, a.decimals, 8)} ${a.symbol}${amountUsd !== null ? ` (${usd(amountUsd)})` : ''}`,
      };
    }
    return {
      kind: 'evm',
      c,
      a,
      to,
      amount,
      checks,
      confirm,
      gas,
      fees,
      feeText: `≈ ${fmtUnits(likelyFee, 18, 8)} ${c.symbol}${feeUsd !== null ? ` (${usd(feeUsd)})` : ''}, at most ${fmtUnits(maxFee, 18, 8)}`,
      changeText:
        a.key === 'native'
          ? `−${fmtUnits(amount, 18, 8)} ${c.symbol} and the fee`
          : `−${fmtUnits(amount, a.decimals)} ${a.symbol}, and the fee in ${c.symbol}`,
      amountText: `${fmtUnits(amount, a.decimals, 8)} ${a.symbol}${amountUsd !== null ? ` (${usd(amountUsd)})` : ''}`,
    };
  }

  async function fortCheckSol(c, a, to, amount) {
    const checks = [];
    let confirm = false;
    if (/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error('This is an EVM address. Choose an EVM network.');
    if (BTC && BTC.isAddress(to)) throw new Error('This is a Bitcoin address. Choose the Bitcoin network.');
    if (!window.FWSol.isAddress(to)) throw new Error('This is not a valid Solana address.');
    const mints = new Set((c.tokens || []).map((t) => t.mint));
    if (to === SYSTEM || mints.has(to))
      checks.push({
        level: 'block',
        title: 'This is a program or token mint',
        detail: "SOL sent here is lost. Use the recipient's wallet address.",
      });
    const self = to === me.solAddress;
    if (self)
      checks.push({
        level: 'block',
        title: 'This is your own address',
        detail: 'The sender and the recipient are the same wallet. Paste the address of another wallet.',
      });
    const [info, rentMin] = await Promise.all([
      solRpc('getAccountInfo', [to, { encoding: 'base64', commitment: 'confirmed' }]),
      solRpc('getMinimumBalanceForRentExemption', [0]),
    ]);
    const rent = BigInt(rentMin);
    if (!info || !info.value) {
      if (amount < rent)
        checks.push({
          level: 'block',
          title: 'Too little for a new Solana address',
          detail: `This address has never been used. Solana needs at least ${fmtUnits(rent, 9, 9)} SOL to open it.`,
        });
      else checks.push({ level: 'info', title: 'New address on Solana', detail: 'This address has never been used on Solana.' });
    } else if (info.value.executable) {
      checks.push({ level: 'block', title: 'The recipient is a program', detail: 'Programs cannot receive SOL this way.' });
    } else if (info.value.owner !== SYSTEM) {
      checks.push({
        level: 'warn',
        title: 'The recipient belongs to a program',
        detail: 'For example a token account or a deposit account. Only continue if you know it is right.',
      });
      confirm = true;
    }
    const known = knownTo();
    const twin = window.FW.alike.find(to, known);
    if (twin) {
      checks.push(copied(twin, to));
      confirm = true;
    }
    const contact = book.contacts.find((x) => x.address === to);
    const sister = mineAt(to);
    if (sister) checks.push({ level: 'ok', title: `One of your wallets: ${window.FWWallets.nameOf(sister)}` });
    else if (known.includes(to) || contact)
      checks.push({ level: 'ok', title: contact ? `Known recipient: ${contact.label}` : 'You have sent to this address before' });
    else {
      checks.push({
        level: 'warn',
        title: 'First transfer to this address',
        detail: 'Compare every character with the source before signing.',
      });
      confirm = true;
    }

    const bal = balanceOf(c.id, 'native');
    if (bal !== null) {
      const left = bal - amount - SOL_FEE;
      if (left < 0n)
        checks.push({
          level: 'block',
          title: 'Not enough balance',
          detail: `You have ${fmtUnits(bal, 9, 9)} SOL, and the fee is ${fmtUnits(SOL_FEE, 9, 9)} SOL.`,
        });
      else if (left > 0n && left < rent)
        checks.push({
          level: 'block',
          title: 'Leftover too small',
          detail: `Solana needs at least ${fmtUnits(rent, 9, 9)} SOL to stay in your account, or send everything with Max.`,
        });
    }
    // Simulation with a placeholder signature: the network runs the transfer without our key. Not to oneself: the same account twice in a transaction is refused by Solana, with words that say nothing to anyone.
    if (!self)
      try {
        const { value } = await solRpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
        const msg = window.FWSol.transferMessage({ from: me.solAddress, to, lamports: amount, blockhash: value.blockhash });
        const unsigned = new Uint8Array(1 + 64 + msg.length);
        unsigned[0] = 1;
        unsigned.set(msg, 65);
        const r = await solRpc('simulateTransaction', [
          b64(unsigned),
          { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' },
        ]);
        if (r.value && r.value.err === null)
          checks.push({ level: 'ok', title: 'Simulation passed', detail: 'The network ran this transfer and it succeeds.' });
        else if (!checks.some((x) => x.level === 'block'))
          checks.push({ level: 'block', title: 'Simulation failed', detail: 'The network says this transfer would fail.' });
      } catch (e) {
        if (!checks.some((x) => x.level === 'block'))
          checks.push({
            level: 'block',
            title: 'Simulation unavailable',
            detail: `The network could not check this transfer (${e.message}). Nothing was sent: try again in a moment.`,
          });
      }

    const px = prices.get(balKey(c.id, 'native'));
    const amountUsd = px ? toNum(amount.toString(), 9) * px : null;
    if ((bal && amount * 2n >= bal) || (amountUsd && amountUsd >= 1000)) {
      checks.push({ level: 'warn', title: 'Large transfer', detail: 'This is a large share of your balance or more than $1,000.' });
      confirm = true;
    }
    return {
      kind: 'sol',
      c,
      a,
      to,
      amount,
      checks,
      confirm,
      feeText: `${fmtUnits(SOL_FEE, 9, 9)} SOL${px ? ` (${usd(toNum(SOL_FEE.toString(), 9) * px)})` : ''}`,
      changeText: `−${fmtUnits(amount + SOL_FEE, 9, 9)} SOL`,
      amountText: `${fmtUnits(amount, 9, 9)} SOL${amountUsd !== null ? ` (${usd(amountUsd)})` : ''}`,
    };
  }

  // A token on Solana: the money goes to the recipient's own token account, opened for them when they have none.
  async function fortCheckSolToken(c, a, to, amount) {
    const S = window.FWSol;
    const checks = [];
    let confirm = false;
    const block = (title, detail) => checks.push({ level: 'block', title, detail });
    if (/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error('This is an EVM address. Choose an EVM network.');
    if (BTC && BTC.isAddress(to)) throw new Error('This is a Bitcoin address. Choose the Bitcoin network.');
    if (!S.isAddress(to)) throw new Error('This is not a valid Solana address.');
    const read = (x, enc) => solRpc('getAccountInfo', [x, { encoding: enc, commitment: 'confirmed' }]).then((r) => r && r.value);
    const [mine, mint, info, solBal] = await Promise.all([
      solAccounts(a.address),
      read(a.address, 'jsonParsed'),
      read(to, 'base64'),
      solRpc('getBalance', [me.solAddress, { commitment: 'confirmed' }]).then((r) => BigInt(r.value)),
    ]);
    const src = mine[0];
    const program = mint && mint.owner;
    if (!mint || ![S.TOKEN_PROGRAM, S.TOKEN_2022].includes(program))
      throw new Error('This token could not be read right now. Try again in a moment.');
    const mi = mint.data.parsed.info;
    const decimals = Number(mi.decimals);
    if (decimals !== a.decimals) throw new Error('This token could not be read right now. Try again in a moment.');
    const have = mine.reduce((n, x) => n + x.amount, 0n);
    if (!src || amount > have) block('Not enough balance', `You have ${fmtUnits(have, decimals)} ${a.symbol}.`);
    else if (amount > src.amount)
      block('Your tokens are in several accounts', `Send at most ${fmtUnits(src.amount, decimals)} ${a.symbol} at a time.`);
    if (src && src.frozen) block('These tokens are frozen', 'The creator of this token has locked your account: they cannot be sent.');
    // Token-2022 can carry special rules
    const ext = new Map((mi.extensions || []).map((x) => [x.extension, x.state || {}]));
    if (ext.has('nonTransferable')) block('This token cannot be transferred', 'Its creator made it impossible to send.');
    if (ext.has('transferHook') && ext.get('transferHook').programId)
      block(
        'This token has special transfer rules',
        'A program chosen by its creator runs at every transfer. Fort Wallet cannot send it yet: use Swap, or import your 12 words in Phantom.'
      );
    const fee = ext.get('transferFeeConfig');
    const bps = fee
      ? Math.max(
          Number((fee.newerTransferFee || {}).transferFeeBasisPoints) || 0,
          Number((fee.olderTransferFee || {}).transferFeeBasisPoints) || 0
        )
      : 0;
    if (bps > 0) {
      checks.push({
        level: 'warn',
        title: 'This token takes a tax on transfers',
        detail: `The recipient can receive up to ${(bps / 100).toFixed(2)}% less.`,
      });
      confirm = true;
    }
    const mints = new Set((c.tokens || []).map((t) => t.mint));
    const self = to === me.solAddress;
    if (self) block('This is your own address', 'The sender and the recipient are the same wallet. Paste the address of another wallet.');
    else if (to === SYSTEM || mints.has(to) || to === a.address || (info && info.executable))
      block('This is a program or token mint', "Tokens sent here are lost. Use the recipient's wallet address.");
    else if (info && [S.TOKEN_PROGRAM, S.TOKEN_2022].includes(info.owner))
      block('This is a token account', 'Ask the recipient for their wallet address, not the address of one of their token accounts.');
    else if (!S.isWallet(to) || (info && info.owner !== SYSTEM)) {
      checks.push({
        level: 'warn',
        title: 'The recipient belongs to a program',
        detail: 'For example a token account or a deposit account. Only continue if you know it is right.',
      });
      confirm = true;
    }
    const known = knownTo();
    const twin = window.FW.alike.find(to, known);
    if (twin) {
      checks.push(copied(twin, to));
      confirm = true;
    }
    const contact = book.contacts.find((x) => x.address === to);
    const sister = mineAt(to);
    if (sister) checks.push({ level: 'ok', title: `One of your wallets: ${window.FWWallets.nameOf(sister)}` });
    else if (known.includes(to) || contact)
      checks.push({ level: 'ok', title: contact ? `Known recipient: ${contact.label}` : 'You have sent to this address before' });
    else {
      checks.push({
        level: 'warn',
        title: 'First transfer to this address',
        detail: 'Compare every character with the source before signing.',
      });
      confirm = true;
    }
    // the first time someone receives a token, Solana asks for a small deposit to open their account
    let rent = 0n;
    const dest = self ? null : S.tokenAccountOf(to, a.address, program);
    const box = dest && (await read(dest, 'jsonParsed'));
    if (box && ((box.data.parsed || {}).info || {}).state === 'frozen')
      block(
        'The recipient cannot receive this token',
        'Its creator has locked the account of this address for this token. Ask for another address.'
      );
    if (dest && !box) {
      rent = BigInt(await solRpc('getMinimumBalanceForRentExemption', [program === S.TOKEN_2022 ? 200 : 165]));
      checks.push({
        level: 'info',
        title: `First ${a.symbol} for this address`,
        detail: `Solana asks for a deposit of about ${fmtUnits(rent, 9, 5)} SOL to open their account for this token. You pay it, and it does not come back.`,
      });
    }
    const cost = SOL_FEE + rent;
    const min = BigInt(await solRpc('getMinimumBalanceForRentExemption', [0])); // your own account must stay open, or be emptied to exactly zero
    if (solBal < cost || (solBal - cost > 0n && solBal - cost < min))
      block('Not enough SOL for the network fee', `You need about ${fmtUnits(cost + min, 9, 5)} SOL.`);
    const p = { from: me.solAddress, to, mint: a.address, program, source: src && src.address, decimals, amount };
    if (!checks.some((x) => x.level === 'block')) {
      try {
        const { value } = await solRpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
        const msg = S.tokenMessage({ ...p, blockhash: value.blockhash });
        const unsigned = new Uint8Array(1 + 64 + msg.length);
        unsigned[0] = 1;
        unsigned.set(msg, 65);
        const r = await solRpc('simulateTransaction', [
          b64(unsigned),
          { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' },
        ]);
        if (r.value && r.value.err === null)
          checks.push({ level: 'ok', title: 'Simulation passed', detail: 'The network ran this transfer and it succeeds.' });
        else block('Simulation failed', 'The network says this transfer would fail.');
      } catch (e) {
        block(
          'Simulation unavailable',
          `The network could not check this transfer (${e.message}). Nothing was sent: try again in a moment.`
        );
      }
    }
    const px = prices.get(balKey(c.id, a.key));
    const pxSol = prices.get(balKey(c.id, 'native'));
    const amountUsd = px ? toNum(amount.toString(), decimals) * px : null;
    if ((have && amount * 2n >= have) || (amountUsd && amountUsd >= 1000)) {
      checks.push({ level: 'warn', title: 'Large transfer', detail: 'This is a large share of your balance or more than $1,000.' });
      confirm = true;
    }
    return {
      kind: 'spl',
      c,
      a,
      to,
      amount,
      checks,
      confirm,
      spl: p,
      feeText: `${fmtUnits(cost, 9, 6)} SOL${pxSol ? ` (${usd(toNum(cost.toString(), 9) * pxSol)})` : ''}`,
      changeText: `−${fmtUnits(amount, decimals)} ${a.symbol}, and the fee in SOL`,
      amountText: `${fmtUnits(amount, decimals, 8)} ${a.symbol}${amountUsd !== null ? ` (${usd(amountUsd)})` : ''}`,
    };
  }

  // Bitcoin: no smart contracts, no simulation. Fort Check verifies the address (checksum, network, type), the coins,
  // the fee, and the usual look-alike and first-transfer rules. The coins to spend are chosen here (largest first).
  async function fortCheckBtc(c, a, toIn, amount) {
    const checks = [];
    let confirm = false;
    const to = /^bc1/i.test(toIn) ? toIn.toLowerCase() : toIn;
    if (/^0x[0-9a-fA-F]{40}$/.test(toIn)) throw new Error('This is an EVM address. Choose an EVM network.');
    if (/^(tb1|bcrt1|[mn2])/i.test(toIn) && !BTC.isAddress(toIn))
      throw new Error('This is a Bitcoin TESTNET address: bitcoin sent there is lost. Ask for a mainnet address (bc1…, 1… or 3…).');
    if (/^bc1z/i.test(toIn))
      throw new Error(
        'Addresses that start with bc1z do not work on Bitcoin yet: whatever is sent there can be taken by anybody. Ask for one that starts with bc1q.'
      ); // BIP 360, a draft
    if (!BTC.isAddress(toIn)) {
      if (window.FWSol.isAddress(toIn)) throw new Error('This is a Solana address. Choose the Solana network.');
      throw new Error(
        'This is not a valid Bitcoin address: its checksum does not match, so one character is probably wrong. Copy it again from the source.'
      );
    }
    const type = BTC.addressType(to);
    if (to === me.btcAddress)
      checks.push({ level: 'warn', title: 'This is your own address', detail: 'You would send to yourself and only pay the fee.' });
    if (type === 'p2wsh' || type === 'p2sh') {
      checks.push({
        level: 'info',
        title: 'Script address',
        detail: 'This address belongs to a script (often a multisig wallet or an exchange). Only continue if the recipient gave it to you.',
      });
    }
    const known = knownTo();
    const twin = window.FW.alike.find(to, known);
    if (twin) {
      checks.push(copied(twin, to));
      confirm = true;
    }
    const contact = book.contacts.find((x) => x.address === to);
    const sister = mineAt(to);
    if (sister) checks.push({ level: 'ok', title: `One of your wallets: ${window.FWWallets.nameOf(sister)}` });
    else if (known.includes(to) || contact)
      checks.push({ level: 'ok', title: contact ? `Known recipient: ${contact.label}` : 'You have sent to this address before' });
    else {
      checks.push({
        level: 'warn',
        title: 'First transfer to this address',
        detail: 'Compare every character with the source before signing. A Bitcoin transfer cannot be reversed.',
      });
      confirm = true;
    }

    const [{ utxos }, fees] = await Promise.all([api('GET', '/api/btc/utxos'), api('GET', '/api/btc/fees')]);
    const rate = Math.max(1, Number(fees.normal) || 1);
    const bal = utxos.reduce((n, u) => n + BigInt(u.value), 0n);
    let p = null;
    try {
      p = BTC.plan({ utxos, to, amount, feeRate: rate, change: me.btcAddress });
    } catch (ex) {
      checks.push({ level: 'block', title: 'Cannot build this transfer', detail: ex.message });
    }
    const px = prices.get(balKey(c.id, 'native'));
    const amountUsd = px ? toNum(amount.toString(), 8) * px : null;
    if (p) {
      checks.push({
        level: 'ok',
        title: 'Valid Bitcoin address',
        detail: `Checksum correct, mainnet ${type === 'p2tr' ? 'Taproot' : type === 'p2wpkh' ? 'SegWit' : type === 'p2pkh' ? 'legacy' : 'script'} address.`,
      });
      const unconf = p.inputs.filter((i) => !(utxos.find((u) => u.txid === i.txid && u.vout === i.vout) || {}).confirmed).length;
      if (unconf)
        checks.push({
          level: 'info',
          title: 'Spends bitcoin not yet confirmed',
          detail: `${unconf} of the coins used is still waiting for its first confirmation. This transfer will confirm after it.`,
        });
      const feeUsd = px ? toNum(p.fee.toString(), 8) * px : null;
      if (p.fee * 10n > amount)
        checks.push({
          level: 'warn',
          title: 'High fee compared with the amount',
          detail: `The network fee is ${BTC.fmtBtc(p.fee)} BTC${feeUsd ? ` (${usd(feeUsd)})` : ''} for ${BTC.fmtBtc(amount)} BTC.`,
        });
      if ((bal && amount * 2n >= bal) || (amountUsd && amountUsd >= 1000)) {
        checks.push({ level: 'warn', title: 'Large transfer', detail: 'This is a large share of your balance or more than $1,000.' });
        confirm = true;
      }
    }
    const feeUsd = p && px ? toNum(p.fee.toString(), 8) * px : null;
    return {
      kind: 'btc',
      c,
      a,
      to,
      amount,
      checks,
      confirm,
      btc: p,
      rate,
      feeText: p
        ? `${BTC.fmtBtc(p.fee)} BTC${feeUsd !== null ? ` (${usd(feeUsd)})` : ''} at ${rate} sat/vB, usually confirmed within about 30 minutes`
        : '—',
      changeText: p ? `−${BTC.fmtBtc(amount + p.fee)} BTC` : '—',
      amountText: `${BTC.fmtBtc(amount)} BTC${amountUsd !== null ? ` (${usd(amountUsd)})` : ''}`,
    };
  }

  $('#send-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#send-error');
    err.textContent = '';
    const { c, a } = current();
    const to = $('#to').value.trim();
    const amount = parseUnits($('#amount').value, a.decimals);
    if (!to) {
      err.textContent = 'Enter the recipient address.';
      return;
    }
    if (amount === null || amount <= 0n) {
      err.textContent = window.FW.unclear($('#amount').value)
        ? 'This amount can be read two ways (one, or one thousand). Write it without a comma.'
        : `Enter an amount in ${a.symbol}.`;
      return;
    }
    show('checking');
    try {
      plan =
        c.id === SOL_ID
          ? await (a.key === 'native' ? fortCheckSol : fortCheckSolToken)(c, a, to, amount)
          : c.id === BTC_ID
            ? await fortCheckBtc(c, a, to, amount)
            : await fortCheckEvm(c, a, to, amount);
      {
        const n = await reserveNote();
        if (n) {
          plan.checks.push(n);
          plan.confirm = true;
        }
      }
      await renderReview();
      show('review');
    } catch (ex) {
      err.textContent = ex.message;
      show('form');
    }
  });

  const ICONS = { ok: '✓', info: 'i', warn: '!', danger: '!!', block: '×' };
  let named = null;
  async function renderReview() {
    $('#rv-network').replaceChildren(window.FW.netLabel(plan.c));
    $('#rv-amount').replaceChildren(
      window.FW.tokenLabel(plan.c.id, plan.a.key === 'native' ? 'native' : plan.a.address, plan.a.symbol, plan.amountText)
    );
    $('#rv-to').textContent = chunk(plan.to);
    $('#rv-ident').src = await identicon(plan.to, 22);
    $('#rv-fee').textContent = plan.feeText;
    $('#rv-change').textContent = plan.changeText;
    $('#checks').replaceChildren(
      ...plan.checks.map((k) => {
        const li = el('li', `ck-${k.level}`);
        const i = el('span', 'ck-icon', ICONS[k.level]);
        i.setAttribute('aria-hidden', 'true');
        const body = el('div');
        body.append(el('strong', '', k.title));
        if (k.detail) body.append(el('p', 'small', k.detail));
        if (k.pair) body.append(window.FW.alike.view(k.pair));
        if (/^Not enough .+ for the network fee/.test(k.title) && !plan.c.custom) {
          const g = el('a', 'small', 'Get gas');
          g.href = `/app/gas?to=${plan.c.id}`;
          body.append(g);
        }
        li.append(i, body);
        return li;
      })
    );
    const blocked = plan.checks.some((k) => k.level === 'block');
    $('#confirm-box').hidden = blocked || !plan.confirm;
    $('#confirm-last').value = '';
    const caseMatters = plan.c.id === SOL_ID || (plan.c.id === BTC_ID && !/^bc1/.test(plan.to));
    const pair = plan.checks.map((k) => k.pair).find(Boolean);
    const at = pair
      ? window.FW.alike.apart(pair.known, plan.to)
      : null; /* the last letters of a copy are those of the real one: what is typed then is where they differ */
    plan.ask = at && at.at >= 0 ? at.to[at.at] : plan.to.slice(-4);
    plan.boxed = plan.ask !== plan.to.slice(-4);
    $('#confirm-label').textContent = plan.boxed
      ? 'Type the 4 characters in the box, only if you are sure of this other address'
      : `Type the last 4 characters of the recipient address (${caseMatters ? 'case matters' : 'any case'})`;
    /* a name to keep: not for somebody who already has one, and never for a copy */ {
      const l = $('#contact-label');
      if (named !== plan.to) {
        l.value = '';
        named = plan.to;
      }
      const off = blocked || !!pair || !!mineAt(plan.to) || book.contacts.some((x) => x.address.toLowerCase() === plan.to.toLowerCase());
      l.closest('label').hidden = off;
      if (off) l.value = '';
    }
    $('#sign-btn').disabled = blocked;
    $('#sign-btn').textContent = blocked ? 'Blocked by Fort Check' : 'Sign and send';
    $('#password').value = '';
    $('#sign-error').textContent = '';
  }

  $('#back').addEventListener('click', () => show('form'));

  $('#sign-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#sign-error');
    err.textContent = '';
    if (!plan || plan.checks.some((k) => k.level === 'block')) return;
    if (plan.confirm) {
      const want = plan.ask;
      const got = $('#confirm-last').value.trim();
      if (
        plan.c.id === SOL_ID || (plan.c.id === BTC_ID && !/^bc1/.test(plan.to)) ? got !== want : got.toLowerCase() !== want.toLowerCase()
      ) {
        err.textContent = plan.boxed
          ? 'These are not the 4 characters in the box.'
          : 'The last 4 characters do not match. Check the address again.';
        return;
      }
    }
    const pw = $('#password').value;
    if (!pw && !window.FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      return;
    }
    setBusy(e.target, true);
    show('sending');
    try {
      const wallet = await window.FW.unlock.wallet(pw, me.address); // the password, or the 5-minute unlock
      $('#password').value = '';
      let hash;
      let explorer;
      if (plan.kind === 'evm') {
        const provider = window.FW.provider(plan.c.id);
        const signer = wallet.connect(provider);
        const base =
          plan.a.key === 'native'
            ? { to: plan.to, value: plan.amount }
            : {
                to: plan.a.address,
                data: new ethers.Interface(['function transfer(address,uint256) returns (bool)']).encodeFunctionData('transfer', [
                  plan.to,
                  plan.amount,
                ]),
              };
        const fee = plan.fees.eip1559
          ? { maxFeePerGas: plan.fees.maxFeePerGas, maxPriorityFeePerGas: plan.fees.maxPriorityFeePerGas, type: 2 }
          : { gasPrice: plan.fees.gasPrice, type: 0 };
        const tx = await signer.sendTransaction({ ...base, ...fee, gasLimit: plan.gas, chainId: plan.c.id });
        hash = tx.hash;
        explorer = `${plan.c.explorer}/tx/${hash}`;
        showSent(hash, explorer);
        provider
          .waitForTransaction(hash, 1, 180_000)
          .then((r) => setStatus(r && r.status === 1 ? 'confirmed' : 'failed'))
          .catch(() => setStatus('pending'));
      } else if (plan.kind === 'gasless') {
        // two orders in dollars, signed here: the payment and the network fee
        const t = { address: plan.offer.token, name: plan.offer.name, version: plan.offer.version };
        const dom = GL.domain(plan.c.id, t);
        const real = await evmRpc(plan.c.id, 'eth_call', [{ to: t.address, data: '0x3644e515' }, 'latest']); // DOMAIN_SEPARATOR()
        if (String(real).toLowerCase() !== ethers.TypedDataEncoder.hashDomain(dom).toLowerCase())
          throw new Error('This token does not sign the way it should. Nothing was sent.');
        const bad = GL.vet(plan.offer, {
          chainId: plan.c.id,
          token: plan.a.address,
          amount: plan.amount,
          balance: balanceOf(plan.c.id, plan.a.key),
          to: plan.to,
          me: me.address,
        });
        if (bad) throw new Error(bad);
        const two = GL.orders(plan.offer, {
          from: ethers.getAddress(me.address),
          to: ethers.getAddress(plan.to),
          amount: plan.amount,
          nonce: () => ethers.hexlify(ethers.randomBytes(32)),
        });
        const sign = async (o) => ({
          ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])),
          signature: await wallet.signTypedData(dom, GL.TYPES, o),
        });
        const body = { chainId: plan.c.id, token: plan.a.address, payment: await sign(two.payment), fee: await sign(two.fee) };
        const unsure = () => Object.assign(new Error(window.FW.UNSURE), { unsure: true });
        let r = null;
        let doubt = false;
        for (let n = 0; !r; n += 1) {
          // the same two orders again when the answer is lost: they can only happen once
          try {
            const x = await api('POST', '/api/gasless', body);
            if (!x.hash) throw new Error('an answer cut on the way');
            r = x;
          } catch (x) {
            const lost = x.offline || !x.status || (x.status >= 500 && !/Nothing was sent/.test(x.message));
            if (!lost && !doubt) throw x; // a clear answer: nothing has left
            if ((!lost && x.status !== 409) || n === 4) throw unsure();
            doubt = true;
            await new Promise((y) => {
              setTimeout(y, 1500 * (n + 1));
            });
          }
        }
        hash = r.hash;
        explorer = `${plan.c.explorer}/tx/${hash}`;
        showSent(hash, explorer);
        window.FW.provider(plan.c.id)
          .waitForTransaction(hash, 1, 180_000)
          .then((x) => setStatus(x && x.status === 1 ? 'confirmed' : 'failed'))
          .catch(() => setStatus('pending'));
      } else if (plan.kind === 'btc') {
        const k = window.FW.unlock.btc(wallet);
        if (k.address !== me.btcAddress) throw new Error('This password opened a different wallet. Nothing was sent.');
        const signed = BTC.sign(k.secret, plan.btc);
        let r = null;
        for (let n = 0; !r; n += 1) {
          // the same signed transaction again when the answer is lost: it can only happen once
          try {
            r = await api('POST', '/api/btc/broadcast', { hex: signed.hex });
          } catch (x) {
            if (/already|known/i.test(x.message)) {
              r = { txid: signed.txid };
              break;
            }
            if (!x.offline && !(x.status >= 500)) throw x;
            if (n === 4) throw Object.assign(new Error(window.FW.UNSURE), { unsure: true });
            await new Promise((y) => {
              setTimeout(y, 2000 * (n + 1));
            });
          }
        }
        hash = r.txid;
        explorer = `${plan.c.explorer}/tx/${hash}`;
        showSent(hash, explorer);
        $('#sent-status').textContent =
          'Sent to the Bitcoin network. The first confirmation usually comes within 10 to 30 minutes; your wallet page shows it.';
      } else {
        const sol = window.FW.unlock.sol(wallet);
        if (sol.address !== me.solAddress) throw new Error('This password opened a different wallet. Nothing was sent.');
        const { value } = await solRpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
        const s =
          plan.kind === 'spl'
            ? window.FWSol.signToken(sol.secret, { ...plan.spl, blockhash: value.blockhash })
            : window.FWSol.signTransfer(sol.secret, { from: sol.address, to: plan.to, lamports: plan.amount, blockhash: value.blockhash });
        hash = await window.FW.broadcast(
          'solana',
          'sendTransaction',
          [s.base64, { encoding: 'base64', preflightCommitment: 'confirmed' }],
          s.signature
        );
        explorer = `${plan.c.explorer}/tx/${hash}`;
        showSent(hash, explorer);
        pollSol(hash, 0);
      }
      const label = $('#contact-label').value.trim();
      if (label) api('POST', '/api/contacts', { address: plan.to, label }).catch(() => {});
    } catch (ex) {
      err.textContent = ex.shortMessage || ex.message;
      setBusy(e.target, false);
      if (ex.unsure) {
        plan = null;
        $('#sign-btn').disabled = true;
      } // it may have left: a second signature could pay twice
      show('review');
    }
  });

  async function tellAsk(hash) {
    // the person who asked is told; what counts is what our server reads on the network
    if (!ask || !hash) return;
    const out = $('#sent-ask');
    for (let i = 0; i < 8; i += 1) {
      try {
        const r = await api('POST', `/api/ask/${ask.id}/paid`, { chainId: plan.c.id, hash, name: $('#ask-name').value });
        if (r.state === 'paid') {
          out.textContent = `${ask.name} has been told that you paid.`;
          out.hidden = false;
          return;
        }
        if (r.state === 'no') return;
      } catch (x) {
        if (x.status && x.status < 500) return;
      }
      await new Promise((y) => {
        setTimeout(y, 4000 + i * 3000);
      });
    }
  }
  function showSent(hash, explorer) {
    tellAsk(hash).catch(() => {});
    $('#sent-hash').textContent = hash;
    const link = $('#sent-link');
    if (plan.c.explorer) link.href = explorer;
    else link.hidden = true;
    show('sent');
  }
  function setStatus(s) {
    $('#sent-title').textContent = s === 'confirmed' ? 'Transfer confirmed' : s === 'failed' ? 'Transfer failed' : 'Transfer sent';
    $('#sent-status').textContent =
      s === 'confirmed'
        ? 'The network confirmed your transfer.'
        : s === 'failed'
          ? 'The network rejected this transfer. Your funds did not move, except the fee.'
          : 'Still waiting for the network. You can leave this page.';
  }
  function pollSol(sig, n) {
    solRpc('getSignatureStatuses', [[sig]])
      .then((r) => {
        const st = r.value && r.value[0];
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized'))
          setStatus(st.err ? 'failed' : 'confirmed');
        else if (n < 30) setTimeout(() => pollSol(sig, n + 1), 2000);
        else setStatus('pending');
      })
      .catch(() => {
        if (n < 30) setTimeout(() => pollSol(sig, n + 1), 2000);
      });
  }

  /** reads the request, and says whose it is above the form */
  async function openAsk() {
    const say = (title, help) => {
      $('#ask-banner').hidden = false;
      $('#ask-title').textContent = title;
      $('#ask-help').textContent = help;
    };
    let a;
    try {
      a = await api('GET', `/api/ask/${askId}`);
    } catch (x) {
      say('This request does not exist any more', 'Ask for a new link if you still want to pay.');
      $('#ask-name-row').hidden = true;
      return;
    }
    if (a.state !== 'open') {
      say(a.state === 'done' ? 'This request was already paid' : 'This request is over', 'Nothing to pay here.');
      $('#ask-name-row').hidden = true;
      return;
    }
    if (a.mine) {
      say('This is your own request', 'Send its link to the person who pays.');
      $('#ask-name-row').hidden = true;
      return;
    }
    ask = a;
    say(
      `You pay ${a.said} to ${a.name}`,
      a.unit === 'USD'
        ? 'Choose the network and the dollars you want to use. We chose the best place for you when you have enough.'
        : 'Choose the network you want to use.'
    );
    $('#ask-note').textContent = a.note || '';
    $('#to').readOnly = true;
    $('#amount').readOnly = true;
    $('#max').hidden = true;
    if (a.reported) $('#ask-help').textContent = 'Several people reported this request. Do not pay it unless you are sure of who sent it.';
    try {
      $('#ask-name').value = localStorage.getItem('fw-ask-name') || '';
    } catch {
      /* private mode */
    }
  }
  /** where this person can pay from: enough money there, and the cheapest network first */
  let asked = '';
  function bestWay(sure) {
    // sure: every balance has been read
    const can = ask.ways.filter((w) => chainOf(w.chainId));
    const has = (w) => balanceOf(w.chainId, w.token) ?? 0n;
    const good =
      can.find(
        (w) =>
          has(w) >= BigInt(w.raw) &&
          ((balanceOf(w.chainId, 'native') ?? 0n) > 0n || glToken(chainOf(w.chainId), { key: w.token, address: w.token }))
      ) || can.find((w) => has(w) >= BigInt(w.raw));
    const pick = good || can.slice().sort((x, y) => toNum(has(y).toString(), y.decimals) - toNum(has(x).toString(), x.decimals))[0];
    if (!pick) return;
    $('#network').value = String(pick.chainId);
    fillAssets();
    $('#asset').value = pick.token;
    updateBalance();
    asked = asked || $('#ask-help').textContent;
    if (good) $('#ask-help').textContent = asked;
    else if (sure)
      $('#ask-help').textContent =
        ask.unit === 'USD'
          ? 'You do not have this amount in one place yet. Buy or swap some USDC first, or use the page of the request to pay with another wallet.'
          : `You do not have enough ${ask.unit} in one place yet.`;
  }

  (async () => {
    [me, chains] = await Promise.all([api('GET', '/api/me'), getChains()]);
    BTC_ID = chains.bitcoin ? chains.bitcoin.id : null;
    if (askId) await openAsk();
    all = [
      ...(me.address ? chains.chains : []),
      ...(chains.solana && me.solAddress ? [chains.solana] : []),
      ...(chains.bitcoin && me.btcAddress ? [chains.bitcoin] : []),
    ];
    if (ask) {
      all = ask.ways
        .map((w) => w.chainId)
        .filter((x, i, l) => l.indexOf(x) === i)
        .map((id) => all.find((c) => c.id === id))
        .filter(Boolean);
      if (!all.length) {
        $('#send-error').textContent = 'Activate this network on your wallet page first.';
        return;
      }
    }
    // 1. The form is usable at once: networks and assets come from the network list (instant).
    //    Balances are read across every network in the background (that can take several seconds).
    $('#network').replaceChildren(
      ...all.map((c) => {
        const o = el('option', '', c.name);
        o.value = String(c.id);
        return o;
      })
    );
    const want = new URLSearchParams(location.search).get('network');
    if (want && chainOf(want)) $('#network').value = want;
    fillAssets();
    const wantCoin = want ? new URLSearchParams(location.search).get('asset') : null;
    let asked2 = wantCoin;
    /** the coin of the link, as soon as it is in the list */ const seekCoin = () => {
      if (!asked2 || touched) return;
      const o = [...$('#asset').options].find((x) => x.value.toLowerCase() === asked2.toLowerCase());
      if (o) {
        $('#asset').value = o.value;
        asked2 = null;
      }
    };
    seekCoin();
    updateBalance();
    $('#balance-line').textContent = 'Balance: reading your balances…';
    $('#network').addEventListener('change', () => {
      touched = true;
      fillAssets();
      drawOwn();
    });
    $('#asset').addEventListener('change', () => {
      touched = true;
      updateBalance();
    });
    api('GET', '/api/address-book')
      .then((bk) => {
        book = bk;
        $('#contacts').replaceChildren(
          ...book.contacts.map((x) => {
            const o = el('option');
            o.value = x.address;
            o.label = x.label;
            return o;
          })
        );
        drawOwn();
        // a link of our own pages can fill in another wallet of the same person, by its reference: never an address, which a link from a stranger could carry
        const sis = new URLSearchParams(location.search).get('own');
        const w = sis && !ask && /^(main|[a-z2-9]{10})$/.test(sis) ? (book.own || []).find((x) => x.id === sis) : null;
        const to = w && ownOn(w, chainOf($('#network').value));
        if (to && !$('#to').value) {
          $('#to').value = to;
          $('#to').dispatchEvent(new Event('input', { bubbles: true }));
        }
      })
      .catch(() => {});

    // 2. Balances: the copy kept by the wallet page (up to 60 s old) comes back fast; then a fresh read.
    const apply = (pf, sure = false) => {
      const chainValue = new Map();
      const assetValue = new Map();
      heldTokens.clear();
      for (const row of pf.chains)
        for (const a of row.assets || []) {
          if (a.balance !== null) balances.set(balKey(row.chainId, a.token || 'native'), BigInt(a.balance));
          if (a.usd !== null && a.usd !== undefined) prices.set(balKey(row.chainId, a.token || 'native'), a.usd);
          const v = a.balance !== null && a.usd !== null && a.usd !== undefined ? toNum(a.balance, a.decimals) * a.usd : 0;
          chainValue.set(row.chainId, (chainValue.get(row.chainId) || 0) + v);
          assetValue.set(balKey(row.chainId, a.token || 'native'), v);
          if (a.token && a.balance !== null && (BigInt(a.balance) > 0n || a.ours))
            heldTokens.set(row.chainId, [
              ...(heldTokens.get(row.chainId) || []),
              { address: a.token, symbol: a.symbol, name: a.name, decimals: a.decimals, ours: !!a.ours, found: !!a.found },
            ]);
        }
      const F = pf.fort;
      if (F && !(heldTokens.get(F.chainId) || []).some((t) => t.ours))
        heldTokens.set(F.chainId, [
          { address: F.token, symbol: F.symbol, name: F.name, decimals: F.decimals, ours: true, found: false },
          ...(heldTokens.get(F.chainId) || []),
        ]); // its network has not answered yet: it is shown, and its amount follows
      if (ask && !touched) bestWay(sure);
      else if (!touched && !want && !$('#amount').value /* an amount that is already written belongs to the coin that was shown */) {
        // open on the network, then the asset, where the user holds the most
        const richest = all.map((c) => [c.id, chainValue.get(c.id) || 0]).sort((x, y) => y[1] - x[1])[0];
        if (richest && richest[1] > 0) $('#network').value = String(richest[0]);
        const keep = $('#asset').value;
        fillAssets();
        const c = chainOf($('#network').value);
        const best = assetsOf(c)
          .map((a) => [a.key, assetValue.get(balKey(c.id, a.key)) || 0])
          .sort((x, y) => y[1] - x[1])[0];
        if (best && best[1] > 0) $('#asset').value = best[0];
        else if ([...$('#asset').options].some((o) => o.value === keep)) $('#asset').value = keep;
      } else {
        const keep = $('#asset').value;
        fillAssets();
        if ([...$('#asset').options].some((o) => o.value === keep)) $('#asset').value = keep;
        seekCoin();
      }
      updateBalance();
      drawOwn();
    };
    api('GET', '/api/portfolio?quick=1')
      .then(apply)
      .catch(() => {})
      .then(() => api('GET', '/api/portfolio?fresh=1'))
      .then((pf) => {
        apply(pf, true);
        let n = 0;
        const again = () =>
          setTimeout(async () => {
            n += 1;
            const r = await api('GET', '/api/portfolio?quick=1').catch(() => null);
            if (r) apply(r, true);
            if (n < 10 && (!r || r.updating)) again();
          }, 2000);
        if (pf.updating) again();
      }) // the tokens of a wallet seen for the first time take a few seconds
      .catch(() => {
        if (!balances.size) $('#balance-line').textContent = 'Balance: unavailable right now. You can still send.';
      });
    window.FW.unlock.hint($('#password'));
  })().catch(() => {
    $('#send-error').textContent = 'Could not load your wallet. Reload the page.';
  });
})();
