'use strict';
// The rules that let tweets pay without a confirmation, written on the blockchains: how one is made, how many are made in a row
// ("everything at once"), and how all of them are removed. Used by the page of the tweets and by the panic button.
// Every rule is signed here, with the user's own key. The server only passes them on, and passes on nothing else (lib/xpay/all.js).
//   me(): the account of this page · contractOf(id): our contract there · hubOf(id): the contract of the rules inside people's own
//   addresses (evm/src/FortRules.sol) · netOf(id): { name, symbol }
window.FWRules = (me, contractOf, hubOf, netOf) => {
  const FW = window.FW;
  const { ethers } = window;
  const S = window.FWSol;
  const SC = window.FWSetCode;
  const SX = S.xpay;
  const SOL = 501;
  const Z = ethers.ZeroAddress;
  const DAY = 86_400_000;
  const X = new ethers.Interface([
    'function setAuto(address,uint64,uint128,uint128,uint64) payable',
    'function stopAuto(address[])',
    'function takeBack(uint256)',
    'function finish(uint256)',
    'function claim(uint256[],uint64,address,uint256,bytes)',
    ...['Closed', 'NotAllowed', 'NotWaiting', 'TooEarly', 'BadAmount', 'TokenOff', 'TransferFailed'].map((e) => `error ${e}()`),
  ]);
  const E20 = new ethers.Interface([
    'function approve(address,uint256) returns (bool)',
    'function allowance(address,address) view returns (uint256)',
    'function transfer(address,uint256) returns (bool)',
    'function balanceOf(address) view returns (uint256)',
  ]);
  const HUB = new ethers.Interface(['function set(uint64 xId,uint64 until,bytes32 root)', 'function stop()']);
  const isCoin = (t) => t === Z || t === 'native';
  const mintOf = (t) => (t === 'native' ? SX.SYSTEM : t);
  const nap = (ms) =>
    new Promise((y) => {
      setTimeout(y, ms);
    });
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const POCKET = 10_000_000n; // Solana: 0.01 SOL, to open accounts for people who have none
  const noGas = (id) => Object.assign(new Error('gas'), { gas: true, chain: id });
  const poor = (m) => /insufficient funds|INSUFFICIENT_FUNDS|insufficient balance/i.test(m || '');

  // ---- Solana ----
  const solRpc = async (method, params = []) => {
    const j = await (
      await FW.net('/api/rpc/solana', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
    ).json();
    if (j.error) throw new Error(j.error.message || 'Network error');
    return j.result;
  };
  const solKey = (w) => {
    const k = S.fromSeed(w.mnemonic.computeSeed());
    if (k.address !== me().solAddress) throw new Error('This password opened a different wallet. Nothing was sent.');
    return k;
  };
  /** what Solana answered to a trial, in our words. Our contract's own refusals have a number (shared/solana-xpay.js) */
  function solTrouble(v) {
    const e = (v || {}).err;
    const n = e && e.InstructionError && e.InstructionError[1] && e.InstructionError[1].Custom;
    const at = ((v || {}).logs || []).filter((l) => / failed: /.test(l))[0] || '';
    const ours = !!contractOf(SOL) && at.includes(contractOf(SOL));
    if (n !== undefined && ours && SX.NO[n])
      return Object.assign(
        new Error(SX.NO[n] === 'PostDone' ? 'This tweet was already paid.' : 'The contract refused. Reload the page and try again.'),
        { no: SX.NO[n] }
      );
    return new Error('Solana says this would fail: there is not enough SOL in your wallet for the network, or not enough of this token.');
  }
  /** Tries, signs and sends one Solana transaction made of `ixs`. `ref`: it is the payment of this tweet, checked by the server before it leaves. */
  async function solSend(w, make, ref) {
    const k = solKey(w);
    const { blockhash } = (await solRpc('getLatestBlockhash', [{ commitment: 'confirmed' }])).value;
    const m = SX.compile({ payer: k.address, ixs: [...SX.budget({ units: 150_000, price: 40_000 }), ...make(k)], blockhash });
    return solLeave(SX.assemble(m, { [k.address]: SX.signWith(k.secret, m.bytes) }), ref);
  }
  async function solLeave(t, ref) {
    const r = await solRpc('simulateTransaction', [
      t.base64,
      { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' },
    ]);
    if (!r.value || r.value.err) throw solTrouble(r.value);
    await FW.broadcast(
      'solana',
      'sendTransaction',
      [t.base64, { encoding: 'base64', preflightCommitment: 'confirmed' }],
      t.signature,
      ref ? { xpay: ref } : undefined
    );
    return {
      hash: t.signature,
      wait: async () => {
        for (let i = 0; i < 45; i += 1) {
          await nap(1200);
          const v = ((await solRpc('getSignatureStatuses', [[t.signature]]).catch(() => ({}))).value || [])[0];
          if (v && v.err) throw new Error('The network refused this transaction. Your money did not move, except the network fee.');
          if (v && v.confirmationStatus !== 'processed') return true;
        }
        throw new Error('Solana has not confirmed this yet. Reload the page in a minute before you try again.');
      },
    };
  }

  // ---- everything at once: what there is to sign on one network ----
  /** dollars in units of a coin, rounded down */
  const units = (usd, px, decimals) => {
    const n = usd / px;
    if (!(n > 0) || !Number.isFinite(n)) return 0n;
    const d = Math.min(decimals, 8);
    return BigInt(Math.floor(n * 10 ** d)) * 10n ** BigInt(decimals - d);
  };
  const near = (a, b) => (a > b ? a - b : b - a) * 10n <= b; // prices move: a rule within 10% is left as it is, the server keeps the exact limits in dollars
  /** The limits in dollars, in units of this coin, never above what the contract accepts. Coins and stocks whose price moves get a quarter more,
   *  so that a rule still holds after a fall: the server keeps the exact dollars. null: this coin cannot follow these limits */
  const limits = (c, each, day) => {
    if (!(c.usd > 0)) return null;
    const room = c.usd === 1 ? 1 : 1.25;
    const most = BigInt(c.most);
    let e = units(each * room, c.usd, c.decimals);
    if (e > most) e = most;
    let d = units(day * room, c.usd, c.decimals);
    if (d < e) d = e;
    return e < BigInt(c.least) || e === 0n ? null : { each: e, daily: d };
  };
  const blank = (n, way) => ({
    id: n.chainId,
    way,
    why: n.why || null,
    steps: [],
    coins: 0,
    stocks: 0,
    ready: 0,
    skipped: [],
    add: 0n,
    fee: 0n,
    usd: null,
    short: false,
  });
  const priced = (n, out) => {
    const own = n.coins.find((c) => isCoin(c.token));
    out.usd = own && own.usd > 0 ? own.usd : null;
  };

  /** With permissions and a pocket. `n`: what the server read there (GET /api/x/all). Limits in dollars; `aside`: dollars of the network's own coin to keep in the contract, 0 for none. */
  function plan(n, { each, day, until, aside = 0, stocks = true }) {
    const out = blank(n, 'pocket');
    if (out.why) return out;
    priced(n, out);
    const sol = n.chainId === SOL;
    const end = Math.floor(until / 1000);
    const days = BigInt(Math.max(7, Math.ceil((until - Date.now()) / DAY)));
    for (const c of [...n.coins].sort((a, b) => Number(a.stock) - Number(b.stock))) {
      const coin = isCoin(c.token);
      if ((c.stock && !stocks) || (coin && !(aside > 0))) continue;
      const l = c.known ? limits(c, each, day) : null;
      if (!l) {
        out.skipped.push(c.symbol);
        continue;
      }
      out[c.stock ? 'stocks' : 'coins'] += 1;
      const set = c.on && near(BigInt(c.each), l.each) && near(BigInt(c.daily), l.daily) && c.until >= until - 2 * DAY;
      const rule = { token: c.token, symbol: c.symbol, stock: c.stock, ...l, end, add: 0n };
      if (coin) {
        const want = units(aside, c.usd, c.decimals);
        const has = BigInt(c.have);
        const add = want > has && (want - has) * 20n >= want ? want - has : 0n;
        if (set && !add) {
          out.ready += 1;
          continue;
        }
        out.add += add;
        out.steps.push({ kind: 'coin', ...rule, add });
        continue;
      }
      const total = l.daily * days;
      const may = BigInt(c.left);
      const allow = may * 2n < total || may > total * 2n;
      if (set && !allow) {
        out.ready += 1;
        continue;
      }
      if (allow && may > 0n && n.chainId === 1) out.steps.push({ kind: 'zero', ...rule, total: 0n });
      /* USDT on Ethereum wants 0 before a new permission */ if (allow)
        out.steps.push({ kind: 'allow', ...rule, total, empty: c.have === '0' });
      if (!set) out.steps.push({ kind: 'rule', ...rule });
    }
    if (!out.steps.length) {
      if (!out.ready) out.why = 'none';
      return out;
    }
    const count = (...k) => BigInt(out.steps.filter((s) => k.includes(s.kind)).length);
    const have = BigInt(n.have);
    if (sol) {
      const pot = BigInt((n.coins.find((c) => c.pocket !== undefined) || { pocket: 0 }).pocket);
      const first = !n.coins.some((c) => c.on);
      out.fee = 20_000n + (first ? 1_250_000n : 0n) + 800_000n * BigInt(out.steps.filter((s) => s.kind === 'allow' && s.empty).length);
      out.open = pot < POCKET / 2n ? POCKET : 0n;
    } // rent of the accounts, and the pocket that opens accounts for others
    else {
      out.fee = ((count('allow', 'zero') * 70_000n + count('rule', 'coin') * 125_000n) * BigInt(n.gas) * 115n) / 100n;
      out.open = 0n;
    }
    if (have < out.fee) out.why = 'gas';
    else if (have < out.add + out.open + (out.fee * 13n) / 10n) out.short = true;
    return out;
  }
  /** Straight from the wallet: one signature. The address borrows the code of our rules, and keeps the root of its list of limits. */
  function planOwn(n, { each, day, until }) {
    const out = blank(n, 'own');
    if (!out.why && !n.own) out.why = 'none';
    if (!out.why && !n.own.known) out.why = 'silent';
    if (out.why) return out;
    priced(n, out);
    out.list = [];
    out.end = Math.floor(until / 1000);
    let fits = true;
    for (const c of n.coins) {
      const l = limits(c, each, day);
      if (!l) {
        out.skipped.push(c.symbol);
        continue;
      }
      out[c.stock ? 'stocks' : 'coins'] += 1;
      out.list.push({ token: c.token, ...l });
      fits = fits && !!c.own && near(BigInt(c.own.each), l.each) && near(BigInt(c.own.daily), l.daily);
    }
    if (!out.list.length) {
      out.why = 'none';
      return out;
    }
    if (n.own.on && fits && n.own.until >= until - 2 * DAY) {
      out.ready = out.list.length;
      return out;
    }
    out.steps.push({ kind: 'own' });
    out.other = n.own.place && !same(n.own.place, n.own.at) ? n.own.place : null;
    out.fee = (110_000n * BigInt(n.gas) * 115n) / 100n;
    if (BigInt(n.have) < (out.fee * 13n) / 10n) out.why = 'gas';
    return out;
  }

  /** Signs and sends what plan() or planOwn() found. `say(done, of)` after each step; ends when the network has taken everything. */
  async function run(w, n, p, xId, say = () => {}) {
    if (!p.steps.length) return;
    await (p.way === 'own'
      ? runOwn(w, n, p, xId, say)
      : p.id === SOL
        ? runSol(w, n, p, xId, say)
        : row(
            w,
            p.id,
            p.steps.map((s) => ({ kind: `${s.kind}|${s.stock ? '' : s.symbol}`, ...call(n, s, xId) })),
            say
          ));
    say(p.steps.length, p.steps.length);
  }
  async function runSol(w, n, p, xId, say) {
    const P = n.contract;
    const vault = SX.places(P).vault;
    const groups = []; // one group for each coin: its permission and its rule leave together
    for (const s of p.steps) {
      const mint = mintOf(s.token);
      let g = groups.find((x) => x.mint === mint);
      if (!g) {
        g = { mint, steps: [] };
        groups.push(g);
      }
      g.steps.push(s);
    }
    const withRule = groups.find((g) => g.steps.some((s) => s.kind !== 'allow'));
    if (withRule) withRule.extra = p.open;
    const ixs = (g, k) =>
      g.steps.flatMap((s) =>
        s.kind === 'allow'
          ? [
              SX.token.open({ payer: k.address, owner: k.address, mint: g.mint }),
              SX.token.approve({ owner: k.address, source: SX.ataOf(k.address, g.mint), spender: vault, amount: s.total }),
            ]
          : [
              SX.xpay.setAuto(P, {
                person: k.address,
                mint: g.mint,
                xId,
                each: s.each,
                daily: s.daily,
                until: s.end,
                add: s.add + (g.extra || 0n),
              }),
            ]
      );
    let done = 0;
    for (let i = 0; i < groups.length;) {
      // as many coins as one transaction can hold
      let take = groups.length - i;
      let sent = null;
      while (!sent) {
        const part = groups.slice(i, i + take);
        try {
          sent = await solSend(w, (k) => part.flatMap((g) => ixs(g, k)));
        } catch (e) {
          if (!/too large/.test(e.message) || take === 1) throw e;
          take -= 1;
        }
      }
      await sent.wait();
      done += groups.slice(i, i + take).reduce((a, g) => a + g.steps.length, 0);
      i += take;
      say(done, p.steps.length);
    }
  }
  const call = (n, s, xId) =>
    s.kind === 'allow' || s.kind === 'zero'
      ? { to: s.token, data: E20.encodeFunctionData('approve', [n.contract, s.total]), value: 0n }
      : { to: n.contract, data: X.encodeFunctionData('setAuto', [s.token, xId, s.each, s.daily, s.end]), value: s.add };
  const feesOf = async (pr) => {
    const f = await pr.getFeeData();
    const gp = ((f.gasPrice || 0n) * 12n) / 10n;
    return f.maxFeePerGas
      ? { type: 2, maxFeePerGas: f.maxFeePerGas > gp ? f.maxFeePerGas : gp, maxPriorityFeePerGas: f.maxPriorityFeePerGas }
      : { type: 0, gasPrice: gp };
  };
  /** the server passes on signed rules. An answer that was lost: { sent: 0, error }, and the caller looks at the network */
  const pass = async (body) => {
    try {
      return await FW.api('POST', '/api/x/all/send', body);
    } catch (e) {
      if (!e.offline && !(e.status >= 500) && e.status !== 429) throw e;
      return { sent: 0, error: e.message, lost: true };
    }
  };
  /** Many transactions of one wallet, one after the other: signed twenty at a time, passed on by the server, then waited for together. `kind` of each: those of one kind use the same gas, measured once. */
  async function row(w, id, list, say = () => {}) {
    const from = me().address;
    const pr = FW.provider(id);
    const gas = {};
    const count = (tag) => pr.getTransactionCount(from, tag);
    for (const kind of new Set(list.map((t) => t.kind))) {
      let last = null;
      for (const t of list.filter((x) => x.kind === kind).slice(0, 3)) {
        try {
          gas[kind] = ((await pr.estimateGas({ from, to: t.to, data: t.data, value: t.value })) * 15n) / 10n;
          break;
        } catch (e) {
          if (poor(`${e.code} ${e.message}`)) throw noGas(id);
          last = e;
        }
      }
      if (!gas[kind]) throw last;
    }
    let fee = await feesOf(pr);
    let nonce = await count('pending');
    let done = 0;
    let size = 20;
    const settled = async () => {
      for (let i = 0; ; i += 1) {
        if (
          await count('latest')
            .then((c) => c >= nonce)
            .catch(() => false)
        )
          return;
        if (i > 120) throw new Error('The network has not confirmed yet. Check again in a minute.');
        await nap(i < 10 ? 700 : 2000);
      }
    };
    for (let tries = 0; done < list.length;) {
      const part = list.slice(done, done + size);
      const raws = [];
      for (const [i, t] of part.entries())
        raws.push(
          await w.signTransaction({ chainId: id, nonce: nonce + i, to: t.to, data: t.data, value: t.value, gasLimit: gas[t.kind], ...fee })
        );
      const r = await pass({ chainId: id, raws });
      done += r.sent;
      nonce += r.sent;
      say(done, list.length);
      if (r.sent === part.length) {
        tries = 0;
        if (size === 1) await settled();
        continue;
      }
      if (poor(r.error)) throw noGas(id);
      tries += 1;
      if (tries > 5) throw new Error('The network did not take every transaction. Press the button again: it goes on where it stopped.');
      if (/delegated|in-?flight/i.test(r.error || '')) size = 1; // an address that borrows code: one at a time
      await nap(1500 * tries);
      const now = await count('pending').catch(() => nonce);
      if (r.lost && now > nonce) done = Math.min(list.length, done + now - nonce);
      /* they left, only the answer was lost */ nonce = now;
      fee = await feesOf(pr).catch(() => fee);
    }
    await settled();
  }

  // ---- the rules inside the person's own address ----
  /** one transaction to the contract of the rules, which can also make this address borrow its code (`place`), or give it back (`place` = zero) */
  async function hubSend(w, id, data, { place = null, book, say = () => {} } = {}) {
    const from = me().address;
    const pr = FW.provider(id);
    const to = hubOf(id);
    let gas;
    try {
      gas = await pr.estimateGas({ from, to, data });
    } catch (e) {
      if (poor(`${e.code} ${e.message}`)) throw noGas(id);
      throw e;
    }
    const [f, nonce, have] = await Promise.all([feesOf(pr), pr.getTransactionCount(from, 'pending'), pr.getBalance(from)]);
    const maxFeePerGas = f.maxFeePerGas || f.gasPrice;
    const maxPriorityFeePerGas = f.maxPriorityFeePerGas ?? f.gasPrice;
    const gasLimit = (gas * 15n) / 10n + (place ? 45_000n : 0n);
    if (have < gasLimit * maxFeePerGas) throw noGas(id);
    const raw = place
      ? SC.sign(w.signingKey, { chainId: id, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, to, data, place }).raw
      : await w.signTransaction({ chainId: id, nonce, to, data, value: 0n, gasLimit, ...f });
    const hash = ethers.keccak256(raw);
    for (let i = 0; ; i += 1) {
      const r = await pass({ chainId: id, raws: [raw], ...(book ? { book } : {}) });
      if (r.sent) break;
      if (poor(r.error)) throw noGas(id);
      if (await pr.getTransactionReceipt(hash).catch(() => null)) break;
      if (!r.lost || i > 4) throw new Error(r.error || 'The network did not take this transaction. Try again.');
      await nap(1500 * (i + 1));
    } // the same transaction again: it can only happen once
    say(1, 1);
    const r = await pr.waitForTransaction(hash);
    if (!r || r.status !== 1) throw new Error('The network refused this transaction. Your money did not move, except the network fee.');
  }
  const runOwn = (w, n, p, xId, say) =>
    hubSend(w, p.id, HUB.encodeFunctionData('set', [xId, p.end, SC.root(p.list)]), {
      place: n.own.place && same(n.own.place, n.own.at) ? null : n.own.at,
      book: SC.pack(p.list),
      say,
    });

  // ---- removing ----
  /** Removes every rule of one network from its contract: the money set aside comes back, and nothing pays by itself there any more. `list`: [{ token, have }] */
  async function remove(w, id, list, say = () => {}) {
    const at = contractOf(id);
    if (!list.length || !at) return;
    if (id === SOL) {
      await (
        await solSend(w, (k) =>
          list.flatMap((c) => [
            SX.xpay.stopAuto(at, { person: k.address, mint: mintOf(c.token) }),
            ...(isCoin(c.token) || !(BigInt(c.have || 0) > 0n)
              ? []
              : [SX.token.revoke({ owner: k.address, source: SX.ataOf(k.address, c.token) })]),
          ])
        )
      ).wait();
      say(1, 1);
      return;
    }
    const parts = [];
    for (let i = 0; i < list.length; i += 120) parts.push(list.slice(i, i + 120).map((c) => c.token));
    const held = list.filter((c) => !isCoin(c.token) && BigInt(c.total || 0) > 0n && (!c.stock || BigInt(c.have || 0) > 0n)); // the permission of a stock that is not held can stay: without a rule it is worth nothing
    await row(
      w,
      id,
      [
        ...parts.map((t, i) => ({ kind: `stop${i}`, to: at, data: X.encodeFunctionData('stopAuto', [t]), value: 0n })),
        ...held.map((c) => ({
          kind: `allow|${c.stock ? '' : c.symbol}`,
          to: c.token,
          data: E20.encodeFunctionData('approve', [at, 0n]),
          value: 0n,
        })),
      ],
      say
    );
  }
  /** the address gives the code back and forgets its rule, in one signature: it is an ordinary address again */
  const removeOwn = (w, id, borrows = true, say) => hubSend(w, id, HUB.encodeFunctionData('stop'), { place: borrows ? Z : null, say });
  /** Everything, everywhere. `autos`: what GET /api/x/auto answered. `line(id)` gives, for each network, (done, of, error, end) => {}. Returns the errors. */
  async function removeAll(w, autos, line = () => () => {}) {
    const ids = [
      ...new Set([
        ...autos.list
          .filter((a) => a.known === false || a.on || BigInt(a.have || 0) > 0n || BigInt(a.total || 0) > 0n)
          .map((a) => a.chainId),
        ...autos.list.map((a) => a.chainId),
        ...autos.own.map((o) => o.chainId),
      ]),
    ];
    const bad = [];
    await Promise.all(
      ids.map(async (id) => {
        const say = line(id);
        const mine = autos.list.filter((a) => a.chainId === id);
        const own = autos.own.find((o) => o.chainId === id);
        try {
          if (own) await removeOwn(w, id, own.borrows || !own.known, say);
          if (mine.length) await remove(w, id, mine, say);
          await FW.api('POST', '/api/x/all/off', { chainId: id });
          say(1, 1, null, true);
        } catch (e) {
          bad.push({ id, error: e });
          say(0, 0, e, true);
        }
      })
    );
    return bad;
  }
  const words = (x) =>
    x.gas ? `You need a little ${netOf(x.chain).symbol} on ${netOf(x.chain).name} to pay the network fee.` : x.shortMessage || x.message;
  return {
    X,
    E20,
    SX,
    SOL,
    POCKET,
    isCoin,
    mintOf,
    solRpc,
    solKey,
    solSend,
    solLeave,
    plan,
    planOwn,
    run,
    remove,
    removeOwn,
    removeAll,
    words,
  };
};
