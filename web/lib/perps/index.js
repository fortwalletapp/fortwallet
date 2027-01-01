'use strict';
// Fort Perps: perpetual contracts on Hyperliquid, by hand or with an automatic bot. The server's side.
//   - By hand: the wallet signs on the device of its owner and speaks to Hyperliquid itself. This server only gives the page its settings, and says where this is closed (land.js).
//   - A bot trades while its owner sleeps, so somebody must sign for it: a key made here, which Hyperliquid lets open and close positions and never withdraw (engine.js). Its owner allows it with one
//     signature, for 180 days at most, and takes it back at any time. It is off until its owner has said where they live, read the risks, ticked them, and pressed "on".
//   - Two kinds of bots: our own model, and those that people build with the variables of public/js/botlib.js. Paper money is for everybody. Real money asks for the key of the bots (PERPS_KEY_USD, 5
//     dollars once, at the counter; nothing for whoever holds what opens every door).
//   - Nothing is promised anywhere: what a page says of the past always comes with the worst fall.
// The keys of the bots are locked in the database by a key of 64 characters, which the server makes once in a file of its own beside the database (perps-key) or reads in PERPS_KEY. A copy of the database alone
// opens nothing. Without it, paper money only; lost, the owners of the bots sign a new permission.
// Settings of web/.env: PERPS=0 switches everything off. PERPS_BOT: all, me (the
// owner of the site alone) or paper. PERPS_LEV: the highest leverage ("max": the one of Hyperliquid for each market, which is the default), PERPS_LEV_EU: the same for whoever lives in the European Economic Area (2). PERPS_FEE: our part of an order, in % (0.05, 0.1 at most), taken once PERPS_PAY_TO holds 100 USDC on Hyperliquid.
const crypto = require('node:crypto');
const { Wallet, getAddress } = require('ethers');
const P = require('../../public/js/perplib');
const B = require('../../public/js/botlib');
const { makeHl } = require('./hl');
const { makeEngine, makeBox, newBook } = require('./engine');
const { makeLand, inEea, ALL } = require('./land');
const { rootOf } = require('../wallets');
const { low, num } = P;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const TERMS = 2;
/* the words that people accept (2: the leverage of Hyperliquid, 31 Dec 2026). Changed: they accept them again */ const MOST = 8;
/* bots for one account */ const SILENT = 30;
/* the last notes of a bot */ const HLP = 1337;
/* the number of Hyperliquid for the route service */ const HLP_USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const DAILY = { BTC: 40, ETH: 25, SOL: 20 };
const tidy = (v, n) =>
  String(v ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, n);

/** the lock of the keys of the bots: read, or made the first time. Never written anywhere else */
function lockOf(file) {
  if (!file) return '';
  const fs = require('node:fs');
  try {
    try {
      fs.writeFileSync(file, `${crypto.randomBytes(32).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const k = fs.readFileSync(file, 'utf8').trim();
    return /^[0-9a-f]{64}$/.test(k) ? k : '';
  } catch (e) {
    console.log('perps', `the lock of the bots cannot be read: ${e.code || e.message}`);
    return '';
  }
}

function mountPerps(
  app,
  {
    db,
    needUser,
    needAccount,
    needAdmin,
    fail,
    limiter,
    place = (req) => req.ip,
    isAdmin = () => false,
    admins = () => [],
    tell = async () => {},
    log = () => {},
    counter = () => null,
    doors = () => null,
    lifi = null /* { get, settings, feeOf(user) } */,
    coinUsd = async () => null,
    chainById = () => null,
    payTo,
    env = process.env,
    keyFile = null,
    now = () => Date.now(),
    noTimers = false,
    hl: given = null,
    fetchImpl,
    Socket,
    sleep,
  }
) {
  if (env.PERPS === '0') return { on: false, thing: async () => null, stop() {} };
  const URL_ = String(env.PERPS_API || (env.PERPS_NET === 'test' ? P.TEST : P.MAIN)).replace(/\/+$/, '');
  const LEV = P.levOf(env.PERPS_LEV);
  const LEV_EU = Math.min(LEV, P.levOf(env.PERPS_LEV_EU, 2));
  const KEY_USD = env.PERPS_KEY_USD !== undefined && env.PERPS_KEY_USD !== '' && num(env.PERPS_KEY_USD) >= 0 ? num(env.PERPS_KEY_USD) : 5;
  const till = getAddress(low(env.PERPS_PAY_TO || payTo));
  const RATE = Math.min(0.1, Math.max(0, env.PERPS_FEE !== undefined && env.PERPS_FEE !== '' ? num(env.PERPS_FEE) : 0.05));
  const F = Math.round(RATE * 1000); /* tenths of a hundredth of a percent */
  const box = makeBox(env.PERPS_KEY || lockOf(keyFile));
  const level = !box ? 'paper' : ['all', 'me', 'paper'].includes(env.PERPS_BOT) ? env.PERPS_BOT : 'all';
  const land = makeLand(env);
  const hl =
    given ||
    makeHl({
      url: URL_,
      perMin: Math.min(1100, Math.max(60, num(env.PERPS_WEIGHT) || 250)),
      noTimers,
      log: (t) => console.log('perps', t),
      ...(fetchImpl ? { fetchImpl } : {}),
      ...(Socket !== undefined ? { Socket } : {}),
    });
  const main = hl.main;
  db.exec(`CREATE TABLE IF NOT EXISTS perp_people ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, land TEXT, hand_at INTEGER, bot_at INTEGER, words INTEGER, key_at INTEGER, hold_at INTEGER );
    CREATE TABLE IF NOT EXISTS perp_agents ( address TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, agent TEXT NOT NULL, sealed TEXT NOT NULL, until INTEGER NOT NULL, ok INTEGER NOT NULL DEFAULT 0, nonce INTEGER, at INTEGER NOT NULL );
    CREATE TABLE IF NOT EXISTS perp_bots ( id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, wallet INTEGER NOT NULL, address TEXT NOT NULL, conf TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'paper', is_on INTEGER NOT NULL DEFAULT 0, why TEXT NOT NULL DEFAULT '', loud INTEGER NOT NULL DEFAULT 0, changed INTEGER NOT NULL, at INTEGER NOT NULL );
    CREATE INDEX IF NOT EXISTS perp_bots_user ON perp_bots(user_id); CREATE TABLE IF NOT EXISTS perp_books ( bot INTEGER NOT NULL REFERENCES perp_bots(id) ON DELETE CASCADE, mode TEXT NOT NULL, book TEXT NOT NULL, busy INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (bot, mode) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS perp_trades ( id INTEGER PRIMARY KEY AUTOINCREMENT, bot INTEGER NOT NULL REFERENCES perp_bots(id) ON DELETE CASCADE, mode TEXT NOT NULL, coin TEXT NOT NULL, side INTEGER NOT NULL, size REAL NOT NULL, value REAL NOT NULL, entry REAL NOT NULL, exit REAL NOT NULL, lev REAL NOT NULL, pnl REAL NOT NULL, pct REAL NOT NULL, why TEXT NOT NULL, opened INTEGER NOT NULL, closed INTEGER NOT NULL ); CREATE INDEX IF NOT EXISTS perp_trades_bot ON perp_trades(bot, mode, id);
    CREATE TABLE IF NOT EXISTS perp_notes ( id INTEGER PRIMARY KEY AUTOINCREMENT, bot INTEGER NOT NULL REFERENCES perp_bots(id) ON DELETE CASCADE, text TEXT NOT NULL, at INTEGER NOT NULL ); CREATE INDEX IF NOT EXISTS perp_notes_bot ON perp_notes(bot, id);
    CREATE TABLE IF NOT EXISTS perp_asks ( id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL, reach TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, answer TEXT, answered INTEGER, closed INTEGER NOT NULL DEFAULT 0 ); CREATE INDEX IF NOT EXISTS perp_asks_user ON perp_asks(user_id, id);`);
  const q = {
    who: db.prepare('SELECT * FROM perp_people WHERE user_id = ?'),
    born: db.prepare('INSERT OR IGNORE INTO perp_people (user_id) VALUES (?)'),
    land: db.prepare('UPDATE perp_people SET land = ? WHERE user_id = ?'),
    hand: db.prepare('UPDATE perp_people SET hand_at = ?, words = ? WHERE user_id = ?'),
    bot: db.prepare('UPDATE perp_people SET bot_at = ?, hand_at = COALESCE(hand_at, ?1), words = ? WHERE user_id = ?'),
    key: db.prepare('UPDATE perp_people SET key_at = COALESCE(key_at, ?) WHERE user_id = ?'),
    hold: db.prepare('UPDATE perp_people SET hold_at = ? WHERE user_id = ?'),
    agent: db.prepare('SELECT * FROM perp_agents WHERE address = ?'),
    setAgent: db.prepare(
      'INSERT INTO perp_agents (address, user_id, agent, sealed, until, ok, nonce, at) VALUES (?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT(address) DO UPDATE SET user_id = excluded.user_id, agent = excluded.agent, sealed = excluded.sealed, until = excluded.until, ok = 1, nonce = excluded.nonce, at = excluded.at'
    ),
    dropAgent: db.prepare('DELETE FROM perp_agents WHERE address = ?'),
    get: db.prepare('SELECT * FROM perp_bots WHERE id = ?'),
    mine: db.prepare('SELECT * FROM perp_bots WHERE user_id = ? ORDER BY id'),
    add: db.prepare("INSERT INTO perp_bots (user_id, wallet, address, conf, mode, changed, at) VALUES (?, ?, ?, ?, 'paper', ?, ?)"),
    save: db.prepare('UPDATE perp_bots SET is_on = ?, why = ? WHERE id = ?'),
    conf: db.prepare('UPDATE perp_bots SET conf = ?, changed = ? WHERE id = ?'),
    mode: db.prepare('UPDATE perp_bots SET mode = ?, changed = ? WHERE id = ?'),
    loud: db.prepare('UPDATE perp_bots SET loud = ? WHERE id = ?'),
    del: db.prepare('DELETE FROM perp_bots WHERE id = ?'),
    others: db.prepare('SELECT * FROM perp_bots WHERE address = ? AND id != ?'),
    active: db.prepare(
      "SELECT b.id FROM perp_bots b LEFT JOIN perp_books k ON k.bot = b.id AND k.mode = b.mode WHERE b.is_on = 1 OR (b.mode = 'live' AND k.busy = 1) ORDER BY b.id"
    ),
    book: db.prepare('SELECT book FROM perp_books WHERE bot = ? AND mode = ?'),
    setBook: db.prepare(
      'INSERT INTO perp_books (bot, mode, book, busy) VALUES (?, ?, ?, ?) ON CONFLICT(bot, mode) DO UPDATE SET book = excluded.book, busy = excluded.busy'
    ),
    noBook: db.prepare('DELETE FROM perp_books WHERE bot = ? AND mode = ?'),
    trade: db.prepare(
      'INSERT INTO perp_trades (bot, mode, coin, side, size, value, entry, exit, lev, pnl, pct, why, opened, closed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    trades: db.prepare('SELECT * FROM perp_trades WHERE bot = ? AND mode = ? ORDER BY id DESC LIMIT ?'),
    sums: db.prepare('SELECT COUNT(*) n, SUM(pnl > 0) wins, SUM(pnl) pnl FROM perp_trades WHERE bot = ? AND mode = ?'),
    noTrades: db.prepare('DELETE FROM perp_trades WHERE bot = ? AND mode = ?'),
    note: db.prepare('INSERT INTO perp_notes (bot, text, at) VALUES (?, ?, ?)'),
    notes: db.prepare('SELECT text, at FROM perp_notes WHERE bot = ? ORDER BY id DESC LIMIT ?'),
    oldNotes: db.prepare(
      'DELETE FROM perp_notes WHERE bot = ?1 AND id < (SELECT MIN(id) FROM (SELECT id FROM perp_notes WHERE bot = ?1 ORDER BY id DESC LIMIT 200))'
    ),
    ask: db.prepare('INSERT INTO perp_asks (user_id, text, reach, at) VALUES (?, ?, ?, ?)'),
    asks: db.prepare('SELECT id, text, at, answer, answered FROM perp_asks WHERE user_id = ? ORDER BY id DESC LIMIT 10'),
    asked: db.prepare('SELECT COUNT(*) n FROM perp_asks WHERE user_id = ? AND at > ?'),
    askOf: db.prepare('SELECT * FROM perp_asks WHERE id = ?'),
    answer: db.prepare('UPDATE perp_asks SET answer = ?, answered = ? WHERE id = ?'),
    close: db.prepare('UPDATE perp_asks SET closed = 1 WHERE id = ?'),
    allAsks: db.prepare(
      'SELECT a.*, u.email FROM perp_asks a JOIN users u ON u.id = a.user_id WHERE a.closed = 0 ORDER BY a.answered IS NOT NULL, a.id DESC LIMIT 100'
    ),
    counts: db.prepare('SELECT mode, is_on, COUNT(*) n FROM perp_bots GROUP BY mode, is_on'),
    lands: db.prepare('SELECT land, COUNT(*) n FROM perp_people WHERE land IS NOT NULL GROUP BY land ORDER BY n DESC LIMIT 20'),
    keys: db.prepare('SELECT COUNT(*) n FROM perp_people WHERE key_at IS NOT NULL'),
    root: db.prepare('SELECT * FROM users WHERE id = ?'),
  };
  const botOf = (r) =>
    r && {
      id: r.id,
      root: r.user_id,
      wallet: r.wallet,
      address: r.address,
      conf: JSON.parse(r.conf),
      mode: r.mode,
      on: r.is_on,
      why: r.why,
      loud: r.loud,
      changed: r.changed,
      at: r.at,
      get name() {
        return this.conf.name;
      },
    };
  const whoIs = (root) => {
    q.born.run(root);
    return q.who.get(root);
  };
  const boss = (root) => {
    const u = q.root.get(root);
    return !!u && isAdmin(u);
  };
  /** has this account the key of the bots? */ const keyed = (w, root) =>
    KEY_USD === 0 || !!w.key_at || (w.hold_at && now() - w.hold_at < 3 * DAY) || boss(root);
  /** why a bot may not open anything with real money, or null. Asked again at each round */
  const may = (bot) => {
    if (boss(bot.root)) return box ? null : 'The bots with real money are closed.';
    const w = whoIs(bot.root);
    if (level !== 'all') return 'The bots with real money are not open to everyone yet.';
    if (!w.bot_at || w.words !== TERMS) return 'Read and accept the risks first.';
    if (!w.land || !land.allowed(null, w.land).bot) return 'Automatic bots with real money are not allowed in your country.';
    return keyed(w, bot.root) ? null : 'The key of the automatic bots is missing.';
  };
  const store = {
    active: () => q.active.all().map((x) => x.id),
    bot: (id) => botOf(q.get.get(id)),
    book: (id, mode) => {
      const r = q.book.get(id, mode);
      return { ...newBook(), ...(r ? JSON.parse(r.book) : {}) };
    },
    save(bot, k) {
      q.save.run(bot.on ? 1 : 0, bot.why || '', bot.id);
      q.setBook.run(bot.id, bot.mode, JSON.stringify(k), Object.keys(k.held).length + Object.keys(k.pending).length ? 1 : 0);
    },
    trade(bot, x) {
      q.trade.run(bot.id, bot.mode, x.coin, x.side, x.size, x.value, x.entry, x.exit, x.lev, x.pnl, x.pct, x.why, x.opened, x.closed);
    },
    note(bot, text) {
      q.note.run(bot.id, text, now());
      if (Math.random() < 0.05) q.oldNotes.run(bot.id);
    },
    agent: (a) => q.agent.get(low(a)),
    others: (bot) => q.others.all(low(bot.address), bot.id).map(botOf),
  };

  // ---- our part of an order: only while the address that receives it is allowed to (100 USDC on Hyperliquid), and for whoever said yes ----
  let paid = { at: 0, ok: false };
  async function feeOn() {
    if (!F) return null;
    if (now() - paid.at > 6 * HOUR) {
      const r = await hl.account(low(till)).catch(() => null);
      if (r) paid = { at: now(), ok: r.equity >= 100 && !r.one };
      else paid.at = now() - 5 * HOUR;
    }
    return paid.ok ? { b: low(till), f: F } : null;
  }
  const yes = new Map();
  async function builder(address) {
    const b = await feeOn();
    if (!b) return null;
    const k = low(address);
    const h = yes.get(k);
    if (h && now() - h.at < (h.ok ? DAY : 10 * MIN)) return h.ok ? b : null;
    const ok = await hl
      .feeOf(k, b.b)
      .then((n) => n >= b.f)
      .catch(() => false);
    if (yes.size > 5000) yes.clear();
    yes.set(k, { at: now(), ok });
    return ok ? b : null;
  }
  const KIND = { open: 'perp_open', close: 'perp_close', off: 'perp_off', renew: 'perp_note', stuck: 'perp_note' };
  const hear = (bot, kind, text) => {
    if (kind === 'open' || kind === 'close') {
      if (!bot.loud) return;
    } else if (bot.mode === 'paper' && kind !== 'off') return;
    Promise.resolve(tell(bot.wallet, KIND[kind], { name: bot.conf.name, text }, `/app/perps/bots?bot=${bot.id}`)).catch(() => {});
  };
  const engine = makeEngine({
    hl,
    store,
    box,
    may,
    builder,
    tell: hear,
    now,
    ...(sleep ? { sleep } : {}),
    log: (t) => console.log('perps', t),
  });
  if (!noTimers) {
    const t = setInterval(() => {
      engine.round().catch((e) => console.log('perps', e.message));
    }, 5000);
    t.unref();
  }
  /** those who hold what opens every door need no key: asked again twice a day for whoever has a bot at work */
  async function holders() {
    const d = doors();
    if (!d || !d.on()) return;
    const seen = new Set();
    for (const id of store.active()) {
      const b = store.bot(id);
      if (!b || b.mode !== 'live' || seen.has(b.root)) continue;
      seen.add(b.root);
      const w = whoIs(b.root);
      if (w.key_at) continue;
      const s = await d.state(q.root.get(b.root)).catch(() => null);
      if (s && (s.by === 'hold' || s.by === 'silent')) q.hold.run(now(), b.root);
    }
  }
  if (!noTimers)
    setInterval(() => {
      holders().catch(() => {});
    }, 12 * HOUR).unref();

  // ---- the questions of the pages ----
  const lim = { look: limiter(120, MIN), act: limiter(60, 10 * MIN), quote: limiter(30, 10 * MIN), ask: limiter(6, DAY) };
  const pass = (k, who, res) => {
    if (!lim[k].check(who)) {
      fail(res, 429, 'Too many requests. Wait a little, then try again.');
      return false;
    }
    lim[k].hit(who);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  const oops = (res, e) => fail(res, e.plain || e.field ? 400 : 502, e.message);
  const row = (m) => [m.coin, m.id, m.szDec, m.maxLev, m.mid, m.prev, Math.round(m.volume), m.funding, Math.round(m.open)];
  app.get('/api/perps/markets', async (req, res) => {
    if (!pass('look', place(req), res)) return undefined;
    try {
      const m = await hl.markets();
      return res.json({ at: m.at, list: m.list.map(row) });
    } catch (e) {
      return fail(res, 503, 'Hyperliquid does not answer right now. Try again in a moment.');
    }
  });
  /** what runs on the walls of the tower: the forty busiest markets, their price and the change of a day */
  app.get('/api/perps/tape', async (req, res) => {
    if (!pass('look', place(req), res)) return undefined;
    try {
      const m = await hl.markets();
      return res.json({
        at: m.at,
        list: m.list.slice(0, 40).map((x) => [x.coin, P.px(x.mid), x.prev > 0 ? Math.round((x.mid / x.prev - 1) * 1000) / 10 : null]),
        volume: P.big(m.list.reduce((a, x) => a + x.volume, 0)),
      });
    } catch {
      return fail(res, 503, 'Hyperliquid does not answer right now. Try again in a moment.');
    }
  });
  const model = (() => {
    try {
      return require('./model.json');
    } catch {
      return null;
    }
  })();
  app.get('/api/perps/model', (req, res) => {
    res.set('Cache-Control', 'public, max-age=3600');
    return res.json(model || {});
  });
  let days = null; /** six years of daily prices of BTC, ETH and SOL: a bot on daily candles is tested on them */
  app.get('/api/perps/days', (req, res) => {
    if (!days) days = require('node:fs').readFileSync(require('node:path').join(__dirname, 'daily.json.gz'));
    res.set({ 'Cache-Control': 'public, max-age=86400', 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
    return res.end(days);
  });

  /** what this person may do here, and what is still missing */
  function rights(req) {
    const root = rootOf(req.user);
    const w = whoIs(root);
    const own = boss(root);
    const here = land.ip ? land.of(place(req)) : null;
    const a = land.allowed(here, w.land);
    const fresh = w.words === TERMS;
    const eu = !own && LEV_EU < LEV && inEea(w.land);
    return {
      root,
      w,
      own,
      here,
      eu,
      lev: eu ? LEV_EU : LEV,
      ok: { hand: own || a.hand, bot: (own && !!box) || (a.bot && level === 'all') },
      said: { hand: !!w.hand_at && fresh, bot: !!w.bot_at && fresh },
      blocked: own ? null : a.here || (w.land && !a.bot ? w.land : null),
    };
  }
  app.get('/api/perps', needUser, async (req, res) => {
    if (!pass('look', place(req), res)) return undefined;
    const r = rights(req);
    const d = doors();
    if (req.query.key && !keyed(r.w, r.root) && d && d.on()) {
      const s = await d.state(req.account, true).catch(() => null);
      if (s && s.by === 'hold') {
        q.hold.run(now(), r.root);
        r.w = q.who.get(r.root);
      }
    }
    const ag = req.user.address ? store.agent(req.user.address) : null;
    const b = await feeOn().catch(() => null);
    return res.json({
      api: hl.url,
      main,
      address: req.user.address || null,
      lev: r.lev,
      eu: r.eu,
      least: P.LEAST,
      fee: b ? { to: b.b, f: b.f, rate: `${b.f / 1000}%` } : null,
      rate: F / 1000,
      land: r.w.land,
      here: r.here,
      ok: r.ok,
      said: r.said,
      owner: r.own,
      level,
      closed: { hand: land.hand, bot: land.bot },
      lands: ALL,
      blocked: r.blocked,
      key: {
        usd: KEY_USD,
        has: keyed(r.w, r.root),
        hold: d && d.on() ? d.hold : 0,
        by: r.w.key_at ? 'paid' : keyed(r.w, r.root) ? 'hold' : null,
      },
      agent: ag ? { address: ag.agent, until: ag.until, ok: !!ag.ok && ag.until > now() } : null,
      deposit: !!lifi,
      terms: TERMS,
    });
  });
  /** where one lives. It is asked before any real money, and both must be open: this country, and the one of the connection */
  app.post('/api/perps/land', needUser, (req, res) => {
    const c = String((req.body || {}).land || '').toUpperCase();
    if (!land.known(c)) return fail(res, 400, 'Choose your country in the list.');
    if (!pass('act', `u${rootOf(req.user)}`, res)) return undefined;
    whoIs(rootOf(req.user));
    q.land.run(c, rootOf(req.user));
    const r = rights(req);
    return res.json({ land: c, here: r.here, ok: r.ok, lev: r.lev, eu: r.eu });
  });
  app.post('/api/perps/accept', needUser, (req, res) => {
    const what = (req.body || {}).what;
    if (!['hand', 'bot'].includes(what) || (req.body || {}).ok !== true) return fail(res, 400, 'Read and tick the boxes first.');
    const r = rights(req);
    if (!r.w.land && !r.own) return fail(res, 400, 'Choose your country first.');
    if (!r.ok[what])
      return fail(
        res,
        403,
        what === 'bot'
          ? level !== 'all'
            ? 'The bots with real money are not open to everyone yet.'
            : 'Automatic bots with real money are not allowed in your country.'
          : 'Trading with real money is not allowed in your country.'
      );
    (what === 'bot' ? q.bot : q.hand).run(now(), TERMS, r.root);
    log(req.user.id, what === 'bot' ? 'risk_accepted_perps_bot' : 'risk_accepted_perps', req);
    return res.json({ ok: true, said: rights(req).said });
  });

  // ---- the permission of the bots ----
  const waiting = new Map(); /* wallet -> the key that waits for its signature */
  app.post('/api/perps/agent/new', needUser, (req, res) => {
    const r = rights(req);
    if (!req.user.address)
      return fail(res, 400, 'This wallet has no address of the type 0x: choose another wallet at the top of the page.');
    if (!box) return fail(res, 404, 'The bots with real money are closed.');
    if (!r.ok.bot) return fail(res, 403, 'Automatic bots with real money are not allowed in your country.');
    if (!r.said.bot && !r.own) return fail(res, 400, 'Read and accept the risks first.');
    if (!keyed(r.w, r.root)) return fail(res, 402, 'The key of the automatic bots is missing.');
    if (!pass('act', `u${r.root}`, res)) return undefined;
    const k = Wallet.createRandom();
    const a = low(req.user.address);
    const nonce = now();
    if (waiting.size > 5000) waiting.clear();
    waiting.set(a, { kind: 'on', sealed: box.seal(k.privateKey, a), agent: low(k.address), nonce, until: nonce + 180 * DAY - HOUR });
    return res.json({ agent: low(k.address), nonce, days: 180 });
  });
  app.post('/api/perps/agent/off', needUser, (req, res) => {
    const a = low(req.user.address);
    if (!a || !store.agent(a)) return fail(res, 404, 'There is no permission to take back.');
    const busy = q.mine
      .all(rootOf(req.user))
      .map(botOf)
      .find((b) => low(b.address) === a && b.mode === 'live' && Object.keys(store.book(b.id, 'live').held).length);
    if (busy) return fail(res, 409, `Close the positions of "${busy.name}" first.`);
    if (!pass('act', `u${rootOf(req.user)}`, res)) return undefined;
    const nonce = now();
    waiting.set(a, { kind: 'off', nobody: low(Wallet.createRandom().address), nonce });
    return res.json({ nobody: waiting.get(a).nobody, nonce });
  });
  app.post('/api/perps/agent/signed', needUser, async (req, res) => {
    const a = low(req.user.address);
    const w = waiting.get(a);
    const s = String((req.body || {}).signature || '');
    if (!w || now() - w.nonce > 10 * MIN) return fail(res, 400, 'This request is too old. Start again.');
    if (!pass('act', `u${rootOf(req.user)}`, res)) return undefined;
    const t = w.kind === 'on' ? P.Mine.agent(w.agent, w.nonce, 180, main) : P.Mine.noAgent(w.nobody, w.nonce, main);
    let by = '';
    try {
      by = P.signer(t, s);
    } catch {
      /* not a signature */
    }
    if (by !== a) return fail(res, 400, 'This signature is not the one of this wallet.');
    waiting.delete(a);
    const g = require('ethers').Signature.from(s);
    try {
      await hl.submit({ action: t.action, nonce: t.nonce, signature: { r: g.r, s: g.s, v: g.v }, vaultAddress: null });
    } catch (e) {
      return fail(res, e.unsure ? 502 : 400, e.message);
    }
    if (w.kind === 'on') q.setAgent.run(a, req.user.id, w.agent, w.sealed, w.until, w.nonce, now());
    else {
      for (const b of q.mine.all(rootOf(req.user)).map(botOf))
        if (low(b.address) === a && b.mode === 'live' && b.on) await engine.stop(b.id, false).catch(() => {});
      q.dropAgent.run(a);
    }
    log(req.user.id, w.kind === 'on' ? 'perps_bot_allowed' : 'perps_bot_refused', req);
    return res.json({ ok: true, agent: w.kind === 'on' ? { address: w.agent, until: w.until, ok: true } : null });
  });

  // ---- the bots ----
  const round = (x, n = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** n) / 10 ** n : x);
  function shown(bot, whole = false) {
    const k = store.book(bot.id, bot.mode);
    const s = q.sums.get(bot.id, bot.mode);
    const pnl = k.real + engine.open(k);
    const pos = Object.values(k.held).map((h) => ({
      coin: h.coin,
      side: h.side,
      size: h.size,
      entry: h.entry,
      price: h.last,
      stop: h.stop,
      take: h.take,
      lev: h.lev,
      value: round(h.size * h.last),
      pnl: round(h.pnl + h.size * h.side * (h.last - h.entry)),
      at: h.at,
    }));
    const base = {
      id: bot.id,
      conf: bot.conf,
      mode: bot.mode,
      on: !!bot.on,
      why: bot.why,
      loud: !!bot.loud,
      address: bot.address,
      least: B.least(bot.conf),
      start: bot.mode === 'paper' ? B.PAPER : null,
      pnl: round(pnl),
      real: round(k.real),
      budget: round(k.budget),
      trades: s.n,
      wins: s.wins || 0,
      positions: pos,
      curve: k.curve.slice(-(whole ? 600 : 80)),
      at: bot.at,
      stopped: k.rest === B.day(now()),
    };
    if (!whole) return base;
    const d = engine.slotOf(bot.conf);
    return {
      ...base,
      next: d + (bot.conf.kind === 'fort' ? DAY : B.TF[bot.conf.tf]),
      list: q.trades.all(bot.id, bot.mode, 60).map(({ id, bot: _b, mode: _m, ...x }) => ({ ...x, pnl: round(x.pnl), pct: round(x.pct) })),
      notes: q.notes.all(bot.id, SILENT),
    };
  }
  const mine = (req, res) => {
    const id = Number(req.params.id);
    const b = Number.isInteger(id) ? store.bot(id) : null;
    if (!b || b.root !== rootOf(req.user)) {
      fail(res, 404, 'This bot does not exist.');
      return null;
    }
    return b;
  };
  const known = async () => {
    try {
      return new Set((await hl.markets(HOUR)).list.map((m) => m.coin));
    } catch {
      return null;
    }
  };
  app.get('/api/perps/bots', needUser, (req, res) => {
    if (!pass('look', place(req), res)) return undefined;
    return res.json({
      list: q.mine
        .all(rootOf(req.user))
        .map(botOf)
        .map((b) => shown(b)),
      most: MOST,
      wallet: req.user.address ? low(req.user.address) : null,
    });
  });
  app.get('/api/perps/bots/:id', needUser, (req, res) => {
    if (!pass('look', place(req), res)) return undefined;
    const b = mine(req, res);
    return b ? res.json(shown(b, true)) : undefined;
  });
  app.post('/api/perps/bots', needUser, async (req, res) => {
    const root = rootOf(req.user);
    if (!pass('act', `u${root}`, res)) return undefined;
    if (!req.user.address)
      return fail(res, 400, 'This wallet has no address of the type 0x: choose another wallet at the top of the page.');
    if (q.mine.all(root).length >= MOST) return fail(res, 400, `At most ${MOST} bots for one account. Delete one first.`);
    try {
      const conf = B.clean((req.body || {}).conf, { known: await known(), lev: LEV });
      const t = now();
      const id = Number(q.add.run(root, req.user.id, low(req.user.address), JSON.stringify(conf), t, t).lastInsertRowid);
      return res.json(shown(store.bot(id), true));
    } catch (e) {
      return res.status(400).json({ error: e.message, field: e.field });
    }
  });
  /** other settings, other money (paper or real), or louder. The money only changes while the bot is off and holds nothing */
  app.post('/api/perps/bots/:id', needUser, async (req, res) => {
    const b = mine(req, res);
    if (!b || !pass('act', `u${b.root}`, res)) return undefined;
    const x = req.body || {};
    let conf = null;
    if (x.conf !== undefined) {
      try {
        conf = B.clean(x.conf, { known: await known(), lev: LEV });
      } catch (e) {
        return res.status(400).json({ error: e.message, field: e.field });
      }
    }
    if (x.mode !== undefined && !['paper', 'live'].includes(x.mode)) return fail(res, 400, 'Choose paper money or real money.');
    try {
      await engine.withBot(b.id, async (bot, k) => {
        const no = (m) => {
          throw Object.assign(new Error(m), { plain: true });
        };
        const held = Object.keys(k.held);
        if (conf) {
          if (conf.kind !== bot.conf.kind) no('Make another bot for this.');
          const lost = held.filter((c) => !conf.coins.includes(c));
          if (lost.length) no(`This bot has a position on ${lost.join(', ')}: close it first, or keep this crypto in the list.`);
          if (held.length && conf.tf !== bot.conf.tf) no('Close its positions before you change the length of the candles.');
        }
        if (x.mode && x.mode !== bot.mode) {
          if (bot.on) no('Switch the bot off first.');
          if (held.length || Object.keys(k.pending).length) no('Close its positions first.');
        }
      });
    } catch (e) {
      return oops(res, e);
    }
    if (conf) {
      q.conf.run(JSON.stringify(conf), now(), b.id);
      engine.forget(b.id);
    }
    if (x.mode && x.mode !== b.mode) q.mode.run(x.mode, now(), b.id);
    if (typeof x.loud === 'boolean') q.loud.run(x.loud ? 1 : 0, b.id);
    return res.json(shown(store.bot(b.id), true));
  });
  app.post('/api/perps/bots/:id/start', needUser, async (req, res) => {
    const b = mine(req, res);
    if (!b || !pass('act', `u${b.root}`, res)) return undefined;
    const r = rights(req);
    if (b.mode === 'live') {
      if (!r.ok.bot)
        return fail(
          res,
          403,
          level === 'all' || r.own
            ? 'Automatic bots with real money are not allowed in your country.'
            : 'The bots with real money are not open to everyone yet.'
        );
      if (!r.said.bot && !r.own) return fail(res, 400, 'Read and accept the risks first.');
    }
    try {
      await engine.start(b.id);
      if (b.mode === 'live') log(req.user.id, 'perps_bot_on', req);
      return res.json(shown(store.bot(b.id), true));
    } catch (e) {
      return oops(res, e);
    }
  });
  app.post('/api/perps/bots/:id/stop', needUser, async (req, res) => {
    const b = mine(req, res);
    if (!b || !pass('act', `u${b.root}`, res)) return undefined;
    const close = (req.body || {}).close;
    if (typeof close !== 'boolean') return fail(res, 400, 'Say whether its positions are closed or kept.');
    try {
      const x = await engine.stop(b.id, close);
      return res.json({ ...shown(store.bot(b.id), true), left: x.open });
    } catch (e) {
      return oops(res, e);
    }
  });
  app.post('/api/perps/bots/:id/close', needUser, async (req, res) => {
    const b = mine(req, res);
    if (!b || !pass('act', `u${b.root}`, res)) return undefined;
    try {
      const x = await engine.closeOne(b.id, String((req.body || {}).coin || ''));
      return res.json({ ...shown(store.bot(b.id), true), done: x.closed });
    } catch (e) {
      return oops(res, e);
    }
  });
  app.post('/api/perps/bots/:id/fresh', needUser, async (req, res) => {
    const b = mine(req, res);
    if (!b || !pass('act', `u${b.root}`, res)) return undefined;
    if (b.on) return fail(res, 400, 'Switch the bot off first.');
    if (b.mode !== 'paper') return fail(res, 400, 'Only paper money can start again from the beginning.');
    q.noBook.run(b.id, 'paper');
    q.noTrades.run(b.id, 'paper');
    return res.json(shown(store.bot(b.id), true));
  });
  app.post('/api/perps/bots/:id/delete', needUser, async (req, res) => {
    const b = mine(req, res);
    if (!b || !pass('act', `u${b.root}`, res)) return undefined;
    const k = store.book(b.id, 'live');
    if (b.on) return fail(res, 400, 'Switch the bot off first.');
    if (Object.keys(k.held).length + Object.keys(k.pending).length) return fail(res, 400, 'Close its positions first.');
    q.del.run(b.id);
    return res.json({ ok: true });
  });

  // ---- "a variable is missing": a word to the team, and its answer ----
  app.get('/api/perps/asks', needUser, (req, res) => {
    if (!pass('look', place(req), res)) return undefined;
    return res.json({ list: q.asks.all(rootOf(req.user)) });
  });
  app.post('/api/perps/ask', needUser, async (req, res) => {
    const root = rootOf(req.user);
    const text = tidy((req.body || {}).text, 1000);
    const reach = tidy((req.body || {}).reach, 120).replace(/\n/g, ' ');
    if (text.length < 10) return fail(res, 400, 'Say in a few words which variable is missing, and what it would be for.');
    if (q.asked.get(root, now() - DAY).n >= 5) return fail(res, 429, 'You already wrote five times today. The team will answer.');
    if (!pass('ask', `u${root}`, res)) return undefined;
    q.ask.run(root, text, reach, now());
    await Promise.all(admins().map((id) => Promise.resolve(tell(id, 'perp_asked', { text: text.slice(0, 160) }, '/app')).catch(() => {})));
    return res.json({ list: q.asks.all(root) });
  });

  // ---- a deposit: any coin of the wallet becomes dollars on Hyperliquid (LI.FI) ----
  if (lifi) {
    const L = require('../lifi');
    const pend = new Map();
    app.get('/api/perps/in', needUser, async (req, res) => {
      const r = rights(req);
      if (!r.ok.hand) return fail(res, 403, 'Trading with real money is not allowed in your country.');
      if (!pass('quote', `u${r.root}`, res)) return undefined;
      const from = Number(req.query.chain);
      const token = String(req.query.token || '');
      const amount = String(req.query.amount || '');
      const c = chainById(from);
      const sol = from === 501;
      const own = sol ? req.user.sol_address : req.user.address;
      if (!c || !own || !req.user.address) return fail(res, 400, 'Choose what you pay with.');
      if (!/^[1-9][0-9]{0,40}$/.test(amount) || !(sol ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[0-9a-fA-F]{40}$/).test(token))
        return fail(res, 400, 'Invalid amount.');
      const want = {
        fromChain: from,
        toChain: HLP,
        fromToken: token,
        toToken: HLP_USDC,
        fromAmount: amount,
        fromAddress: own,
        toAddress: req.user.address,
      };
      const cfg = lifi.settings;
      const fee = await lifi.feeOf(req.user);
      const ask = (more = {}) =>
        lifi.get(
          '/quote',
          {
            fromChain: L.toLifi(from),
            toChain: HLP,
            fromToken: token,
            toToken: HLP_USDC,
            fromAmount: amount,
            fromAddress: own,
            toAddress: req.user.address,
            slippage: 0.01,
            integrator: cfg.integrator,
            fee: fee || undefined,
            order: 'FASTEST',
            ...more,
          },
          cfg,
          25_000
        );
      try {
        const px = await coinUsd(c).catch(() => null);
        const vet = (x) => L.vetQuote(x, want) || L.readRoute(x, want, { fromAlias: c.nativeAlias, coinUsd: px }).bad || null;
        let x = await ask();
        let bad = vet(x);
        if (bad && /^[A-Za-z0-9-]{2,40}$/.test(String(x.tool))) {
          x = await ask({ denyBridges: x.tool });
          bad = vet(x);
        }
        if (bad) return fail(res, 502, bad);
        const got = num(x.estimate.toAmountMin) / 1e6;
        if (got < P.IN_LEAST)
          return fail(
            res,
            400,
            `Only about $${got.toFixed(2)} would arrive. Hyperliquid needs at least $${P.IN_LEAST}: under this, the money would be lost. Choose a larger amount.`
          );
        pend.set(rootOf(req.user), now());
        const e = x.estimate;
        return res.json({
          quote: { tool: x.tool, action: x.action, estimate: e, transactionRequest: x.transactionRequest },
          least: got,
          arrives: num(e.toAmount) / 1e6,
          seconds: num(e.executionDuration),
          fee,
        });
      } catch (e) {
        return fail(
          res,
          e.status === 429 ? 503 : 502,
          e.status === 429
            ? 'Prices are busy right now. Try again in a minute.'
            : e.name === 'AbortError'
              ? 'The route service did not answer. Try again.'
              : `No way to Hyperliquid was found for this: ${String(e.message).slice(0, 140)}`
        );
      }
    });
    app.get('/api/perps/in/state', needUser, async (req, res) => {
      if (!pass('look', place(req), res)) return undefined;
      const from = Number(req.query.chain);
      const h = String(req.query.hash || '');
      if (!/^(0x[0-9a-fA-F]{64}|[1-9A-HJ-NP-Za-km-z]{64,90})$/.test(h)) return fail(res, 400, 'Not a transaction.');
      try {
        const j = await lifi.get('/status', { txHash: h, fromChain: L.toLifi(from), toChain: HLP }, lifi.settings);
        return res.json({
          state: j.status === 'DONE' ? (j.substatus === 'REFUNDED' ? 'back' : 'done') : j.status === 'FAILED' ? 'failed' : 'moving',
        });
      } catch {
        return res.json({ state: 'moving' });
      }
    });
  }

  return {
    on: true,
    hl,
    engine,
    store,
    land,
    level,
    lev: LEV,
    rate: F / 1000,
    keyUsd: KEY_USD,
    model,
    /** what the counter sells */ thing: async (what, root) =>
      what === 'perpkey' && KEY_USD > 0 && box
        ? {
            usd: KEY_USD,
            name: 'The key of the automatic bots',
            done: (t, consume) => {
              if (consume()) {
                whoIs(t.user_id);
                q.key.run(now(), t.user_id);
              }
            },
          }
        : null,
    url: hl.url,
    stop: () => hl.stop(),
    daily: DAILY,
    countries: ALL,
  };
}
module.exports = { lockOf, mountPerps, TERMS };
