'use strict';
// Pockets to claim from (evm/src/FortClaim.sol; on Solana, the second part of solana/pocket/src/lib.rs): somebody puts coins or tokens in a contract of its own, for whoever comes first.
// Each wallet takes up to a maximum, the same for everyone and fixed for good, and pays the network itself. 0.25 % of what it takes goes to Fort Wallet: the contract counts it, not this
// server. The rules and the money are on the network, out of our reach: nothing here can move a coin, nor choose who comes.
//   - This remembers who opened which pocket, with the words they typed, and shows its page (/claim/<number>), to anybody.
//   - A pocket can ask for its link: the link carries a key after its #, that browsers never send. This server never sees it, and cannot make another one.
//   - Opening one costs the same as a shared pocket (lib/pockets.js), with the same text to sign first and the same limit while this is a test.
//   - No page for a token that passes for a famous one, whose name is an advertisement, or that nobody could sell again.
// Off until CLAIMS={"4663":"0x..."} is in web/.env. On Solana it comes with the shared pockets (POCKETS_SOLANA). CLAIMS_OPEN=0 stops new pockets; what exists never depends on us.
const { Interface, getAddress } = require('ethers');
const C = require('../public/js/claimlib');
const { tidy, poses, LINK } = require('./asks');
const { rootOf } = require('./wallets');
const { WHY: WHYNOT } = require('./anycoin');
const crypto = require('node:crypto');
const ABI = new Interface(C.ABI);
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
]);
const SOL = 501;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const low = (a) => {
  const s = String(a || '');
  return /^0x/i.test(s) ? s.toLowerCase() : s;
};
const same = (a, b) => low(a) === low(b);
const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const newId = () => {
  let s = '';
  while (s.length < 16) {
    const b = crypto.randomBytes(1)[0];
    if (b < 224) s += ABC[b % 56];
  }
  return s;
};
const okId = (id) => /^[2-9A-HJ-NP-Za-km-z]{16}$/.test(String(id || ''));
const TRAPS = new Set(['honeypot', 'sim-stuck', 'cannot-sell']);

function mountClaims(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chainById,
    pockets,
    solana = null /* lib/pocketsol.js */,
    anycoin,
    risks = async () => [],
    tell = async () => {},
    log = () => {},
    place,
    used = () => {},
    counter = () => null,
    factories,
    isAdmin = () => false,
    admins = () => [],
    env = process.env,
    now = () => Date.now(),
    multi = MULTI,
    noTimers,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS claims ( id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL, note TEXT, salt TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, pay_token TEXT, pay_raw TEXT, pay_to TEXT, paid INTEGER NOT NULL DEFAULT 0, address TEXT, token TEXT, symbol TEXT, decimals INTEGER, tp INTEGER, amount TEXT, most TEXT, from_at INTEGER, back_from INTEGER, link TEXT, hold TEXT, hold_symbol TEXT, hold_decimals INTEGER, at_least TEXT, born INTEGER, hidden INTEGER NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0, UNIQUE (chain_id, hash) );
    CREATE INDEX IF NOT EXISTS claims_user ON claims(user_id, at); CREATE TABLE IF NOT EXISTS claim_reports ( claim TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE, who TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (claim, who) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS claim_takes ( claim TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY (claim, user_id) ) WITHOUT ROWID;`); // state: 'sent', 'open'. from_at, back_from: seconds, as on the network. link: the address of the key of the link. claim_takes: which pockets somebody came to, so that they find them again
  const q = {
    add: db.prepare(
      "INSERT INTO claims (id, user_id, chain_id, hash, owner, name, note, salt, state, at, pay_token, pay_raw, pay_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)"
    ),
    get: db.prepare('SELECT * FROM claims WHERE id = ?'),
    byHash: db.prepare('SELECT * FROM claims WHERE chain_id = ? AND hash = ?'),
    del: db.prepare('DELETE FROM claims WHERE id = ?'),
    opened: db.prepare(
      "UPDATE claims SET state = 'open', address = ?, token = ?, symbol = ?, decimals = ?, tp = ?, amount = ?, most = ?, from_at = ?, back_from = ?, link = ?, hold = ?, hold_symbol = ?, hold_decimals = ?, at_least = ?, born = ?, paid = ? WHERE id = ?"
    ),
    waiting: db.prepare("SELECT * FROM claims WHERE state = 'sent' ORDER BY at DESC LIMIT 40"),
    mine: db.prepare(
      'SELECT * FROM claims WHERE hidden = 0 AND user_id IN (SELECT id FROM users WHERE id = ?1 OR parent_id = ?1) ORDER BY at DESC LIMIT 40'
    ),
    today: db.prepare('SELECT COUNT(*) n FROM claims WHERE user_id IN (SELECT id FROM users WHERE id = ?1 OR parent_id = ?1) AND at > ?2'),
    hide: db.prepare('UPDATE claims SET hidden = 1 WHERE id = ?'),
    untold: db.prepare("SELECT * FROM claims WHERE state = 'open' AND paid = 1 AND told = 0 AND at > ? ORDER BY RANDOM() LIMIT 12"),
    told: db.prepare('UPDATE claims SET told = 1 WHERE id = ?'),
    report: db.prepare('INSERT OR IGNORE INTO claim_reports (claim, who, at) VALUES (?, ?, ?)'),
    reports: db.prepare('SELECT COUNT(*) n FROM claim_reports WHERE claim = ?'),
    took: db.prepare('INSERT OR IGNORE INTO claim_takes (claim, user_id, at) VALUES (?, ?, ?)'),
    came: db.prepare('SELECT c.* FROM claim_takes t JOIN claims c ON c.id = t.claim WHERE t.user_id = ? ORDER BY t.at DESC LIMIT 20'),
    counts: db.prepare('SELECT state, paid, COUNT(*) n FROM claims GROUP BY state, paid'),
    reported: db.prepare(
      'SELECT c.id, c.name, c.note, c.address, c.at, u.id user_id, u.email, COUNT(r.who) n FROM claim_reports r JOIN claims c ON c.id = r.claim LEFT JOIN users u ON u.id = c.user_id GROUP BY c.id ORDER BY n DESC LIMIT 30'
    ),
    words: db.prepare("UPDATE claims SET name = 'Someone', note = NULL WHERE id = ?"),
  };
  const B = pockets.base;
  const shops = factories(env.CLAIMS);
  const isSol = (id) => Number(id) === SOL;
  const netOf = B.netOf;
  const openToAll = env.CLAIMS_OPEN !== '0';
  const at = (id) => (isSol(id) ? (solana ? solana.program : null) : Object.hasOwn(shops, id) && chainById(id) ? shops[id] : null);
  const on = () =>
    [
      ...Object.keys(shops)
        .map(Number)
        .filter((id) => !isSol(id)),
      SOL,
    ]
      .filter(at)
      .sort((a, b) => (b === 4663) - (a === 4663) || a - b);
  const may = (account) => !!on().length && (openToAll || isAdmin(account));
  const rpc = (id, m, p, ms = 9000) => RPC.call(chainById(id), m, p, ms);
  const secs = () => Math.floor(now() / 1000);
  const mineOf = (p, account) => !!p.user_id && !!account && B.names.root(p.user_id) === account.id;
  const drop = (p) => {
    q.del.run(p.id);
    if (counter() && p.user_id) counter().back(B.names.root(p.user_id), 'pocket', `${p.chain_id}:${p.hash}`);
  };

  // ---- what the network says ----
  const kept = new Map(); /** { held, given, people, closed, taken: Map(wallet -> raw), holds: Map(wallet -> raw), bare } */
  async function look(p, wallets = [], fresh = false) {
    const list = [...new Set(wallets.map(low).filter(Boolean))];
    const k = `${p.id}|${list.join()}`;
    const h = kept.get(k);
    if (!fresh && h && now() - h.t < 4000) return h.v;
    const keep = (v) => {
      if (kept.size > 3000) kept.clear();
      kept.set(k, { t: now(), v });
      return v;
    };
    if (isSol(p.chain_id)) {
      if (!solana) throw new Error('Solana is off');
      return keep({ ...(await solana.lookClaim(p, list)), holds: new Map() });
    }
    const ask = list.length ? list : [C.COIN];
    const r = MC.decodeFunctionResult(
      'aggregate3',
      await rpc(p.chain_id, 'eth_call', [
        {
          to: multi,
          data: MC.encodeFunctionData('aggregate3', [
            ask.map((w) => ({ target: p.address, allowFailure: false, callData: ABI.encodeFunctionData('state', [w]) })),
          ]),
        },
        'latest',
      ])
    )[0].map((x) => ABI.decodeFunctionResult('state', x.returnData));
    return keep({
      held: r[0].here,
      given: r[0].given,
      people: Number(r[0].people),
      closed: false /* here a pocket never closes: money can be added at any time */,
      taken: new Map(list.map((w, i) => [w, r[i].taken])),
      holds: new Map(list.map((w, i) => [w, r[i].holds])),
      bare: new Set(),
    });
  }
  /** a pocket that was just sent to the network: is it there? What counts is what the factory wrote, never what the page said. null: it is not one of ours */
  async function arrive(p) {
    const end = (x) => {
      q.opened.run(
        x.address,
        x.token,
        x.symbol,
        x.decimals,
        x.tp || 0,
        String(x.amount),
        String(x.most),
        x.from,
        x.backFrom,
        x.key || null,
        x.hold ? x.hold.token : null,
        x.hold ? x.hold.symbol : null,
        x.hold ? x.hold.decimals : null,
        x.hold ? String(x.hold.atLeast) : null,
        x.born || 0,
        x.paid ? 1 : 0,
        p.id
      );
      used(p.user_id, 'pocket', `${p.chain_id}:${p.hash}`);
      return q.get.get(p.id);
    };
    if (isSol(p.chain_id)) {
      const x = solana ? await solana.arriveClaim(p).catch(() => 'silent') : 'silent';
      if (x === 'silent') return p;
      if (x === 'wait') {
        if (now() - p.at > HOUR) drop(p);
        return p;
      }
      if (!x || x.salt !== p.salt) {
        drop(p);
        return null;
      }
      return end({ ...x, amount: x.held });
    }
    const r = await rpc(p.chain_id, 'eth_getTransactionReceipt', [p.hash]).catch(() => undefined);
    if (r === undefined) return p;
    if (!r) {
      if (now() - p.at > HOUR) drop(p);
      return p;
    }
    const shop = at(p.chain_id);
    const seen =
      r.status === '0x0'
        ? []
        : (r.logs || [])
            .filter((l) => shop && same(l.address, shop))
            .map((l) => {
              try {
                return ABI.parseLog(l);
              } catch {
                return null;
              }
            })
            .filter(Boolean);
    const e = (seen.find((x) => x.name === 'Opened' && same(x.args.owner, p.owner)) || {}).args;
    if (!e) {
      drop(p);
      return null;
    }
    const token = same(e.token, C.COIN) ? 'native' : getAddress(e.token);
    let what;
    let hold = null;
    try {
      what = await B.moneyAt(p.chain_id, token);
      if (!same(e.rules.hold, C.COIN)) {
        const h = await anycoin.of(p.chain_id, getAddress(e.rules.hold));
        hold = h && { token: h.token, symbol: h.symbol, decimals: h.decimals, atLeast: e.rules.atLeast };
        if (!h) {
          drop(p);
          return null;
        }
      }
    } catch {
      return p;
    }
    if (!what || what.why) {
      drop(p);
      return null;
    }
    const paid =
      p.pay_raw === null ||
      seen.some(
        (x) =>
          x.name === 'Paid' &&
          same(x.args.pocket, e.pocket) &&
          same(x.args.token, p.pay_token) &&
          same(x.args.to, p.pay_to) &&
          x.args.amount >= BigInt(p.pay_raw)
      );
    return end({
      address: getAddress(e.pocket),
      token,
      symbol: what.symbol,
      decimals: what.decimals,
      amount: e.amount,
      most: e.rules.most,
      from: Number(e.rules.from),
      backFrom: Number(e.rules.backFrom),
      key: same(e.rules.key, C.COIN) ? null : getAddress(e.rules.key),
      hold,
      paid,
    });
  }

  // ---- the pages ----
  const lim = { look: limiter(120, MIN), report: limiter(6, HOUR) };
  const slow = (req, res, next) => {
    const k = place(req);
    if (!lim.look.check(k)) return fail(res, 429, 'Too many requests. Wait a minute.');
    lim.look.hit(k);
    res.set('Cache-Control', 'no-store');
    return next();
  };
  /** what this token must not be to have a page here, or null */
  async function barred(id, token) {
    if (token === 'native') return null;
    const m = await B.moneyAt(id, token);
    if (!m) return 'This is not a token of this network.';
    if (m.why) return WHYNOT[m.why];
    if (m.fake) return 'This token has the name of a famous one, and is not that one: it cannot have a page here.';
    if (m.ad) return 'The name of this token is an advertisement: it cannot have a page here.';
    if (isSol(id) || !m.any) return null;
    const r = await risks(m.token).catch(() => null);
    return (r || []).some(([k]) => TRAPS.has(k)) ? 'Nobody could sell this token again: it cannot have a page here.' : null;
  }
  async function view(p, account, { fresh = false, wallet = null } = {}) {
    const c = netOf(p.chain_id);
    const mine = mineOf(p, account);
    const out = {
      id: p.id,
      state: p.state,
      chainId: p.chain_id,
      network: c ? c.name : '',
      coin: c ? c.symbol : '',
      explorer: (c && c.explorer) || '',
      ...(isSol(p.chain_id) ? { sol: true, factory: at(p.chain_id), till: solana ? solana.payTo : null } : {}),
      name: p.name,
      note: p.note,
      at: p.at,
      mine,
      test: B.testUsd !== null,
    };
    if (mine) Object.assign(out, { hash: p.hash, salt: p.salt, owner: p.owner });
    if (p.state !== 'open') return out;
    const m =
      p.token === 'native'
        ? { token: 'native', symbol: p.symbol, decimals: p.decimals }
        : { token: p.token, symbol: p.symbol, decimals: p.decimals, tp: p.tp || 0, any: true };
    const own = account ? B.addressOf(account, p.chain_id) : null;
    const who = own || wallet;
    let s = null;
    try {
      s = await look(p, who ? [who] : [], fresh);
    } catch {
      /* the network does not answer: the page says so */
    }
    const usd = await B.usdPrice(p.chain_id, p.token === 'native' ? m : { ...m, any: true }).catch(() => null);
    Object.assign(out, {
      address: p.address,
      owner: p.owner,
      token: p.token,
      symbol: p.symbol,
      decimals: p.decimals,
      tp: p.tp || 0,
      usd,
      amount: p.amount,
      most: p.most,
      from: p.from_at,
      backFrom: p.back_from,
      link: p.link,
      hold: p.hold ? { token: p.hold, symbol: p.hold_symbol, decimals: p.hold_decimals, atLeast: p.at_least } : null,
      unpaid: !p.paid,
      reported: q.reports.get(p.id).n >= 3,
      held: s ? String(s.held) : null,
      given: s && s.given !== null ? String(s.given) : null,
      people: s ? s.people : null,
      closed: !!s && s.closed,
      now: secs(),
    });
    out.stage = s ? C.stage(out, out.now) : null;
    if (who && s)
      out.me = {
        address: who,
        taken: String(s.taken.get(low(who)) ?? 0n),
        ...(p.hold ? { holds: String(s.holds.get(low(who)) ?? 0n) } : {}),
        ...(s.bare.has(who) ? { bare: true } : {}),
      };
    if (isSol(p.chain_id) && s && !s.closed && who && fresh) {
      try {
        const t = await solana.claimTerms(p.token, p.tp);
        out.costs = { receipt: t.receipt, account: t.account, coin: t.coin };
      } catch {
        /* the page works them out without it */
      }
    }
    return out;
  }
  const nets = (user) =>
    on()
      .filter((id) => !!B.addressOf(user, id))
      .map((id) => ({
        chainId: id,
        name: netOf(id).name,
        symbol: netOf(id).symbol,
        factory: at(id),
        explorer: netOf(id).explorer || '',
        ...B.oursAt(id),
        ...(isSol(id) ? { sol: true, till: solana.payTo } : { money: [{ token: 'native', symbol: netOf(id).symbol, decimals: 18 }] }),
      }));
  app.get('/api/claims', needUser, slow, async (req, res) => {
    const a = { ...req.user, id: req.account.id };
    /* the wallet chosen at the top of the page, for the whole account */ const [mine, came] = await Promise.all([
      Promise.all(q.mine.all(a.id).map((p) => view(p, a))),
      Promise.all(
        q.came
          .all(a.id)
          .filter((p) => !mineOf(p, a))
          .map((p) => view(p, a))
      ),
    ]);
    res.json({ on: !!on().length, canOpen: may(req.account), networks: may(req.account) ? nets(req.user) : [], mine, came, now: now() });
  });
  /** the price of an opening, what the token is, and on Solana the deposits */
  app.get('/api/claims/terms', needUser, slow, async (req, res) => {
    const id = Number(req.query.chain);
    const token = String(req.query.token || '');
    if (!at(id) || !may(req.account)) return fail(res, 404, 'These pockets are not open here yet.');
    try {
      const no = await barred(id, token);
      if (no) return fail(res, 409, no);
      const m = await B.moneyAt(id, token);
      const [usd, price, sol] = await Promise.all([
        B.usdPrice(id, m),
        pockets.fares.fare(req, id, 'pocket'),
        isSol(id) ? solana.claimTerms(m.token, m.tp) : null,
      ]);
      return res.json({
        ok: true,
        coin: { token: m.token, symbol: m.symbol, decimals: m.decimals, tp: m.tp || 0 },
        usd,
        price,
        ...(sol ? { sol } : {}),
      });
    } catch {
      return fail(res, 503, 'The network did not answer. Try again in a moment.');
    }
  });
  /** a token that one must hold to claim: its symbol and its decimals */
  app.get('/api/claims/token', needUser, slow, async (req, res) => {
    const id = Number(req.query.chain);
    const a = String(req.query.address || '');
    if (!at(id) || isSol(id) || !/^0x[0-9a-fA-F]{40}$/.test(a)) return fail(res, 400, 'This is not the address of a token.');
    try {
      const t = await anycoin.of(id, a);
      return t && !t.ad && !t.fake
        ? res.json({ token: t.token, symbol: t.symbol, decimals: t.decimals })
        : fail(res, 404, 'There is no token at this address, on this network.');
    } catch {
      return fail(res, 503, 'The network did not answer. Try again in a moment.');
    }
  });
  /** a pocket about to leave for the network: the words that go with it. Sent before the transaction, so that nothing is lost if the page closes */
  app.post('/api/claims', needUser, slow, async (req, res) => {
    const b = req.body || {};
    const id = Number(b.chainId);
    if (!may(req.account)) return fail(res, 403, 'No new pocket can be opened for now.');
    if (B.unsigned(req, res)) return undefined;
    const dry = b.dry === true;
    if (
      !at(id) ||
      !B.addressOf(req.user, id) ||
      !/^\d{1,78}$/.test(String(b.salt || '')) ||
      (!dry && !(isSol(id) ? /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(String(b.hash)) : /^0x[0-9a-f]{64}$/.test(low(b.hash))))
    )
      return fail(res, 400, 'This pocket could not be saved. Reload the page and try again.');
    const name = tidy(b.name, 30);
    const note = tidy(b.note, 80);
    if (name.length < 2) return fail(res, 400, 'Write your name, so that people know who opened this pocket.');
    if (poses(name) || LINK.test(name)) return fail(res, 400, 'Choose another name: yours, as your friends know you.');
    if (LINK.test(note) || /fort ?wallet|support/i.test(note))
      return fail(res, 400, 'Links, phone numbers and accounts are not allowed in the message.');
    const F = pockets.fares;
    const ticket = (b.pay || {}).ticket === true && !!counter() && counter().has(req.account.id, 'pocket') > 0;
    const cost = ticket
      ? { ways: [] }
      : await F.ways(
          id,
          F.moneyOn(id).some((m) => same(m.token, (b.pay || {}).token))
        );
    const want = /^\d{1,40}$/.test(String((b.pay || {}).raw)) ? BigInt(b.pay.raw) : 0n;
    const way = cost.ways.find((w) => same(w.token, (b.pay || {}).token)) || null;
    if (cost.ways.length && !way)
      return fail(res, 409, cost.why ? F.NOPAY[cost.why] || F.NOPAY.unknown : 'The price has changed. Check again.');
    if (way && (way.ours ? want * 100n < BigInt(way.raw) * BigInt(Math.round(F.OFF * 100)) : want < BigInt(way.raw)))
      return fail(res, 409, 'The price has changed. Check again.');
    if (q.today.get(req.account.id, now() - DAY).n >= 10) return fail(res, 429, 'You opened many pockets today. Try again tomorrow.');
    if (dry) return res.json({ ok: true });
    const old = q.byHash.get(id, low(b.hash));
    if (old) return mineOf(old, req.account) ? res.json({ ok: true, id: old.id }) : fail(res, 409, 'This pocket is already known.');
    if (ticket && !counter().use(req.account.id, 'pocket', `${id}:${low(b.hash)}`))
      return fail(res, 409, 'The price has changed. Check again.');
    const key = newId();
    q.add.run(
      key,
      req.user.id,
      id,
      low(b.hash),
      B.addressOf(req.user, id),
      name,
      note || null,
      String(b.salt),
      now(),
      way ? way.token : null,
      way ? String(want) : null,
      way ? cost.to : null
    );
    log(req.user.id, 'claim_opened', req);
    return res.json({ ok: true, id: key });
  });
  const find = (req, res) => {
    const p = okId(req.params.id) && q.get.get(req.params.id);
    if (!p || (p.state !== 'open' && !mineOf(p, req.account)) || (p.state === 'open' && !p.paid && !mineOf(p, req.account))) {
      fail(res, 404, 'This pocket does not exist.');
      return null;
    }
    return p;
  };
  /** for anybody: what is in it, what one can take, and what this wallet took. The names come from the person who opened it */
  app.get('/api/claim/:id', slow, async (req, res) => {
    let p = find(req, res);
    if (!p) return undefined;
    if (p.state === 'sent') {
      p = await arrive(p);
      if (!p) return fail(res, 410, 'The network refused this pocket. Nothing was put in it.');
    }
    const w = String(req.query.wallet || '');
    return res.json(
      await view(p, req.account ? { ...req.user, id: req.account.id } : null, {
        fresh: req.query.fresh === '1',
        wallet: isSol(p.chain_id) ? (solana && solana.isAddress(w) ? w : null) : /^0x[0-9a-fA-F]{40}$/.test(w) ? low(w) : null,
      })
    );
  });
  app.post('/api/claim/:id/report', slow, (req, res) => {
    const p = find(req, res);
    if (!p) return undefined;
    if (mineOf(p, req.account)) return fail(res, 400, 'This is your own pocket.');
    const who = req.account ? `u${req.account.id}` : place(req);
    if (!lim.report.check(who)) return fail(res, 429, 'Too many requests. Wait a little, then try again.');
    lim.report.hit(who);
    if (q.report.run(p.id, who, now()).changes && q.reports.get(p.id).n === 3)
      for (const id of admins()) tell(id, 'pocket_reported', { name: p.name }, '/app').catch(() => {});
    return res.json({ ok: true });
  });
  /** somebody claimed here with their account: they find this pocket again on their page */
  app.post('/api/claim/:id/came', needUser, slow, (req, res) => {
    const p = find(req, res);
    if (!p) return undefined;
    q.took.run(p.id, req.account.id, now());
    kept.clear();
    return res.json({ ok: true });
  });
  app.post('/api/claims/:id/hide', needUser, (req, res) => {
    const p = find(req, res);
    if (!p) return undefined;
    if (!mineOf(p, req.account)) return fail(res, 403, 'This is not your pocket.');
    q.hide.run(p.id);
    return res.json({ ok: true });
  });

  let busy = false;
  const looked = new Map();
  const due = (p) => {
    const t = now();
    if (t - (looked.get(p.id) || 0) < Math.max(3000, (t - p.at) / 10)) return false;
    if (looked.size > 5000) looked.clear();
    looked.set(p.id, t);
    return true;
  };
  async function tick() {
    if (busy || !on().length) return;
    busy = true;
    try {
      await Promise.all(
        q.waiting
          .all()
          .filter(due)
          .slice(0, 20)
          .map((p) => arrive(p).catch(() => {}))
      );
      for (const p of q.untold.all(now() - 60 * DAY)) {
        if (!due({ ...p, id: `e${p.id}`, at: now() - 10 * MIN })) continue;
        const s = await look(p, [], true).catch(() => null);
        if (!s || s.held > 0n || !s.people || s.closed) continue;
        q.told.run(p.id);
        if (p.user_id) await tell(p.user_id, 'claim_empty', { n: String(s.people), symbol: p.symbol }, '/app/pockets').catch(() => {});
      }
    } finally {
      busy = false;
    }
  }
  if (!noTimers)
    setInterval(() => {
      tick().catch(() => {});
    }, 5000).unref();
  return {
    tick,
    on,
    at,
    may,
    view,
    sums: () => ({ on: on().length, open: openToAll, claims: q.counts.all(), reported: q.reported.all() }),
    silence: (id) => q.words.run(id).changes,
  };
}
module.exports = { mountClaims };
