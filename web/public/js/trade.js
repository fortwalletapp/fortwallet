'use strict';
// Swap & Bridge. Routes come from LI.FI through our server, always from and to the user's own wallets.
// The price updates as you type and refreshes every 30 seconds; Fort Check reviews the route before signing,
// and the wallet is unlocked only to sign, on this device.
(function () {
  const { $, api, fmtUnits, parseUnits, usd, getChains, setBusy } = window.FW;
  const { ethers } = window;
  const SOL_ID = 501;
  const REFRESH_S = 30;
  const NATIVE = { evm: '0x0000000000000000000000000000000000000000', sol: '11111111111111111111111111111111' };
  const root = $('#trade');
  if (!root) return;
  const QUICK = root.dataset.quick === '1'; // beside a chart, for one token already chosen (public/js/token.js)
  const tellPage = (what, more = {}) => {
    if (QUICK) document.dispatchEvent(new CustomEvent('fw:trade', { detail: { what, side: st.side, ...more } }));
  };
  const BUY = root.dataset.mode === 'buy'; // the "Buy a token" screen: one network, a pasted contract address
  const SLIP_MAX = BUY ? 0.2 : 0.03;
  const SLIP_KEY = BUY ? 'fw-slippage-buy' : 'fw-slippage';
  /** one step at a time. The next ones are shorter than the form: they are read from their top, and whoever comes back finds the form where they left it (seen in a film of 1 January: the foot of the page showed for half a second) */
  let was = 0;
  const show = (step) => {
    const o = root.querySelector('[data-step]:not([hidden])');
    const from = o && o.dataset.step;
    if (from === 'form' && step !== 'form') was = window.scrollY;
    root.querySelectorAll('[data-step]').forEach((e) => {
      e.hidden = e.dataset.step !== step;
    });
    if (QUICK || from === step) return;
    if (step === 'form') {
      if (was) window.scrollTo({ top: was, behavior: 'instant' });
      was = 0;
      return;
    }
    const t = root.getBoundingClientRect().top - 84;
    if (t < 0) window.scrollTo({ top: Math.max(0, window.scrollY + t), behavior: 'instant' });
  };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const ERC20 = new ethers.Interface([
    'function approve(address,uint256) returns (bool)',
    'function allowance(address,address) view returns (uint256)',
    'function balanceOf(address) view returns (uint256)',
  ]);

  let me;
  let chains;
  let cfg;
  let byId = new Map();
  const lists = new Map();
  const extra = new Map();
  let plan = null;
  // what the form shows: tokens chosen on each side, the live quote, slippage, amount typed in tokens or dollars
  const st = {
    side: 'buy',
    from: null,
    to: null,
    quote: null,
    quoteAt: 0,
    quoteKey: '',
    seq: 0,
    loading: false,
    error: '',
    slippage: BUY ? 0.03 : 0.005,
    usdMode: false,
    invert: false,
    balance: null,
    auto: 4,
    info: null,
  };
  try {
    const s = Number(localStorage.getItem(SLIP_KEY));
    if (s >= 0.001 && s <= SLIP_MAX) st.slippage = s;
  } catch {
    /* private mode */
  }

  const rpc = async (id, method, params = []) => {
    const r = await window.FW.net(id === SOL_ID ? '/api/rpc/solana' : `/api/rpc/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const j = await r.json();
    if (j.error) throw new Error(window.FW.brief(j.error.message));
    return j.result;
  };
  const own = (id) => (id === SOL_ID ? me.solAddress : me.address);
  const nativeOf = (id) => (id === SOL_ID ? NATIVE.sol : (byId.get(id) || {}).nativeAlias || NATIVE.evm); // Celo: the coin is itself a token contract
  const isNative = (id, addr) => String(addr).toLowerCase() === nativeOf(id).toLowerCase();
  const sameAddr = (id, a, b) => (id === SOL_ID ? a === b : String(a).toLowerCase() === String(b).toLowerCase());
  const short = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || '');
  const fromId = () => Number($('#from-chain').value);
  const toId = () => Number($('#to-chain').value);
  const isBridge = () => fromId() !== toId();
  const pct = (x, d = 2) => `${(x * 100).toFixed(d).replace(/\.?0+$/, '')}%`;
  const num = (raw, dec) => Number(ethers.formatUnits(BigInt(raw), dec));
  const nice = (x) =>
    x === 0
      ? '0'
      : x >= 1000
        ? x.toLocaleString('en-US', { maximumFractionDigits: 2 })
        : x >= 1
          ? x.toLocaleString('en-US', { maximumFractionDigits: 4 })
          : x.toPrecision(4).replace(/\.?0+$/, '');
  const money = (n) => (n > 0 && n < 0.01 ? '<$0.01' : usd(n));

  // ---------------- tokens ----------------
  async function tokens(id) {
    if (!lists.has(id)) {
      const { tokens: t } = await api('GET', `/api/trade/tokens?chain=${id}`);
      const nat = t.find((x) => isNative(id, x.address));
      const usdc = t.filter((x) => x.symbol === 'USDC');
      const rest = t.filter((x) => !isNative(id, x.address) && x.symbol !== 'USDC');
      // the route service rates tokens: anything not "verified" is shown as UNVERIFIED and checked by Fort Check
      lists.set(
        id,
        [...(nat ? [nat] : []), ...usdc, ...rest].map((x) => ({
          ...x,
          unverified: !isNative(id, x.address) && x.verificationStatus !== undefined && x.verificationStatus !== 'verified',
        }))
      );
    }
    return [...lists.get(id), ...(extra.get(id) || [])];
  }
  const tokenInfo = (id, addr) => [...(lists.get(id) || []), ...(extra.get(id) || [])].find((x) => sameAddr(id, x.address, addr));

  // A token's mark: its logo with the network's icon (FW.tokenMark). The server picks the logo: for an unverified token only
  // its own picture (DexScreener, LI.FI) and never one that copies a known token; flagged tokens get plain letters.
  // The red exclamation mark and the UNVERIFIED tag stay next to it either way.
  function monogram(t, chainId) {
    return FW.tokenMark({ chain: byId.get(chainId), address: t.address, symbol: t.symbol, unverified: !!t.flagged, extraClass: 'sw-mono' });
  }
  function tick() {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('class', 'sw-tick');
    s.innerHTML =
      '<circle cx="8" cy="8" r="7.2" fill="currentColor" opacity=".9"/><path d="M4.8 8.2l2.1 2.1 4.3-4.5" fill="none" stroke="#0F1113" stroke-width="1.6"/>';
    const t = el('title', '', 'On the verified token lists');
    s.prepend(t);
    return s;
  }
  // the red exclamation mark shown on every token that is not verified on its network
  function bang(title) {
    const b = el('span', 'sw-bang', '!');
    b.title = title;
    b.setAttribute('role', 'img');
    b.setAttribute('aria-label', title);
    return b;
  }
  function setTokenButton(btn, t, chainId) {
    btn.dataset.address = t ? t.address : '';
    if (!t) {
      btn.replaceChildren(el('span', 'sw-sym', 'Choose'));
      return;
    }
    btn.replaceChildren(
      monogram(t, chainId),
      el('span', 'sw-sym', t.symbol),
      ...(t.unverified || t.flagged
        ? [
            bang(t.flagged ? 'Flagged as risky' : 'Not verified on this network'),
            el('span', 'sw-unv', t.flagged ? 'FLAGGED' : 'UNVERIFIED'),
          ]
        : [tick()])
    );
    btn.setAttribute('aria-label', `${t.symbol} on ${byId.get(chainId)?.name || ''}. Change token`);
  }
  function setSide(side, t) {
    st[side] = t;
    setTokenButton($(side === 'from' ? '#from-token' : '#to-token'), t, side === 'from' ? fromId() : toId());
    if (side === 'to') $('#to-token-addr').textContent = t && !isNative(toId(), t.address) ? short(t.address) : '';
    if (side === 'from') showBalance();
    changed();
  }

  // ---------------- what the user holds (same list as the wallet page) ----------------
  // What is ready comes at once, the slow networks follow: nobody waits for all of them before the form can be used
  let held = null;
  let heldJob = null;
  let heldNo = 0;
  function holdings() {
    if (held) return Promise.resolve(held);
    if (heldJob) return heldJob;
    const no = (heldNo += 1);
    const again = (n) =>
      setTimeout(async () => {
        if (no !== heldNo) return;
        const pf = await api('GET', '/api/portfolio?quick=1').catch(() => null);
        if (no !== heldNo) return;
        if (pf) {
          bagOf(pf);
          if (BUY) fillPay().catch(() => {});
        }
        if ((!pf || pf.updating) && n < 9) again(n + 1);
      }, 2000);
    heldJob = api('GET', '/api/portfolio?quick=1')
      .then((pf) => {
        if (pf.updating) again(0);
        return bagOf(pf);
      })
      .finally(() => {
        heldJob = null;
      });
    return heldJob;
  }
  function bagOf(pf) {
    const m = new Map();
    for (const row of pf.chains)
      for (const a of row.assets) {
        if (!a.balance || BigInt(a.balance) === 0n) continue;
        const addr = a.token || nativeOf(row.chainId);
        const n = Number(ethers.formatUnits(BigInt(a.balance), a.decimals));
        m.set(`${row.chainId}|${addr.toLowerCase()}`, {
          amount: fmtUnits(a.balance, a.decimals, 6),
          v: a.usd === null || a.usd === undefined ? null : n * a.usd,
        });
      }
    held = m;
    return m;
  }

  // ---------------- token picker ----------------
  let pickFor = null;
  function openPicker(side) {
    pickFor = side;
    $('#tk-search').value = '';
    $('#tk-note').textContent = '';
    $('#tk-title').textContent = `${side === 'from' ? 'Pay with' : 'Receive'} on ${byId.get(side === 'from' ? fromId() : toId()).name}`;
    $('#tk-sheet').hidden = false;
    renderPicker();
    $('#tk-search').focus();
  }
  const closePicker = () => {
    $('#tk-sheet').hidden = true;
    pickFor = null;
  };
  async function renderPicker() {
    const id = pickFor === 'from' ? fromId() : toId();
    const q = $('#tk-search').value.trim();
    let list = await tokens(id).catch(() => []);
    if (q) {
      const ql = q.toLowerCase();
      list = list.filter(
        (t) =>
          t.symbol.toLowerCase().includes(ql) ||
          String(t.name || '')
            .toLowerCase()
            .includes(ql) ||
          sameAddr(id, t.address, q)
      );
    }
    const h = await holdings().catch(() => new Map());
    const mine = (t) => h.get(`${id}|${String(t.address).toLowerCase()}`);
    list = [...list.filter(mine).sort((a, b) => (mine(b).v || 0) - (mine(a).v || 0)), ...list.filter((t) => !mine(t))];
    $('#tk-list').replaceChildren(
      ...list.slice(0, 120).map((t) => {
        const li = el('li');
        const b = el('button');
        b.type = 'button';
        b.dataset.address = t.address;
        const txt = el('span', 'sw-tk-txt');
        const s = el('strong', '', t.symbol);
        s.append(t.unverified || t.flagged ? el('span', 'sw-unv', t.flagged ? 'FLAGGED' : 'UNVERIFIED') : tick());
        txt.append(s, el('span', '', `${t.name || ''}${isNative(id, t.address) ? '' : ` · ${short(t.address)}`}`));
        b.append(monogram(t, id), txt);
        const m = mine(t);
        if (m) {
          const r = el('span', 'sw-tk-bal');
          r.append(el('strong', '', m.amount), el('span', '', m.v === null ? '' : usd(m.v)));
          b.append(r);
        }
        b.addEventListener('click', () => {
          const side = pickFor;
          closePicker();
          setSide(side, t);
          if (BUY && side === (st.side === 'sell' ? 'to' : 'from')) {
            const sel = $('#b-pay');
            if (![...sel.options].some((o) => o.value === t.address)) {
              const o = el('option', '', t.symbol);
              o.value = t.address;
              sel.append(o);
            }
            sel.value = t.address;
          }
        });
        li.append(b);
        return li;
      })
    );
    const looksAddr = id === SOL_ID ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q) : /^0x[0-9a-fA-F]{40}$/.test(q);
    if (!list.length && looksAddr) {
      $('#tk-note').textContent = 'Looking up this contract…';
      try {
        const { token, listed, status } = await api('GET', `/api/trade/token?chain=${id}&address=${encodeURIComponent(q)}`);
        if (!tokenInfo(id, token.address))
          extra.set(id, [...(extra.get(id) || []), { ...token, unverified: !listed, flagged: status === 'flagged' }]);
        $('#tk-note').textContent =
          status === 'flagged'
            ? "Flagged as risky by the route service's security checks. Do not buy unless you are sure."
            : listed
              ? ''
              : 'Not on the verified lists. Anyone can create a token with any name: Fort Check will warn you before you buy.';
        if ($('#tk-search').value.trim() === q) renderPicker();
      } catch (e) {
        $('#tk-note').textContent = e.message;
      }
    } else if (!list.length) $('#tk-note').textContent = q ? 'No token found. Paste its contract address to look it up.' : '';
  }
  $('#from-token').addEventListener('click', () => (BUY && st.side === 'sell' ? $('#b-ca').focus() : openPicker('from')));
  $('#to-token').addEventListener('click', () => (BUY && st.side !== 'sell' ? $('#b-ca').focus() : openPicker('to')));
  $('#tk-close').addEventListener('click', closePicker);
  let searchT;
  $('#tk-search').addEventListener('input', () => {
    clearTimeout(searchT);
    searchT = setTimeout(renderPicker, 200);
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePicker();
      $('#slip-sheet').hidden = true;
    }
  });
  [$('#tk-sheet'), $('#slip-sheet')].forEach((s) =>
    s.addEventListener('click', (e) => {
      if (e.target === s) {
        s.hidden = true;
        pickFor = null;
      }
    })
  );

  // ---------------- balance, amount, dollars ----------------
  async function balance(id, addr) {
    if (id === SOL_ID) {
      if (isNative(id, addr)) return BigInt((await rpc(id, 'getBalance', [me.solAddress, { commitment: 'confirmed' }])).value);
      const r = await rpc(id, 'getTokenAccountsByOwner', [
        me.solAddress,
        { mint: addr },
        { encoding: 'jsonParsed', commitment: 'confirmed' },
      ]);
      return (r.value || []).reduce((n, a) => n + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
    }
    if (addr === NATIVE.evm || isNative(id, addr)) return BigInt(await rpc(id, 'eth_getBalance', [me.address, 'latest']));
    const r = await rpc(id, 'eth_call', [{ to: addr, data: ERC20.encodeFunctionData('balanceOf', [me.address]) }, 'latest']);
    return BigInt(r === '0x' ? 0 : r);
  }
  async function showBalance() {
    const t = st.from;
    st.balance = null;
    if (!t) return;
    $('#from-balance').textContent = '…';
    try {
      const b = await balance(fromId(), t.address);
      if (st.from !== t) return;
      st.balance = b;
      $('#from-balance').textContent = `${fmtUnits(b, t.decimals, 6)} ${t.symbol}`;
      if (st.part && st.share) st.share(st.part);
    } catch {
      $('#from-balance').textContent = 'Balance unavailable';
    }
    renderButton();
  }
  const price = (t) => (t && t.priceUSD ? Number(t.priceUSD) : 0);
  // The amount in the token's smallest unit, whether the user types tokens or dollars. Dollars are turned into tokens once for each price asked: every answer brings a new price of the
  // token paid, which would change the amount, and make that very answer look outdated.
  let pinned = null;
  function amountRaw() {
    const t = st.from;
    const v = $('#amount').value.trim();
    if (!t || !v) return null;
    if (!st.usdMode) return parseUnits(v, t.decimals);
    const d = Number(window.FW.readNum(v));
    const p = price(t);
    if (!(d > 0) || !p) return null;
    if (pinned && pinned.v === v && pinned.t === t.address && pinned.c === fromId()) return pinned.raw;
    pinned = { v, t: t.address, c: fromId(), raw: parseUnits((d / p).toFixed(Math.min(t.decimals, 12)), t.decimals) };
    return pinned.raw;
  }
  /** beside a chart, amounts are typed in dollars as long as nobody chose otherwise */
  function dollars() {
    if (!QUICK || $('#amount').value || !price(st.from)) return;
    st.usdMode = true;
    $('#amount').placeholder = '0';
    showFromUsd();
  }
  function showFromUsd() {
    $('#amount').parentElement.dataset.usd = st.usdMode ? '1' : '';
    const raw = amountRaw();
    const t = st.from;
    if (st.usdMode) $('#from-usd').textContent = raw ? `${fmtUnits(raw, t.decimals, 6)} ${t.symbol}` : `0 ${t ? t.symbol : ''}`;
    else $('#from-usd').textContent = raw && price(t) ? money(num(raw, t.decimals) * price(t)) : '$0.00';
  }
  $('#usd-toggle').addEventListener('click', () => {
    const t = st.from;
    if (!t) return;
    if (!st.usdMode && !price(t)) {
      $('#trade-error').textContent = `No dollar price for ${t.symbol}: type the amount in ${t.symbol}.`;
      return;
    }
    const raw = amountRaw();
    st.usdMode = !st.usdMode;
    $('#amount').value = raw ? (st.usdMode ? (num(raw, t.decimals) * price(t)).toFixed(2) : ethers.formatUnits(raw, t.decimals)) : '';
    $('#amount').setAttribute('aria-label', st.usdMode ? 'Amount you pay, in US dollars' : 'Amount you pay');
    $('#amount').placeholder = st.usdMode ? '$0' : '0';
    showFromUsd();
  });
  $('#max').addEventListener('click', () => {
    const t = st.from;
    if (!t || st.balance === null) return;
    let v = st.balance;
    if (isNative(fromId(), t.address)) v -= fromId() === SOL_ID ? 3_000_000n : v / 50n; // keep some for network fees
    if (v < 0n) v = 0n;
    st.usdMode = false;
    $('#amount').placeholder = '0';
    $('#amount').value = ethers.formatUnits(v, t.decimals);
    changed();
  });
  $('#amount').addEventListener('input', () => changed());

  $('#flip').addEventListener('click', async () => {
    const a = $('#from-chain').value;
    const b = $('#to-chain').value;
    const f = st.from;
    const t = st.to;
    $('#from-chain').value = b;
    $('#to-chain').value = a;
    await Promise.all([tokens(Number(b)), tokens(Number(a))]).catch(() => {});
    st.usdMode = false;
    $('#amount').placeholder = '0';
    if (st.quote && st.to) $('#amount').value = ethers.formatUnits(BigInt(st.quote.estimate.toAmount), st.to.decimals);
    st.from = t;
    st.to = f;
    setTokenButton($('#from-token'), t, fromId());
    setTokenButton($('#to-token'), f, toId());
    $('#to-token-addr').textContent = f && !isNative(toId(), f.address) ? short(f.address) : '';
    showBalance();
    changed();
  });

  // ---------------- slippage ----------------
  let slipDraft = st.slippage;
  function slipNote(s) {
    if (s < 0.003) return 'Very low: the trade may be cancelled if the price moves a little.';
    if (s > 0.05)
      return 'Very high: you may receive up to this much less than the estimate. Only for tokens that take a tax on every trade.';
    if (s > 0.01) return 'High: you may receive up to this much less than the estimate. Use only for volatile tokens.';
    return '';
  }
  function renderSlip() {
    $('#slip-presets')
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.slip) === slipDraft)));
    $('#slip-note').textContent = slipNote(slipDraft);
    $('#slip-note').className = `small ${slipDraft > 0.01 ? 'sw-warn' : 'muted'}`;
  }
  const openSlip = () => {
    slipDraft = st.slippage;
    $('#slip-custom').value = '';
    renderSlip();
    $('#slip-sheet').hidden = false;
  };
  $('#open-slippage').addEventListener('click', openSlip);
  $('#d-slip').addEventListener('click', openSlip);
  $('#slip-presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-slip]');
    if (!b) return;
    slipDraft = Number(b.dataset.slip);
    $('#slip-custom').value = '';
    renderSlip();
  });
  $('#slip-custom').addEventListener('input', () => {
    const v = Number(window.FW.readNum($('#slip-custom').value));
    if (v >= 0.1 && v <= SLIP_MAX * 100) {
      slipDraft = Math.round(v * 100) / 10000;
      renderSlip();
    } else {
      $('#slip-note').textContent = `Choose between 0.1% and ${SLIP_MAX * 100}%.`;
      $('#slip-note').className = 'small sw-bad';
    }
  });
  $('#slip-close').addEventListener('click', () => {
    $('#slip-sheet').hidden = true;
  });
  $('#slip-save').addEventListener('click', () => {
    const v = $('#slip-custom').value.trim();
    if (v && !(Number(v.replace(',', '.')) >= 0.1 && Number(v.replace(',', '.')) <= SLIP_MAX * 100)) return;
    st.slippage = slipDraft;
    try {
      localStorage.setItem(SLIP_KEY, String(st.slippage));
    } catch {
      /* ignore */
    }
    $('#slip-sheet').hidden = true;
    changed(true);
  });

  // ---------------- live quote ----------------
  let quoteT;
  let tickT;
  function changed(now) {
    st.auto = 4;
    showFromUsd();
    $('#trade-error').textContent = '';
    $('#sw-title').textContent = BUY ? 'Buy a token' : isBridge() ? 'Bridge' : 'Swap';
    gasRow();
    clearTimeout(quoteT);
    quoteT = setTimeout(fetchQuote, now ? 0 : 450);
    const raw = amountRaw();
    if (!raw || !st.from || !st.to) {
      st.quote = null;
      st.quoteKey = '';
      renderQuote();
    } else {
      $('#out-amount').classList.add('loading');
    }
    renderButton();
  }
  function key(raw) {
    return [fromId(), toId(), st.from && st.from.address, st.to && st.to.address, raw, st.slippage, gasPart(raw) ? 'gas' : ''].join('|');
  } // not the exact part: it follows the price, and would make every answer look outdated
  // "also bring about $1 of the other network's coin": part of the amount paid, asked as such to the route service
  function gasPart(raw) {
    if (BUY || !st.gas || !raw || !isBridge() || !st.from || !st.to || isNative(toId(), st.to.address) || !(st.from.priceUSD > 0))
      return null;
    const v = (BigInt(Math.round((1 / st.from.priceUSD) * 1e9)) * 10n ** BigInt(st.from.decimals)) / 1_000_000_000n;
    return v > 0n && v * 3n <= raw ? v : null;
  }
  let gasSeen = '';
  function gasRow() {
    const row = $('#gas-row');
    if (!row) return;
    const c = byId.get(toId());
    const on =
      isBridge() &&
      c &&
      st.to &&
      !isNative(toId(), st.to.address) &&
      !c.custom &&
      !(cfg.direct || []).includes(toId()) &&
      ![fromId(), toId()].includes(6714);
    row.hidden = !on;
    if (!on) return;
    $('#gas-text').textContent = `Also bring about $1 of ${c.symbol}, to pay the fees on ${c.name}`;
    if (gasSeen !== String(c.id)) {
      gasSeen = String(c.id);
      const id = c.id;
      st.gas = false;
      $('#gas-on').checked = false;
      balance(id, NATIVE[id === SOL_ID ? 'sol' : 'evm'])
        .then((b) => {
          if (b === 0n && toId() === id && isBridge()) {
            st.gas = true;
            $('#gas-on').checked = true;
            changed(true);
          }
        })
        .catch(() => {});
    } // nothing there yet: what arrives could not be moved
  }
  async function getQuote(raw) {
    const qs = new URLSearchParams({
      fromChain: fromId(),
      toChain: toId(),
      fromToken: st.from.address,
      toToken: st.to.address,
      fromAmount: raw.toString(),
      slippage: st.slippage,
      ...(gasPart(raw) ? { gas: gasPart(raw).toString() } : {}),
    });
    const { quote, fortWalletFee, holder } = await api('GET', `/api/trade/quote?${qs}`);
    if (!quote.direct && fortWalletFee !== undefined && cfg) {
      cfg.fee = fortWalletFee;
      cfg.holder = holder || null;
    } // decided again for each price
    // the route service knows current prices: keep them for the dollar figures
    if (quote.action.fromToken.priceUSD) st.from.priceUSD = Number(quote.action.fromToken.priceUSD);
    if (quote.action.toToken.priceUSD) st.to.priceUSD = Number(quote.action.toToken.priceUSD);
    return quote;
  }
  async function fetchQuote(force) {
    if (force) pinned = null;
    const raw = amountRaw();
    if (anubisWay()) {
      st.quote = null;
      st.quoteKey = '';
      st.error = '';
      st.loading = false;
      renderQuote();
      renderButton();
      return;
    }
    if (!raw || raw <= 0n || !st.from || !st.to) return;
    if (!isBridge() && sameAddr(fromId(), st.from.address, st.to.address)) {
      st.error = 'Choose a different token to receive.';
      st.quote = null;
      renderQuote();
      renderButton();
      return;
    }
    if (st.balance !== null && raw > st.balance) {
      st.quote = null;
      st.quoteKey = '';
      renderQuote();
      renderButton();
      return;
    } // no price needed
    const k = key(raw);
    if (!force && k === st.quoteKey && Date.now() - st.quoteAt < REFRESH_S * 1000) {
      st.seq += 1;
      st.loading = false;
      $('#out-amount').classList.remove('loading');
      renderButton();
      return;
    } // back to a price already known: an answer still on its way is for something else
    const my = ++st.seq;
    st.loading = true;
    st.error = '';
    renderButton();
    try {
      const quote = await getQuote(raw);
      if (my !== st.seq) return;
      st.quote = quote;
      st.quoteAt = Date.now();
      st.quoteKey = k;
    } catch (e) {
      if (my !== st.seq) return;
      st.quote = null;
      st.quoteKey = '';
      st.error = e.message;
    }
    st.loading = false;
    renderQuote();
    renderButton();
    showFromUsd();
  }
  // countdown to the next price refresh (only while the form is on screen)
  function countdown() {
    clearInterval(tickT);
    tickT = setInterval(() => {
      if (!st.quote || $('[data-step=form]').hidden || document.hidden) return;
      const left = Math.max(0, REFRESH_S - Math.floor((Date.now() - st.quoteAt) / 1000));
      if (left === 0 && st.auto <= 0) {
        $('#timer').textContent = 'paused';
        return;
      }
      $('#timer').textContent = `0:${String(left).padStart(2, '0')}`;
      if (left === 0 && !st.loading) {
        st.auto -= 1;
        fetchQuote(true);
      }
    }, 1000);
  }

  // Anubis Chain is reached only through its own bridge page: the button leads there, already filled in, instead of a dead end
  function anubisWay() {
    const out = fromId() === 6714;
    const other = out ? toId() : fromId();
    if (BUY || !isBridge() || ![fromId(), toId()].includes(6714) || !(cfg.anubis || []).length) return null;
    const ok = cfg.anubis.includes(other);
    const sym = st.from && (st.from.symbol === 'gasDAI' ? 'DAI' : st.from.symbol);
    const fits = ['DAI', 'USDT', 'USDC'].includes(sym);
    const qs = new URLSearchParams({
      dir: out ? 'out' : 'in',
      ...(ok ? { net: other } : {}),
      token: fits ? sym : 'DAI',
      ...(ok && fits && amountRaw() ? { amount: $('#amount').value.trim() } : {}),
    });
    return {
      href: `/app/anubis?${qs}`,
      note: `${!ok ? 'The bridge of Anubis Chain works only with Ethereum, BNB Chain and Polygon.' : !fits ? 'The bridge of Anubis Chain takes only DAI, USDT and USDC. Swap to DAI first.' : `Anubis Chain has its own bridge. It gives the same token on the other side (${sym} for ${sym}), and its risks are shown before you sign.`}`,
    };
  }
  /** a long amount is written smaller, never cut: on a telephone, "158.96…" says nothing of what one receives */
  const fit = () => {
    for (const e of [$('#amount'), $('#out-amount')]) {
      e.style.fontSize = '';
      const w = e.clientWidth;
      const full = e.scrollWidth;
      if (w && full > w + 1) e.style.fontSize = `${Math.max(14, Math.floor((parseFloat(getComputedStyle(e).fontSize) * w) / full))}px`;
    }
  };
  addEventListener('resize', fit);
  function renderButton() {
    fit();
    const way = anubisWay();
    if (way) {
      const g = $('#go');
      g.textContent = 'Continue to the Anubis bridge';
      g.disabled = false;
      $('#trade-error').textContent = '';
      $('#fee-line').textContent = way.note;
      $('#out-amount').classList.remove('loading');
      return;
    }
    const b = $('#go');
    const raw = amountRaw();
    const t = st.from;
    let text = BUY ? (st.side === 'sell' ? 'Review the sale' : 'Review the purchase') : isBridge() ? 'Review bridge' : 'Review swap';
    let off = false;
    if (BUY && !(st.side === 'sell' ? st.from : st.to)) {
      text = QUICK ? 'Reading the token…' : 'Paste a token address';
      off = true;
    } else if (!st.from || !st.to) {
      text = 'Choose tokens';
      off = true;
    } else if (!raw || raw <= 0n) {
      text = window.FW.unclear($('#amount').value) ? 'Write the amount without a comma' : 'Enter an amount';
      off = true;
    } else if (st.balance !== null && raw > st.balance) {
      text = `Not enough ${t.symbol}`;
      off = true;
    } else if (st.loading || (st.quote && st.quoteKey !== key(raw))) {
      text = 'Updating the price…';
      off = true;
    } else if (!st.quote) {
      text = st.error ? (/^No connection/.test(st.error) ? 'No connection' : 'No route available') : 'Finding the best price…';
      off = true;
    }
    b.textContent = text;
    b.disabled = off;
    if (QUICK) $('#tk-fund').hidden = !(st.side === 'buy' && st.balance !== null && (st.balance === 0n || (raw && raw > st.balance)));
    if (st.error && !st.loading) $('#trade-error').textContent = st.error;
  }

  function feeLines(q) {
    return (q.estimate.feeCosts || []).map((f) => {
      const name = /integrator/i.test(f.name) ? 'Fort Wallet fee' : f.name.replace(/^LIFI Fixed Fee$/i, 'Routing fee (LI.FI)');
      return `${name}${f.percentage ? ` ${pct(Number(f.percentage))}` : ''}${f.amountUSD ? ` (${money(Number(f.amountUSD))})` : ''}${f.included === false ? ', paid on top' : ''}`;
    });
  }
  const routeSteps = (q) => (q.includedSteps || []).filter((s) => s.type !== 'protocol');
  const stepName = (s) => (s.toolDetails ? s.toolDetails.name : s.tool);
  function impactOf(q) {
    const e = q.estimate;
    if (q.direct) return e.priceImpact === null || e.priceImpact === undefined ? null : e.priceImpact;
    /* measured on the pools themselves */ const a = Number(e.fromAmountUSD || 0);
    const b = Number(e.toAmountUSD || 0);
    if (!(a > 0) || !(b > 0)) return null;
    const fees = (e.feeCosts || []).filter((f) => f.included !== false).reduce((n, f) => n + Number(f.amountUSD || 0), 0);
    return Math.max(0, (a - fees - b) / a);
  }
  function minutes(s) {
    if (!s || s < 60) return 'under a minute';
    const m = Math.round(s / 60);
    return m < 60 ? `about ${m} minute${m > 1 ? 's' : ''}` : `about ${Math.round(m / 60)} hour(s)`;
  }

  // network fee in dollars when the price of the coin is known, else in the coin itself
  function gasText(q) {
    const g = q.estimate.gasCosts || [];
    const d = g.reduce((n, x) => n + Number(x.amountUSD || 0), 0);
    if (d || !q.direct || !g[0]) return money(d);
    const v = num(g[0].amount || 0, 18);
    return `${v < 0.0001 ? '<0.0001' : nice(v)} ${byId.get(fromId()).symbol}`;
  }
  function feeLine(q) {
    const h = cfg.holder;
    if (q && q.direct)
      $('#fee-line').textContent =
        `Straight to ${q.direct.name}: no Fort Wallet fee, no routing fee. The exchange keeps its usual fee, already in the price.`;
    else if ((cfg.direct || []).includes(fromId()))
      $('#fee-line').textContent = 'No Fort Wallet fee and no routing fee on this network. Network fees go to the blockchain.';
    else if (h && h.fee !== null && cfg.fee)
      $('#fee-line').textContent =
        `Includes a ${pct(cfg.fee, 2)} Fort Wallet fee, lowered because you hold ${h.name}, and a 0.25% routing fee. Network fees go to the blockchain.`;
    else if (!cfg.fee && h)
      $('#fee-line').textContent =
        `No Fort Wallet fee: you hold ${h.name}. Includes a 0.25% routing fee (LI.FI). Network fees go to the blockchain.`;
    else
      $('#fee-line').textContent = cfg.fee
        ? `Includes a ${pct(cfg.fee, 2)} Fort Wallet fee and a 0.25% routing fee. Network fees go to the blockchain.`
        : 'Includes a 0.25% routing fee (LI.FI). Network fees go to the blockchain.';
  }
  function renderQuote() {
    const q = st.quote;
    const out = $('#out-amount');
    out.classList.toggle('loading', st.loading);
    if (!q) {
      feeLine(null);
      out.textContent = st.loading ? '…' : '0';
      $('#to-usd').textContent = '$0.00';
      $('#details').hidden = true;
      return;
    }
    const e = q.estimate;
    const ft = st.from;
    const tt = st.to;
    out.textContent = nice(num(e.toAmount, tt.decimals));
    fit();
    $('#to-usd').textContent = e.toAmountUSD ? money(Number(e.toAmountUSD)) : '';
    const fa = num(e.fromAmount, ft.decimals);
    const ta = num(e.toAmount, tt.decimals);
    $('#rate').textContent = st.invert
      ? `1 ${tt.symbol} = ${nice(fa / ta)} ${ft.symbol}`
      : `1 ${ft.symbol} = ${nice(ta / fa)} ${tt.symbol}`;
    const gas = (e.gasCosts || []).reduce((n, g) => n + Number(g.amountUSD || 0), 0);
    feeLine(q);
    $('#d-gas').replaceChildren(el('span', '', gasText(q)), el('span', 'sw-chip', byId.get(fromId()).symbol));
    $('#d-slip').textContent = pct(Number(q.action.slippage));
    $('#d-min').textContent = `${nice(num(e.toAmountMin, tt.decimals))} ${tt.symbol}`;
    const imp = impactOf(q);
    $('#d-impact').textContent = imp === null ? 'Unknown' : pct(imp);
    $('#d-impact').className = imp === null ? 'sw-warn' : imp > 0.1 ? 'sw-bad' : imp > 0.03 ? 'sw-warn' : '';
    $('#d-fees').textContent = [...feeLines(q), `network ${gasText(q)}`].join(' · ');
    $('#d-route').textContent = routeSteps(q).map(stepName).join(' → ') || stepName(q);
    const bridge = isBridge();
    root.querySelectorAll('[data-bridge]').forEach((r) => {
      r.hidden = !bridge;
    });
    if (bridge) {
      const cross = routeSteps(q).find((s) => s.type === 'cross') || q;
      $('#d-bridge').textContent = stepName(cross);
      $('#d-time').textContent = minutes(e.executionDuration);
      $('#d-path').replaceChildren(FW.netLabel(byId.get(fromId())), document.createTextNode(' → '), FW.netLabel(byId.get(toId())));
      $('#d-dest').textContent = `Your wallet ${short(own(toId()))}`;
      $('#d-dest').title = own(toId());
      $('#d-steps').replaceChildren(
        ...routeSteps(q).map((s) => {
          const a = s.action || {};
          const fc = byId.get(a.fromChainId === 1151111081099710 ? SOL_ID : a.fromChainId);
          const tc = byId.get(a.toChainId === 1151111081099710 ? SOL_ID : a.toChainId);
          const verb = s.type === 'cross' ? 'Bridge' : 'Swap';
          return el(
            'li',
            '',
            `${verb} ${a.fromToken ? a.fromToken.symbol : ''} → ${a.toToken ? a.toToken.symbol : ''} via ${stepName(s)}${s.type === 'cross' && fc && tc ? ` (${fc.name} → ${tc.name})` : fc ? ` on ${fc.name}` : ''}`
          );
        })
      );
      $('#d-refund').textContent =
        `The bridge refunds you, usually on ${byId.get(fromId()).name}. Network fees already paid are not returned.`;
    }
    $('#details').hidden = false;
    $('#timer').textContent = `0:${String(Math.max(0, REFRESH_S - Math.floor((Date.now() - st.quoteAt) / 1000))).padStart(2, '0')}`;
  }
  $('#rate').addEventListener('click', () => {
    st.invert = !st.invert;
    renderQuote();
  });
  $('#timer').addEventListener('click', () => {
    if (st.auto <= 0) {
      st.auto = 4;
      fetchQuote(true);
    }
  });

  // ---------------- can it be sold again? (lib/trap.js) ----------------
  const TRAP_TITLE = {
    ok: 'Can be sold again',
    warn: 'Can be sold, with things to know',
    danger: 'Risky to buy',
    trap: 'This looks like a trap: you may never be able to sell it',
    unknown: 'Could not test a sale of this token',
  };
  const soon = (s) =>
    new Date(s * 1000).toLocaleString(document.documentElement.lang || undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  const TRAP_NOTE = {
    'sim-stuck': () => 'We simulated a purchase then a sale on the blockchain: the purchase works, the sale fails.',
    'sim-ok': () => 'We simulated a purchase then a sale on the blockchain just now: both work.',
    'no-sim': () => 'The sale could not be simulated here: this rests on a public security database only.',
    honeypot: () => 'Listed as a honeypot by GoPlus Security: people can buy it but not sell it.',
    'cannot-sell': () => 'This token cannot be transferred, so it cannot be sold.',
    'cannot-sell-all': () => 'Holders cannot sell everything they own.',
    'buy-tax': (v) => `A tax of ${pct(v, 1)} is taken when you buy.`,
    'sell-tax': (v) => `A tax of ${pct(v, 1)} is taken when you sell.`,
    'tax-change': () => 'Its owner can raise the tax at any time.',
    closed: () => 'The code of the contract is not public: nobody can check what it does.',
    balances: () => 'Its owner can change the balance of holders.',
    'hidden-owner': () => 'The contract hides an owner, or can take ownership back.',
    pausable: () => 'Its owner can stop all transfers.',
    blacklist: () => 'Its owner can stop chosen wallets from selling.',
    mintable: () => 'New tokens can still be created, which can crash the price.',
    hook: () => 'A program chosen by its creator runs at every transfer, and can refuse it.',
    'not-open': (v) => `It is not open yet: nobody can buy it before ${soon(v)}.`,
    'small-part': (v) => `Until ${soon(v.until)}, a wallet that buys cannot hold more than ${v.most}% of it.`,
  };
  const trapOf = async (id, address) => {
    try {
      return await api('GET', `/api/trade/trap?chain=${id}&address=${encodeURIComponent(address)}`);
    } catch {
      return { level: 'unknown', notes: [] };
    }
  };
  const trapWords = (t) => t.notes.filter(([k]) => TRAP_NOTE[k]).map(([k, v]) => TRAP_NOTE[k](v));
  async function renderTrap(id, address) {
    $('#b-alert').href = `/app/alerts?chain=${id}&ca=${encodeURIComponent(address)}`;
    const box = $('#b-trap');
    box.hidden = false;
    box.className = 'trap-box';
    $('#b-trap-title').textContent = 'Testing if it can be sold again…';
    $('#b-trap-notes').replaceChildren();
    const t = await trapOf(id, address);
    if (!st.info || !sameAddr(id, st.info.address, address)) return;
    box.className = `trap-box trap-${t.level}`;
    $('#b-trap-title').textContent = t.notes.some(([k]) => k === 'not-open') ? 'Not open yet' : TRAP_TITLE[t.level] || TRAP_TITLE.unknown;
    $('#b-trap-notes').replaceChildren(...trapWords(t).map((x) => el('li', '', x)));
  }

  // ---------------- Fort Check for routes ----------------
  async function check(q, fromId, toId, fromTok, toTok, amount) {
    const checks = [];
    let risk = false;
    const e = q.estimate;
    const tx = q.transactionRequest;
    const toAddr = own(toId);
    if (q.direct) {
      // the trade goes straight to an exchange: this device builds it again and compares, whatever the server says
      const bad = window.FWDex.verify(q, {
        chainId: fromId,
        fromToken: fromTok.address,
        toToken: toTok.address,
        nativeAlias: byId.get(fromId).nativeAlias,
        amount: amount.toString(),
        slippage: q.action.slippage,
        me: me.address,
      });
      if (bad || Number(q.action.slippage) > st.slippage)
        return {
          checks: [
            {
              level: 'block',
              title: 'This trade is not what you asked for',
              detail: `The transaction proposed does not match your screen (${bad || 'other slippage'}). Nothing was signed. Get a new price.`,
            },
          ],
          risk: false,
          approval: null,
        };
      if (q.direct.byUser) {
        checks.push({
          level: 'danger',
          title: 'Through an exchange you added yourself',
          detail: `Contract ${q.direct.router}. Fort Wallet does not know it. A dishonest one can keep what you pay in this trade (${fmtUnits(amount, fromTok.decimals, 8)} ${fromTok.symbol}), never the rest of your wallet. Start with a very small amount.`,
        });
        risk = true;
      } else if (byId.get(fromId).custom) {
        checks.push({
          level: 'warn',
          title: 'A network you added by hand',
          detail: `The price and the simulation come from the network address you typed for ${byId.get(fromId).name}, which Fort Wallet does not check. Start with a small amount.`,
        });
      }
      checks.push({
        level: 'ok',
        title: `Straight to ${q.direct.name}`,
        detail: `Your wallet calls this exchange itself, with nobody in between. Checked on this device: the amount, the token, the minimum and your address. Contract ${q.direct.router}.`,
      });
    }
    checks.push({ level: 'ok', title: 'Arrives in your own wallet', detail: `${byId.get(toId).name}: ${toAddr}` });
    if (q.note === 'recipient')
      checks.push({
        level: 'info',
        title: 'This bridge works with an order number',
        detail:
          'It keeps your address on its side instead of writing it in the transaction, so we cannot read it there. For a large amount, send a small one first.',
      });
    if (toTok.flagged) {
      checks.push({
        level: 'danger',
        title: 'Token flagged as risky',
        detail:
          "The route service's security checks flag this token (for example a honeypot, a copy of a known token or a malicious contract). You may not be able to sell it.",
      });
      risk = true;
    } else if (toTok.unverified) {
      checks.push({
        level: 'danger',
        title: 'Unverified token',
        detail:
          'This contract is not on the verified lists. Anyone can create a token with any name and logo, and many are made to trap buyers. Check it on the explorer first.',
      });
      risk = true;
    }
    const coin = BUY && st.side === 'sell' ? fromTok : toTok; // the memecoin on the buy/sell screen
    const oc = st.info && sameAddr(toId, st.info.address, coin.address) ? st.info.onchain : null;
    if (BUY && st.side === 'sell' && (fromTok.unverified || fromTok.flagged))
      checks.push({
        level: 'info',
        title: 'Selling an unverified token',
        detail:
          'Some tokens are made so their holders cannot sell. The simulation below tells you whether this sale goes through right now.',
      });
    if (oc && oc.checked) {
      if (toId === SOL_ID) {
        if (oc.freezeAuthority) {
          checks.push({
            level: 'danger',
            title: 'The creator can freeze your tokens',
            detail: 'This token has a freeze authority: its creator can block your tokens so you can never sell them.',
          });
          risk = true;
        }
        if (oc.mintAuthority) {
          checks.push({
            level: 'warn',
            title: 'The creator can still create new tokens',
            detail: 'This token has a mint authority: new tokens can be printed at any time, which can crash the price.',
          });
          risk = true;
        }
        if (!oc.freezeAuthority && !oc.mintAuthority)
          checks.push({ level: 'ok', title: 'Fixed supply, no freeze', detail: 'Nobody can print new tokens or freeze yours.' });
      } else if (oc.hasCode === false) {
        checks.push({ level: 'block', title: 'No contract at this address', detail: 'There is no token contract here on this network.' });
      } else if (oc.owner && !/^0x0{40}$/i.test(oc.owner)) {
        checks.push({
          level: 'warn',
          title: 'The contract still has an owner',
          detail: `Owner ${oc.owner}. Depending on the code, an owner may change fees, block sales or print tokens. Check the contract on the explorer.`,
        });
        risk = true;
      } else if (oc.owner) checks.push({ level: 'ok', title: 'Ownership renounced', detail: 'The contract owner is the zero address.' });
    }
    if (!(BUY && st.side === 'sell') && !isNative(toId, toTok.address)) {
      // buying: can it be sold again?
      const t = await trapOf(toId, toTok.address);
      const lv = { ok: 'ok', warn: 'warn', danger: 'danger', trap: 'danger', unknown: 'info' }[t.level] || 'info';
      if (t.level !== 'unknown' || toTok.unverified || toTok.flagged)
        checks.push({
          level: lv,
          title: TRAP_TITLE[t.level] || TRAP_TITLE.unknown,
          detail: [...trapWords(t), ...(t.level === 'ok' || t.level === 'warn' ? ['This is true now, not a promise for later.'] : [])].join(
            ' '
          ),
        });
      if (lv === 'danger') risk = true;
    }
    const loose = (id, x) => id === 4663 && (x.unverified || x.flagged);
    /* said of a token that no list knows, not of dollars */ if (loose(fromId, fromTok) || loose(toId, toTok))
      checks.push({
        level: 'info',
        title: 'Robinhood Chain launchpad tokens',
        detail:
          'Tokens from a launchpad such as Pons are recognised, not "safe": check supply, locked liquidity and top holders before buying.',
      });
    const inUsd = Number(e.fromAmountUSD || 0);
    const outUsd = Number(e.toAmountUSD || 0) + (q.gasIncluded ? num(q.gasIncluded, fromTok.decimals) * (fromTok.priceUSD || 0) : 0); // the coin for the fees arrives too
    if (q.gasIncluded)
      checks.push({
        level: 'ok',
        title: `About $1 of ${byId.get(toId).symbol} arrives too`,
        detail: `It is taken from the amount you pay, so you can move your tokens on ${byId.get(toId).name}.`,
      });
    else if (!BUY && gasPart(amount))
      checks.push({
        level: 'info',
        title: `No ${byId.get(toId).symbol} for the fees on this route`,
        detail: 'The route found cannot bring any. You can use "Get gas" afterwards.',
      });
    const imp = q.direct ? impactOf(q) : null;
    if (q.direct && imp === null) {
      checks.push({
        level: 'danger',
        title: 'Price impact unknown',
        detail: "The amount is too small to compare with the pool's price. Check the amount you receive before signing.",
      });
      risk = true;
    } else if (q.direct) {
      if (imp > 0.1) {
        checks.push({
          level: 'danger',
          title: `You lose about ${(imp * 100).toFixed(1)}% to the price impact`,
          detail: 'There is little of this token on the exchange for this amount. Try a smaller one.',
        });
        risk = true;
      } else if (imp > 0.03)
        checks.push({
          level: 'warn',
          title: `Price impact about ${(imp * 100).toFixed(1)}%`,
          detail: 'Higher than usual. A smaller amount may get a better price.',
        });
      else
        checks.push({
          level: 'ok',
          title: 'Low price impact',
          detail: `About ${(imp * 100).toFixed(2)}%, measured on the exchange's own pools.`,
        });
    } else if (inUsd > 0 && outUsd > 0) {
      const loss = 1 - outUsd / inUsd;
      if (loss > 0.1) {
        checks.push({
          level: 'danger',
          title: `You lose about ${(loss * 100).toFixed(1)}% of the value`,
          detail: 'Price impact and fees are very high on this route. Try a smaller amount or another token.',
        });
        risk = true;
      } else if (loss > 0.03)
        checks.push({
          level: 'warn',
          title: `About ${(loss * 100).toFixed(1)}% goes to fees and price impact`,
          detail: 'Higher than usual. A smaller amount may get a better price.',
        });
      else
        checks.push({
          level: 'ok',
          title: 'Fair price',
          detail: `About ${(Math.max(loss, 0) * 100).toFixed(2)}% goes to fees and price impact.`,
        });
    }
    if (q.direct && q.direct.byUser)
      checks.push({
        level: 'info',
        title: 'Minimum asked',
        detail: 'The minimum above is written in the transaction, but only an honest exchange respects it.',
      });
    else
      checks.push({
        level: 'ok',
        title: 'Minimum guaranteed',
        detail: `If the price moves more than ${pct(q.action.slippage)}, the trade is cancelled on-chain.`,
      });
    if (q.action.slippage > 0.01)
      checks.push({
        level: 'warn',
        title: `High slippage (${pct(q.action.slippage)})`,
        detail: 'You accept receiving up to this much less than the estimate. Lower it in the settings unless the token is very volatile.',
      });

    const bal = await balance(fromId, fromTok.address).catch(() => null);
    const gasNative = (e.gasCosts || []).reduce((n, g) => n + BigInt(g.amount || 0), 0n);
    if (bal !== null && amount > bal)
      checks.push({
        level: 'block',
        title: 'Not enough balance',
        detail: `You have ${fmtUnits(bal, fromTok.decimals, 8)} ${fromTok.symbol}.`,
      });
    else if (fromId !== SOL_ID) {
      const nat = await balance(fromId, NATIVE.evm).catch(() => null);
      const need =
        (isNative(fromId, fromTok.address) ? amount : 0n) +
        gasNative +
        BigInt(tx.value && !isNative(fromId, fromTok.address) ? tx.value : 0);
      if (nat !== null && need > nat)
        checks.push({
          level: 'block',
          title: `Not enough ${byId.get(fromId).symbol} for the network fees`,
          detail: `About ${fmtUnits(gasNative, 18, 8)} ${byId.get(fromId).symbol} is needed for gas.`,
        });
    }

    let approval = null;
    const payTok = e.approvalToken || fromTok.address; // on Metis and Celo the coin itself is approved like a token
    if (fromId !== SOL_ID && String(payTok).toLowerCase() !== NATIVE.evm && e.approvalAddress) {
      const r = await rpc(fromId, 'eth_call', [
        { to: payTok, data: ERC20.encodeFunctionData('allowance', [me.address, e.approvalAddress]) },
        'latest',
      ]).catch(() => '0x0');
      if (BigInt(r === '0x' ? 0 : r) < amount) {
        approval = { token: payTok, spender: e.approvalAddress };
        checks.push({
          level: 'info',
          title: 'One approval first, for this exact amount only',
          detail: `You will sign two transactions: an approval limited to ${fmtUnits(amount, fromTok.decimals, 8)} ${fromTok.symbol} (never unlimited), then the trade.`,
        });
      }
    }
    if (!checks.some((x) => x.level === 'block')) {
      try {
        if (fromId === SOL_ID) {
          const why = await window.FWSol.inspectSwap({
            b64: tx.data,
            me: me.solAddress,
            from: fromTok.address,
            to: toId === SOL_ID ? toTok.address : null,
            amount,
            min: BigInt(e.toAmountMin),
            rpc: (m, p) => rpc(SOL_ID, m, p),
          });
          if (!why.length)
            checks.push({
              level: 'ok',
              title: 'Simulation passed',
              detail:
                'The network ran this route and it succeeds. We compared your wallet before and after: only the amount you pay leaves it, and nobody gets a right over your tokens.',
            });
          else if (why[0] !== 'the network says it would fail')
            checks.push({
              level: 'block',
              title: 'This trade is not what you asked for',
              detail: `The route service prepared a transaction that does something else: ${why.join('; ')}. Nothing was signed. Get a new price.`,
            });
          else
            checks.push({
              level: 'block',
              title: 'Simulation failed',
              detail:
                BUY && st.side === 'sell'
                  ? 'The network says this sale would fail. The token may not let holders sell, or the price moved: try a smaller amount or a higher slippage.'
                  : 'The network says this route would fail. Get a new quote.',
            });
        } else if (!approval) {
          for (let n = 0; ; n += 1) {
            try {
              await rpc(fromId, 'eth_estimateGas', [{ from: me.address, to: tx.to, data: tx.data, value: tx.value || '0x0' }]);
              break;
            } catch (x) {
              if (n === 2 || !/did not answer|No connection/i.test(x.message)) throw x;
              await new Promise((y) => {
                setTimeout(y, 1200);
              });
            }
          } // a short silence is not a refusal
          checks.push({ level: 'ok', title: 'Simulation passed', detail: 'The network ran this route and it succeeds.' });
        } else
          checks.push({
            level: 'info',
            title: 'Simulation after the approval',
            detail: 'The trade is checked by the network right after your approval.',
          });
      } catch (ex) {
        if (/did not answer|Too many requests/i.test(ex.message))
          checks.push({
            level: 'block',
            title: 'Could not check this route',
            detail: 'The network did not answer in time, so Fort Check cannot confirm the route works. Cancel and try again in a moment.',
          });
        else
          checks.push({
            level: 'block',
            title: 'Simulation failed',
            detail:
              BUY && st.side === 'sell'
                ? `The network says this sale would fail (${ex.message}). The token may not let holders sell, or it takes a tax: try a higher slippage or a smaller amount.`
                : `The network says this route would fail (${ex.message}). Get a new quote.`,
          });
      }
    }
    if (fromId !== toId) {
      const cross = routeSteps(q).find((s) => s.type === 'cross') || q;
      checks.push({
        level: 'info',
        title: `Bridge via ${stepName(cross)}`,
        detail: `From ${byId.get(fromId).name} to ${byId.get(toId).name}, ${minutes(e.executionDuration)}. You can leave the page while it runs.`,
      });
    }
    return { checks, risk, approval };
  }

  $('#trade-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const way = anubisWay();
    if (way) {
      location.href = way.href;
      return;
    }
    const err = $('#trade-error');
    err.textContent = '';
    const fromTok = st.from;
    const toTok = st.to;
    const amount = amountRaw();
    if (!fromTok || !toTok) {
      err.textContent = 'Choose both tokens.';
      return;
    }
    if (!amount || amount <= 0n) {
      err.textContent = `Enter an amount in ${fromTok.symbol}.`;
      return;
    }
    show('checking');
    try {
      // always sign a fresh price for exactly what is on screen (a typing update can no longer replace it)
      clearTimeout(quoteT);
      st.seq++;
      const k = key(amount);
      const f = fromId();
      const t = toId();
      let quote = st.quote;
      if (!quote || st.quoteKey !== k || Date.now() - st.quoteAt > 20_000) {
        quote = await getQuote(amount);
        st.quote = quote;
        st.quoteAt = Date.now();
        st.quoteKey = k;
        st.loading = false;
        renderQuote();
      }
      if (String(quote.estimate.fromAmount) !== amount.toString()) throw new Error('The price changed while loading. Try again.');
      const fc = await check(quote, f, t, fromTok, toTok, amount);
      plan = { quote, fromId: f, toId: t, fromTok, toTok, amount, quotedAt: st.quoteAt, ...fc };
      renderReview();
      show('review');
    } catch (ex) {
      err.textContent = ex.message;
      show('form');
    }
  });

  const ICONS = { ok: '✓', info: 'i', warn: '!', danger: '!!', block: '×' };
  function renderReview() {
    const { quote: q, fromTok, toTok, fromId: f, toId: t } = plan;
    const e = q.estimate;
    $('#rv-title').textContent = BUY
      ? st.side === 'sell'
        ? `Sell ${fromTok.symbol}`
        : `Buy ${toTok.symbol}`
      : f === t
        ? `Swap to ${toTok.symbol}`
        : `Bridge to ${byId.get(t).name}`;
    $('#rv-pay').textContent =
      `${fmtUnits(e.fromAmount, fromTok.decimals, 8)} ${fromTok.symbol} on ${byId.get(f).name}${e.fromAmountUSD ? ` (${usd(Number(e.fromAmountUSD))})` : ''}`;
    $('#rv-get').textContent =
      `${fmtUnits(e.toAmount, toTok.decimals, 8)} ${toTok.symbol}${e.toAmountUSD ? ` (${usd(Number(e.toAmountUSD))})` : ''}`;
    $('#rv-min').textContent = `${fmtUnits(e.toAmountMin, toTok.decimals, 8)} ${toTok.symbol}`;
    $('#rv-slip').textContent = pct(Number(q.action.slippage));
    $('#rv-route').textContent = routeSteps(q).map(stepName).join(' → ') || stepName(q);
    $('#rv-fees').textContent = [...feeLines(q), `network ${gasText(q)}`].join(' · ');
    $('#rv-time-row').hidden = f === t;
    $('#rv-time').textContent = minutes(e.executionDuration);
    $('#rv-to').textContent = `Your wallet on ${byId.get(t).name}`;
    $('#checks').replaceChildren(
      ...plan.checks.map((k) => {
        const li = el('li', `ck-${k.level}`);
        const i = el('span', 'ck-icon', ICONS[k.level]);
        i.setAttribute('aria-hidden', 'true');
        const b = el('div');
        b.append(el('strong', '', k.title));
        if (k.detail) b.append(el('p', 'small', k.detail));
        if (/^Not enough .+ for the network fee/.test(k.title) && !byId.get(f).custom) {
          const g = el('a', 'small', 'Get gas');
          g.href = `/app/gas?to=${f}`;
          b.append(g);
        }
        li.append(i, b);
        return li;
      })
    );
    const blocked = plan.checks.some((k) => k.level === 'block');
    $('#risk-box').hidden = blocked || !plan.risk;
    $('#risk-ok').checked = false;
    $('#sign-btn').disabled = blocked;
    $('#sign-btn').textContent = blocked
      ? 'Blocked by Fort Check'
      : plan.risk
        ? BUY && st.side === 'sell'
          ? 'Sell anyway'
          : 'Buy anyway'
        : BUY
          ? st.side === 'sell'
            ? 'Sign and sell'
            : 'Sign and buy'
          : 'Sign and execute';
    $('#password').value = '';
    $('#sign-error').textContent = '';
  }
  $('#cancel').addEventListener('click', () => {
    show('form');
    fetchQuote(true);
  });

  $('#sign-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = $('#sign-error');
    err.textContent = '';
    if (!plan || plan.checks.some((k) => k.level === 'block')) return;
    if (plan.risk && !$('#risk-ok').checked) {
      err.textContent = 'Tick the box to confirm you accept the risks, or cancel.';
      return;
    }
    const pw = $('#password').value;
    if (!pw && !window.FW.unlock.left()) {
      err.textContent = 'Enter your password to sign.';
      return;
    }
    // A route is priced for a short time. Signing an old one usually fails on-chain and costs the network fee:
    // past 30 seconds, show a fresh price and ask again.
    if (Date.now() - plan.quotedAt > 30_000) {
      setBusy(ev.target, true);
      try {
        const quote = await getQuote(plan.amount);
        st.quote = quote;
        st.quoteAt = Date.now();
        st.quoteKey = key(plan.amount);
        const fc = await check(quote, plan.fromId, plan.toId, plan.fromTok, plan.toTok, plan.amount);
        plan = { ...plan, quote, quotedAt: st.quoteAt, ...fc };
        renderReview();
        $('#sign-error').textContent = 'The price was more than 30 seconds old. Here is a fresh one: check it and sign again.';
      } catch (ex) {
        $('#sign-error').textContent = `Could not get a fresh price (${ex.message}). Cancel and try again.`;
      }
      setBusy(ev.target, false);
      return;
    }
    setBusy(ev.target, true);
    show('sending');
    const { quote: q, fromId: f, toId: t, fromTok, toTok } = plan;
    const label = `${fmtUnits(q.estimate.fromAmount, fromTok.decimals, 6)} ${fromTok.symbol} → ${fmtUnits(q.estimate.toAmount, toTok.decimals, 6)} ${toTok.symbol}${f !== t ? ` on ${byId.get(t).name}` : ''}`;
    try {
      const wallet = await window.FW.unlock.wallet(pw, me.address); // the password, or the 5-minute unlock
      $('#password').value = '';
      let hash;
      if (f === SOL_ID) {
        const signed = window.FWSol.signPrepared(window.FW.unlock.sol(wallet).secret, q.transactionRequest.data, me.solAddress);
        hash = await window.FW.broadcast('solana', 'sendTransaction', [signed, { encoding: 'base64', preflightCommitment: 'confirmed' }]);
      } else {
        const provider = window.FW.provider(f);
        const signer = wallet.connect(provider);
        let nonce;
        let need = 0n;
        if (plan.approval) {
          $('#sending-title').textContent = 'Approving the exact amount…';
          const a = await signer.sendTransaction({
            to: plan.approval.token,
            data: ERC20.encodeFunctionData('approve', [plan.approval.spender, plan.amount]),
            chainId: f,
          });
          const r = await provider.waitForTransaction(a.hash, 1, 180_000);
          if (!r || r.status !== 1) throw new Error('The approval failed. Nothing was traded.');
          nonce = a.nonce + 1; // the next one, whatever a slower node says
          need = await provider
            .estimateGas({
              from: me.address,
              to: q.transactionRequest.to,
              data: q.transactionRequest.data,
              value: q.transactionRequest.value || 0,
            })
            .catch(() => {
              throw new Error('After the approval, the network says this route would fail. Get a new quote.');
            });
        }
        const tr = q.transactionRequest;
        if (!plan.approval) {
          // last check, right before signing: the network must still accept this route
          $('#sending-title').textContent = 'Checking the route one last time…';
          need = await provider.estimateGas({ from: me.address, to: tr.to, data: tr.data, value: tr.value || 0 }).catch(() => {
            throw new Error('The network says this route would fail now. Nothing was sent. Cancel and get a new price.');
          });
        }
        $('#sending-title').textContent = 'Signing the trade…';
        const sent = await signer.sendTransaction({
          to: tr.to,
          data: tr.data,
          value: tr.value ? BigInt(tr.value) : 0n,
          gasLimit: window.FW.gasFor(tr.gasLimit, need),
          chainId: f,
          ...(nonce === undefined ? {} : { nonce }),
        });
        hash = sent.hash;
        provider
          .waitForTransaction(hash, 1, 300_000)
          .then((r) => {
            if (f === t || !r || r.status !== 1) setStatus(r && r.status === 1 ? 'DONE' : 'FAILED');
          })
          .catch(() => {});
      }
      api('POST', '/api/trade/record', {
        chainId: f,
        hash,
        label,
        watch: { chainId: t, token: toTok.address, symbol: toTok.symbol, decimals: toTok.decimals },
        trade: {
          from: {
            chainId: f,
            token: fromTok.address,
            symbol: fromTok.symbol,
            decimals: fromTok.decimals,
            amount: String(q.action.fromAmount),
            usd: Number(q.estimate.fromAmountUSD) || null,
          },
          to: {
            chainId: t,
            token: toTok.address,
            symbol: toTok.symbol,
            decimals: toTok.decimals,
            amount: String(q.estimate.toAmount),
            usd: Number(q.estimate.toAmountUSD) || null,
          },
        },
      }).catch(() => {});
      held = null; // balances changed
      $('#sent-hash').textContent = hash;
      const c = byId.get(f);
      const link = $('#sent-link');
      if (c.explorer) link.href = `${c.explorer}/tx/${hash}`;
      else link.hidden = true;
      $('#sent-title').textContent = BUY ? (st.side === 'sell' ? 'Sale sent' : 'Purchase sent') : f === t ? 'Trade sent' : 'Bridge started';
      $('#sent-status').textContent =
        f === t
          ? 'Waiting for the network…'
          : `Bridging to ${byId.get(t).name}, ${minutes(q.estimate.executionDuration)}. You can leave this page: it continues without you.`;
      show('sent');
      tellPage('sent', { hash });
      if (f === SOL_ID && f === t) pollSol(hash, 0);
      if (f !== t) pollBridge(hash, f, t, 0);
    } catch (ex) {
      err.textContent = ex.shortMessage || ex.message;
      setBusy(ev.target, false);
      if (ex.unsure) {
        plan = null;
        $('#sign-btn').disabled = true;
      }
      show('review'); // it may have left: a second signature could trade twice
    }
  });

  function setStatus(s, extraText) {
    const done = s === 'DONE';
    const failed = s === 'FAILED';
    if (done || failed) tellPage(done ? 'done' : 'failed');
    $('#sent-title').textContent = done ? 'Completed' : failed ? 'Failed' : $('#sent-title').textContent;
    $('#sent-status').textContent = done
      ? 'Done. The tokens are in your wallet.'
      : failed
        ? 'The route failed. Your funds did not move, except network fees, or were refunded by the bridge.'
        : extraText || 'Still in progress. You can leave this page: it continues without you.';
  }
  function pollSol(sig, n) {
    rpc(SOL_ID, 'getSignatureStatuses', [[sig]])
      .then((r) => {
        const s = r.value && r.value[0];
        if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) setStatus(s.err ? 'FAILED' : 'DONE');
        else if (n < 30) setTimeout(() => pollSol(sig, n + 1), 2000);
        else setStatus('PENDING');
      })
      .catch(() => n < 30 && setTimeout(() => pollSol(sig, n + 1), 2000));
  }
  function pollBridge(hash, from, to, n) {
    api('GET', `/api/trade/status?txHash=${hash}&fromChain=${from}&toChain=${to}`)
      .then((s) => {
        if (s.status === 'DONE' || s.status === 'FAILED') setStatus(s.status);
        else {
          if (n > 0) setStatus('PENDING', `Bridging… ${s.substatus || ''}`);
          if (n < 120) setTimeout(() => pollBridge(hash, from, to, n + 1), 10_000);
        }
      })
      .catch(() => n < 120 && setTimeout(() => pollBridge(hash, from, to, n + 1), 10_000));
  }

  // ---------------- buy screen ----------------
  const looksAddr = (id, q) => (id === SOL_ID ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q) : /^0x[0-9a-fA-F]{40}$/.test(q));
  function fact(k, v, cls) {
    const d = el('div');
    const dd = el('dd', cls || '');
    if (v instanceof Node) dd.append(v);
    else dd.textContent = v;
    d.append(el('dt', '', k), dd);
    return d;
  }
  function bigFmt(raw, dec) {
    try {
      return nice(num(raw, dec));
    } catch {
      return String(raw);
    }
  }
  function renderCard(i, id) {
    const c = byId.get(id);
    $('#b-card').hidden = false;
    $('#b-sym').textContent = i.symbol;
    $('#b-name').textContent = i.name || '';
    const badge = $('#b-badge');
    if (i.copyOf) {
      badge.replaceChildren(bang('Copy of the Fort Wallet token'));
      $('#b-status').textContent =
        `NOT the Fort Wallet token: it copies its name. The real one is on ${i.copyOf.network}, at ${i.copyOf.address}. It is very likely a scam.`;
      $('#b-status').className = 'small sw-bad';
    } else if (i.ours) {
      badge.replaceChildren(monogram({ address: i.address, symbol: i.symbol }, id), tick());
      $('#b-status').textContent = 'The official Fort Wallet token. Like any new token, it can lose all its value.';
      $('#b-status').className = 'small';
    } else if (i.fakeStock) {
      badge.replaceChildren(bang('Copy of a Robinhood Stock Token'));
      $('#b-status').textContent =
        "NOT a Robinhood Stock Token: it uses the name or ticker of one, but this contract is not in Robinhood's official list. It is very likely a scam.";
      $('#b-status').className = 'small sw-bad';
    } else if (i.stock) {
      badge.replaceChildren(monogram({ address: i.address, symbol: i.symbol }, id), tick());
      $('#b-status').textContent =
        `Official Robinhood Stock Token (${i.stock.company}), from Robinhood's own list. It follows the share price; it is not the share itself.`;
      $('#b-status').className = 'small';
    } else if (i.flagged) {
      badge.replaceChildren(bang('Flagged as risky'));
      $('#b-status').textContent =
        "FLAGGED: the route service's security checks mark this token as risky (honeypot, copy of a known token...). You can still buy it, at your own risk.";
      $('#b-status').className = 'small sw-bad';
    } else if (!i.verified) {
      badge.replaceChildren(monogram({ address: i.address, symbol: i.symbol }, id), bang('Not verified on this network'));
      $('#b-status').textContent =
        "Not verified on this network. Anyone can create a token with any name: check the address on the project's official page. You can still buy it.";
      $('#b-status').className = 'small sw-bad';
    } else {
      badge.replaceChildren(monogram({ address: i.address, symbol: i.symbol }, id), tick());
      $('#b-status').textContent = 'On the verified token lists for this network.';
      $('#b-status').className = 'small';
    }
    const o = i.onchain || {};
    const facts = [fact('Network', FW.netLabel(c)), fact('Contract', i.address, 'mono sw-addr')];
    if (i.stock) {
      facts.push(fact('Issuer', i.stock.issuer));
      if (i.stock.halted) facts.push(fact('Trading', 'Halted by Robinhood right now', 'sw-bad'));
    }
    if (i.decimals !== null && i.decimals !== undefined) facts.push(fact('Decimals', String(i.decimals)));
    facts.push(
      fact('Price', i.priceUSD ? `$${i.priceUSD < 0.01 ? Number(i.priceUSD).toPrecision(3) : nice(Number(i.priceUSD))}` : 'Unknown')
    );
    if (o.supply && i.decimals !== null && i.decimals !== undefined) {
      facts.push(fact('Total supply', bigFmt(o.supply, i.decimals)));
      if (i.priceUSD) facts.push(fact('Fully diluted value', money(num(o.supply, i.decimals) * Number(i.priceUSD))));
    }
    if (id === SOL_ID && o.checked) {
      facts.push(fact('Program', o.program || '?'));
      facts.push(
        fact(
          'Mint authority',
          o.mintAuthority ? `Yes: ${short(o.mintAuthority)} can print more` : 'None (fixed supply)',
          o.mintAuthority ? 'sw-warn' : ''
        )
      );
      facts.push(
        fact(
          'Freeze authority',
          o.freezeAuthority ? `Yes: ${short(o.freezeAuthority)} can freeze tokens` : 'None',
          o.freezeAuthority ? 'sw-bad' : ''
        )
      );
    } else if (o.checked) {
      facts.push(
        fact(
          'Contract',
          o.hasCode ? `Deployed (${o.codeSize.toLocaleString('en-US')} bytes of code)` : 'No contract here',
          o.hasCode ? '' : 'sw-bad'
        )
      );
      facts.push(
        fact(
          'Owner',
          o.owner === null
            ? 'No owner function'
            : /^0x0{40}$/i.test(o.owner)
              ? 'Renounced (zero address)'
              : `${short(o.owner)} (can still change things)`,
          o.owner && !/^0x0{40}$/i.test(o.owner) ? 'sw-warn' : ''
        )
      );
    } else facts.push(fact('On-chain check', 'The network did not answer: unknown', 'sw-warn'));
    facts.push(fact('Can be bought here', i.routable ? 'Yes, a route exists' : 'No route on this network yet', i.routable ? '' : 'sw-bad'));
    $('#b-facts').replaceChildren(...facts);
    const ex = $('#b-explorer');
    if (c.explorer) {
      ex.hidden = false;
      ex.href = id === SOL_ID ? `${c.explorer}/token/${i.address}` : `${c.explorer}/token/${i.address}`;
    } else ex.hidden = true;
  }
  // no route here: where the token trades, to use that exchange's own site with the Fort Wallet extension
  function findElsewhere(id, i) {
    const c = byId.get(id);
    $('#b-find').hidden = false;
    $('#b-find-link').href = `https://dexscreener.com/search?q=${encodeURIComponent(i.address)}`;
    $('#b-find-add').hidden = !c.custom;
  }
  let caT;
  let caSeq = 0;
  async function lookupCa() {
    const id = Number($('#b-net').value);
    const q = $('#b-ca').value.trim();
    const my = ++caSeq;
    st.info = null;
    $('#b-card').hidden = true;
    $('#b-find').hidden = true;
    const cs = st.side === 'sell' ? 'from' : 'to';
    if (!q) {
      $('#b-note').textContent = '';
      setSide(cs, null);
      return;
    }
    if (!looksAddr(id, q)) {
      $('#b-note').textContent =
        id === SOL_ID ? 'A Solana token address is 32 to 44 letters and digits.' : 'A token address starts with 0x and has 42 characters.';
      $('#b-note').className = 'small sw-bad';
      setSide(cs, null);
      return;
    }
    $('#b-note').textContent = 'Reading this token on the network…';
    $('#b-note').className = 'small muted';
    try {
      const i = await api('GET', `/api/trade/tokeninfo?chain=${id}&address=${encodeURIComponent(q)}`);
      if (my !== caSeq) return;
      st.info = i;
      renderCard(i, id);
      renderTrap(id, i.address).catch(() => {});
      const coinSide = st.side === 'sell' ? 'from' : 'to';
      const other = st.side === 'sell' ? st.to : st.from;
      if (other && sameAddr(id, other.address, i.address)) {
        $('#b-note').textContent =
          st.side === 'sell'
            ? 'This is the coin you receive: choose another one to receive.'
            : 'This is the token you pay with: choose another one to pay.';
        $('#b-note').className = 'small sw-bad';
        setSide(coinSide, null);
        return;
      }
      if (!i.routable) {
        $('#b-note').textContent =
          `This token exists, but no exchange route is available for it on this network yet, so it cannot be ${st.side === 'sell' ? 'sold' : 'bought'} here.${i.noCoinRoute && byId.get(id).custom ? ` If you hold a dollar token on ${byId.get(id).name}, follow it first (Add a network or a token), then try again.` : ''}`;
        findElsewhere(id, i);
        $('#b-note').className = 'small sw-bad';
        setSide(coinSide, null);
        return;
      }
      $('#b-note').textContent = '';
      const other2 = i.payWith && (st.side === 'sell' ? st.to : st.from);
      if (other2 && isNative(id, other2.address)) {
        // the network's coin cannot buy it: say what can, and choose it when it is there
        $('#b-note').textContent =
          `${other2.symbol} has no pool for this token: ${st.side === 'sell' ? 'receive' : 'pay with'} ${i.payWith.symbol} instead.`;
        $('#b-note').className = 'small muted';
        const o = [...$('#b-pay').options].find((x) => sameAddr(id, x.value, i.payWith.address));
        if (o) {
          $('#b-pay').value = o.value;
          setSide(st.side === 'sell' ? 'to' : 'from', tokenInfo(id, o.value));
        }
      }
      const t = {
        address: i.address,
        symbol: i.symbol,
        name: i.name,
        decimals: i.decimals,
        priceUSD: i.priceUSD,
        unverified: !i.verified,
        flagged: i.flagged,
      };
      const known = tokenInfo(id, t.address);
      // the detailed read decides the verdict shown and checked (the picker list may be partial)
      if (known) Object.assign(known, { unverified: t.unverified, flagged: t.flagged, priceUSD: known.priceUSD || t.priceUSD });
      else extra.set(id, [...(extra.get(id) || []), t]);
      setSide(coinSide, tokenInfo(id, t.address));
      if (!$('#amount').value) $('#amount').focus();
    } catch (e) {
      if (my !== caSeq) return;
      $('#b-note').textContent = e.message;
      $('#b-note').className = 'small sw-bad';
      setSide(st.side === 'sell' ? 'from' : 'to', null);
    }
  }
  async function fillPay() {
    const id = Number($('#b-net').value);
    const list = await tokens(id).catch(() => []);
    const h = await holdings().catch(() => new Map());
    const sell = st.side === 'sell';
    const side = sell ? 'to' : 'from';
    const pick = list.filter(
      (t) =>
        isNative(id, t.address) ||
        t.symbol === 'USDC' ||
        (byId.get(id) || {}).custom ||
        (!sell && h.has(`${id}|${String(t.address).toLowerCase()}`))
    );
    const cur = st[side];
    const keep = cur && pick.find((t) => sameAddr(id, t.address, cur.address));
    $('#b-pay').replaceChildren(
      ...pick.map((t) => {
        const m = h.get(`${id}|${String(t.address).toLowerCase()}`);
        const o = el('option', '', `${t.symbol}${m ? ` (${m.amount})` : ''}`);
        o.value = t.address;
        return o;
      })
    );
    const first = keep || pick[0] || null;
    if (first) $('#b-pay').value = first.address;
    if (!keep) setSide(side, first);
    // selling: the tokens this wallet holds on this network, to pick instead of pasting
    if (sell) {
      const mine = list.filter((t) => !isNative(id, t.address) && h.has(`${id}|${String(t.address).toLowerCase()}`));
      const heldKeys =
        id === SOL_ID
          ? []
          : [...h.keys()].filter(
              (k) =>
                k.startsWith(`${id}|`) &&
                !isNative(id, k.split('|')[1]) &&
                !mine.some((t) => String(t.address).toLowerCase() === k.split('|')[1])
            );
      const opts = [el('option', '', mine.length || heldKeys.length ? 'Choose a token you hold…' : 'No token held on this network')];
      opts[0].value = '';
      for (const t of mine) {
        const o = el('option', '', `${t.symbol} (${h.get(`${id}|${String(t.address).toLowerCase()}`).amount})`);
        o.value = t.address;
        opts.push(o);
      }
      for (const k of heldKeys) {
        const a = k.split('|')[1];
        const o = el('option', '', `${short(a)} (${h.get(k).amount})`);
        o.value = a;
        opts.push(o);
      }
      $('#b-held').replaceChildren(...opts);
    }
    $('#b-held-box').hidden = !sell;
  }
  function setTradeSide(side) {
    st.side = side;
    const sell = side === 'sell';
    $('#b-tab-buy').setAttribute('aria-selected', String(!sell));
    $('#b-tab-sell').setAttribute('aria-selected', String(sell));
    $('#b-intro').firstChild.textContent = sell
      ? 'Choose the network, pick a token you hold or paste its contract address (CA), then the amount to sell. '
      : "Like in MetaMask: choose the network, paste the token's contract address (CA), then the amount you pay. ";
    $('#b-ca-lbl').textContent = sell ? 'Token to sell: contract address (CA)' : 'Token to buy: contract address (CA)';
    $('#b-pay-lbl').textContent = sell ? 'Receive' : 'Pay with';
    // beside a chart the token stays the same: the two sides change places at once, and the list of what one can pay with follows
    if (QUICK && st.from && st.to) {
      const f = st.from;
      st.part = null;
      $('#amount').value = '';
      setSide('from', st.to);
      setSide('to', f);
      dollars();
      fillPay().catch(() => {});
      return Promise.resolve();
    }
    if (!QUICK)
      try {
        const u = new URL(location.href);
        if (sell) u.searchParams.set('side', 'sell');
        else u.searchParams.delete('side');
        history.replaceState(null, '', u);
      } catch {
        /* ignore */
      }
    st.from = null;
    st.to = null;
    setSide('from', null);
    setSide('to', null);
    showStocks(Number($('#b-net').value));
    return fillPay().then(() => {
      clearTimeout(caT);
      lookupCa();
    });
  }
  // Robinhood Stock Tokens (Robinhood Chain): the official list, searchable, with logo, price and 24-hour change
  let stockData = null;
  const ALIAS = {
    SPCX: 'spacex space x',
    GOOGL: 'google alphabet',
    META: 'facebook',
    BRK: 'berkshire',
    SPY: 's&p 500 sp500',
    QQQ: 'nasdaq 100',
  }; // names people search by
  const POPULAR = ['TSLA', 'NVDA', 'SPCX', 'AAPL', 'MSFT', 'AMZN', 'GOOGL', 'META', 'PLTR', 'COIN', 'MSTR', 'SPY', 'QQQ'];
  function renderStocks() {
    if (!stockData) return;
    const q = $('#b-stk-q').value.trim().toLowerCase();
    let list = stockData.stocks.filter((s) => !q || `${s.symbol} ${s.company} ${ALIAS[s.symbol] || ''}`.toLowerCase().includes(q));
    const rank = (s) => {
      const i = POPULAR.indexOf(s.symbol);
      return i < 0 ? 999 : i;
    };
    list = list.sort((a, b) =>
      q && (a.symbol.toLowerCase() === q) !== (b.symbol.toLowerCase() === q)
        ? a.symbol.toLowerCase() === q
          ? -1
          : 1
        : rank(a) - rank(b) || a.symbol.localeCompare(b.symbol)
    );
    $('#b-stk-list').replaceChildren(
      ...(list.length
        ? list.slice(0, 60).map((s) => {
            const li = el('li');
            const b = el('button');
            b.type = 'button';
            b.dataset.address = s.address;
            const img = document.createElement('img');
            img.src = FW.tokenUrl(stockData.chainId, s.address, s.symbol);
            img.alt = '';
            img.loading = 'lazy';
            const t = el('span');
            t.append(el('strong', '', s.symbol), el('span', 'stk-co', s.company));
            const p = el('span', 'stk-px');
            p.append(el('span', '', s.usd ? money(s.usd) : '—'), FW.changeEl(s.change24h));
            b.append(img, t, p);
            b.addEventListener('click', () => {
              $('#b-ca').value = s.address;
              clearTimeout(caT);
              lookupCa();
              stocksOpen(false, s.symbol);
              $('#b-stk-toggle').scrollIntoView({ block: 'nearest' });
            });
            li.append(b);
            return li;
          })
        : [el('li', 'small muted', 'No stock found.')])
    );
  }
  // the list opens and closes from its header (closed at first, and again once a stock is chosen)
  function stocksOpen(open, picked) {
    $('#b-stk-body').hidden = !open;
    $('#b-stk-toggle').setAttribute('aria-expanded', String(open));
    $('#b-stk-hint').textContent = open ? 'Hide the list' : picked ? `${picked} chosen · Show the list` : 'Show the list';
    if (open) {
      renderStocks();
      $('#b-stk-q').focus();
    }
  }
  async function showStocks(id) {
    const box = $('#b-stocks');
    if (!box) return;
    if (!stockData) {
      try {
        stockData = await api('GET', '/api/stocks');
      } catch {
        stockData = { stocks: [] };
      }
    }
    box.hidden = !(stockData.stocks.length && id === stockData.chainId && st.side !== 'sell');
    if (!box.hidden && !$('#b-stk-body').hidden) renderStocks();
  }
  async function setBuyNet(id) {
    showStocks(id);
    $('#from-chain').value = String(id);
    $('#to-chain').value = String(id);
    st.from = null;
    st.to = null;
    setSide('from', null);
    setSide('to', null);
    await fillPay();
    clearTimeout(caT);
    lookupCa();
    $('#b-ca').placeholder = id === SOL_ID ? 'Solana token (mint) address' : '0x… token contract address';
  }
  if (BUY) {
    root.querySelectorAll('.sw-chain, .sw-flip-row').forEach((e) => {
      e.hidden = true;
    });
    $('#b-ca').addEventListener('input', () => {
      clearTimeout(caT);
      caT = setTimeout(lookupCa, 400);
    });
    $('#b-net').addEventListener('change', () => setBuyNet(Number($('#b-net').value)));
    $('#b-pay').addEventListener('change', () => {
      const id = Number($('#b-net').value);
      setSide(st.side === 'sell' ? 'to' : 'from', tokenInfo(id, $('#b-pay').value));
    });
    $('#b-stk-q').addEventListener('input', renderStocks);
    $('#b-stk-toggle').addEventListener('click', () => stocksOpen($('#b-stk-body').hidden));
    $('#b-stocks').addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('#b-stk-body').hidden) {
        e.stopPropagation();
        stocksOpen(false);
        $('#b-stk-toggle').focus();
      }
    });
    $('#b-held').addEventListener('change', () => {
      if ($('#b-held').value) {
        $('#b-ca').value = $('#b-held').value;
        clearTimeout(caT);
        lookupCa();
      }
    });
    $('#b-tab-buy').addEventListener('click', () => {
      if (st.side !== 'buy') setTradeSide('buy');
    });
    $('#b-tab-sell').addEventListener('click', () => {
      if (st.side !== 'sell') setTradeSide('sell');
    });
    $('#b-find').hidden = true;
    $('#b-copy').addEventListener('click', () => {
      if (st.info)
        navigator.clipboard
          .writeText(st.info.address)
          .then(() => {
            $('#b-copy').textContent = 'Copied';
            setTimeout(() => {
              $('#b-copy').textContent = 'Copy address';
            }, 1500);
          })
          .catch(() => {});
    });
  }

  // ---------------- beside a chart: amounts in one press ----------------
  if (QUICK) {
    const quick = $('#tk-quick');
    const showQuick = () =>
      quick.querySelectorAll('button').forEach((b) => {
        b.hidden = (st.side === 'sell') === !!b.dataset.usd;
        b.setAttribute('aria-pressed', 'false');
      });
    const press = (b) => quick.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    quick.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      const t = st.from;
      if (!b || !t) return;
      press(b);
      if (b.dataset.usd) {
        dollarsIn(b.dataset.usd);
        return;
      }
      share(Number(b.dataset.part));
    });
    /** so many dollars of what one pays with */ const dollarsIn = (v) => {
      const t = st.from;
      if (!t || !price(t)) {
        if (t) $('#trade-error').textContent = `No dollar price for ${t.symbol}: type the amount in ${t.symbol}.`;
        return false;
      }
      st.usdMode = true;
      $('#amount').placeholder = '$0';
      $('#amount').value = String(v);
      changed(true);
      return true;
    };
    /** a part of what is held. Pressed before the balance is known: done as soon as it is */
    const share = (part) => {
      const t = st.from;
      st.part = null;
      if (!t || st.balance === null) {
        st.part = part;
        return;
      }
      if (part === 100) $('#max').click();
      else {
        st.usdMode = false;
        $('#amount').placeholder = '0';
        $('#amount').value = ethers.formatUnits((st.balance * BigInt(part)) / 100n, t.decimals);
        changed(true);
      }
      press(quick.querySelector(`[data-part="${part}"]`));
    };
    st.share = share;
    $('#amount').addEventListener('input', () => {
      st.part = null;
      press(null);
    });
    $('#sent-again').addEventListener('click', () => {
      setBusy($('#sign-form'), false);
      $('#sent-link').hidden = false;
      $('#amount').value = '';
      press(null);
      show('form');
      showBalance();
      changed();
      dollars();
    });
    window.FW.quick = {
      dollars: (v) => {
        const b = quick.querySelector(`[data-usd="${v}"]`);
        const ok = dollarsIn(v);
        if (ok) press(b);
        return ok;
      },
      side: async (s) => {
        if (st.side !== s) await setTradeSide(s);
        showQuick();
        tellPage('side');
      },
      now: () => st.side,
      ready: () => root.dataset.ready === '1',
    };
    for (const [id, s] of [
      ['#b-tab-buy', 'buy'],
      ['#b-tab-sell', 'sell'],
    ])
      $(id).addEventListener('click', () => {
        st.side = s;
        showQuick();
        tellPage('side');
      });
  } else if ($('#sw-parts')) {
    // the page of the exchanges: a part of what one has
    const l = $('#sw-parts');
    const press = (n) => l.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.part) === n)));
    $('#amount').addEventListener('input', () => press(0));
    l.addEventListener('click', (e) => {
      const b = e.target.closest('[data-part]');
      const t = st.from;
      if (!b || !t || st.balance === null) return;
      const n = Number(b.dataset.part);
      if (n === 100) $('#max').click();
      else {
        st.usdMode = false;
        $('#amount').placeholder = '0';
        $('#amount').value = ethers.formatUnits((st.balance * BigInt(n)) / 100n, t.decimals);
        changed(true);
      }
      press(n);
    });
  }

  // ---------------- start ----------------
  async function defaults(side) {
    const id = side === 'from' ? fromId() : toId();
    const list = await tokens(id);
    const usdc = ['USDC', 'USDG', 'USDT', 'USDT0', 'USDC.E', 'USDE', 'DAI']
      .map((n) => list.find((x) => x.symbol.toUpperCase() === n && x.verificationStatus === 'verified'))
      .find(Boolean);
    const nat = list.find((x) => isNative(id, x.address));
    if (side === 'from') return nat || list[0];
    if (BUY) return null;
    return (isBridge() ? nat : usdc) || list.find((x) => !isNative(id, x.address)) || list[0];
  }
  (async () => {
    [me, chains, cfg] = await Promise.all([api('GET', '/api/me'), getChains(), api('GET', '/api/trade/config')]);
    const all = [...(me.address ? chains.chains : []), ...(chains.solana && me.solAddress ? [chains.solana] : [])].filter((c) =>
      cfg.chains.includes(c.id)
    ); // an imported Solana key trades on Solana only
    byId = new Map(all.map((c) => [c.id, c]));
    feeLine(null);
    for (const s of ['#from-chain', '#to-chain'])
      $(s).replaceChildren(
        ...all.map((c) => {
          const o = el('option', '', c.name);
          o.value = String(c.id);
          return o;
        })
      );
    for (const s of ['#from-chain', '#to-chain']) FW.decorateSelect($(s), (v) => FW.netUrl(byId.get(Number(v))), { small: true });
    const p = new URLSearchParams(location.search);
    if (p.get('from') && byId.has(Number(p.get('from')))) $('#from-chain').value = p.get('from');
    $('#to-chain').value = p.get('to') && byId.has(Number(p.get('to'))) ? p.get('to') : $('#from-chain').value;
    if (BUY) {
      $('#b-net').replaceChildren(
        ...all.map((c) => {
          const o = el('option', '', c.name);
          o.value = String(c.id);
          return o;
        })
      );
      FW.decorateSelect($('#b-net'), (v) => FW.netUrl(byId.get(Number(v))));
      for (const s of ['#b-pay', '#b-held'])
        FW.decorateSelect($(s), (v, o) => (v ? FW.tokenUrl(Number($('#b-net').value), v, o.textContent.split(' ')[0]) : null));
      const pc = Number(root.dataset.chain || p.get('chain'));
      if (byId.has(pc)) $('#b-net').value = String(pc);
      else if (QUICK) {
        root.dataset.away = '1';
        tellPage('away');
        return;
      } // this wallet has no address on that network
      if (root.dataset.ca || p.get('ca')) $('#b-ca').value = root.dataset.ca || p.get('ca');
      $('#from-chain').value = $('#b-net').value;
      $('#to-chain').value = $('#b-net').value;
    }
    // a link that prepares the exchange (Get gas): networks, tokens, amount
    const fill = !BUY && byId.has(Number(p.get('from'))) && byId.has(Number(p.get('to')));
    if (fill) {
      $('#from-chain').value = p.get('from');
      $('#to-chain').value = p.get('to');
    }
    st.from = await defaults('from');
    st.to = await defaults('to');
    if (fill) {
      for (const [s, k, id] of [
        ['from', 'fromToken', fromId()],
        ['to', 'toToken', toId()],
      ]) {
        const t = (await tokens(id)).find((x) => sameAddr(id, x.address, p.get(k)));
        if (t) st[s] = t;
      }
      if (/^\d{1,12}(\.\d{1,18})?$/.test(p.get('amount') || '')) $('#amount').value = p.get('amount');
    }
    setTokenButton($('#from-token'), st.from, fromId());
    setTokenButton($('#to-token'), st.to, toId());
    $('#to-token-addr').textContent = st.to && !isNative(toId(), st.to.address) ? short(st.to.address) : '';
    showBalance();
    changed();
    countdown();
    if (BUY) {
      if (p.get('side') === 'sell') await setTradeSide('sell');
      else {
        await fillPay();
        if ($('#b-ca').value) lookupCa();
      }
      showStocks(Number($('#b-net').value));
    }
    $('#from-chain').addEventListener('change', async () => {
      setSide('from', await defaults('from').catch(() => null));
    });
    if ($('#gas-on'))
      $('#gas-on').addEventListener('change', () => {
        st.gas = $('#gas-on').checked;
        changed(true);
      });
    $('#to-chain').addEventListener('change', async () => {
      setSide('to', await defaults('to').catch(() => null));
    });
    window.FW.unlock.hint($('#password'));
    root.dataset.ready = '1';
    dollars();
    if (QUICK) {
      if (st.side === 'sell') await window.FW.quick.side('sell');
      tellPage('ready');
    }
  })().catch(() => {
    $('#trade-error').textContent = 'Could not load. Reload the page.';
  });
})();
