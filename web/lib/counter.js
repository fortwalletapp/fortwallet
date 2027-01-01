'use strict';
// The counter: what is paid on Fort Wallet, at two prices. In the platform's own token, or twice as much in dollars (USDC, USDG, USDT) or in the coin of a network, on the network that one chooses.
//   - A payment is an ordinary transfer, signed in the browser, from a wallet of the account to the wallet of the platform. This server signs nothing: it reads the network, and only what
//     the network wrote counts (who paid, how much, in what, when).
//   - One payment = one ticket: for one thing, for this account, used once. It waits as long as needed, and it comes back when what it was used for did not happen.
//     A payment made elsewhere on the site is not a payment here: what a contract took for itself (a lock, a token, a pocket, a pact) does not come straight from the token to us, and what
//     paid a question of Fort Bet is known by lib/bets.js (elsewhere).
//   - Nothing renews itself, and nobody can take a second payment: each one is signed by hand.
// The things that can be paid here are given by server.js (things): the opening of a lock, of a token, of a pocket, of a pact, of a question, thirty days of open doors (lib/doors.js), and
// what is sold in the town (lib/city.js). public/js/counter.js is the window that opens in the pages.
const crypto = require('node:crypto');
const { Interface, getAddress } = require('ethers');
const { CORE } = require('./moves');
const { worth } = require('../public/js/pocketlib');
const { rootOf } = require('./wallets');
const DOLLARS = ['USDC', 'USDT', 'USDG'];
const ORDER = [4663, 8453, 42161, 10, 137, 56, 1];
/* the networks with the lowest fees first */ const DEAD = '0x000000000000000000000000000000000000dEaD';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const low = (a) => String(a || '').toLowerCase();
const MOVED = new Interface(['event Transfer(address indexed from, address indexed to, uint256 value)']);

function mountCounter(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chainById,
    coinUsd,
    fortPrice = async () => null,
    ours = () => null,
    payTo,
    things,
    order = ORDER,
    elsewhere = () => false /* (account, network, transaction): did this already pay for something else on the site? */,
    tries = null /* the free tries of lib/doors.js: tickets that nobody had to buy */,
    canBuy = () => false /* is there a page here where our token can be bought? */,
    log = () => {},
    now = () => Date.now(),
    noTimers = false,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS counter_tickets ( id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, what TEXT NOT NULL, usd REAL NOT NULL, chain_id INTEGER NOT NULL, token TEXT NOT NULL, symbol TEXT NOT NULL, decimals INTEGER NOT NULL, raw TEXT NOT NULL, payee TEXT NOT NULL, hash TEXT, state TEXT NOT NULL DEFAULT 'draft', used_for TEXT, at INTEGER NOT NULL, paid_at INTEGER, used_at INTEGER );
    CREATE UNIQUE INDEX IF NOT EXISTS counter_hash ON counter_tickets(chain_id, hash) WHERE hash IS NOT NULL; CREATE INDEX IF NOT EXISTS counter_user ON counter_tickets(user_id, what, state);`); // state: 'draft', 'sent', then 'paid', 'failed', 'unpaid'. A ticket is good when it is paid and used_for is empty
  const till = getAddress(low(payTo));
  const q = {
    add: db.prepare(
      'INSERT INTO counter_tickets (id, user_id, what, usd, chain_id, token, symbol, decimals, raw, payee, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    get: db.prepare('SELECT * FROM counter_tickets WHERE id = ?'),
    sent: db.prepare("UPDATE counter_tickets SET hash = ?, state = 'sent' WHERE id = ? AND state = 'draft'"),
    byHash: db.prepare('SELECT * FROM counter_tickets WHERE chain_id = ? AND hash = ?'),
    free: db.prepare("UPDATE counter_tickets SET hash = NULL, state = 'failed' WHERE id = ? AND state IN ('sent', 'failed', 'unpaid')"),
    undone: db.prepare(
      "SELECT * FROM counter_tickets WHERE state = 'paid' AND used_for IS NULL AND paid_at > ? ORDER BY paid_at LIMIT 200"
    ),
    end: db.prepare("UPDATE counter_tickets SET state = ?, paid_at = ? WHERE id = ? AND state = 'sent'"),
    young: db.prepare("SELECT * FROM counter_tickets WHERE state = 'sent' AND at > ? ORDER BY at LIMIT 60"),
    old: db.prepare("SELECT * FROM counter_tickets WHERE state = 'sent' AND at <= ? ORDER BY at LIMIT 60"),
    sweep: db.prepare("DELETE FROM counter_tickets WHERE state = 'draft' AND at < ?"),
    good: db.prepare(
      "SELECT * FROM counter_tickets WHERE user_id = ? AND what = ? AND state = 'paid' AND used_for IS NULL ORDER BY paid_at, id"
    ),
    used: db.prepare('SELECT * FROM counter_tickets WHERE user_id = ? AND what = ? AND used_for = ?'),
    use: db.prepare("UPDATE counter_tickets SET used_for = ?, used_at = ? WHERE id = ? AND state = 'paid' AND used_for IS NULL"),
    back: db.prepare('UPDATE counter_tickets SET used_for = NULL, used_at = NULL WHERE user_id = ? AND what = ? AND used_for = ?'),
    own: db.prepare("SELECT LOWER(address) a FROM users WHERE (id = ?1 OR parent_id = ?1) AND address != ''"),
    moving: db.prepare(
      "SELECT id, what, chain_id, hash, state FROM counter_tickets WHERE user_id = ? AND what = ? AND state = 'sent' ORDER BY at DESC LIMIT 5"
    ),
    mine: db.prepare("SELECT * FROM counter_tickets WHERE user_id = ? AND state IN ('sent', 'paid') ORDER BY at DESC LIMIT 60"),
    sums: db.prepare("SELECT what, symbol, COUNT(*) n, SUM(usd) usd FROM counter_tickets WHERE state = 'paid' GROUP BY what, symbol"),
    known: db.prepare("SELECT 1 FROM counter_tickets WHERE user_id = ? AND hash = ? COLLATE NOCASE AND state IN ('sent', 'paid')"),
  };
  const rpc = (id, m, p, ms = 9000) => RPC.call(chainById(id), m, p, ms);
  const within = (p, ms) => {
    let t;
    return Promise.race([
      p,
      new Promise((ok) => {
        t = setTimeout(() => ok(null), ms);
      }),
    ]).finally(() => clearTimeout(t));
  };
  const newId = () => crypto.randomBytes(12).toString('base64url');
  const cents = (usd, d) => BigInt(Math.round(usd * 100)) * 10n ** BigInt(d - 2);
  /** what is for sale under this name, for this person: { usd (in dollars), name, burn, done(ticket) } or null. fort instead of usd: a fixed number of our tokens; in dollars, twice what they are worth now */
  const thing = async (what, root) => {
    const t = /^[a-z][a-z0-9:-]{1,40}$/.test(String(what)) ? await things(String(what), root) : null;
    if (t && t.fort > 0) return ours() ? { ...t, usd: await twice(t.fort) } : null;
    return t && t.usd > 0 ? t : null;
  };
  const twice = async (n) => {
    const p = await within(
      Promise.resolve(fortPrice()).catch(() => null),
      6000
    );
    return p && p.usd > 0
      ? Math.max(1, Math.ceil(n * p.usd * 200) / 100)
      : 0; /* 0: its price is not sure at this moment, dollars are not taken */
  };
  /** the dollars and the coin of each network */
  const nets = () =>
    order
      .map((id) => chainById(id))
      .filter((c) => c && c.kind !== 'solana')
      .map((c) => {
        const seen = new Set();
        const d = [...(CORE[c.id] || []), ...(c.tokens || [])]
          .filter((t) => DOLLARS.includes(t.symbol) && !seen.has(t.symbol) && seen.add(t.symbol))
          .map((t) => ({ token: getAddress(low(t.address)), symbol: t.symbol, decimals: t.decimals }));
        return {
          chainId: c.id,
          name: c.name,
          symbol: c.symbol,
          explorer: c.explorer || '',
          ways: [...d, { token: 'native', symbol: c.symbol, decimals: 18 }],
        };
      });
  /** the same thing in our token: half of the price. why: 'unknown' or 'moving' when its price is not sure at this moment */
  async function own(usd, fort = 0) {
    const o = ours();
    if (!o || o.chainId === 501 || !chainById(o.chainId)) return null;
    if (fort) {
      const c = chainById(o.chainId);
      return {
        chainId: o.chainId,
        network: c.name,
        explorer: c.explorer || '',
        token: getAddress(low(o.address)),
        symbol: o.symbol,
        decimals: o.decimals,
        usd: usd / 2,
        raw: String(BigInt(fort) * 10n ** BigInt(o.decimals)),
        fixed: true,
      };
    }
    const p = await within(
      Promise.resolve(fortPrice()).catch(() => null),
      6000
    );
    const raw = p && p.usd > 0 ? worth(usd / 2, p.usd, o.decimals) : null;
    const c = chainById(o.chainId);
    return {
      chainId: o.chainId,
      network: c.name,
      explorer: c.explorer || '',
      token: getAddress(low(o.address)),
      symbol: o.symbol,
      decimals: o.decimals,
      usd: usd / 2,
      raw: raw ? String(raw) : null,
      ...(raw ? {} : { why: (p && p.why) || 'unknown' }),
    };
  }
  /** so many dollars in the coin of a network, or null when its price is not known */
  const inCoin = async (id, usd, ms = 6000) => {
    const p = await within(
      Promise.resolve(coinUsd(chainById(id))).catch(() => null),
      ms
    );
    return p > 0 ? BigInt(Math.ceil((usd / p) * 1e8)) * 10n ** 10n : null;
  };
  const has = (user, what) => {
    const root = typeof user === 'number' ? user : rootOf(user);
    return q.good.all(root, what).length + (tries ? tries.left(root, what) : 0);
  };
  /** the next one of these costs nothing: it is a free try, not something that was paid */ const gift = (user, what) => {
    const root = typeof user === 'number' ? user : rootOf(user);
    return !!tries && !q.good.all(root, what).length && tries.left(root, what) > 0;
  };
  /** takes a ticket for one precise use. The same use asked twice takes one ticket only */
  function use(user, what, key) {
    const root = typeof user === 'number' ? user : rootOf(user);
    const k = String(key).slice(0, 120);
    if (q.used.get(root, what, k)) return true;
    const [t] = q.good.all(root, what);
    if (t) return q.use.run(k, now(), t.id).changes === 1;
    return !!tries && tries.use(root, what, k);
  }
  /** what it was for did not happen: the ticket is good again */
  const back = (user, what, key) => {
    const root = typeof user === 'number' ? user : rootOf(user);
    const k = String(key).slice(0, 120);
    return q.back.run(root, what, k).changes || (tries ? tries.back(root, what, k) : 0);
  };

  /** what is given at once (thirty days, an object of the town): the ticket is used in the same go. Tried again later when the server stopped in between */
  const give = (t) =>
    Promise.resolve(things(t.what, t.user_id))
      .then((x) => (x && x.done ? x.done(t, () => use(t.user_id, t.what, t.id)) : null))
      .catch((e) => console.error('counter', e.message));
  /** did this transaction pay? From a wallet of this account, the whole sum, in what was agreed, after it was agreed. -> the state */
  async function read(t) {
    const end = (s) => {
      if (q.end.run(s, s === 'paid' ? now() : null, t.id).changes && s === 'paid') {
        log('counter_paid', t.user_id, `${t.what} ${t.symbol}`);
        give({ ...t, state: 'paid' });
      }
      return q.get.get(t.id).state;
    };
    const r = await rpc(t.chain_id, 'eth_getTransactionReceipt', [t.hash]).catch(() => undefined);
    if (r === undefined) return 'sent';
    if (!r) return now() - t.at > 3 * DAY ? end('failed') : 'sent';
    if (r.status === '0x0') return end('failed');
    const mine = new Set(q.own.all(t.user_id).map((x) => x.a));
    let good = false;
    const x = await rpc(t.chain_id, 'eth_getTransactionByHash', [t.hash]).catch(() => null);
    if (!x) return 'sent';
    if (t.token === 'native') {
      good = low(x.to) === low(t.payee) && mine.has(low(x.from)) && BigInt(x.value) >= BigInt(t.raw);
    } else
      good =
        low(x.to) === low(t.token) /* the token itself was asked, by hand: not a contract that took its own price on the way */ &&
        (r.logs || []).some((l) => {
          if (low(l.address) !== low(t.token)) return false;
          try {
            const e = MOVED.parseLog(l);
            return !!e && mine.has(low(e.args.from)) && low(e.args.to) === low(t.payee) && e.args.value >= BigInt(t.raw);
          } catch {
            return false;
          }
        });
    const k = await rpc(t.chain_id, 'eth_getBlockByNumber', [r.blockNumber, false]).catch(() => null);
    if (!k) return 'sent';
    return end(good && Number(k.timestamp) * 1000 >= t.at - 5 * MIN ? 'paid' : 'unpaid');
  }
  let slow = 0;
  let swept = 0;
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const t = now();
      if (t - swept > HOUR || t < swept) {
        swept = t;
        q.sweep.run(t - 2 * DAY);
      }
      for (const x of q.young.all(t - HOUR)) await read(x).catch(() => {});
      if (t - slow > 5 * MIN || t < slow) {
        slow = t;
        for (const x of q.old.all(t - HOUR)) await read(x).catch(() => {});
        for (const x of q.undone.all(t - 30 * DAY)) await give(x);
      }
    } finally {
      busy = false;
    }
  }
  if (!noTimers) setInterval(() => tick().catch((e) => console.error('counter', e.message)), 9000).unref();

  // ---- the questions of the pages ----
  const lim = { read: limiter(90, MIN), write: limiter(30, HOUR) };
  const pass = (k, req, res) => {
    const w = rootOf(req.user);
    if (!lim[k].check(w)) {
      fail(res, 429, 'Too many requests. Wait a little, then try again.');
      return false;
    }
    lim[k].hit(w);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  const GONE = 'This cannot be paid here.';
  const line = (t) => ({
    id: t.id,
    what: t.what,
    usd: t.usd,
    chainId: t.chain_id,
    network: (chainById(t.chain_id) || {}).name || '',
    symbol: t.symbol,
    decimals: t.decimals,
    raw: t.raw,
    hash: t.hash,
    state: t.state,
    used: !!t.used_for,
    at: t.at,
  });
  app.get('/api/counter', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const root = rootOf(req.user);
    const what = String(req.query.what || '');
    if (!what) return res.json({ list: q.mine.all(root).map(line) });
    const t = await thing(what, root);
    if (!t) return fail(res, 404, GONE);
    const all = t.usd > 0 ? nets() : [];
    await Promise.all(
      all.map(async (n) => {
        const r = await inCoin(n.chainId, t.usd, 2500);
        if (r) n.ways.at(-1).raw = String(r);
      })
    );
    /* how much of the coin: one sees it before signing, and the page signs no more than what it shows */ return res.json({
      what,
      name: t.name || '',
      usd: t.usd,
      fort: t.dollars ? null : await own(t.usd, t.fort).then((o) => o && { ...o, buy: !!canBuy() }),
      burn: !!t.burn,
      nets: all,
      tickets: has(root, what),
      moving: q.moving.all(root, what).map((x) => ({ id: x.id, chainId: x.chain_id, hash: x.hash })),
    });
  });
  /** the exact amount, fixed for half an hour: prices move while one signs */
  app.post('/api/counter/order', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const root = rootOf(req.user);
    const b = req.body || {};
    const t = await thing(b.what, root);
    if (!t) return fail(res, 404, GONE);
    if (!req.user.address) return fail(res, 400, 'This wallet has no address on this network.');
    const id = Number(b.chainId);
    let w;
    let usd = t.usd;
    let to = till;
    if (b.ours && !t.dollars) {
      w = await own(t.usd, t.fort);
      if (!w || !w.raw)
        return fail(
          res,
          503,
          w && w.why === 'moving'
            ? 'The price of our token is moving too fast to be fair. Pay in dollars, or try again in a minute.'
            : 'The price of our token cannot be read right now. Pay in dollars, or try again in a minute.'
        );
      usd = w.usd;
      if (t.burn) to = DEAD;
    } else {
      if (!(t.usd > 0)) return fail(res, 503, 'The price cannot be read right now. Try again in a moment.');
      const n = nets().find((x) => x.chainId === id);
      const m = n && n.ways.find((x) => low(x.token) === low(b.token));
      if (!m) return fail(res, 400, 'Choose how you pay.');
      let raw = null;
      if (m.token === 'native') raw = await inCoin(id, t.usd);
      else raw = cents(t.usd, m.decimals);
      if (!raw) return fail(res, 503, 'The price cannot be read right now. Try again in a moment.');
      w = { ...m, chainId: id, raw: String(raw) };
    }
    const o = newId();
    q.add.run(o, root, String(b.what), usd, w.chainId, w.token, w.symbol, w.decimals, w.raw, to, now());
    return res.json({
      id: o,
      to,
      chainId: w.chainId,
      token: w.token,
      symbol: w.symbol,
      decimals: w.decimals,
      raw: w.raw,
      usd,
      until: now() + 30 * MIN,
    });
  });
  /** a payment about to leave: announced first, so that nothing is lost if the page closes. Nothing here is believed: the network is read */
  app.post('/api/counter/sent', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const root = rootOf(req.user);
    const b = req.body || {};
    const t = q.get.get(String(b.id || ''));
    const hash = low(b.hash);
    if (!t || t.user_id !== root) return fail(res, 404, 'Not found.');
    if (!/^0x[0-9a-f]{64}$/.test(hash)) return fail(res, 400, 'Not a transaction.');
    if (t.hash !== hash) {
      if (t.state !== 'draft') return fail(res, 409, 'This was already paid.');
      if (now() - t.at > 30 * MIN) return fail(res, 409, 'This price is too old. Start again.');
      let x = q.byHash.get(t.chain_id, hash);
      if (x && x.state === 'sent' && x.user_id !== root) {
        await read(x).catch(() => {});
        x = q.get.get(x.id);
      }
      if (x && x.state !== 'paid' && (x.user_id === root || x.state !== 'sent')) q.free.run(x.id);
      /* the same transaction signed again after a first try that never left, or a payment that somebody else tried to call their own: it pays once, for whoever sent it */ if (
        q.byHash.get(t.chain_id, hash) ||
        elsewhere(root, t.chain_id, hash)
      )
        return fail(res, 409, 'This payment was already used.');
      q.sent.run(hash, t.id);
    }
    const c = q.get.get(t.id);
    return res.json({ state: c.state === 'sent' ? await read(c) : c.state, tickets: has(root, c.what) });
  });
  return {
    terms: thing,
    own,
    nets,
    has,
    gift,
    use,
    back,
    read,
    tick,
    to: till,
    /** did this transaction pay for something here, or is it about to? */ known: (user, hash) =>
      !!q.known.get(typeof user === 'number' ? user : rootOf(user), hash),
    sums: () => q.sums.all(),
    list: (root) => q.mine.all(root).map(line),
  };
}
module.exports = { mountCounter, ORDER, DEAD };
