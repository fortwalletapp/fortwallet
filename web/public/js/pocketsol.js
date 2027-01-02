'use strict';
// Shared pockets on Solana (solana/pocket/src/lib.rs), for pockets.js: what is different there. A pocket is an account that its owner opens and closes; a wallet that
// takes money signs a whole transaction, which the site's little wallet pays. Everything is written here (solana-lite.js) and signed on this device.
(function () {
  const FW = window.FW;
  const S = window.FWSol;
  if (!FW || !S || !S.pocket) return;
  const K = S.pocket;
  const X = S.xpay;
  const { SYSTEM, TOKEN } = X;
  const NAME = 'Solana';
  const SURE = { commitment: 'confirmed' };
  const mintOf = (t) => (t === 'native' ? SYSTEM : t);
  const nap = (ms) =>
    new Promise((y) => {
      setTimeout(y, ms);
    });
  const { TOKEN22 } = X;
  const tpOf = (n) => (Number(n) === 22 ? TOKEN22 : TOKEN);
  const REST = 900_000n;
  const WORK = 260_000;
  const FEE = 5000n + BigInt((WORK * K.PRICE) / 1e6); // what a wallet keeps to stay open, and the network fee of an opening, in lamports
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
  const bytes = (a) => Uint8Array.from(atob(a.data[0]), (c) => c.charCodeAt(0));
  const many = async (l) => (await rpc('getMultipleAccounts', [l, { encoding: 'base64', ...SURE }])).value;
  const tokensIn = (a, mint, tp = TOKEN) => {
    const t = a && a.owner === tp ? X.reading.token(bytes(a)) : null;
    return t && t.mint === mint ? t.amount : 0n;
  };
  /** what this wallet has of a token, in its usual account */
  const tokens = async (owner, mint) => {
    const [a] = await many([X.ataOf(owner, mint)]);
    return tokensIn(a, mint);
  };
  /** why a line of the list is not good, or null */
  function vet(a, { known = [], token = null } = {}) {
    if (/^0x/i.test(a)) return 'This is an address of another network. On Solana, addresses do not start with 0x.';
    if (!S.isAddress(a)) return 'This is not a Solana address. Copy it again.';
    if (a === SYSTEM) return 'Nobody holds this address.';
    if (a === token) return 'This is the address of a token, not of a wallet.';
    return known.includes(a) ? 'This address is already in the list.' : null;
  }
  /** the Solana key of this wallet. account: the address of the account's own wallet, whose words open the others */
  async function keyOf(pw, address, ref, account) {
    const w = await FW.unlock.wallet(pw, ref === 'main' ? account : null, { id: ref });
    const k = FW.unlock.sol(w);
    if (k.address !== address) throw new Error('This password opened a different wallet. Nothing was sent.');
    return k;
  }
  const blockhash = async () => (await rpc('getLatestBlockhash', [SURE])).value.blockhash;
  /** signed by this wallet, which pays too: { b64, hash } */
  async function signed(key, ixs) {
    const m = X.compile({ payer: key.address, ixs, blockhash: await blockhash() });
    const t = X.assemble(m, { [key.address]: X.signWith(key.secret, m.bytes) });
    return { b64: t.base64, hash: t.signature };
  }
  /** sent, and waited for. true: it happened. false: the network refused it */
  async function sent(t, ms = 90_000) {
    await FW.broadcast('solana', 'sendTransaction', [t.b64, { encoding: 'base64', preflightCommitment: 'confirmed' }], t.hash);
    const end = Date.now() + ms;
    for (let i = 0; Date.now() < end; i += 1) {
      await nap(i < 10 ? 700 : 2000);
      const r = await rpc('getSignatureStatuses', [[t.hash]]).catch(() => null);
      const v = r && r.value && r.value[0];
      if (v && v.err) return false;
      if (v && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')) return true;
    }
    throw new Error('The network has not answered yet. Reload the page before you try again.');
  }

  /** What this wallet has, enough of the token and of the dollars that an opening takes: else it says what is missing. -> [its lamports, the accounts of `more`] */
  async function purse(o, pay, tp, more = []) {
    const mint = mintOf(o.m.token);
    const coin = mint === SYSTEM;
    const say = (x, d) => FW.fmtUnits(x, d, 6);
    const same = pay && pay.mint === mint;
    const got = await many([o.me, coin ? o.me : X.ataOf(o.me, mint, tp), pay ? X.ataOf(o.me, pay.mint) : o.me, ...more]);
    const inside = coin ? 0n : tokensIn(got[1], mint, tp);
    const dollars = pay ? tokensIn(got[2], pay.mint) : 0n;
    const want = o.amount + (same ? pay.amount : 0n);
    if (!coin && inside < want)
      throw new Error(
        same
          ? `You have ${say(inside, o.m.decimals)} ${o.m.symbol} on ${NAME}: not enough for this pocket and its price, ${say(want, o.m.decimals)} ${o.m.symbol} in all.`
          : `You have ${say(inside, o.m.decimals)} ${o.m.symbol} on ${NAME}: not enough for this pocket.`
      );
    if (pay && !same && dollars < pay.amount)
      throw new Error(
        `You have ${say(dollars, 6)} ${o.way.symbol} on ${NAME}. Opening a pocket costs ${`${say(pay.amount, 6)} ${o.way.symbol}`}.`
      );
    return [BigInt(got[0] ? got[0].lamports : 0), got.slice(3)];
  }
  /** Tried on the network, before anything is signed */
  async function trial(me, ixs) {
    const m = X.compile({ payer: me, ixs, blockhash: await blockhash() });
    const r = await rpc('simulateTransaction', [
      X.assemble(m, {}).base64,
      { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, ...SURE },
    ]);
    if (!r || !r.value) throw new Error('The network did not answer. Try again in a moment.');
    if (r.value.err) throw new Error('The network refuses this pocket. Check it, then try again.');
  }
  const saltOf = () => BigInt(`0x${[...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, '0')).join('')}`);
  /** The same for a pocket to claim from. o: { program, till, me, m, amount, most, from, backFrom, key, salt, way, to, terms } -> { build(key), cost, deposit } */
  async function examineClaim(o) {
    const mint = mintOf(o.m.token);
    const coin = mint === SYSTEM;
    const tp = tpOf(o.m.tp);
    const pay = o.way ? { mint: o.way.token, amount: BigInt(o.way.raw), to: o.to } : null;
    const [have] = await purse(o, pay, tp);
    const deposit = BigInt(o.terms.deposit);
    const shop = !coin && o.terms.shop ? BigInt(o.terms.account) : 0n;
    /* our own account for this token, opened with the first pocket of it: else the 0.25 % would stay in the pocket */ const sol =
      deposit + shop + (coin ? o.amount : 0n) + FEE;
    if (have < sol + REST)
      throw new Error(`You need ${FW.fmtUnits(sol + REST, 9, 6)} SOL on Solana for this pocket, and you have ${FW.fmtUnits(have, 9, 6)}.`);
    const build = (key) =>
      K.openingClaim(o.program, {
        owner: o.me,
        salt: o.salt,
        mint,
        backFrom: o.backFrom,
        from: o.from,
        most: o.most,
        key: key || null,
        till: o.till,
        amount: o.amount,
        price: pay,
        shop: !!o.terms.shop,
        units: WORK,
        tp,
        decimals: o.m.decimals,
      }).ixs;
    await trial(o.me, build(o.key));
    return { build, cost: FEE + shop, deposit };
  }
  /** Somebody claims: their wallet signs and pays, with the key of the link beside it. p: the pocket as the server just read it; secret: the 32 bytes of the link, or null */
  async function claim(p, key, raw, secret) {
    const mint = mintOf(p.token);
    const link = secret ? { secret, address: X.addressOf(secret) } : null;
    const ixs = K.claiming(p.factory, {
      wallet: key.address,
      pocket: p.address,
      mint,
      key: link && link.address,
      till: p.till,
      amount: raw,
      tp: tpOf(p.tp),
    });
    const [a, t] = await many([key.address, mint === SYSTEM ? key.address : X.ataOf(key.address, mint, tpOf(p.tp))]);
    const c = p.costs || { receipt: '1100000', account: '2100000' };
    const need = 5000n * (link ? 2n : 1n) + 6000n + BigInt(c.receipt) + (mint !== SYSTEM && !t ? BigInt(c.account) : 0n);
    const has = BigInt(a ? a.lamports : 0);
    if (has < need + REST)
      throw new Error(
        `Your wallet needs ${FW.fmtUnits(need + REST, 9, 6)} SOL to claim: the network fee, and small deposits. It has ${FW.fmtUnits(has, 9, 6)}.`
      );
    const m = X.compile({ payer: key.address, ixs, blockhash: await blockhash() });
    const sigs = { [key.address]: X.signWith(key.secret, m.bytes) };
    if (link) sigs[link.address] = X.signWith(link.secret, m.bytes);
    const one = X.assemble(m, sigs);
    const r = await rpc('simulateTransaction', [
      one.base64,
      { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, ...SURE },
    ]);
    const err = r && r.value && r.value.err;
    if (err) {
      const code = err.InstructionError && err.InstructionError[1] && err.InstructionError[1].Custom;
      throw Object.assign(new Error('refused'), { why: K.NO[code] || null });
    }
    return { b64: one.base64, hash: one.signature };
  }
  const forget = (program, wallet, pocket) => [...X.budget({ units: 40_000, price: K.PRICE }), K.ix.forget(program, { wallet, pocket })];

  /** Everything that opening does, tried on the network. o: { program, me, m, list, amount, backFrom, feeMost, way, to, deposit } -> { ixs, pocket, cost, deposit, contracts } */
  async function examine(o) {
    const mint = mintOf(o.m.token);
    const tp = tpOf(o.m.tp);
    const pay = o.way ? { mint: o.way.token, amount: BigInt(o.way.raw), to: o.to } : null;
    const [have, theirs] = await purse(
      o,
      pay,
      tp,
      o.list.map((x) => x.address)
    );
    const coin = mint === SYSTEM;
    const say = (x, d) => FW.fmtUnits(x, d, 6);
    const deposit = BigInt(o.deposit.base) + BigInt(o.deposit.each) * BigInt(o.list.length);
    const aside = o.feeMost * BigInt(o.list.length);
    const sol = deposit + aside + (coin ? o.amount : 0n) + FEE;
    if (have < sol + REST) throw new Error(`You need ${say(sol + REST, 9)} SOL on Solana for this pocket, and you have ${say(have, 9)}.`);
    for (const [i, a] of theirs.entries())
      if (a && (a.executable || a.owner === TOKEN || a.owner === TOKEN22))
        throw new Error(`This is not a wallet: ${o.list[i].address}. Ask for the address that receives SOL.`);
    const lost = o.list.find((x, i) => !theirs[i] && !S.isWallet(x.address));
    if (lost) throw new Error(`Nobody can hold this address: ${lost.address}. Copy it again.`); // on Solana an address carries no check of its own: a missing letter gives another address
    const salt = saltOf();
    const t = K.opening(o.program, {
      owner: o.me,
      salt,
      mint,
      backFrom: o.backFrom,
      feeMost: o.feeMost,
      list: o.list,
      amount: o.amount,
      price: pay,
      units: WORK,
      tp,
      decimals: o.m.decimals,
    });
    const m = X.compile({ payer: o.me, ixs: t.ixs, blockhash: await blockhash() });
    const r = await rpc('simulateTransaction', [
      X.assemble(m, {}).base64,
      { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, ...SURE },
    ]);
    if (!r || !r.value) throw new Error('The network did not answer. Try again in a moment.');
    if (r.value.err) throw new Error('The network refuses this pocket. Check the list, then try again.');
    return {
      ixs: t.ixs,
      pocket: t.pocket,
      cost: FEE,
      deposit,
      aside,
      unseen: o.list.filter((x, i) => !theirs[i]).map((x) => x.address),
      contracts: o.list.filter((x, i) => !S.isWallet(x.address) || (theirs[i] && theirs[i].owner !== SYSTEM)),
    };
  }
  /** one transaction for each wallet of `plan`, signed here, that the site's little wallet pays. v: the pocket as the server just read it */
  async function orders(v, plan, pw, program, account) {
    const { fee, feeTo, blockhash: hash } = v.terms;
    const out = [];
    for (const { w, raw } of plan) {
      const key = await keyOf(pw, w.address, w.ref, account);
      const m = X.compile({
        payer: feeTo,
        ixs: K.taking(program, {
          payer: feeTo,
          wallet: w.address,
          pocket: v.address,
          mint: mintOf(v.token),
          amount: raw,
          fee: BigInt(fee),
          tp: tpOf(v.tp),
        }),
        blockhash: hash,
      });
      out.push({ wallet: w.address, amount: String(raw), fee, tx: X.assemble(m, { [w.address]: X.signWith(key.secret, m.bytes) }).base64 });
    }
    return out;
  }
  /** did these wallets receive their money? Asked to the server, which follows what it sent. plan: what was asked, before */
  async function arrived(id, plan, ms = 100_000) {
    const end = Date.now() + ms;
    for (let i = 0; Date.now() < end; i += 1) {
      await nap(i < 8 ? 900 : 2500);
      const v = await FW.api('GET', `/api/pockets/${id}?fresh=1`).catch(() => null);
      if (!v || !v.held) continue;
      const now = plan.map((x) => v.yours.find((y) => y.address === x.w.address));
      if (now.some((y) => !y || y.flying || y.taken === null)) continue;
      const done = plan.filter((x, k) => BigInt(now[k].taken) >= BigInt(x.w.taken) + x.raw);
      return done;
    }
    return null;
  }
  /** without the site: each wallet pays the network itself, and opens its own token account if it has none */
  async function alone(v, plan, pw, program, account) {
    const mint = mintOf(v.token);
    for (const { w, raw } of plan) {
      const key = await keyOf(pw, w.address, w.ref, account);
      const take = K.taking(program, {
        payer: w.address,
        wallet: w.address,
        pocket: v.address,
        mint,
        amount: raw,
        fee: 0n,
        units: 120_000,
        tp: tpOf(v.tp),
      });
      const own = mint === SYSTEM ? [] : [X.token.open({ payer: w.address, owner: w.address, mint, program: tpOf(v.tp) })];
      if (!(await sent(await signed(key, [...take.slice(0, 2), ...own, take[2]]))))
        throw new Error('The network refused this request. Nothing was taken.');
    }
  }
  const close = (program, p) => K.closing(program, { owner: p.owner, pocket: p.address, mint: mintOf(p.token), tp: tpOf(p.tp) });
  const add = (p, raw) =>
    K.adding({ owner: p.owner, pocket: p.address, mint: mintOf(p.token), amount: raw, tp: tpOf(p.tp), decimals: p.decimals });
  window.FWPocketSol = {
    rpc,
    many,
    vet,
    tokens,
    examine,
    examineClaim,
    claim,
    forget,
    keyOf,
    signed,
    sent,
    orders,
    arrived,
    alone,
    close,
    add,
    isAddress: S.isAddress,
  };
})();
