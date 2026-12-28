'use strict';
// Bridge between Ethereum, BNB Chain or Polygon and Anubis Chain, through the project's own bridge. The user signs it; this
// server only reads the contracts, and refuses as soon as something is not what was reviewed (fail closed).
// The bridge belongs to ONE private key (same owner on the four networks, no multisig, checked on 24 Dec 2026), which can
// replace its code: hence the code check below, the risk warning, and the acceptance recorded before every signature.
const A = require('../public/js/anubislib');
const RPC = require('./rpc');
const { id: keccak, Interface } = require('ethers');
const IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const DISPATCHED = keccak('DispatchId(bytes32)');
const E20 = new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
]);
const RISK_VERSION = 1;
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

function mountAnubis(app, { db, chainById, needUser, fail, limiter, log, on, env = process.env, call = RPC.call }) {
  const anubis = { id: A.CHAIN, name: 'Anubis Chain', symbol: 'gasDAI', rpc: env.RPC_6714 || 'https://rpc.anubispace.org' };
  const enabled = () => on() && env.ANUBIS_BRIDGE !== '0' && A.SOURCES.some((i) => chainById.has(i));
  const chain = (id) => (id === A.CHAIN ? anubis : A.SOURCES.includes(id) ? chainById.get(id) || null : null);
  const accept = db.prepare('INSERT INTO risk_acceptances (user_id, kind, version, at) VALUES (?, ?, ?, ?)');
  const lim = limiter(60, 60_000);
  const gate = (req, res, next) => {
    if (!enabled()) return fail(res, 404, 'Not available.');
    if (!req.user.address)
      return fail(res, 400, 'This wallet has no address on this network. Choose another wallet at the top of the page.');
    if (!lim.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
    lim.hit(req.user.id);
    return next();
  };
  const read = async (c, fn, args = [], to = A.BRIDGE) =>
    A.ABI.decodeFunctionResult(fn, await call(c, 'eth_call', [{ to, data: A.ABI.encodeFunctionData(fn, args) }, 'latest'], 12000));
  const token = async (c, fn, args, to) =>
    BigInt(E20.decodeFunctionResult(fn, await call(c, 'eth_call', [{ to, data: E20.encodeFunctionData(fn, args) }, 'latest'], 12000))[0]);

  app.get('/api/anubis/config', needUser, gate, (req, res) =>
    res.json({
      from: A.SOURCES.filter((i) => chainById.has(i)),
      riskVersion: RISK_VERSION,
      rpc: anubis.rpc,
      explorer: 'https://browser.anubispace.org',
    })
  );

  app.get('/api/anubis/state', needUser, gate, async (req, res) => {
    const from = Number(req.query.from);
    const to = Number(req.query.to);
    const sym = String(req.query.token || '');
    const raw = String(req.query.amount || '1');
    if (!A.routeOk(from, to) || !Object.hasOwn(A.TOKENS, sym) || !/^[0-9]{1,40}$/.test(raw)) return fail(res, 400, 'Unknown route.');
    const a = chain(from);
    const b = chain(to);
    if (!a || !b) return fail(res, 400, 'This network is not switched on.');
    const t = A.TOKENS[sym];
    const me = req.user.address;
    const amount = BigInt(raw) > 0n ? BigInt(raw) : 1n;
    const problems = [];
    try {
      const side = async (c, other) => {
        const [slot, [paused], [white], tk, dec, [router]] = await Promise.all([
          call(c, 'eth_getStorageAt', [A.BRIDGE, IMPL_SLOT, 'latest'], 12000),
          read(c, 'paused'),
          read(c, 'whitelistEnabled'),
          read(c, 'getToken', [t.id]),
          read(c, 'getTokenDecimalsConfig', [t.id]),
          read(c, 'remoteRouters', [t.id, other.id]),
        ]);
        if (!same(`0x${String(slot).slice(-40)}`, A.CODE))
          problems.push(
            `The bridge's code on ${c.name} was changed since we reviewed it. It stays blocked here until we have read the new one.`
          );
        if (paused) problems.push(`The bridge is paused by its owner on ${c.name}.`);
        if (white) problems.push(`The bridge is limited to a private list on ${c.name}.`);
        if (!tk.enabled) problems.push(`${sym} is switched off by the bridge on ${c.name}.`);
        if (
          !same(tk.token, t.at[c.id][0]) ||
          !dec.configured ||
          Number(dec.localDecimals) !== t.at[c.id][1] ||
          Number(dec.sharedDecimals) !== t.shared ||
          !same(router, A.pad(A.BRIDGE))
        )
          problems.push(`The bridge's settings for ${sym} on ${c.name} are not the ones we reviewed.`);
        return tk;
      };
      const [src, dst] = await Promise.all([side(a, b), side(b, a)]);
      const got = A.received(sym, from, to, amount);
      const now = BigInt(Math.floor(Date.now() / 1000));
      const used = now > dst.lastReset + 86400n ? 0n : dst.current24hAmount;
      const left = dst.dailyLimit > used ? dst.dailyLimit - used : 0n;
      if (amount > src.dailyLimit) problems.push("This amount is above the bridge's limit for one transfer.");
      if (dst.isCollateral && (await token(b, 'balanceOf', [A.BRIDGE], t.at[to][0])) < got)
        problems.push(`The bridge does not hold enough ${sym} on ${b.name} to pay this amount out. Do not send it.`);
      const [[fee], balance, allowance, coin, coinThere] = await Promise.all([
        problems.length ? [0n] : read(a, 'quoteBridge', [t.id, to, A.pad(me), amount - (amount % A.step(sym, from)) || A.step(sym, from)]),
        token(a, 'balanceOf', [me], t.at[from][0]),
        token(a, 'allowance', [me, A.BRIDGE], t.at[from][0]),
        call(a, 'eth_getBalance', [me, 'latest'], 12000).then(BigInt),
        call(b, 'eth_getBalance', [me, 'latest'], 12000).then(BigInt),
      ]);
      return res.json({
        problems: [...new Set(problems)],
        fee: String(fee),
        balance: String(balance),
        allowance: String(allowance),
        coin: String(coin),
        coinThere: String(coinThere),
        received: String(got),
        waits: got > left,
      });
    } catch {
      return fail(res, 502, 'One of the two networks did not answer, so this bridge cannot be checked. Try again in a moment.');
    }
  });

  // before each signature: the user took the responsibility (kept with its date and the version of the text)
  app.post('/api/anubis/accept', needUser, gate, (req, res) => {
    if (Number((req.body || {}).version) !== RISK_VERSION || (req.body || {}).accepted !== true)
      return fail(res, 400, 'The warning changed. Reload the page and read it again.');
    accept.run(req.user.id, 'anubis-bridge', RISK_VERSION, Date.now());
    log(req.user.id, 'risk_accepted_anubis_bridge', req);
    return res.json({ ok: true });
  });

  // did it arrive? The message number is read in the user's own transaction, then looked up on the other network
  app.get('/api/anubis/arrival', needUser, gate, async (req, res) => {
    const from = Number(req.query.from);
    const to = Number(req.query.to);
    const sym = String(req.query.token || '');
    const hash = String(req.query.hash || '');
    if (!A.routeOk(from, to) || !Object.hasOwn(A.TOKENS, sym) || !/^0x[0-9a-fA-F]{64}$/.test(hash) || !chain(from) || !chain(to))
      return fail(res, 400, 'Unknown transfer.');
    try {
      const a = await arrival(req.user, from, to, sym, hash);
      return a.state === 'other' ? fail(res, 404, 'Unknown transfer.') : res.json(a);
    } catch {
      return res.json({ state: 'unknown' });
    }
  });
  async function arrival(user, from, to, sym, hash) {
    const r = await call(chain(from), 'eth_getTransactionReceipt', [hash], 12000);
    if (!r) return { state: 'sending' };
    if (!same(r.from, user.address)) return { state: 'other' };
    if (r.status !== '0x1') return { state: 'failed' };
    const [box] = await read(chain(from), 'mailbox');
    const l = (r.logs || []).find((x) => same(x.address, box) && x.topics[0] === DISPATCHED);
    if (!l) return { state: 'failed' };
    const [box2] = await read(chain(to), 'mailbox');
    const [done] = await read(chain(to), 'delivered', [l.topics[1]], box2);
    if (!done) return { state: 'crossing', message: l.topics[1] };
    const [pending] = await read(chain(to), 'getPendingClaim', [A.TOKENS[sym].id, user.address]);
    return { state: pending > 0n ? 'claim' : 'arrived', pending: String(pending), message: l.topics[1] };
  }
  // the same question for the alerts (lib/alerts.js)
  const known = (from, to, sym) => A.routeOk(from, to) && Object.hasOwn(A.TOKENS, sym);
  return { enabled, anubis, arrival, known };
}
module.exports = { mountAnubis, RISK_VERSION, IMPL_SLOT };
