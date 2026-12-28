'use strict';
// The server's side of the Solana contract of the payments by tweet (solana/xpay/src/lib.rs). It answers the same questions as chain.js does for the
// other networks, so that index.js treats Solana like them. What is different on Solana:
//   - a statement of the attester is its signature on the transaction itself: worth nothing after about half a minute;
//   - money that waits is an account of its own (one per sender and tweet). When it is paid or taken back the account is gone, and the last
//     transaction that touched it says which. This server gives each one a number of its own (table x_solana);
//   - reading everything is one question (all the accounts of the program), asked every few minutes; in between, only the known ones are read.
// Its two keys are made from those of the other networks: nothing new to keep, and a change of keys changes them too.
const X = require('../../shared/solana-xpay');
const K = require('../../shared/solana-pocket');
const NET = require('./networks.json').solana;
const SOL = 501;
const NATIVE = 'native';
const mintOf = (t) => (t === NATIVE ? X.SYSTEM : t);
const nameOf = (mint) => (mint === X.SYSTEM ? NATIVE : mint);
const UNITS = 120_000;
const PRICE = 40_000; // the most work of one of our transactions, and what we offer for each unit (millionths of a lamport): 0.0000048 SOL
const isAddress = (a) => {
  try {
    return typeof a === 'string' && X.raw(a).length === 32;
  } catch {
    return false;
  }
};
const bytes = (a) => (a && a.data ? new Uint8Array(Buffer.from(a.data[0], 'base64')) : null);

function makeSolana({
  db,
  net,
  program,
  keys,
  RPC,
  coinUsd,
  spend = { today: () => 0, add: () => {} },
  dayUsd = 3,
  now = () => Date.now(),
  tokens = NET.tokens,
  tick = 900,
}) {
  const secret = { attester: X.seedFrom('attester', keys.attester), relayer: X.seedFrom('relayer', keys.relayer) };
  const attester = X.addressOf(secret.attester);
  const relayer = X.addressOf(secret.relayer);
  const P = program && isAddress(program) ? program : null;
  const at = (id) => (id === SOL && net && P ? P : null);
  const ids = () => (at(SOL) ? [SOL] : []);
  const place = P ? X.places(P) : null;
  const rpc = (method, params, ms = 9000) => RPC.call(net, method, params, ms);
  const sec = () => Math.floor(now() / 1000);
  const SURE = { commitment: 'confirmed' };
  const q = {
    row: db.prepare('SELECT * FROM x_solana WHERE id = ?'),
    find: db.prepare('SELECT * FROM x_solana WHERE address = ? AND since = ?'),
    last: db.prepare('SELECT * FROM x_solana WHERE address = ? ORDER BY since DESC LIMIT 1'),
    add: db.prepare('INSERT INTO x_solana (address, since, post) VALUES (?, ?, ?)'),
  };
  /** our own number for money that waits: the same address can serve twice, at two moments */
  const numberOf = (d) => {
    const r = q.find.get(d.address, d.since);
    return r ? r.id : Number(q.add.run(d.address, d.since, d.post).lastInsertRowid);
  };

  // ---------------------------------------------------------------- reading
  async function many(list) {
    const out = [];
    for (let i = 0; i < list.length; i += 100) {
      const r = await rpc('getMultipleAccounts', [list.slice(i, i + 100), { encoding: 'base64', ...SURE }]);
      if (!r || !Array.isArray(r.value)) throw new Error('no answer');
      out.push(...r.value.map((a) => (a && a.lamports > 0 ? { lamports: BigInt(a.lamports), owner: a.owner, data: bytes(a) } : null)));
    }
    return out;
  }
  const mine = (a, kind) => (a && a.owner === P ? X.reading[kind](a.data) : null);
  const rents = new Map();
  const rent = async (size) => {
    const h = rents.get(size);
    if (h && now() - h.t < 3_600_000) return h.v;
    const v = BigInt(await rpc('getMinimumBalanceForRentExemption', [size]));
    rents.set(size, { t: now(), v });
    return v;
  };
  let kept = null;
  /** the contract as it is now (kept one minute) */
  async function status(id, fresh = false) {
    if (!at(id)) return null;
    if (!fresh && kept && now() - kept.t < 60_000) return kept.v;
    const list = await many([place.config, ...tokens.map((t) => place.cap(mintOf(t.address)))]);
    const c = mine(list[0], 'config');
    if (!c) throw new Error('not installed');
    const v = {
      paused: c.paused,
      ours: c.attester === attester,
      guard: c.guard === relayer,
      owner: c.owner,
      round: c.round,
      next: c.nextAttester === X.SYSTEM ? null : c.nextAttester,
      caps: Object.fromEntries(
        tokens.map((t, i) => {
          const k = mine(list[i + 1], 'cap');
          return [
            t.address.toLowerCase(),
            k
              ? { on: k.on, least: k.least, each: k.each, instant: k.instant, daily: k.daily, used: k.used, since: k.since }
              : { on: false, least: 0n, each: 0n, instant: 0n, daily: 0n, used: 0n, since: 0 },
          ];
        })
      ),
    };
    v.open = !v.paused && v.ours;
    kept = { t: now(), v };
    return v;
  }
  const cap = (id, token) => (kept ? kept.v.caps[String(token).toLowerCase()] || null : null);
  /** what the server's key can still release at once now */
  async function budgetLeft(id, token) {
    const st = await status(id, true);
    const c = st.caps[String(token).toLowerCase()];
    const gone = BigInt(Math.min(86_400, Math.max(0, sec() - c.since)));
    const back = (c.daily * gone) / 86_400n;
    const used = c.used > back ? c.used - back : 0n;
    return used >= c.daily ? 0n : c.daily - used;
  }
  async function balance(id, token, who) {
    if (token === NATIVE) return BigInt((await rpc('getBalance', [who, SURE])).value);
    const [a] = await many([X.ataOf(who, token)]);
    const t = a && a.owner === X.TOKEN ? X.reading.token(a.data) : null;
    return t && t.owner === who ? t.amount : 0n;
  }
  /** the permission someone gave to their own tweets, and what is left of it now */
  async function auto(id, who, token) {
    const [a, t] = await many([place.auto(who), ...(token === NATIVE ? [] : [X.ataOf(who, token)])]);
    const w = mine(a, 'auto');
    const e = w && w.list.find((x) => x.mint === mintOf(token));
    const floor = await rent(X.sizes.auto);
    const pocket = w && a.lamports > floor ? a.lamports - floor : 0n;
    const k = t && t.owner === X.TOKEN ? X.reading.token(t.data) : null;
    const have = token === NATIVE ? pocket : k && k.owner === who ? k.amount : 0n;
    const total = token === NATIVE ? pocket : k && k.spender === place.vault ? k.allowed : 0n;
    if (!e) return { on: false, xId: w ? w.xId : '0', each: 0n, daily: 0n, today: 0n, total, have, until: 0, pocket, now: 0n };
    const s = sec();
    const used = s >= e.since + 86_400 ? 0n : e.used;
    const today = e.daily > used ? e.daily - used : 0n;
    const on = e.until >= s;
    const low = (...l) => l.reduce((x, y) => (y < x ? y : x));
    return {
      on,
      xId: w.xId,
      each: e.each,
      daily: e.daily,
      today,
      total,
      have,
      until: e.until * 1000,
      pocket,
      lastPost: w.lastPost,
      now: on ? low(e.each, today, total, have) : 0n,
    };
  }
  const view = (address, d, round) => ({
    id: numberOf({ address, since: d.since, post: d.post }),
    address,
    sender: d.sender,
    xId: d.xId,
    state: d.state === 2 && d.round !== round ? 1 : d.state,
    token: nameOf(d.mint),
    raw: d.amount,
    since: d.since * 1000,
    readyAt: d.state === 2 ? d.readyAt * 1000 : 0,
    claimTo: d.claimTo === X.SYSTEM ? null : d.claimTo,
    post: d.post,
  });
  /** what ended a deposit that has no account any more: the last transaction that did something with it */
  async function ending(address, since) {
    const list = await rpc('getSignaturesForAddress', [address, { limit: 25, ...SURE }], 12_000);
    for (const s of list || []) {
      if (s.err) continue;
      if (s.blockTime && s.blockTime < since) return null;
      const t = await rpc('getTransaction', [s.signature, { encoding: 'json', maxSupportedTransactionVersion: 1, ...SURE }], 12_000);
      if (!t || !t.transaction) return null; // whatever its kind: the network has several
      const m = t.transaction.message;
      const more = (t.meta || {}).loadedAddresses || {};
      const keys = [...m.accountKeys, ...(more.writable || []), ...(more.readonly || [])];
      const all = [...m.instructions, ...((t.meta || {}).innerInstructions || []).flatMap((x) => x.instructions)];
      for (const ix of all) {
        if (keys[ix.programIdIndex] !== P || !ix.accounts.some((i) => keys[i] === address)) continue;
        const what = X.raw(ix.data)[0];
        if (what === 6) return { state: 4, to: null };
        if (what === 4 || what === 5) return { state: 3, to: keys[ix.accounts[5]], byStatement: what === 4 };
      }
    }
    return null;
  }
  /** deposits by our numbers, as they are now: waiting, claimed (24 hours), paid or taken back. One that nobody can tell is left out. */
  async function deposits(id, list) {
    const rows = list.map((n) => q.row.get(n)).filter(Boolean);
    if (!rows.length) return [];
    const { round } = await status(id);
    const got = await many(rows.map((r) => r.address));
    const out = [];
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const d = mine(got[i], 'deposit');
      if (d && d.since === r.since) out.push(view(r.address, d, round));
      else {
        const e = await ending(r.address, r.since).catch(() => null);
        if (e) out.push({ id: r.id, address: r.address, gone: true, state: e.state, claimTo: e.to, byStatement: !!e.byStatement });
      }
    }
    return out;
  }
  /** everything the program holds, in one question. Some public servers refuse it: then null, and only what is known is read */
  async function all() {
    const r = await rpc('getProgramAccounts', [P, { encoding: 'base64', ...SURE }], 20_000).catch(() => null);
    if (!Array.isArray(r)) return null;
    const { round } = await status(SOL);
    const list = r.map((x) => ({ address: x.pubkey, lamports: BigInt(x.account.lamports), data: bytes(x.account) }));
    return {
      deposits: list
        .filter((a) => a.data[0] === 3)
        .map((a) => ({ a, d: X.reading.deposit(a.data) }))
        .filter((x) => x.d)
        .map(({ a, d }) => view(a.address, d, round)),
      autos: list
        .filter((a) => a.data[0] === 4)
        .map((a) => X.reading.auto(a.data))
        .filter(Boolean),
    };
  }
  /** the deposit of this sender for this tweet, if it is there */
  async function depositOf(sender, post) {
    const address = place.deposit(sender, post);
    const [a] = await many([address]);
    const d = mine(a, 'deposit');
    return d ? view(address, d, (await status(SOL)).round) : null;
  }

  // ---------------------------------------------------------------- what the two keys do
  const claimIx = (d, { to, xId }) =>
    X.xpay.claim(P, { payer: relayer, attester, deposit: d.address, to, sender: d.sender, xId, stamp: sec(), mint: mintOf(d.token) });
  const finishIx = (d) => X.xpay.claim(P, { payer: relayer, deposit: d.address, to: d.claimTo, sender: d.sender, mint: mintOf(d.token) });
  const payIx = (o) =>
    X.xpay.pay(P, {
      payer: relayer,
      attester,
      person: o.from,
      fromX: o.fromX,
      toX: o.toX,
      amount: o.amount,
      post: o.post,
      stamp: sec(),
      to: o.to,
      mint: mintOf(o.token),
      source: o.token === NATIVE ? undefined : X.ataOf(o.from, o.token),
    });
  const pauseIx = () => X.xpay.admin(P, { who: relayer, what: 'pause' });
  const fault = (w, m) => Object.assign(new Error(m || w), { why: w });
  const codeOf = (err) => {
    const e = err && err.InstructionError;
    return e && e[1] && typeof e[1].Custom === 'number' ? e[1].Custom : null;
  };
  const blockhash = async () => (await rpc('getLatestBlockhash', [SURE])).value.blockhash;
  let line = Promise.resolve();
  const after = (job) => {
    const p = line.then(job, job);
    line = p.catch(() => {});
    return p;
  };
  /** Sends one instruction of the contract, paid by our little wallet, after the network has tried it. `before(signature, transaction)` runs once it is signed and before it leaves. */
  const send = (ix, { maxUsd = 0.25, before = () => {}, urgent = false } = {}) =>
    after(async () => {
      const need = 1_700_000n; // an account to open may be advanced for a moment; it comes back in the same transaction
      const [hash, have, usd] = await Promise.all([blockhash(), balance(SOL, NATIVE, relayer), coinUsd(net).catch(() => null)]).catch(
        (e) => {
          throw fault('silent', e.message);
        }
      );
      if (have < need) throw fault('empty', 'no SOL left to pay network fees');
      const m = X.compile({ payer: relayer, ixs: [...X.budget({ units: UNITS, price: PRICE }), ix], blockhash: hash });
      const sigs = {};
      for (const [k, s] of [
        [relayer, secret.relayer],
        [attester, secret.attester],
      ])
        if (m.signers.includes(k)) sigs[k] = X.signWith(s, m.bytes);
      const t = X.assemble(m, sigs);
      if (!t.whole) throw fault('refused', 'a signature is missing');
      const cost = usd ? ((5000 * m.signers.length + (UNITS * PRICE) / 1e6) / 1e9) * usd : null;
      return leave(t, cost, { maxUsd, before, urgent });
    });
  /** tried on the network first, then sent. The same rules for everything that our little wallet pays */
  async function leave(t, cost, { maxUsd, before = () => {}, urgent = false, purse = { today: spend.today, add: spend.add, dayUsd } }) {
    if (cost === null || cost > maxUsd) throw fault('costly', `network fee ${cost === null ? 'unknown' : `$${cost.toFixed(4)}`}`);
    if (!urgent && purse.today() + cost > purse.dayUsd) throw fault('spent', "the day's network fees are used up");
    const dry = await rpc('simulateTransaction', [t.base64, { encoding: 'base64', sigVerify: false, ...SURE }]).catch((e) => {
      throw fault('silent', e.message);
    });
    if (!dry || !dry.value) throw fault('silent', 'no answer');
    if (dry.value.err) {
      const c = codeOf(dry.value.err);
      const text = JSON.stringify(dry.value.err);
      throw fault(
        (c !== null && (K.NO[c] || (ownError(dry.value) && X.NO[c]))) ||
          (/InsufficientFundsForRent/.test(text) ? 'rent' : /BlockhashNotFound/.test(text) ? 'old' : 'refused'),
        text
      );
    }
    before(t.signature, t.base64);
    purse.add(cost);
    try {
      await RPC.send(net, 'sendTransaction', [t.base64, { encoding: 'base64', skipPreflight: true, maxRetries: 5 }], t.signature);
    } catch (e) {
      if (!e.unsure) throw Object.assign(fault('refused', e.message), { hash: t.signature });
    }
    return { hash: t.signature, raw: t.base64 };
  }
  /** A transaction that someone else signed, and that our little wallet pays: the caller has checked every byte of it (lib/pocketsol.js). `keep`: lamports that must stay */
  const carry = (b64, cost, { keep = 0n, ...o }) =>
    after(async () => {
      const have = await balance(SOL, NATIVE, relayer).catch((e) => {
        throw fault('silent', e.message);
      });
      if (have < keep + 1_700_000n) throw fault('empty', 'no SOL left to pay network fees');
      const t = X.open(b64);
      if (t.keys[0] !== relayer) throw fault('refused', 'not for us to pay');
      const full = X.assemble(t, { ...t.sigs, [relayer]: X.signWith(secret.relayer, t.bytes) });
      return leave(full, cost, o);
    });
  /** did our program refuse it, or one that it called (the tokens)? Their numbers are not ours */
  const ownError = (v) => {
    const l = (v.logs || []).filter((x) => / failed: /.test(x));
    return l.length ? l[0].includes(P) : true;
  };
  /** { ok } when the network is sure, null when it has not said anything after `ms`. The same transaction is sent again while it can still arrive. */
  async function wait(hash, raw, ms = 40_000) {
    const end = now() + ms;
    let again = now() + 2500;
    for (;;) {
      const v = ((await rpc('getSignatureStatuses', [[hash], { searchTransactionHistory: true }], 8000).catch(() => ({}))).value || [])[0];
      if (v && v.err) return { ok: false, err: v.err };
      if (v && v.confirmationStatus && v.confirmationStatus !== 'processed') return { ok: true };
      if (now() > end) return null;
      if (raw && now() > again) {
        again = now() + 2500;
        rpc('sendTransaction', [raw, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]).catch(() => {});
      }
      await new Promise((y) => {
        setTimeout(y, tick);
      });
    }
  }
  const again = (raw) => rpc('sendTransaction', [raw, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]).catch(() => {});
  /** the same claim, for a wallet that pays the fee itself: signed by the attester, the wallet adds its own signature. Worth nothing after half a minute. */
  async function claimFor(d, { to, xId }) {
    const ix = X.xpay.claim(P, { payer: to, attester, deposit: d.address, to, sender: d.sender, xId, stamp: sec(), mint: mintOf(d.token) });
    const m = X.compile({ payer: to, ixs: [...X.budget({ units: UNITS, price: PRICE }), ix], blockhash: await blockhash() });
    return X.assemble(m, { [attester]: X.signWith(secret.attester, m.bytes) }).base64;
  }
  /** Is this signed transaction exactly this deposit, and nothing else? */
  function isDeposit(b64, { sender, xId, amount, post, token }) {
    let t;
    try {
      t = X.open(b64);
    } catch {
      return false;
    }
    if (t.signers.length !== 1 || t.signers[0] !== sender) return false;
    const own = t.ixs.filter((i) => !(i.program === X.BUDGET && (i.data[0] === 2 || i.data[0] === 3)));
    if (own.length !== 1 || own[0].program !== P) return false;
    const ix = own[0];
    const want = X.xpay.deposit(P, { sender, xId, amount, post, mint: mintOf(token), source: ix.keys[5] });
    return (
      want.data.length === ix.data.length &&
      want.data.every((x, i) => x === ix.data[i]) &&
      want.keys.length === ix.keys.length &&
      want.keys.every(([k], i) => k === ix.keys[i])
    );
  }
  /** what it costs, out of the author's pocket, to open an account for the person paid: a deposit, or their token account */
  async function opening({ kind, to, token }) {
    if (kind === 'deposit') return rent(X.sizes.deposit);
    if (token === NATIVE) return 0n;
    const [a] = await many([X.ataOf(to, token)]);
    return a ? 0n : rent(X.sizes.token);
  }
  const autosOf = (id, who, tokens) => Promise.all(tokens.map((t) => auto(id, who, t).catch(() => null)));
  return {
    SOL,
    attester,
    relayer,
    row: (n) => q.row.get(n),
    opening,
    ending,
    at,
    ids,
    tokens: () => tokens,
    status,
    cap,
    loadCaps: async () => {},
    budgetLeft,
    balance,
    auto,
    autosOf,
    deposits,
    depositOf,
    numberOf,
    all,
    rent,
    claimIx,
    finishIx,
    payIx,
    pauseIx,
    claimFor,
    send,
    carry,
    many,
    rpc,
    wait,
    again,
    isDeposit,
    addressOf: (sender, post) => place.deposit(sender, post),
    postDone: async (id, who, post) => {
      const [a] = await many([place.auto(who)]);
      const w = mine(a, 'auto');
      return !!w && w.lastPost === String(post);
    },
    forget: () => {
      kept = null;
    },
  };
}
module.exports = { makeSolana, isAddress, NET, SOL, NATIVE };
