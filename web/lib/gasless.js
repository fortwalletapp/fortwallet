'use strict';
// Sending dollars without the network's coin: the server's side (the rules are in public/js/gaslesslib.js). Two orders signed by the person, the
// payment and the fee, go to the network in one transaction through Multicall3: both happen, or none. Nothing here can move money without
// those signatures, and we never see a key: this only pays the coin, and is paid back in dollars.
// What it could lose is bounded: every sending is tried first, and may not use more gas than the fee pays for (an address that borrows code runs
// that code here: it must not burn our coin); a day has a budget, coin is kept for the payments by tweet, one payment at a time per person, and
// someone whose transactions fail on purpose is stopped.
const { Interface, verifyTypedData, getAddress } = require('ethers');
const G = require('../public/js/gaslesslib');
const { pointer } = require('../public/js/setcode');
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
]);
const T = new Interface([
  'function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,bytes signature)',
  'function balanceOf(address) view returns (uint256)',
]);
const GAS = 260_000n;
const DAY = 86_400_000;
const HOUR = 3600_000;
const LEAST = 0.01;
const MARGIN = 1.3; // gas of both orders, a new recipient included; the smallest fee; what is asked above the cost, because it moves while one reads
const RESERVE = { 1: 0.5 };
const KEEP_USD = 0.25;
const BIG = { 1: 4 };
const MOST_USD = 0.12;

function mountGasless(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chain,
    chainById,
    log,
    sent = () => {},
    env = process.env,
    tokens = G.TOKENS,
    now = () => Date.now(),
    multi = MULTI,
  }
) {
  const q = {
    add: db.prepare(
      "INSERT INTO gasless (user_id, chain_id, hash, token, raw, fee, cost, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?)"
    ),
    state: db.prepare("UPDATE gasless SET state = ? WHERE hash = ? AND state = 'sent'"),
    cost: db.prepare('UPDATE gasless SET cost = ? WHERE hash = ?'),
    old: db.prepare('DELETE FROM gasless WHERE user_id IS NULL AND at < ?'),
    flying: db.prepare("SELECT * FROM gasless WHERE state = 'sent' AND user_id = ? AND chain_id = ?"),
    open: db.prepare("SELECT * FROM gasless WHERE state = 'sent' ORDER BY id LIMIT 40"),
    bad: db.prepare("SELECT COUNT(*) n FROM gasless WHERE user_id = ? AND state = 'failed' AND at > ?"),
    many: db.prepare('SELECT COUNT(*) n FROM gasless WHERE user_id = ? AND at > ?'),
    spent: db.prepare(
      "SELECT COALESCE(SUM(CASE state WHEN 'done' THEN MAX(cost - fee, 0) WHEN 'gone' THEN 0 ELSE cost END), 0) usd FROM gasless WHERE at > ?"
    ),
    sums: db.prepare(
      'SELECT state, COUNT(*) n, COALESCE(SUM(fee), 0) fee, COALESCE(SUM(cost), 0) cost FROM gasless WHERE at > ? GROUP BY state'
    ),
  };
  const dayUsd = Number(env.GASLESS_FEES_PER_DAY) > 0 ? Number(env.GASLESS_FEES_PER_DAY) : 5;
  const typed = /^0x[0-9a-fA-F]{40}$/.test(String(env.GASLESS_FEE_WALLET || '').trim())
    ? getAddress(String(env.GASLESS_FEE_WALLET).trim().toLowerCase())
    : null;
  const off = env.GASLESS === '0';
  // the dollars go to the wallet named in .env, else to the owner of the contract of the payments by tweet: never to a key kept on this server
  const owners = new Map();
  async function payee(id) {
    if (typed) return typed;
    const h = owners.get(id);
    if (h && now() - h.at < HOUR) return h.v;
    const v = await chain.owner(id);
    if (!/^0x[0-9a-fA-F]{40}$/.test(v || '') || /^0x0{40}$/.test(v) || G.same(v, chain.relayer)) throw new Error('nobody to pay');
    owners.set(id, { v, at: now() });
    return v;
  }
  const tokenOn = (id, address) => {
    const t = tokens[id];
    return t && chainById(id) && G.same(t.address, address) ? t : null;
  };
  const usdOf = (raw, t) => Number(raw) / 10 ** t.decimals;
  const purse = { today: () => q.spent.get(now() - DAY).usd, add: () => {}, dayUsd };
  /** what the network asks now: { usd, keep } or a reason in one word */
  async function price(id) {
    if (off) return { why: 'off' };
    if (!chain.at(id) && !typed) return { why: 'off' };
    const c = await chain.costOf(id, GAS);
    if (c.usd === null) return { why: 'busy' };
    if (c.usd > (BIG[id] || MOST_USD)) return { why: 'costly' };
    const keep = BigInt(Math.round(((RESERVE[id] || KEEP_USD) / c.coin) * 1e9)) * 1_000_000_000n;
    if (c.have < keep + GAS * c.price * 2n) return { why: 'empty' };
    if (purse.today() + c.usd > dayUsd) return { why: 'busy' };
    return { usd: c.usd, keep };
  }
  const limit = limiter(60, 5 * 60_000);
  const tries = limiter(20, HOUR);
  const paused = (u) => q.bad.get(u.id, now() - DAY).n >= 3 || q.many.get(u.id, now() - DAY).n >= 60;
  app.get('/api/gasless', needUser, async (req, res) => {
    const id = Number(req.query.chain);
    const t = tokenOn(id, req.query.token);
    if (!limit.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
    limit.hit(req.user.id);
    if (off) return res.json({ ok: false, why: 'off' });
    if (!t) return res.json({ ok: false, why: 'token' });
    if (paused(req.user)) return res.json({ ok: false, why: 'busy' });
    let p;
    let to;
    try {
      [p, to] = await Promise.all([price(id), payee(id)]);
    } catch {
      return res.json({ ok: false, why: 'busy' });
    }
    if (p.why) return res.json({ ok: false, why: p.why });
    const usd = Math.max(LEAST, p.usd * MARGIN);
    return res.json({
      ok: true,
      chainId: id,
      token: t.address,
      symbol: t.symbol,
      decimals: t.decimals,
      name: t.name,
      version: t.version,
      to,
      now: Math.floor(now() / 1000),
      fee: String(BigInt(Math.ceil(usd * 1000)) * 10n ** BigInt(t.decimals - 3)),
    });
  });
  /** one signed order, exactly as it must be; null when it is not */
  function order(o, from, t) {
    if (!o || typeof o !== 'object') return null;
    const num = (x) => (/^\d{1,40}$/.test(String(x)) ? BigInt(x) : null);
    const v = num(o.value);
    const until = num(o.validBefore);
    const s = BigInt(Math.floor(now() / 1000));
    if (
      v === null ||
      v <= 0n ||
      until === null ||
      until < s + 60n ||
      until > s + BigInt(G.LIFE) + 120n ||
      !/^0x[0-9a-fA-F]{40}$/.test(o.to || '') ||
      /^0x0{40}$/.test(o.to) ||
      !/^0x[0-9a-fA-F]{64}$/.test(o.nonce || '') ||
      !/^0x[0-9a-fA-F]{130}$/.test(o.signature || '')
    )
      return null;
    if (G.same(o.to, from) || G.same(o.to, t.address)) return null;
    return {
      from: getAddress(from),
      to: getAddress(o.to.toLowerCase()),
      value: v,
      validAfter: 0n,
      validBefore: until,
      nonce: o.nonce.toLowerCase(),
      signature: o.signature.toLowerCase(),
    };
  }
  const read = (id, method, params) => RPC.call(chainById(id), method, params, 9000);
  /** what became of one sending, and what it really cost. True while it is still on its way */
  async function look(r) {
    const x = await read(r.chain_id, 'eth_getTransactionReceipt', [r.hash]).catch(() => null);
    if (!x) {
      const old = now() - r.at > HOUR;
      if (old) q.state.run('gone', r.hash);
      return !old;
    }
    const real = await chain.paidFor(r.chain_id, x).catch(() => null);
    if (real !== null) q.cost.run(real, r.hash);
    q.state.run(x.status === '0x1' ? 'done' : 'failed', r.hash);
    return false;
  }
  const used = new Map();
  const working = new Set(); // orders already carried (their numbers, until they are too old to be used), people whose payment is being sent
  app.post('/api/gasless', needUser, async (req, res) => {
    const u = req.user;
    const b = req.body || {};
    const id = Number(b.chainId);
    const t = tokenOn(id, b.token);
    if (!t || !u.address) return fail(res, 400, 'This token cannot be sent this way.');
    if (!tries.check(u.id) || paused(u))
      return fail(res, 429, "Too many payments this way. Get some of the network's coin, or wait until tomorrow.");
    const pay = order(b.payment, u.address, t);
    const fee = order(b.fee, u.address, t);
    if (!pay || !fee || pay.nonce === fee.nonce) return fail(res, 400, 'This payment is not complete. Reload the page and try again.');
    tries.hit(u.id);
    for (const [k, x] of used) if (x.end < now()) used.delete(k);
    const marks = [pay, fee].map((o) => `${id}|${String(u.address).toLowerCase()}|${o.nonce}`);
    const before = marks.map((m) => (used.get(m) || {}).hash);
    if (before[0] && before[0] === before[1]) return res.json({ ok: true, hash: before[0] }); // the page did not get our answer and gives the same orders again
    if (working.has(u.id) || before.some(Boolean))
      return fail(res, 409, 'Your last payment is still on its way. Look at your history in a moment.');
    working.add(u.id);
    let gone = null;
    try {
      gone = await carry();
    } finally {
      working.delete(u.id);
      if (gone) for (const m of marks) used.set(m, { hash: gone, end: now() + 2 * G.LIFE * 1000 });
    }
    return undefined;
    async function carry() {
      // the number of the transaction once it has left
      const no = (status, words) => {
        fail(res, status, words);
        return false;
      };
      let to;
      let p;
      let code;
      let held;
      try {
        [to, p, code, held] = await Promise.all([
          payee(id),
          price(id),
          read(id, 'eth_getCode', [u.address, 'latest']),
          read(id, 'eth_call', [{ to: t.address, data: T.encodeFunctionData('balanceOf', [u.address]) }, 'latest']),
        ]);
      } catch {
        return no(503, 'The network did not answer. Nothing was sent: try again.');
      }
      if (p.why) return no(503, 'This network cannot take its fee in dollars right now. Nothing was sent.');
      if (!G.same(fee.to, to) || usdOf(fee.value, t) < Math.max(LEAST, p.usd) - 1e-9 || fee.value > G.MOST)
        return no(409, 'The network fee has changed. Nothing was sent: check the new one.');
      if (pay.value + fee.value > BigInt(held)) return no(400, 'Not enough left for the network fee. Nothing was sent.');
      let flying = 0n;
      for (const r of q.flying.all(u.id, id))
        if (G.same(r.token, t.address) && (await look(r))) flying += BigInt(r.raw) + BigInt(Math.round(r.fee * 10 ** t.decimals));
      if (pay.value + fee.value + flying > BigInt(held))
        return no(409, 'Your last payment is still on its way. Look at your history in a moment.'); // the same dollars cannot be sent twice: the second would fail, and cost us its fee
      if (!pointer(code))
        for (const o of [pay, fee]) {
          let who = null;
          try {
            const { signature, ...m } = o;
            who = verifyTypedData(G.domain(id, t), G.TYPES, m, signature);
          } catch {
            /* not a signature */
          }
          if (!G.same(who, u.address)) return no(400, 'This signature is not the one of your wallet. Nothing was sent.');
        } // an address that borrows code answers for its signatures itself, on the network
      const call = (o) => ({
        target: t.address,
        allowFailure: false,
        callData: T.encodeFunctionData('transferWithAuthorization', [
          o.from,
          o.to,
          o.value,
          o.validAfter,
          o.validBefore,
          o.nonce,
          o.signature,
        ]),
      });
      let hash = null;
      try {
        await chain.send(
          id,
          { to: multi, data: MC.encodeFunctionData('aggregate3', [[call(pay), call(fee)]]) },
          {
            maxUsd: BIG[id] || MOST_USD,
            maxGas: GAS,
            purse,
            keep: p.keep,
            before: (h) => {
              hash = h;
              q.add.run(u.id, id, h, t.address, String(pay.value), usdOf(fee.value, t), p.usd, now());
            },
          }
        );
      } catch (e) {
        if (hash) q.state.run('gone', hash);
        if (['spent', 'empty', 'costly'].includes(e.why))
          return no(503, 'This network cannot take its fee in dollars right now. Nothing was sent.');
        return no(
          502,
          e.why === 'silent'
            ? 'The network did not answer. Look at your history before you try again.'
            : 'The network refused this payment. Nothing was sent.'
        );
      }
      sent(u, { chainId: id, hash, to: pay.to, token: t.address, amount: String(pay.value) });
      log(u.id, 'transaction_sent', req);
      res.json({ ok: true, hash });
      return hash;
    }
  });
  /** what became of them: the ones that fail cost coin, so their sender is stopped after three */
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      for (const r of q.open.all()) await look(r);
      q.old.run(now() - 2 * DAY); /* accounts deleted: their lines only stay while they count in the budget of the day */
    } finally {
      busy = false;
    }
  }
  return {
    tick,
    price,
    payee,
    sums: (ms = 30 * DAY) => q.sums.all(now() - ms),
    dayUsd,
    on: () =>
      !off &&
      Object.keys(tokens)
        .filter((id) => chainById(Number(id)) && (typed || chain.at(Number(id))))
        .map(Number),
  };
}
module.exports = { mountGasless, GAS };
