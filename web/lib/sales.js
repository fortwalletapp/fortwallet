'use strict';
// Fort Sale: an address that holds tokens and gives them, at one price, to whoever sends it the coin of the network (evm/src/FortSale.sol, public/js/salelib.js). This is the server's side.
// The tokens, the price and the money are on the network, out of our reach: nothing here can take a token or a payment, or change a price.
//   - A sale costs the same as a lock ($4 in the coin of the network, paid by the very transaction that opens it, or at the counter; half in the platform's token), and nothing with a free try
//     or for those who hold enough of that token (lib/locks.js). A sale opened with none of these works all the same: it has no page here.
//   - 0.5 % of each payment goes to Fort Wallet, taken by the contract from what the seller receives (since 30 Dec 2026, evening). The sales opened before, at another address (L.FIRST), pay nothing: both are read here.
//   - No page either for a token that passes for a famous one, whose name is an advertisement, or that nobody could sell again.
//   - What a page shows is read on the network: what is left, what was sold, who bought.
//   - Anyone can report a page. The owner of the site can hide it: the sale goes on, as it must.
// Off until SALES={"4663":"0x..."} is in web/.env. SALES_OPEN=0 stops new sales from this site; what exists never depends on us.
const crypto = require('node:crypto');
const { Interface, getAddress } = require('ethers');
const L = require('../public/js/salelib');
const { contracts } = require('./locks');
const { makeNames, rootOf } = require('./wallets');
const { low, same } = L;
const SHOP = new Interface(L.SHOP);
const SALE = new Interface(L.SALE);
const ERC = new Interface(L.TOKEN);
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const COINS = new Interface(['function getEthBalance(address) view returns (uint256)']);
const BOUGHT = SALE.getEvent('Bought').topicHash;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const STEP = 5000;
/* blocks in one question */ const LATE = 1000;
/* the newest blocks are read again: a node can be a little behind another one */ const HOME = [4663, 8453, 56];
/* the networks that are proposed first */ const isA = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ''));
const hex = (n) => `0x${BigInt(n).toString(16)}`;
const TRAPS = new Set(['honeypot', 'sim-stuck', 'cannot-sell']);

function mountSales(
  app,
  {
    db,
    needUser,
    needAdmin,
    fail,
    limiter,
    RPC,
    chainById,
    coinUsd,
    holder,
    locks,
    isAdmin = () => false,
    nameOf = () => null,
    photoOf = () => null,
    place,
    tell = async () => {},
    log = () => {},
    counter = () => null,
    used = () => {} /* lib/doors.js: one free try of this section is used */,
    fetchImpl = null,
    env = process.env,
    now = () => Date.now(),
    noTimers,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS sales ( n INTEGER PRIMARY KEY AUTOINCREMENT, chain_id INTEGER NOT NULL, address TEXT NOT NULL, token TEXT NOT NULL, owner TEXT NOT NULL, payee TEXT NOT NULL, idx INTEGER NOT NULL DEFAULT 0, amount TEXT NOT NULL, gives TEXT NOT NULL, asks TEXT NOT NULL, most TEXT NOT NULL, need TEXT NOT NULL, from_at INTEGER NOT NULL, until_at INTEGER NOT NULL, hash TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, closed INTEGER NOT NULL DEFAULT 0, rest TEXT NOT NULL, sold TEXT NOT NULL DEFAULT '0', raised TEXT NOT NULL DEFAULT '0', buyers INTEGER NOT NULL DEFAULT 0, waits TEXT NOT NULL DEFAULT '0', seen INTEGER NOT NULL, upto TEXT NOT NULL DEFAULT '0', moved INTEGER NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, looked INTEGER NOT NULL DEFAULT 0, made INTEGER NOT NULL, at INTEGER NOT NULL, UNIQUE (chain_id, address) );
    CREATE TABLE IF NOT EXISTS sale_sends ( chain_id INTEGER NOT NULL, hash TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, free INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, n INTEGER, at INTEGER NOT NULL, PRIMARY KEY (chain_id, hash) );
    CREATE TABLE IF NOT EXISTS sale_buys ( sale INTEGER NOT NULL REFERENCES sales(n) ON DELETE CASCADE, hash TEXT NOT NULL, i INTEGER NOT NULL, who TEXT NOT NULL, amount TEXT NOT NULL, paid TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (sale, hash, i) ) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS sale_buys_at ON sale_buys(sale, at);
    CREATE TABLE IF NOT EXISTS sale_reports ( sale INTEGER NOT NULL REFERENCES sales(n) ON DELETE CASCADE, who TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (sale, who) ) WITHOUT ROWID;`); // state: 'sent', 'on', 'failed', 'unpaid', 'refused'. sales.seen: the last block whose purchases were read; upto: the sum of the purchases that we know (the same as sold: none is missing); moved: when sold last changed
  if (
    !db
      .prepare('PRAGMA table_info(sales)')
      .all()
      .some((c) => c.name === 'shop')
  )
    db.exec('ALTER TABLE sales ADD COLUMN shop TEXT'); /* the contract that opened it. Nothing: the first one */
  const shops = contracts(env.SALES);
  const openToAll = env.SALES_OPEN !== '0';
  const FAMILY = 'SELECT id FROM users WHERE id = ?1 OR parent_id = ?1';
  const MYNE = "SELECT LOWER(address) a FROM users WHERE (id = ?1 OR parent_id = ?1) AND address != ''";
  const LIVE = "closed = 0 AND rest != '0' AND (until_at = 0 OR until_at > ?)";
  const q = {
    send: db.prepare(
      "INSERT INTO sale_sends (chain_id, hash, user_id, free, state, at) VALUES (?, ?, ?, ?, 'sent', ?) ON CONFLICT(chain_id, hash) DO NOTHING"
    ),
    sent: db.prepare('SELECT * FROM sale_sends WHERE chain_id = ? AND hash = ?'),
    waiting: db.prepare("SELECT * FROM sale_sends WHERE state = 'sent' ORDER BY at DESC LIMIT 40"),
    state: db.prepare('UPDATE sale_sends SET state = ?, n = ? WHERE chain_id = ? AND hash = ?'),
    unpaid: db.prepare("SELECT COUNT(*) n FROM sale_sends WHERE state = 'unpaid'"),
    add: db.prepare(
      'INSERT OR IGNORE INTO sales (chain_id, address, token, owner, payee, idx, amount, gives, asks, most, need, from_at, until_at, hash, user_id, rest, seen, made, at, shop) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    get: db.prepare('SELECT * FROM sales WHERE n = ?'),
    at: db.prepare('SELECT * FROM sales WHERE chain_id = ? AND address = ?'),
    change: db.prepare(
      'UPDATE sales SET closed = ?1, rest = ?2, moved = CASE WHEN sold = ?3 THEN moved ELSE ?7 END, sold = ?3, raised = ?4, buyers = ?5, waits = ?6, looked = ?7 WHERE n = ?8'
    ),
    told: db.prepare('UPDATE sales SET told = ? WHERE n = ?'),
    seen: db.prepare('UPDATE sales SET seen = ? WHERE n = ?'),
    upto: db.prepare('UPDATE sales SET upto = ? WHERE n = ?'),
    hide: db.prepare('UPDATE sales SET hidden = ? WHERE n = ?'),
    mine: db.prepare(`SELECT * FROM sales WHERE user_id IN (${FAMILY}) OR owner IN (${MYNE}) ORDER BY n DESC LIMIT 60`),
    live: db.prepare(`SELECT * FROM sales WHERE hidden = 0 AND ${LIVE} ORDER BY made DESC LIMIT 200`),
    past: db.prepare(`SELECT * FROM sales WHERE hidden = 0 AND NOT (${LIVE}) AND sold != '0' ORDER BY made DESC LIMIT 24`),
    watch: db.prepare(
      'SELECT * FROM sales WHERE closed = 0 OR told & 16 = 0 ORDER BY looked LIMIT 200'
    ) /* 16: closed, and its last purchases were read */,
    newest: db.prepare('SELECT * FROM sales WHERE hidden = 0 ORDER BY made DESC LIMIT ?'),
    all: db.prepare('SELECT * FROM sales ORDER BY n DESC LIMIT 200'),
    count: db.prepare('SELECT COUNT(*) n FROM sales'),
    buy: db.prepare('INSERT OR IGNORE INTO sale_buys (sale, hash, i, who, amount, paid, at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    buys: db.prepare('SELECT * FROM sale_buys WHERE sale = ? ORDER BY at DESC, i DESC LIMIT ?'),
    last: db.prepare(
      'SELECT b.*, s.chain_id, s.token, s.n FROM sale_buys b JOIN sales s ON s.n = b.sale WHERE s.hidden = 0 ORDER BY b.at DESC LIMIT ?'
    ),
    own: db.prepare(MYNE),
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    root: db.prepare("SELECT id, parent_id FROM users WHERE address = ? COLLATE NOCASE AND address != ''"),
    today: db.prepare(`SELECT COUNT(*) n FROM sales WHERE at > ? AND user_id IN (SELECT id FROM users WHERE id = ? OR parent_id = ?)`),
    report: db.prepare(
      'INSERT INTO sale_reports (sale, who, reason, at) VALUES (?, ?, ?, ?) ON CONFLICT(sale, who) DO UPDATE SET reason = excluded.reason, at = excluded.at'
    ),
    counted: db.prepare('SELECT sale, COUNT(*) n, MAX(at) at FROM sale_reports GROUP BY sale'),
    reports: db.prepare('SELECT reason, at FROM sale_reports WHERE sale = ? ORDER BY at DESC LIMIT 20'),
    heal: db.prepare('DELETE FROM sale_reports WHERE sale = ?'),
  };
  const names = makeNames(db);
  const at = (id) => (Object.hasOwn(shops, id) && chainById(id) ? shops[id] : null);
  const on = () =>
    Object.keys(shops)
      .map(Number)
      .filter(at)
      .sort((a, b) => ((HOME.indexOf(a) + 99) % 99) - ((HOME.indexOf(b) + 99) % 99) || a - b);
  const may = (account) => !!on().length && (openToAll || (account && isAdmin(account)));
  const rpc = (id, m, p, ms = 9000) => RPC.call(chainById(id), m, p, ms);
  const sec = () => Math.floor(now() / 1000);

  // ---- what the network says ----
  const kept = new Map();
  /** a token that cannot have a page here: 'name' (it passes for another one, or it is an advertisement), 'trap' (nobody could sell it again), 'token' (it does not answer like a token) */
  async function barred(id, what) {
    if (!what) return 'token';
    if (what.fake || what.ad) return 'name';
    const notes = await locks.risks(what.address).catch(() => null);
    return (notes || []).some(([k]) => TRAPS.has(k)) ? 'trap' : null;
  }
  /** a transaction that a page announced: what it really did. Only what the contract wrote counts. -> the state */
  async function arrive(s) {
    const shop = at(s.chain_id);
    if (!shop) return s.state;
    const r = await rpc(s.chain_id, 'eth_getTransactionReceipt', [s.hash]).catch(() => undefined);
    if (r === undefined) return 'sent';
    const end = (state, n = null) => {
      q.state.run(state, n, s.chain_id, s.hash);
      return state;
    };
    if (!r) return now() - s.at > HOUR ? end('failed') : 'sent';
    if (r.status === '0x0') return end('failed');
    const u = s.user_id ? q.user.get(s.user_id) : null;
    const own = new Set(u ? q.own.all(rootOf(u)).map((x) => x.a) : []);
    const logs = (r.logs || [])
      .filter((l) => same(l.address, shop) || same(l.address, L.FIRST) /* opened just before the change */)
      .map((l) => {
        try {
          const x = SHOP.parseLog(l);
          return x && { name: x.name, args: x.args, by: low(l.address) };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    const born = logs.find((x) => x.name === 'Opened' && own.has(low(x.args.owner)));
    if (!born) return end('failed'); /* announced by the account that really opened it: else it is nobody's here */
    const a = born.args;
    const t = a.terms;
    const old = q.at.get(s.chain_id, low(a.sale));
    if (old) return end('on', old.n);
    let what;
    try {
      what = await locks.thing(s.chain_id, a.token);
    } catch {
      return 'sent';
    }
    if (await barred(s.chain_id, what)) return end('refused');
    const cost = locks.cost();
    let good = !cost.usd || !!s.free;
    const paid = logs
      .filter((x) => x.name === 'Paid' && same(x.args.sale, a.sale) && same(x.args.to, cost.to))
      .reduce((n, x) => n + x.args.amount, 0n);
    if (!good && paid > 0n) {
      const w = (await locks.ways(s.chain_id)).find((x) => x.coin);
      if (!w) return 'sent';
      good = paid * 100n >= BigInt(w.raw) * 85n;
    }
    if (!good) {
      const h = await locks.holds(holder().ownersOf(u), true);
      if (h === null) return 'sent';
      good = h;
    }
    if (!good && counter()) good = counter().use(rootOf(u), 'sale', `${s.chain_id}:${s.hash}`);
    if (!good) return end('unpaid');
    const b = await rpc(s.chain_id, 'eth_getBlockByNumber', [r.blockNumber, false]).catch(() => null);
    q.add.run(
      s.chain_id,
      low(a.sale),
      low(a.token),
      low(a.owner),
      low(t.payee),
      Number(a.index),
      String(a.amount),
      String(t.gives),
      String(t.asks),
      String(t.most),
      String(t.need),
      Number(t.from),
      Number(t.until),
      s.hash,
      u.id,
      String(a.amount),
      Math.max(0, Number(r.blockNumber) - 1),
      b ? Number(b.timestamp) * 1000 : now(),
      now(),
      born.by
    );
    kept.clear();
    used(rootOf(u), 'sale', `${s.chain_id}:${s.hash}`);
    return end('on', q.at.get(s.chain_id, low(a.sale)).n);
  }
  /** the sales of a list, read again. A sale that is closed and empty never changes any more */
  async function read(list, maxAge = 5000) {
    const by = new Map();
    for (const r of list)
      if (at(r.chain_id) && now() - r.looked > maxAge && !(r.closed && r.rest === '0' && r.waits === '0'))
        by.set(r.chain_id, [...(by.get(r.chain_id) || []), r]);
    await Promise.all(
      [...by].map(async ([id, l]) => {
        try {
          const v = await locks.ask(
            id,
            l.flatMap((r) => [
              ...['closed', 'left', 'sold', 'raised', 'buyers'].map((f) => [r.address, SALE, f]),
              [MULTI, COINS, 'getEthBalance', [r.address]],
            ])
          );
          l.forEach((r, i) => {
            const [closed, left, sold, raised, buyers, waits] = v.slice(i * 6, i * 6 + 6);
            if ([closed, left, sold, raised, buyers].some((x) => x === null || x === undefined)) return;
            q.change.run(closed ? 1 : 0, String(left), String(sold), String(raised), Number(buyers), String(waits ?? 0), now(), r.n);
          });
        } catch {
          /* the network does not answer: what we knew */
        }
      })
    );
    return list.map((r) => q.get.get(r.n));
  }
  const widths = new Map();
  /* network -> how many blocks it answers about at once, for an hour after a refusal */ const reach =
    new Map(); /* sale -> the last block read in this pass: what is kept (seen) stays a little behind the network */
  /** who bought, since the last look: one question for all the sales of a network. A purchase counts once, even if its block was read twice or replaced: its transaction, and its place among those of this transaction */
  async function buys(id, rows, head) {
    if (!rows.length) return;
    const byA = new Map(rows.map((r) => [r.address, r]));
    const times = new Map();
    const w = widths.get(id);
    const wide = w && now() < w.until ? w.n : STEP;
    let from = Math.min(...rows.map((r) => Math.max(r.seen, reach.get(r.n) || 0))) + 1;
    for (let k = 0; k < (wide < 100 ? 20 : 6) && from <= head; k += 1) {
      const to = Math.min(head, from + wide - 1);
      const l = await rpc(
        id,
        'eth_getLogs',
        [{ address: rows.map((r) => r.address), topics: [BOUGHT], fromBlock: hex(from), toBlock: hex(to) }],
        12_000
      ).catch((e) => {
        widths.set(id, { n: Math.max(10, Math.ceil(wide / 5)), until: now() + HOUR });
        throw e;
      });
      const nth = new Map();
      for (const x of l) {
        const r = byA.get(low(x.address));
        if (!r || x.removed) continue;
        let e = null;
        try {
          e = SALE.parseLog(x);
        } catch {
          continue;
        }
        const hash = low(x.transactionHash);
        const i = nth.get(`${r.n}|${hash}`) || 0;
        nth.set(`${r.n}|${hash}`, i + 1);
        if (!times.has(x.blockNumber)) {
          let t = x.blockTimestamp ? Number(x.blockTimestamp) : 0;
          if (!t && times.size < 12)
            t = Number(((await rpc(id, 'eth_getBlockByNumber', [x.blockNumber, false]).catch(() => null)) || {}).timestamp || 0);
          times.set(x.blockNumber, t ? t * 1000 : now());
        }
        if (q.buy.run(r.n, hash, i, low(e.args.who), String(e.args.amount), String(e.args.paid), times.get(x.blockNumber)).changes)
          q.upto.run(String(BigInt(q.get.get(r.n).upto) + e.args.amount), r.n);
      }
      for (const r of rows) {
        reach.set(r.n, Math.max(to, reach.get(r.n) || 0));
        const seen = Math.min(to, head - LATE);
        if (seen > r.seen) q.seen.run(seen, r.n);
      }
      from = to + 1;
    }
    if (from > head) for (const r of rows) reach.delete(r.n);
  }

  // ---- what the pages are given ----
  const plainToken = (t) =>
    t
      ? {
          address: t.address,
          symbol: t.symbol,
          name: t.name,
          decimals: t.decimals,
          supply: t.supply,
          sure: t.sure,
          ours: t.ours,
          usd: t.usd,
          ...(t.fake ? { fake: true } : {}),
          ...(t.ad ? { ad: true } : {}),
        }
      : null;
  const shopOf = (r) => getAddress(r.shop || L.FIRST);
  const part = (a) => (L.shopOf(a) || { part: 0 }).part;
  const terms = (r) => ({ gives: r.gives, asks: r.asks, most: r.most, need: r.need, from: r.from_at, until: r.until_at });
  function view(r, t, coin, account = null) {
    const c = chainById(r.chain_id);
    const own = account ? new Set(q.own.all(rootOf(account)).map((x) => x.a)) : null;
    const by = q.root.get(r.owner);
    const id = by && rootOf(by);
    const name = id ? nameOf(id) : null;
    const mine = !!own && own.has(r.owner);
    return {
      n: r.n,
      chainId: r.chain_id,
      net: c ? c.key : '',
      network: c ? c.name : '',
      explorer: (c && c.explorer) || '',
      coin: { symbol: c ? c.symbol : 'ETH', usd: coin },
      address: getAddress(r.address),
      token: plainToken(t) || {
        address: getAddress(r.token),
        symbol: 'TOKEN',
        name: '',
        decimals: 18,
        supply: '0',
        sure: false,
        ours: false,
        usd: null,
      },
      owner: getAddress(r.owner),
      payee: getAddress(r.payee),
      amount: r.amount,
      ...terms(r),
      left: r.rest,
      sold: r.sold,
      raised: r.raised,
      buyers: r.buyers,
      closed: !!r.closed,
      made: r.made,
      hash: r.hash,
      shop: shopOf(r),
      part: part(shopOf(r)),
      stage: L.stage({ closed: !!r.closed, from: r.from_at, until: r.until_at, left: r.rest }, sec()),
      ...(name && !r.hidden ? { person: { name, photo: photoOf(id) } } : {}),
      ...(mine ? { mine: true, index: r.idx, waits: r.waits, wallet: names.of(rootOf(account), r.owner), hidden: !!r.hidden } : {}),
    };
  }
  const coinOf = (id) => coinUsd(chainById(id)).catch(() => null);
  async function shown(rows, account = null) {
    const usd = new Map();
    await Promise.all(
      [...new Set(rows.map((r) => r.chain_id))].map(async (id) => {
        usd.set(id, at(id) ? await coinOf(id) : null);
      })
    );
    return Promise.all(
      rows.map(async (r) =>
        view(r, at(r.chain_id) ? await locks.thing(r.chain_id, r.token).catch(() => null) : null, usd.get(r.chain_id) || null, account)
      )
    );
  }

  const lim = { look: limiter(120, MIN), send: limiter(20, HOUR), report: limiter(6, HOUR) };
  const pass = (k, req, res, who = place(req)) => {
    if (!lim[k].check(who)) {
      fail(res, 429, 'Too many requests. Wait a little, then try again.');
      return false;
    }
    lim[k].hit(who);
    return true;
  };
  const slow = (req, res, next) => {
    if (!pass('look', req, res)) return undefined;
    res.set('Cache-Control', 'no-store');
    return next();
  };
  const nets = () =>
    on().map((id) => {
      const c = chainById(id);
      return { chainId: id, key: c.key, name: c.name, symbol: c.symbol, contract: at(id), part: part(at(id)), explorer: c.explorer || '' };
    });
  app.get('/api/sales', needUser, slow, async (req, res) => {
    const rows = await read(
      q.mine.all(req.account.id).filter((r) => at(r.chain_id)),
      req.query.fresh ? -1 : 5000
    );
    return res.json({
      on: !!on().length,
      canOpen: may(req.account),
      evm: !!req.user.address,
      networks: nets(),
      now: sec(),
      mine: await shown(rows, req.account),
    });
  });
  app.get('/api/sales/terms', needUser, slow, async (req, res) => {
    const id = Number(req.query.chain);
    if (!at(id) || !may(req.account)) return fail(res, 404, 'Fort Sale is not open here yet.');
    const t = await locks.terms(id, holder().ownersOf(req.user), rootOf(req.user), 'sale');
    return res.json({ ...t, ways: t.ways.filter((w) => w.coin), coin: await coinOf(id) });
  });
  /** what a token is, how many of it this wallet has, and the price of the coin */
  app.get('/api/sales/token', slow, async (req, res) => {
    const id = Number(req.query.chain);
    const a = String(req.query.address || '');
    const w = String(req.query.wallet || '');
    if (!at(id) || !isA(a)) return fail(res, 400, 'This is not the address of a token.');
    try {
      const [t, coin] = await Promise.all([locks.thing(id, a), coinOf(id)]);
      if (!t) return fail(res, 404, 'There is no token at this address, on this network.');
      const [b] = isA(w) ? await locks.ask(id, [[a, ERC, 'balanceOf', [w]]]) : [null];
      return res.json({ ...plainToken(t), chainId: id, balance: b === null || b === undefined ? null : String(b), coin });
    } catch {
      return fail(res, 503, 'The network did not answer. Try again in a moment.');
    }
  });
  app.get('/api/sales/risks', slow, async (req, res) => {
    const id = Number(req.query.chain);
    const a = String(req.query.address || '');
    if (!at(id) || !isA(a)) return fail(res, 400, 'This is not the address of a token.');
    const t = await locks.thing(id, a).catch(() => undefined);
    if (t === undefined) return fail(res, 503, 'The network did not answer. Try again in a moment.');
    return res.json({ refused: await barred(id, t), notes: t ? await locks.risks(a).catch(() => null) : null });
  });
  app.get('/api/sales/tokens', needUser, slow, async (req, res) =>
    res.json({ tokens: req.user.address ? await locks.tokensOf(req.user, on()) : [] })
  );
  /** a transaction about to leave for the network. Announced before, so that nothing is lost if the page closes. Nothing here is believed: the network is read (arrive) */
  app.post('/api/sales/sent', needUser, slow, async (req, res) => {
    const b = req.body || {};
    const id = Number(b.chainId);
    const root = rootOf(req.user);
    if (!at(id) || !/^0x[0-9a-f]{64}$/.test(low(b.hash)))
      return fail(res, 400, 'This sale could not be announced. Reload the page and try again.');
    if (!may(req.account)) return fail(res, 403, 'No new sale can be opened from here for now. The existing ones do not depend on us.');
    if (q.today.get(now() - DAY, root, root).n >= 20) return fail(res, 429, 'At most 20 sales a day. Come back tomorrow.');
    if (!pass('send', req, res, `u${root}`)) return undefined;
    const free = (await locks.holds(holder().ownersOf(req.user), true)) === true;
    q.send.run(id, low(b.hash), req.user.id, free ? 1 : 0, now());
    return res.json({ ok: true });
  });
  app.get('/api/sales/sent', needUser, slow, async (req, res) => {
    const s = q.sent.get(Number(req.query.chain), low(req.query.hash));
    if (!s || rootOf(q.user.get(s.user_id) || { id: 0 }) !== rootOf(req.user)) return fail(res, 404, 'Not found.');
    const state = s.state === 'sent' ? await arrive(s).catch(() => 'sent') : s.state;
    const x = q.sent.get(s.chain_id, s.hash);
    return res.json({ state, n: x.n });
  });
  app.get('/api/sales/list', slow, async (req, res) => {
    const h = kept.get('list');
    if (h && now() - h.at < 6000) return res.json(h.v);
    if (!on().length) return res.json({ list: [], past: [], now: sec() });
    const live = await read(
      q.live.all(sec()).filter((r) => at(r.chain_id)),
      15_000
    );
    const past = q.past.all(sec()).filter((r) => at(r.chain_id));
    const good = (l) => l.filter((x) => !x.token.fake && !x.token.ad);
    const v = { list: good(await shown(live)), past: good(await shown(past)), now: sec() };
    kept.set('list', { at: now(), v });
    return res.json(v);
  });
  /** one sale. wallet: what this address has bought there, and how many of the token it holds */
  app.get('/api/sales/of/:n', slow, async (req, res) => {
    const r0 = /^\d{1,12}$/.test(req.params.n) && q.get.get(Number(req.params.n));
    if (!r0 || !at(r0.chain_id)) return fail(res, 404, 'There is no sale with this number.');
    const [r] = await read([r0], req.query.fresh ? -1 : 4000);
    const [v] = await shown([r], req.account || null);
    if (r.hidden && !v.mine) return fail(res, 404, 'This page was taken down.');
    const w = String(req.query.wallet || '');
    let wallet = null;
    if (isA(w)) {
      const [b, h, c] = await locks
        .ask(r.chain_id, [
          [r.address, SALE, 'bought', [w]],
          [r.token, ERC, 'balanceOf', [w]],
          [MULTI, COINS, 'getEthBalance', [w]],
        ])
        .catch(() => []);
      wallet = { bought: String(b ?? 0), has: String(h ?? 0), coins: String(c ?? 0) };
    }
    const buys_ = q.buys.all(r.n, 15).map((b) => ({ who: getAddress(b.who), amount: b.amount, paid: b.paid, at: b.at, hash: b.hash }));
    return res.json({ ...v, now: sec(), buys: buys_, ...(wallet ? { wallet_: wallet } : {}), reasons: L.REASONS });
  });
  app.get('/api/sales/of/:n/risks', slow, async (req, res) => {
    const r = /^\d{1,12}$/.test(req.params.n) && q.get.get(Number(req.params.n));
    if (!r) return fail(res, 404, 'There is no sale with this number.');
    return res.json({ notes: await locks.risks(r.token).catch(() => null) });
  });
  app.post('/api/sales/report', async (req, res) => {
    if (!pass('report', req, res)) return undefined;
    const b = req.body || {};
    const r = Number.isInteger(b.n) ? q.get.get(b.n) : null;
    if (!r || !Object.hasOwn(L.REASONS, b.reason)) return fail(res, 404, 'Not found.');
    const who = crypto
      .createHash('sha256')
      .update(`sale|${req.user ? `u${rootOf(req.user)}` : place(req)}`)
      .digest('base64url')
      .slice(0, 22);
    q.report.run(r.n, who, b.reason, now());
    return res.json({ ok: true });
  });

  // ---- the title and the picture of a page, for the preview of its link. A page never waits for the network ----
  async function title(n) {
    const r = /^\d{1,12}$/.test(String(n)) && q.get.get(Number(n));
    if (!r || r.hidden || !at(r.chain_id)) return null;
    const t = await Promise.race([
      locks.thing(r.chain_id, r.token).catch(() => null),
      new Promise((ok) => {
        setTimeout(() => ok(null), 1500).unref();
      }),
    ]);
    const c = chainById(r.chain_id);
    return {
      n: r.n,
      terms: terms(r),
      amount: r.amount,
      left: r.rest,
      sold: r.sold,
      address: getAddress(r.address),
      token: plainToken(t),
      coin: c.symbol,
      network: c.name,
      stage: L.stage({ closed: !!r.closed, from: r.from_at, until: r.until_at, left: r.rest }, sec()),
    };
  }
  async function card(n) {
    const x = await title(n);
    if (!x) return null;
    const t = x.token;
    const good = t && !t.ad && !t.fake;
    const all = BigInt(x.sold) + BigInt(x.left);
    return {
      gives: t ? L.short(x.terms.gives, t.decimals) : '',
      symbol: good ? t.symbol : 'tokens',
      asks: `for ${L.short(x.terms.asks, 18)} ${x.coin}`,
      most: t && x.terms.most !== '0' ? `At most ${L.short(x.terms.most, t.decimals)} for one wallet` : null,
      when: {
        open: 'Send, and it comes back at once',
        soon: 'Opens soon',
        out: 'Sold out',
        over: 'This sale is over',
        closed: 'This sale is closed',
      }[x.stage],
      link: `fortwallet.app/sale/${x.n}`,
      done: all > 0n ? Number((BigInt(x.sold) * 1000n) / all) / 1000 : 0,
    };
  }

  // ---- what is new, for the seller ----
  /** one message at the first purchase, one at the half, one at the end: never more */
  async function news(r) {
    if (!r.user_id || r.closed) return;
    const sold = BigInt(r.sold);
    const left = BigInt(r.rest);
    const all = sold + left;
    let t = r.told;
    let say = null;
    if (!(t & 1) && r.buyers > 0) {
      t |= 1;
      say = 'sale_first';
    }
    if (!(t & 2) && sold > 0n && sold * 2n >= all) {
      t |= 2;
      if (left > 0n) say = 'sale_half';
    }
    if (!(t & 4) && sold > 0n && left === 0n) {
      t |= 4;
      say = 'sale_out';
    }
    if (!(t & 8) && r.until_at && sec() >= r.until_at && left > 0n) {
      t |= 8;
      say = 'sale_over';
    }
    if (t === r.told) return;
    q.told.run(t, r.n);
    const what = await locks.thing(r.chain_id, r.token).catch(() => null);
    const c = chainById(r.chain_id);
    if (say)
      await tell(
        r.user_id,
        say,
        { symbol: what && what.symbol ? what.symbol : 'TOKEN', amount: `${L.short(r.raised, 18)} ${c.symbol}` },
        `/app/sale?n=${r.n}`
      ).catch(() => {});
  }
  async function tick() {
    for (const s of q.waiting.all()) {
      const state = await arrive(s).catch(() => 'sent');
      if (state === 'on') {
        const x = q.sent.get(s.chain_id, s.hash);
        const r = q.get.get(x.n);
        const what = r && (await locks.thing(r.chain_id, r.token).catch(() => null));
        if (r && r.user_id)
          await tell(r.user_id, 'sale_on', { symbol: what && what.symbol ? what.symbol : 'TOKEN' }, `/app/sale?n=${r.n}`).catch(() => {});
      }
    }
    const due = q.watch.all().filter((r) => at(r.chain_id) && (now() - Math.max(r.made, r.moved) < DAY || now() - r.looked > MIN)); // a sale where nothing moved for a day: once a minute
    for (const id of new Set(due.map((r) => r.chain_id))) {
      try {
        const head = Number(await rpc(id, 'eth_blockNumber', []));
        const began = now();
        const rows = await read(
          due.filter((r) => r.chain_id === id),
          -1
        );
        for (const r of rows) await news(r).catch(() => {});
        for (const r of rows) if (r.sold === r.upto && r.looked >= began && head - LATE > r.seen) q.seen.run(head - LATE, r.n);
        /* nothing was bought before this block: a purchase that comes after a month is found at once */ await buys(
          id,
          rows.filter((r) => r.sold !== r.upto),
          head
        );
        for (const r of rows)
          if (r.closed) {
            const x = q.get.get(r.n);
            if (x.sold === x.upto || now() - x.moved > DAY) q.told.run(x.told | 16, r.n);
          }
      } catch {
        /* the next time */
      }
    }
  }
  // ---- the source of the contract and of the model that every sale copies, for everybody to read: given to Sourcify, where the explorers look (as lib/launch.js) ----
  const proved = new Set();
  async function prove() {
    if (env.SALES_SOURCE === '0' || (!fetchImpl && noTimers)) return;
    const get = fetchImpl || fetch;
    const url = 'https://sourcify.dev/server/v2';
    const todo = [];
    for (const id of on()) {
      if (chainById(id).testnet || id === 31337 || same(at(id), L.FIRST) /* its source is there already */) continue;
      if (!proved.has(`${id}|FortSales`)) todo.push([id, at(id), 'FortSales']);
      if (!proved.has(`${id}|FortSale`)) {
        const [m] = await locks.ask(id, [[at(id), SHOP, 'model']]).catch(() => [null]);
        if (m) todo.push([id, m, 'FortSale']);
      }
    }
    for (const [id, a, what] of todo.slice(0, 3)) {
      const r = await get(`${url}/contract/${id}/${a}`, { signal: AbortSignal.timeout(12_000) });
      const j = await r.json().catch(() => null);
      if (j && j.match) {
        proved.add(`${id}|${what}`);
        continue;
      }
      const s = await get(`${url}/verify/${id}/${a}`, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stdJsonInput: require('./sale-source.json'),
          compilerVersion: '0.8.38+commit.1835d247',
          contractIdentifier: `src/FortSale.sol:${what}`,
        }),
      });
      if (s.status === 409) proved.add(`${id}|${what}`);
    }
  }
  let turns = 0;
  let busy = false;
  if (!noTimers)
    setInterval(async () => {
      if (busy || !on().length) return;
      busy = true;
      try {
        await tick();
        turns += 1;
        if (turns % 12 === 1) await prove();
      } catch {
        /* the next time */
      } finally {
        busy = false;
      }
    }, 15_000).unref();
  /** what the town shows: the last sales opened and the last purchases, without any wallet or amount (lib/live.js) */
  const recent = (n) => ({ opened: q.newest.all(n), bought: q.last.all(n) });
  return {
    on,
    at,
    may,
    arrive,
    read,
    tick,
    prove,
    title,
    card,
    recent,
    buys,
    count: () => q.count.get().n,
    open: () => q.live.all(sec()).filter((r) => at(r.chain_id)).length,
  };
}
module.exports = { mountSales };
