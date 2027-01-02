'use strict';
// The token bots: they look at the tokens of four networks, buy the ones that their owner described, and sell them by the rules that their owner wrote (public/js/tradebotlib.js). Three kinds: careful,
// balanced, bold. With pretend money, the market, the decisions, the delays and the costs are the real ones, only the money is not. With real money (real.js), the same decisions are done in a pocket of
// its own, a contract with the limits that the owner signed. Whoever wants the second one asks for it, signs the risks, and can go on with the first beside it.
//   - eyes.js reads what is traded now, judge.js gives each token its place among those of the day, and Fort Check (lib/analysis.js) has a close look at the few that a bot wants: who holds it, can it be sold.
//   - A decision is never made at the price that it looked at. It is written first, then made at the next price, a few seconds later, whatever that price is: as on a real market.
//   - Three bots of the house, one of each kind, with the settings that we propose, run all the time with pretend money. Their whole record is public, good or bad: nobody has to take our word for it.
//   - Nothing in this file signs, holds a key or moves money: real.js and hands.js do, within the contract.
const crypto = require('node:crypto');
const L = require('../../public/js/tradebotlib');
const { rootOf } = require('../wallets');
const { makeEyes, toy, order } = require('./eyes');
const { WRAP } = require('./pulse');
const { makeJudge, LOOKS, YOUNG } = require('./judge');
const P = require('../../public/js/tradepocket');
const SEC = 1000;
const { MIN, HOUR, DAY } = L;
const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const newId = (n = 16) => {
  let s = '';
  while (s.length < n) {
    const b = crypto.randomBytes(1)[0];
    if (b < 224) s += ABC[b % 56];
  }
  return s;
};
const okId = (id) => /^[2-9A-HJ-NP-Za-km-z]{16}$|^house-(careful|balanced|bold)$/.test(String(id || ''));
/** the coin of each network, asked with the others: it always has a price */ const { SOL } = P;
const WITNESS = { ...WRAP, [SOL]: 'So11111111111111111111111111111111111111112' };
const MANY = 12;
/* bots of one account */ const AGAIN = 6 * HOUR;
/* a small token is judged once, then again after this long */ const WARM = MIN;
/* how long its place is good for a purchase */ const FOLLOW = 20;
/* percent: what becomes of those of a worse place is not asked */ const WAIT = 1200;
/* a decision waits at least this long for its price */ const GONE = 20 * MIN;
/* a token without a price for that long, while the others have one: nobody can sell it any more */ const clean = (s, n) =>
  String(s || '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);

function mountTradebots(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    place,
    feeds,
    analysis = null,
    keyOf = (id) => String(id),
    tell = async () => {},
    log = () => {},
    pulse = null /* the prices of the moment: pulse.js */,
    netUsd = async () => null /* what a trade costs on a network, in dollars, or null */,
    env = process.env,
    now = () => Date.now(),
    noTimers = false,
    fetchImpl = fetch,
    eyes: givenEyes = null,
    judge: givenJudge = null,
    past = null,
    real: makeIt = () => null /* real.js, made once the tables below are there. null, or without a network: there is only pretend money */,
    counter = () => null,
    usdOf = 4 /* dollars: a bot with real money, once */,
    isAdmin = () => false,
    needAdmin = null,
    note = () => {} /* the journal of the site */,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS tbots ( id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, wallet_id INTEGER REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, look INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'test', state TEXT NOT NULL DEFAULT 'on', opts TEXT NOT NULL, put REAL NOT NULL, cash REAL NOT NULL, tz INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, since INTEGER NOT NULL, shown INTEGER NOT NULL DEFAULT 0 ); CREATE INDEX IF NOT EXISTS tbots_user ON tbots(user_id);
    CREATE TABLE IF NOT EXISTS tbot_deals ( id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES tbots(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, token TEXT NOT NULL, symbol TEXT NOT NULL, state TEXT NOT NULL, usd REAL NOT NULL, n REAL NOT NULL DEFAULT 0, left_ REAL NOT NULL DEFAULT 0, px REAL NOT NULL, high REAL NOT NULL DEFAULT 0, last REAL, liq REAL, tax REAL NOT NULL DEFAULT 0, hit INTEGER NOT NULL DEFAULT 0, got REAL NOT NULL DEFAULT 0, pool TEXT, quote TEXT, place REAL, why TEXT, at INTEGER NOT NULL, open_at INTEGER, done_at INTEGER, raw TEXT, dec INTEGER, back TEXT ); CREATE INDEX IF NOT EXISTS tbot_deals_of ON tbot_deals(bot_id, id); CREATE INDEX IF NOT EXISTS tbot_deals_state ON tbot_deals(state);
    CREATE TABLE IF NOT EXISTS tbot_moves ( id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES tbots(id) ON DELETE CASCADE, deal_id INTEGER, kind TEXT NOT NULL, chain_id INTEGER, token TEXT, symbol TEXT, usd REAL, pct REAL, why TEXT, at INTEGER NOT NULL ); CREATE INDEX IF NOT EXISTS tbot_moves_of ON tbot_moves(bot_id, id);
    CREATE TABLE IF NOT EXISTS tbot_worth ( bot_id TEXT NOT NULL REFERENCES tbots(id) ON DELETE CASCADE, at INTEGER NOT NULL, usd REAL NOT NULL, PRIMARY KEY (bot_id, at) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS tbot_seen ( chain_id INTEGER NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL, symbol TEXT, px REAL, mark REAL, place REAL, grp TEXT, looks TEXT, m15 REAL, h1 REAL, h6 REAL, h24 REAL, top REAL, PRIMARY KEY (chain_id, token, at) ) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS tbot_seen_at ON tbot_seen(at);`);
  const real = makeIt();
  const q = {
    add: db.prepare(
      'INSERT INTO tbots (id, user_id, wallet_id, name, look, kind, opts, put, cash, tz, at, since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    mode: db.prepare('UPDATE tbots SET mode = ?, state = ? WHERE id = ?'),
    put: db.prepare('UPDATE tbots SET put = ? WHERE id = ?'),
    shown: db.prepare('UPDATE tbots SET shown = ? WHERE id = ?'),
    held: db.prepare('UPDATE tbot_deals SET usd = ?, raw = ?, dec = ?, back = ? WHERE id = ?'),
    raw: db.prepare('UPDATE tbot_deals SET raw = ? WHERE id = ?'),
    all: db.prepare("SELECT * FROM tbots WHERE state != 'gone' ORDER BY at"),
    cash: db.prepare('UPDATE tbots SET cash = ? WHERE id = ?'),
    state: db.prepare('UPDATE tbots SET state = ? WHERE id = ?'),
    opts: db.prepare('UPDATE tbots SET opts = ?, tz = ? WHERE id = ?'),
    name: db.prepare('UPDATE tbots SET name = ?, look = ? WHERE id = ?'),
    reset: db.prepare("UPDATE tbots SET put = ?, cash = ?, since = ?, state = 'on' WHERE id = ?"),
    ask: db.prepare(
      "INSERT INTO tbot_deals (bot_id, chain_id, token, symbol, state, usd, px, liq, tax, pool, quote, place, why, at) VALUES (?, ?, ?, ?, 'wait', ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ),
    open: db.prepare(
      "UPDATE tbot_deals SET state = 'open', n = ?, left_ = ?, px = ?, high = ?, last = ?, liq = ?, open_at = ? WHERE id = ?"
    ),
    miss: db.prepare("UPDATE tbot_deals SET state = 'missed', why = ?, done_at = ? WHERE id = ?"),
    step: db.prepare('UPDATE tbot_deals SET left_ = ?, high = ?, last = ?, hit = ?, got = ? WHERE id = ?'),
    done: db.prepare(
      "UPDATE tbot_deals SET state = 'done', left_ = 0, high = ?, last = ?, hit = ?, got = ?, why = ?, done_at = ? WHERE id = ?"
    ),
    live: db.prepare("SELECT * FROM tbot_deals WHERE state IN ('wait', 'open')"),
    recent: db.prepare("SELECT * FROM tbot_deals WHERE bot_id = ? AND state = 'done' ORDER BY done_at DESC LIMIT ?"),
    since: db.prepare(
      "SELECT chain_id, token, usd, got, at, done_at, state FROM tbot_deals WHERE bot_id = ? AND state != 'missed' AND (at > ? OR done_at > ?)"
    ),
    sum: db.prepare(
      "SELECT COUNT(*) n, SUM(got > usd) won, SUM(got - usd) sum, AVG((got / usd - 1) * 100) avg, MAX((got / usd - 1) * 100) best, MIN((got / usd - 1) * 100) worst, AVG((done_at - open_at) / 3600000.0) hours FROM tbot_deals WHERE bot_id = ? AND state = 'done'"
    ),
    wipe: db.prepare('DELETE FROM tbot_deals WHERE bot_id = ?'),
    wipeMoves: db.prepare('DELETE FROM tbot_moves WHERE bot_id = ?'),
    wipeWorth: db.prepare('DELETE FROM tbot_worth WHERE bot_id = ?'),
    move: db.prepare(
      'INSERT INTO tbot_moves (bot_id, deal_id, kind, chain_id, token, symbol, usd, pct, why, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    moves: db.prepare('SELECT * FROM tbot_moves WHERE bot_id = ? ORDER BY id DESC LIMIT ?'),
    tidyMoves: db.prepare('DELETE FROM tbot_moves WHERE at < ?'),
    worth: db.prepare('INSERT OR REPLACE INTO tbot_worth (bot_id, at, usd) VALUES (?, ?, ?)'),
    curve: db.prepare('SELECT at, usd FROM tbot_worth WHERE bot_id = ? ORDER BY at'),
    results: db.prepare("SELECT done_at at, got - usd usd FROM tbot_deals WHERE bot_id = ? AND state = 'done' ORDER BY done_at, id"),
    tidyWorth: db.prepare('DELETE FROM tbot_worth WHERE at < ? AND at % 86400000 != 0'),
    saw: db.prepare(
      'INSERT OR IGNORE INTO tbot_seen (chain_id, token, at, symbol, px, mark, place, grp, looks) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    due: db.prepare(
      `SELECT chain_id, token, at, px, m15, h1, h6, h24, top FROM tbot_seen WHERE at > ? AND h24 IS NULL AND (place IS NULL OR place <= ${FOLLOW}) ORDER BY at LIMIT 4000`
    ),
    fate: db.prepare('UPDATE tbot_seen SET m15 = ?, h1 = ?, h6 = ?, h24 = ?, top = ? WHERE chain_id = ? AND token = ? AND at = ?'),
    tidySeen: db.prepare(`DELETE FROM tbot_seen WHERE at < ? OR (at < ? AND place > ${FOLLOW})`),
  };
  db.exec('CREATE TABLE IF NOT EXISTS tbot_set ( k TEXT PRIMARY KEY, v TEXT NOT NULL )');
  /** the owner of the site can hold back every purchase with real money: sales go on */ let brake =
    (db.prepare("SELECT v FROM tbot_set WHERE k = 'brake'").get() || {}).v === '1';
  const eyes = givenEyes || makeEyes({ feeds, now, fetchImpl, log });
  const judge = givenJudge || makeJudge({ now });
  const lim = { read: limiter(120, MIN), write: limiter(20, MIN), play: limiter(20, MIN) };
  const pass = (k, req, res) => {
    const who = place(req);
    if (!lim[k].check(who)) {
      fail(res, 429, 'Too many requests. Wait a little, then try again.');
      return false;
    }
    lim[k].hit(who);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  const on = env.TOKEN_BOTS !== '0';
  // ---------------- how many tokens were ever looked at ----------------
  // Those of the past first: the tokens that our rules learned on, or the count of everything that the program which collected them looked at before this site (TOKEN_BOTS_SCANNED={"n":..,"from":..,"to":..}).
  // Then ours, each one once. A token of Solana or Robinhood Chain that existed before the end of that past may be in it already: it is not counted again. So the number is never too large.
  const before = (() => {
    const a = past && past.about ? { n: past.about.tokens, from: past.about.from, to: past.about.to } : { n: 0, from: null, to: 0 };
    try {
      const x = JSON.parse(env.TOKEN_BOTS_SCANNED || 'null');
      if (x && Number.isInteger(x.n) && x.n >= a.n && x.from > 1.6e12 && x.to >= x.from && x.to <= now() + DAY)
        return { n: x.n, from: Math.min(x.from, a.from || x.from), to: Math.max(x.to, a.to) };
    } catch {
      /* unreadable: what we learned on, then */
    }
    return a;
  })();
  db.exec('CREATE TABLE IF NOT EXISTS tbot_known ( k INTEGER PRIMARY KEY, t INTEGER NOT NULL )');
  db.prepare('DELETE FROM tbot_known WHERE t > 0 AND t <= ?').run(before.to);
  const met = new Set();
  const know = db.prepare('INSERT OR IGNORE INTO tbot_known (k, t) VALUES (?, ?)');
  let extra = db.prepare('SELECT COUNT(*) n FROM tbot_known').get().n;
  function count(r) {
    const k = `${r.c}|${r.a}`;
    if (met.has(k)) return;
    if (met.size > 60_000) met.clear();
    met.add(k);
    const old = r.c === SOL || r.c === 4663;
    if (old && !(r.born > before.to)) return;
    const n = Number.parseInt(crypto.createHash('sha1').update(k).digest('hex').slice(0, 13), 16);
    extra += Number(know.run(n, old ? now() : 0).changes);
  }

  // ---------------- the bots that run, in memory: the database has the same, always written first ----------------
  const bots = new Map();
  const K = eyes.keyOf || ((c, a) => `${c}|${a}`);
  function load(r) {
    const c = L.check(r.kind, JSON.parse(r.opts));
    const b = {
      id: r.id,
      user: r.user_id,
      wallet: r.wallet_id,
      name: r.name,
      look: r.look,
      kind: r.kind,
      mode: r.mode,
      shown: !!r.shown,
      state: r.state,
      o: { ...(c.opts || L.first(r.kind)), tz: r.tz },
      put: r.put,
      cash: r.cash,
      at: r.at,
      since: r.since,
      deals: new Map(),
      had: new Map(),
      buys: [],
      ends: [],
      thoughts: [],
    };
    for (const d of q.since.all(r.id, now() - 30 * DAY, now() - 30 * DAY)) {
      b.had.set(K(d.chain_id, d.token), Math.max(d.at, d.done_at || 0));
      if (d.at > now() - DAY) b.buys.push({ at: d.at, usd: d.usd });
      if (d.state === 'done' && d.done_at > now() - DAY) b.ends.push({ at: d.done_at, usd: d.got - d.usd });
    }
    bots.set(r.id, b);
    return b;
  }
  const dealOf = (d) => ({
    id: d.id,
    c: d.chain_id,
    a: d.token,
    s: d.symbol,
    state: d.state,
    usd: d.usd,
    n: d.n,
    left: d.left_,
    px: d.px,
    high: d.high,
    last: d.last,
    liq: d.liq,
    tax: d.tax,
    hit: [0, 1, 2].map((i) => !!(d.hit & (1 << i))),
    got: d.got,
    pool: d.pool,
    quote: d.quote,
    place: d.place,
    at: d.open_at || d.at,
    asked: d.at,
    order: null,
    near: now(),
    from: null,
    raw: d.raw,
    dec: d.dec,
    back: d.back ? JSON.parse(d.back) : null,
    tries: 0,
    next: 0,
  });
  const bits = (h) => h.reduce((n, x, i) => n + (x ? 1 << i : 0), 0);
  function begin() {
    for (const kind of L.KINDS) {
      const id = `house-${kind}`;
      if (!db.prepare('SELECT 1 FROM tbots WHERE id = ?').get(id))
        q.add.run(id, null, null, kind, 0, kind, JSON.stringify(L.first(kind)), L.PAPER, L.PAPER, 0, now(), now());
    }
    for (const r of q.all.all()) load(r);
    if (real)
      db.exec(
        "UPDATE tbot_sent SET state = 'sent', done_at = NULL WHERE kind = 'buy' AND state = 'done' AND deal_id IN (SELECT id FROM tbot_deals WHERE state = 'wait')"
      );
    /* the site stopped between two lines: a purchase was seen, and its deal not written. It is read again */ const away = new Set(
      real ? real.flying().map((x) => x.deal_id) : []
    );
    for (const d of q.live.all()) {
      const b = bots.get(d.bot_id);
      if (!b) continue;
      if (b.mode === 'real' && away.has(d.id)) {
        b.deals.set(d.id, { ...dealOf(d), flying: true });
        continue;
      }
      /* real: a purchase or a sale was on its way, and may have happened while we were away. settle() says it, and nothing is asked again before */ if (
        d.state === 'wait' &&
        b.mode === 'real'
      ) {
        q.miss.run('restart', now(), d.id);
        continue;
      }
      if (d.state === 'wait') {
        b.cash += d.usd;
        db.exec('BEGIN');
        try {
          q.miss.run('restart', now(), d.id);
          q.cash.run(b.cash, b.id);
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      } else b.deals.set(d.id, dealOf(d));
    }
  }
  /** the place of each small token, given once: at its first look, then again after six hours. { at, rank } */ const placed = new Map();
  /** the marks of the last day come back after a restart: without them nobody is the best of anything. A line from before the newborns were set apart says its age: it goes among them */
  function recall() {
    for (const x of db
      .prepare(
        'SELECT chain_id c, token a, mark m, grp g, place p, looks l, at FROM tbot_seen WHERE at > ? AND mark IS NOT NULL AND grp IS NOT NULL ORDER BY at'
      )
      .all(now() - DAY)) {
      let { g } = x;
      if (!/:n$/.test(g)) {
        try {
          const age = JSON.parse(x.l)[LOOKS.indexOf('age')];
          if (age !== null && 10 ** age - 1 < YOUNG / MIN) g += ':n';
        } catch {
          /* without its looks */
        }
      }
      judge.note(K(x.c, x.a), g, x.m, x.at);
      if (now() - x.at < AGAIN) placed.set(K(x.c, x.a), { at: x.at, rank: x.p });
    }
  }
  /** Our three bots, and the tests of the members who kept the rules that we proposed, follow the new ones. Their record goes on, and their story says it. Nobody's own rules are touched, nor a bot with real money */
  const OLD = { balanced: { pick: 1, liqMin: 15e3, ageMax: 0 }, bold: { pick: 2, liqMin: 10e3, ageMax: 0 } };
  function renew() {
    if (db.prepare("SELECT v FROM tbot_set WHERE k = 'rules'").get()) return;
    db.prepare("INSERT INTO tbot_set (k, v) VALUES ('rules', '2')").run();
    for (const b of bots.values()) {
      const was = OLD[b.kind];
      if (!was || b.mode !== 'test' || b.state === 'gone') continue;
      const { tz, ...o } = b.o;
      const then = { ...L.first(b.kind), ...was };
      if (Object.keys(then).some((k) => JSON.stringify(then[k]) !== JSON.stringify(o[k]))) continue;
      const next = L.first(b.kind);
      b.o = { ...next, tz };
      db.prepare('UPDATE tbots SET opts = ? WHERE id = ?').run(JSON.stringify(next), b.id);
      q.move.run(b.id, null, 'rules', null, null, null, null, null, null, now());
    }
  }
  if (on) {
    begin();
    recall();
    renew();
  }
  const both = (f) => {
    db.exec('BEGIN');
    try {
      f();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  const say = (b, kind, d, x = {}) =>
    q.move.run(
      b.id,
      d ? d.id : null,
      kind,
      d ? d.c : null,
      d ? d.a : null,
      d ? d.s : null,
      x.usd ?? null,
      x.pct ?? null,
      x.why ?? null,
      now()
    );
  const think = (b, r, why) => {
    const t = b.thoughts;
    const k = K(r.c, r.a);
    const i = t.findIndex((y) => y.k === k);
    if (i >= 0) t.splice(i, 1);
    t.unshift({ k, at: now(), c: r.c, a: r.a, s: r.s, place: r.rank ?? null, why });
    if (t.length > 40) t.length = 40;
  };
  const isReal = (b) => b.mode === 'real';
  /** its owner stopped all its pockets: it is switched on, and can do nothing */ const halted = (b) => {
    const l = real.of(b.id).filter((p) => p.state === 'open' && p.known);
    return l.length > 0 && l.every((p) => p.stopped);
  };
  const valueOf = (d) => L.sell({ n: d.left, px: d.last ?? d.px, liq: d.liq || 1000, tax: d.tax }).usd;
  const worthOf = (b) =>
    (isReal(b) ? (real ? real.cash(b.id) : 0) : b.cash) +
    [...b.deals.values()].reduce((n, d) => n + (d.state === 'wait' ? (isReal(b) ? 0 : d.usd) : valueOf(d)), 0);
  /** what it won or lost, in dollars. With real money the coin of the pocket has a price that moves too: only the trades are counted */ const gainsOf =
    (b) =>
      isReal(b)
        ? (q.sum.get(b.id).sum || 0) + [...b.deals.values()].reduce((n, d) => n + (d.state === 'open' ? d.got + valueOf(d) - d.usd : 0), 0)
        : worthOf(b) - b.put;
  const pctOf = (b) => (b.put > 0 ? (gainsOf(b) / b.put) * 100 : 0);
  const counts = (b) => {
    const t = now();
    b.buys = b.buys.filter((x) => t - x.at < DAY);
    b.ends = b.ends.filter((x) => t - x.at < DAY);
    return { spent: b.buys.reduce((n, x) => n + x.usd, 0), lost: Math.max(0, -b.ends.reduce((n, x) => n + x.usd, 0)) };
  };

  // ---------------- what they buy ----------------
  /** a close look, once for everybody, kept ten minutes: Fort Check says whether it can be sold, who holds it, and its mark */ const close =
    new Map();
  let looking = 0;
  async function closer(r) {
    const k = K(r.c, r.a);
    const h = close.get(k);
    if (h && now() - h.at < 10 * MIN) {
      Object.assign(r, h.v);
      return true;
    }
    if (!analysis || looking >= 4) return false;
    looking += 1;
    try {
      const x = await analysis.analyse(r.a);
      if (!x || !x.found || x.level === 'unknown' || (x.chainId && x.chainId !== r.c)) return false;
      const p = x.people;
      const tax = (x.notes || []).filter((n) => n[0] === 'buy-tax' || n[0] === 'sell-tax').map((n) => Number(n[1]) * 100);
      const v = {
        mark: x.mark,
        trap: x.level === 'trap' || x.level === 'danger' ? true : (r.trap ?? null),
        hold: r.hold ?? (p ? p.count : null),
        top10: p && p.of >= 3 ? p.top * 100 : (r.top10 ?? null),
        dev: r.dev ?? (p && p.creator !== null ? p.creator * 100 : null),
        tax: tax.length ? Math.max(...tax) : x.taxed === false ? 0 : (r.tax ?? null),
        locked: x.pad ? true : p && p.lp !== null ? p.lp >= 0.5 : (r.locked ?? null),
      };
      if (close.size > 3000) close.clear();
      close.set(k, { at: now(), v });
      Object.assign(r, v);
      return true;
    } catch {
      return false;
    } finally {
      looking -= 1;
    }
  }
  /** a token of Solana that is traded somewhere else than at pump.fun: a pocket cannot go there */ const elsewhere = (r) =>
    !!(r.pool && r.pool.dex) && !/^pump/.test(r.pool.dex);
  /** Is it time for its look? A newborn has to be a minute old, and traded enough to say something: this is when those of the past were looked at. An older one, as soon as its last five minutes are known */
  const ripe = (r, m, t) => (judge.young && judge.young(r, t) ? t - r.born >= MIN && m > -1 : !!(r.tx && r.tx.m5));
  /** one line of the market: its mark, its place, then each bot says what it thinks of it */
  async function weigh(r, kind) {
    if (!toy(r) || !(r.usd > 0)) return;
    count(r);
    const t = now();
    const large = kind === 'large';
    const m = large ? judge.dip(r) : judge.mark(r);
    if (!Number.isFinite(m)) return;
    const k = K(r.c, r.a);
    let rank = null;
    let seen = null; /* its group, when this is its look */
    if (large) {
      judge.note(k, 'large', m, t);
      rank = judge.rank(m, 'large');
    } else {
      const s = placed.get(k);
      if (s && t - s.at < AGAIN) rank = t - s.at < WARM ? s.rank : null; /* its place was given, and is good for a minute */
      else if (ripe(r, m, t)) {
        seen = judge.group(r, false, t);
        judge.note(k, seen, m, t);
        rank = judge.rank(m, seen);
        if (placed.size > 60_000) for (const [x, y] of placed) if (t - y.at >= AGAIN) placed.delete(x);
        placed.set(k, { at: t, rank });
      }
    }
    const line = { ...r, m, rank };
    if (rank !== null) r.place = rank;
    if (seen) remember(line, m, rank, seen);
    const want = [];
    for (const b of bots.values()) {
      if (b.state !== 'on' || (b.kind === 'careful') !== large || (brake && isReal(b))) continue;
      const no = L.refuse(b.o, line, t, b.kind, true) || (r.c === SOL && isReal(b) && elsewhere(r) ? 'pump' : null);
      if (no) {
        if (rank !== null && rank <= b.o.pick * 2 && !['nets', 'pick', 'asleep'].includes(no)) think(b, line, no);
        continue;
      }
      if (L.purse(b.o, line, purseOf(b, line), t).why) {
        think(b, line, L.purse(b.o, line, purseOf(b, line), t).why);
        continue;
      }
      want.push(b);
    }
    if (!want.length) return;
    if (!(await closer(r))) return;
    Object.assign(line, close.get(K(r.c, r.a)).v, { usd: r.usd, liq: r.liq });
    want.sort(() => Math.random() - 0.5);
    /* nobody is always served first */ let taken = 0;
    for (const b of want) {
      const no = L.refuse(b.o, line, now(), b.kind);
      if (no) {
        think(b, line, no);
        continue;
      }
      const p = L.purse(b.o, { ...line, liq: Math.max(0, line.liq - taken * 50) }, purseOf(b, line), now());
      if (p.why) {
        think(b, line, p.why);
        continue;
      }
      taken += p.usd;
      ask(b, line, p.usd);
    }
  }
  const purseOf = (b, r) => {
    const k = K(r.c, r.a);
    return {
      cash: isReal(b) ? (real ? real.room(b.id, r.c) : 0) : b.cash,
      open: b.deals.size,
      ...counts(b),
      last: b.had.get(k) || 0,
      has: [...b.deals.values()].some((d) => K(d.c, d.a) === k),
    };
  };
  /** decided: the money is set aside, and the next price makes it */
  function ask(b, r, usd) {
    let id;
    const pool = r.pool || {};
    if (isReal(b)) {
      id = Number(
        q.ask.run(
          b.id,
          r.c,
          r.a,
          clean(r.s, 20),
          usd,
          r.usd,
          r.liq,
          r.tax || 0,
          pool.at || null,
          (pool.quote || {}).address || null,
          r.rank ?? null,
          null,
          now()
        ).lastInsertRowid
      );
      const d = {
        id,
        c: r.c,
        a: r.a,
        s: clean(r.s, 20),
        state: 'wait',
        usd,
        n: 0,
        left: 0,
        px: r.usd,
        high: 0,
        last: r.usd,
        liq: r.liq,
        tax: r.tax || 0,
        pool: pool.at || null,
        quote: (pool.quote || {}).address || null,
        hit: [false, false, false],
        got: 0,
        place: r.rank ?? null,
        at: now(),
        asked: now(),
        order: null,
        near: now(),
        from: null,
        raw: null,
        dec: null,
        back: null,
        tries: 0,
        next: 0,
      };
      b.deals.set(id, d);
      b.buys.push({ at: now(), usd });
      b.had.set(K(r.c, r.a), now());
      think(b, r, 'bought');
      void take(b, d, { usd: r.usd, pool });
      return;
    }
    both(() => {
      id = Number(
        q.ask.run(
          b.id,
          r.c,
          r.a,
          clean(r.s, 20),
          usd,
          r.usd,
          r.liq,
          r.tax || 0,
          pool.at || null,
          (pool.quote || {}).address || null,
          r.rank ?? null,
          null,
          now()
        ).lastInsertRowid
      );
      b.cash = L.round(b.cash - usd, 12);
      q.cash.run(b.cash, b.id);
    });
    b.deals.set(id, {
      id,
      c: r.c,
      a: r.a,
      s: clean(r.s, 20),
      state: 'wait',
      usd,
      n: 0,
      left: 0,
      px: r.usd,
      high: 0,
      last: r.usd,
      liq: r.liq,
      tax: r.tax || 0,
      pool: pool.at || null,
      quote: (pool.quote || {}).address || null,
      hit: [false, false, false],
      got: 0,
      place: r.rank ?? null,
      at: now(),
      asked: now(),
      order: null,
      near: now(),
      from: null,
    });
    b.buys.push({ at: now(), usd });
    b.had.set(K(r.c, r.a), now());
    think(b, r, 'bought');
  }

  // ---------------- what they hold ----------------
  const net = new Map();
  /** what the network takes for one trade */ async function toll(c) {
    const h = net.get(c);
    if (h && now() - h.at < 2 * MIN) return h.v;
    const v = (await Promise.resolve(netUsd(c)).catch(() => null)) ?? (h ? h.v : ({ 1: 0.6, 501: 0.02 }[c] ?? 0.01));
    net.set(c, { at: now(), v });
    return v;
  }
  function undo(b, d, why) {
    both(() => {
      q.miss.run(why, now(), d.id);
      if (isReal(b)) return;
      b.cash = L.round(b.cash + d.usd, 12);
      q.cash.run(b.cash, b.id);
    });
    b.deals.delete(d.id);
    b.buys = b.buys.filter((x) => !(x.usd === d.usd && Math.abs(x.at - d.asked) < 2000));
    b.had.delete(K(d.c, d.a));
    think(b, { c: d.c, a: d.a, s: d.s, rank: d.place }, why);
  }
  // ---- with real money: what was decided is done at once, and what is written here is what the network says ----
  async function take(b, d, line) {
    d.busy = true;
    try {
      opened(b, d, await real.buy(b.o, d, line, b.id));
    } catch (e) {
      if (e.why === 'late') d.flying = true; /* it left, and nobody knows yet: settle() */
      else undo(b, d, e.why || 'refused');
      if (!e.why) log('take', e.message);
    } finally {
      d.busy = false;
    }
  }
  function opened(b, d, x) {
    const t = now();
    const was = d.usd;
    const seen = d.last ?? d.px;
    /* the price of the market when it decided */ both(() => {
      q.open.run(x.n, x.n, x.px, seen, seen, d.liq, t, d.id);
      q.held.run(x.usd, String(x.raw), x.dec, JSON.stringify(x.back), d.id);
      say(b, 'buy', d, { usd: x.usd });
    });
    hear(b, 'tbot_bought', { symbol: d.s, amount: cents(x.usd) });
    Object.assign(d, {
      state: 'open',
      usd: x.usd,
      n: x.n,
      left: x.n,
      px: x.px,
      high: seen,
      last: seen,
      raw: String(x.raw),
      dec: x.dec,
      back: x.back,
      at: t,
      near: t,
      flying: false,
      tries: 0,
      next: 0,
    });
    const y = b.buys.find((z) => z.usd === was && Math.abs(z.at - d.asked) < 2000);
    if (y) y.usd = x.usd;
  }
  /** how long one waits before asking again for a sale that did not pass: a price that moved, at once; a token that refuses, longer and longer */ const pause =
    (why, n) =>
      ['TooLittle', 'failed', 'slip'].includes(why)
        ? n < 5
          ? 250
          : 5 * SEC
        : why === 'moving'
          ? 3 * SEC
          : ['TransferFailed', 'refused', 'OtherPool', 'BadAmount', 'BadWay', 'pump', 'way'].includes(why)
            ? Math.min(30 * MIN, 10 * SEC * 2 ** n)
            : 15 * SEC;
  async function leave(b, d, list) {
    if (d.busy || d.flying || now() < d.next) return;
    d.busy = true;
    try {
      for (const y of list) {
        if (!b.deals.has(d.id)) break;
        came(b, d, y.part, y.why, await real.sell(b.o, d, y.part, y.why, b.id));
        d.tries = 0;
        d.next = 0;
      }
    } catch (e) {
      if (!e.why) log('leave', e.message);
      if (e.why === 'late') {
        d.flying = true;
        return;
      }
      d.tries += 1;
      d.next = now() + pause(e.why, d.tries);
      d.trouble = e.why || 'refused';
      if (d.tries === 4 && ['TransferFailed', 'refused', 'OtherPool', 'pump'].includes(e.why))
        real.warn(real.at(b.id, d.c), 'stuck', { symbol: d.s });
    } finally {
      d.busy = false;
    }
  }
  /** a sale that happened: what really left, and what really came */
  function came(b, d, part, why, x) {
    const had = BigInt(d.raw || 0);
    const left = had > x.raw ? had - x.raw : 0n;
    const share = part >= 1 || left === 0n || had === 0n ? 1 : Number((x.raw * 1_000_000n) / had) / 1e6;
    d.raw = String(left);
    q.raw.run(d.raw, d.id);
    d.flying = false;
    d.trouble = null;
    sold(b, d, d.left * share, x.usd, why);
  }
  /** every few seconds: the trades whose end nobody saw, and what the pockets hold */
  /** opened by nobody: what was paid for it is good again */ const giveBack = (b) => {
    const t = counter();
    if (t) t.back(b.user, 'bot', b.id);
  };
  let settling = false;
  async function settle() {
    if (!real || settling) return;
    settling = true;
    try {
      for (const s of real.flying()) {
        const b = bots.get(s.bot_id);
        const d = b && b.deals.get(s.deal_id);
        if (d && d.busy) continue;
        const x = await real.settle(s, d).catch((e) => {
          log('settle', e.message);
          return null;
        });
        if (!x || !d) continue;
        if (x.kind === 'buy') {
          if (x.why) undo(b, d, x.why);
          else opened(b, d, x);
        } else {
          d.flying = false;
          if (!x.why) came(b, d, x.part, x.by, x);
        }
      }
      for (const b of [...bots.values()]) {
        if (isReal(b) && b.state === 'draft' && now() - b.at > 2 * DAY && !real.of(b.id).some((p) => p.state === 'open' || p.hash)) {
          giveBack(b);
          real.forget(b.id);
          b.state = 'gone';
          q.state.run('gone', b.id);
          bots.delete(b.id);
        }
      }
      for (const b of bots.values())
        if (isReal(b))
          for (const p of real.of(b.id)) {
            if (p.state !== 'open') {
              if (p.hash && now() - p.asked < DAY && now() - (p.seen || 0) > 20 * SEC) {
                p.seen = now();
                if (await real.arrive(p).catch(() => false)) born(b);
              }
              continue;
            }
            const mine = [...b.deals.values()].filter((d) => d.c === p.c && d.state === 'open');
            if (real.away(p) || now() - p.at < (mine.length ? 45 : 180) * SEC) continue;
            const r = await real
              .refresh(
                p,
                mine.map((d) => d.a)
              )
              .catch((e) => {
                log('pocket', e.message);
                return null;
              });
            if (r && !real.away(p))
              mine.forEach((d, i) => {
                if (!d.busy && !d.flying) found(b, d, r.held[i]);
              });
          }
    } finally {
      settling = false;
    }
  }
  /** what the pocket really holds of a token. Less than we thought: its owner took some. It ends here, at the price of this moment, and the rest is theirs */
  function found(b, d, held) {
    const had = BigInt(d.raw || 0);
    if (held >= had || had === 0n) return;
    const out = had - held;
    if (out * 1000n < had) {
      d.raw = String(held);
      q.raw.run(d.raw, d.id);
      return;
    }
    const share = Number((out * 1_000_000n) / had) / 1e6;
    const n = held === 0n ? d.left : d.left * share;
    const v = L.sell({ n, px: d.last ?? d.px, liq: d.liq || 1000, tax: d.tax }).usd;
    d.raw = String(held);
    q.raw.run(d.raw, d.id);
    sold(b, d, n, v, 'taken');
    b.put = Math.max(0, L.round(b.put - v, 12));
    q.put.run(b.put, b.id);
  }
  /** the first pocket of a bot is there: it begins */ function born(b) {
    if (b.state === 'draft') {
      b.state = 'on';
      b.since = now();
      q.state.run('on', b.id);
      say(b, 'born', null, { usd: b.put });
    }
  }
  /** the owner hears about what their real money does */ const hear = (b, code, data = {}) => {
    if (b && b.user) Promise.resolve(tell(b.user, code, { bot: b.name, ...data }, `/app/bots?b=${b.id}`)).catch(() => {});
  };
  const cents = (x) => `${x < 0 ? '-' : ''}$${Math.abs(x).toFixed(2)}`;
  if (real) real.onTell((p, code, more) => hear(bots.get(p.bot), `tbot_${code}`, { network: real.line(p).name, ...more }));
  if (real)
    real.onMove((p, raw, usd) => {
      const b = bots.get(p.bot);
      if (!b) return;
      b.put = Math.max(0, L.round(b.put + usd, 12));
      q.put.run(b.put, b.id);
      say(b, usd > 0 ? 'in' : 'out', { id: null, c: p.c, a: null, s: null }, { usd: Math.abs(usd) });
    });

  /** a new price for something that a bot waits for, or has */
  async function step(b, d, p) {
    const t = now();
    if (isReal(b)) {
      d.near = t;
      if (d.state !== 'open' || d.flying) return;
      d.last = p.usd;
      const same2 = p.liq > 0 && d.from === p.from;
      if (p.liq > 0 && !same2) {
        d.from = p.from;
        d.liq = p.liq;
      }
      const l2 = L.exits(b.o, d, { px: p.usd, liq: same2 ? p.liq : null, now: t });
      d.high = Math.max(d.high, p.usd);
      if (d.order) {
        const o = d.order;
        d.order = null;
        void leave(b, d, o.list);
      } else if (l2.length) void leave(b, d, l2);
      else if (t - (d.kept || 0) > 20 * SEC) {
        d.kept = t;
        q.step.run(d.left, d.high, d.last, bits(d.hit), d.got, d.id);
      }
      return;
    }
    if (d.state === 'wait') {
      if (p.at - d.asked < WAIT) return;
      const gone = (p.usd / d.px - 1) * 100;
      if (gone > b.o.slip) {
        undo(b, d, 'slip');
        return;
      }
      const x = L.buy({ usd: d.usd, px: p.usd, liq: p.liq || d.liq, tax: d.tax, net: await toll(d.c) });
      if (x.late + Math.max(0, gone) > b.o.slip || !(x.n > 0)) {
        undo(b, d, 'slip');
        return;
      }
      both(() => {
        q.open.run(x.n, x.n, x.px, p.usd, p.usd, p.liq || d.liq, t, d.id);
        say(b, 'buy', d, { usd: d.usd });
      });
      Object.assign(d, {
        state: 'open',
        n: x.n,
        left: x.n,
        px: x.px,
        high: p.usd,
        last: p.usd,
        liq: p.liq || d.liq,
        from: p.liq > 0 ? p.from : null,
        at: t,
        near: t,
      });
      return;
    }
    d.near = t;
    d.last = p.usd;
    const same = p.liq > 0 && d.from === p.from;
    if (p.liq > 0 && !same) {
      d.from = p.from;
      d.liq = p.liq;
    }
    /* two sources do not count the money of a pool in the same way: only one is compared with itself */ const liq =
      p.liq > 0 ? p.liq : d.liq;
    if (d.order && p.at - d.order.at >= WAIT) {
      const o = d.order;
      d.order = null;
      for (const y of o.list) {
        if (!(d.left > 0)) break;
        const n = d.left * y.part;
        const x = L.sell({ n, px: p.usd, liq, tax: d.tax, net: await toll(d.c) });
        sold(b, d, n, x.usd, y.why, o.by);
      }
      return;
    }
    if (d.order) return;
    const l = L.exits(b.o, d, { px: p.usd, liq: same ? p.liq : null, now: t });
    d.high = Math.max(d.high, p.usd);
    if (l.length) d.order = { at: t, list: l };
    else if (t - (d.kept || 0) > 20 * SEC) {
      d.kept = t;
      q.step.run(d.left, d.high, d.last, bits(d.hit), d.got, d.id);
    }
  }
  function sold(b, d, n, usd, why) {
    const cost = (d.usd * n) / d.n;
    d.left -= n;
    d.got += usd;
    const i = /^t([123])$/.exec(why);
    if (i) d.hit[Number(i[1]) - 1] = true;
    const end = d.left <= d.n * 1e-9;
    both(() => {
      if (!isReal(b)) {
        b.cash = L.round(b.cash + usd, 12);
        q.cash.run(b.cash, b.id);
      }
      if (end) q.done.run(d.high, d.last, bits(d.hit), d.got, why, now(), d.id);
      else q.step.run(d.left, d.high, d.last, bits(d.hit), d.got, d.id);
      say(b, 'sell', d, { usd, pct: cost > 0 ? (usd / cost - 1) * 100 : null, why });
    });
    if (end) {
      b.deals.delete(d.id);
      b.ends.push({ at: now(), usd: d.got - d.usd });
      b.had.set(K(d.c, d.a), now());
      if (isReal(b)) {
        const g = d.got - d.usd;
        hear(b, 'tbot_sold', {
          symbol: d.s,
          amount: `${g >= 0 ? '+' : ''}${cents(g)}`,
          pct: `${g >= 0 ? '+' : ''}${((d.got / d.usd - 1) * 100).toFixed(1)}%`,
        });
      }
    }
  }
  /** the prices of all that somebody holds or is buying: in their own pools, every second or so (pulse.js); what cannot be read there, by DexScreener, which is slower */
  const beat = new Map();
  /* network -> when DexScreener was asked */ const busy = new Set();
  const held = () => {
    const by = new Map();
    for (const b of bots.values())
      for (const d of b.deals.values()) {
        if (!by.has(d.c)) by.set(d.c, new Map());
        const m = by.get(d.c);
        m.set(d.a, [...(m.get(d.a) || []), [b, d]]);
      }
    return by;
  };
  /** A price that doubles or halves between two readings is not believed at once: sources make mistakes (on 1 January 2027 one of them gave 13.50 dollars to a token at 0.003, and a bot of ours "won" 370,000 %).
   *  What is read in the pool itself, on the blockchain, is a fact. For the others: a fall is believed when it is read twice. A rise, when another source says it too, or when the slow list, which has no other beside it, repeats it. was: the last price that the bots had */
  const sane = new Map();
  const doubts = new Map();
  const near = (x, y, r) => x > 0 && y > 0 && x / y < r && y / x < r;
  async function believe(c, a, p, was) {
    const k = K(c, a);
    const t = now();
    const s = sane.get(k);
    const base = s && t - s.at < 30 * MIN ? s.px : was;
    const yes = () => {
      if (sane.size > 5000) sane.clear();
      sane.set(k, { px: p.usd, at: t });
      doubts.delete(k);
      return true;
    };
    if (!(base > 0) || near(p.usd, base, 2) || p.sure) return yes();
    let e = doubts.get(k);
    if (e && near(p.usd, e.px, 1.35)) {
      e.n += 1;
      e.px = p.usd;
    } else {
      if (doubts.size > 1000) doubts.clear();
      e = { px: p.usd, at: t, n: 1, asked: 0, other: 0 };
      doubts.set(k, e);
    }
    if (p.from === 'list') return e.n > 1 && t - e.at >= 35 * SEC ? yes() : false;
    if (p.usd < base && e.n > 1 && t - e.at >= 1500) return yes();
    if (t - e.asked >= 5 * SEC) {
      e.asked = t;
      const h = ((await feeds.heads(c, [a]).catch(() => null)) || new Map()).get(a);
      e.other = h ? h.usd : 0;
    }
    return near(e.other, p.usd, 1.35) ? yes() : false;
  }
  /** A pool that somebody emptied still shows a price: a few tokens are left in it and no coin, and their ratio says anything. On 2 January 2027 a token whose pool had lost its 78,000 dollars was "worth" five thousand
   *  times more, for two sources at once, and three bots of ours "won" 195,000 %. So the money of the pool speaks before its price: read empty twice, twenty seconds apart, it is lost, and nobody can sell there any more */
  const dry = new Map(); /* network and token -> when its pool was first seen empty */
  function emptied(c, a, l) {
    const k = K(c, a);
    const t = now();
    if (!dry.has(k)) {
      if (dry.size > 2000) dry.clear();
      dry.set(k, t);
    }
    const sure = t - dry.get(k) >= 20 * SEC;
    for (const [b, d] of l) {
      if (!b.deals.has(d.id)) continue;
      d.near = t;
      if (d.state === 'wait') {
        if (!isReal(b)) undo(b, d, 'quiet');
      } else if (sure && d.state === 'open') {
        d.last = 0;
        if (isReal(b) && t - dry.get(k) < DAY) {
          if (!d.flying) void leave(b, d, [{ part: 1, why: 'drop' }]);
        } else sold(b, d, d.left, 0, 'gone');
      }
    }
  }
  async function pulseOf(c, m) {
    if (busy.has(c)) return;
    busy.add(c);
    try {
      const at = now();
      const list = [...m].map(([a, l]) => ({ a, pool: l[0][1].pool, quote: l[0][1].quote, px: l[0][1].last || l[0][1].px }));
      const got = new Map();
      if (pulse)
        for (let i = 0; i < list.length; i += 50)
          for (const [a, p] of await pulse.read(c, list.slice(i, i + 50)).catch((e) => {
            log('pulse', c, e.message);
            return new Map();
          }))
            got.set(a, { ...p, at, from: 'pulse' });
      const rest = list.filter((x) => !got.has(x.a) || got.get(x.a).liq === null);
      if (rest.length && at - (beat.get(c) || 0) >= 6000) {
        beat.set(c, at);
        const alive = got.size > 0;
        for (let i = 0; i < rest.length; i += 29) {
          const part = rest.slice(i, i + 29);
          const hs = await feeds.heads(c, [...part.map((x) => x.a), WITNESS[c]].filter(Boolean)).catch(() => null);
          if (!hs || !(hs.size || alive)) continue;
          /* a source that says nothing of anybody, not even of the coin of the network, proves nothing */ for (const x of part) {
            const h = hs.get(x.a);
            const p = got.get(x.a);
            if (h && h.usd > 0)
              got.set(
                x.a,
                p
                  ? { ...p, liq: h.deep || h.liq, from: 'list', dry: p.dry || h.dry }
                  : { usd: h.usd, liq: h.deep || h.liq, at, from: 'list', dry: h.dry }
              );
            else if (!p) got.set(x.a, null);
          }
        }
      }
      for (const [a, l] of m) {
        const p = got.get(a);
        if (p && p.dry) {
          emptied(c, a, l);
          continue;
        }
        if (p) dry.delete(K(c, a));
        const odd = !!p && !(await believe(c, a, p, l[0][1].last || l[0][1].px));
        for (const [b, d] of l) {
          if (!b.deals.has(d.id)) continue;
          if (odd) {
            d.near = now();
            if (d.state === 'wait' && !isReal(b) && now() - d.asked > 2 * MIN) undo(b, d, 'quiet');
          } else if (p) await step(b, d, p);
          else if (p === null && d.state === 'open' && now() - d.near > GONE) {
            if (isReal(b)) {
              d.last = 0;
              if (now() - d.near > DAY) sold(b, d, d.left, 0, 'gone');
              else void leave(b, d, [{ part: 1, why: 'drop' }]);
            } else {
              d.last = 0;
              sold(b, d, d.left, 0, 'gone');
            }
          } else if (d.state === 'wait' && !isReal(b) && now() - d.asked > 2 * MIN) undo(b, d, 'quiet');
        }
      }
    } finally {
      busy.delete(c);
    }
  }
  /** What is held with real money on Solana: its price is read on the blockchain itself, in the curve or the pool of pump.fun, every second. The list of the others is two seconds late at least */
  const sharp = new Map();
  /* token -> when it was read there */ let reading = false;
  async function pulseOwn(m) {
    if (reading) return;
    reading = true;
    try {
      const at = now();
      const got = await real.prices([...m.keys()]).catch((e) => {
        log('pulse', SOL, e.message);
        return new Map();
      });
      for (const [a, p] of got) {
        sharp.set(a, at);
        for (const [b, d] of m.get(a)) if (b.deals.has(d.id)) await step(b, d, { ...p, at, from: 'pool' });
      }
      if (sharp.size > 2000) sharp.clear();
    } finally {
      reading = false;
    }
  }
  const watch = () => {
    const all = held();
    const s = all.get(SOL);
    const own = real && real.sol && s ? new Map([...s].filter(([, l]) => l.some(([b]) => isReal(b)))) : null;
    if (own) for (const a of own.keys()) if (now() - (sharp.get(a) || 0) < 5 * SEC) s.delete(a);
    return Promise.all([...(own && own.size ? [pulseOwn(own)] : []), ...[...all].filter(([, m]) => m.size).map(([c, m]) => pulseOf(c, m))]);
  };

  // ---------------- what became of what was seen: the model learns from it later ----------------
  /** each look is kept with what the token became: a better rule can be looked for later (tools/bots-looks.js) */ function remember(
    r,
    m,
    rank,
    g
  ) {
    if (!judge.looks) return;
    const t = now();
    q.saw.run(
      r.c,
      r.a,
      t,
      clean(r.s, 20),
      r.usd,
      m,
      rank,
      g,
      JSON.stringify(judge.looks(r, t).map((x) => (Number.isNaN(x) ? null : L.round(x, 4))))
    );
  }
  async function fates() {
    const t = now();
    const l = q.due
      .all(t - DAY - 2 * HOUR)
      .filter((x) =>
        x.m15 === null ? t - x.at > 15 * MIN : x.h1 === null ? t - x.at > HOUR : x.h6 === null ? t - x.at > 6 * HOUR : t - x.at > DAY
      )
      .slice(0, 240);
    const by = new Map();
    for (const x of l) by.set(x.chain_id, [...(by.get(x.chain_id) || []), x]);
    for (const [c, rows] of by)
      for (let i = 0; i < rows.length; i += 30) {
        const part = rows.slice(i, i + 30);
        const hs = await feeds
          .heads(
            c,
            part.map((x) => x.token)
          )
          .catch(() => null);
        if (!hs || !hs.size) continue;
        for (const x of part) {
          const h = hs.get(x.token);
          const g = h && h.usd > 0 && !h.dry && x.px > 0 ? L.round((h.usd / x.px - 1) * 100, 5) : -100;
          const a = t - x.at;
          q.fate.run(
            x.m15 ?? g,
            x.h1 ?? (a > HOUR ? g : null),
            x.h6 ?? (a > 6 * HOUR ? g : null),
            x.h24 ?? (a > DAY ? g : null),
            Math.max(x.top ?? -100, g),
            x.chain_id,
            x.token,
            x.at
          );
        }
      }
  }

  // ---------------- the clock ----------------
  let turn = 0;
  let scanning = false;
  async function scan() {
    if (scanning) return;
    scanning = true;
    try {
      const l = order(eyes.mine());
      if (!l.length) return;
      const c = l[turn % l.length];
      turn += 1;
      const rows = (await eyes.see(c).catch(() => [])).filter(toy);
      const near = rows.filter((r) => now() - (r.near || 0) > 20 * SEC && (r.liq || 0) >= 5000).slice(0, 60);
      if (near.length) await eyes.look(c, near).catch(() => {});
      for (const r of rows) await weigh(r, 'small');
    } finally {
      scanning = false;
    }
  }
  let bigAt = 0;
  let bigging = false;
  async function grand() {
    if (bigging || now() - bigAt < 40 * SEC) return;
    bigging = true;
    try {
      bigAt = now();
      const l = (await eyes.large().catch(() => [])).filter((r) => (r.cap || 0) >= 3e6);
      const by = new Map();
      for (const r of l) by.set(r.c, [...(by.get(r.c) || []), r]);
      for (const [c, rows] of by) await eyes.look(c, rows.slice(0, 90)).catch(() => {});
      for (const r of l)
        if (r.near && now() - r.near < 5 * MIN) {
          const m = judge.dip(r);
          if (Number.isFinite(m)) judge.note(K(r.c, r.a), 'large', m);
        }
      for (const r of l) if (r.near && now() - r.near < 5 * MIN) await weigh(r, 'large');
    } finally {
      bigging = false;
    }
  }
  const last = { scan: 0, watch: 0, hour: 0, fates: 0, settle: 0 };
  const every = (k, ms, f) => {
    if (now() - last[k] < ms) return;
    last[k] = now();
    Promise.resolve()
      .then(f)
      .catch((e) => log(k, e.message));
  };
  function hour() {
    const h = Math.floor(now() / HOUR) * HOUR;
    for (const b of bots.values()) if (b.state !== 'gone' && !isReal(b)) q.worth.run(b.id, h, L.round(worthOf(b), 10));
    q.tidyWorth.run(now() - 45 * DAY);
    q.tidyMoves.run(now() - 120 * DAY);
    q.tidySeen.run(now() - 60 * DAY, now() - 2 * DAY);
    eyes.tidy();
  }
  const pace = () => (feeds.hasKey && feeds.hasKey() ? Math.max(700, 9000 / (feeds.plan ? feeds.plan() : 5)) : 7000);
  const tick = () => {
    every('scan', pace(), scan);
    every('watch', 1000, watch);
    every('hour', 10 * MIN, hour);
    every('fates', 60 * SEC, fates);
    if (real) every('settle', 4 * SEC, settle);
    grand().catch((e) => log('grand', e.message));
  };
  if (on && !noTimers) setInterval(tick, 300).unref();

  // ---------------- what the pages ask ----------------
  const short = (b) => {
    const s = q.sum.get(b.id);
    const w = worthOf(b);
    const c = counts(b);
    const m = q.moves.all(b.id, 1)[0];
    return {
      id: b.id,
      name: b.name,
      kind: b.kind,
      look: b.look,
      mode: b.mode,
      state: b.state,
      ...(isReal(b) && real && b.state === 'on' && halted(b) ? { halted: true } : {}),
      at: b.at,
      since: b.since,
      put: b.put,
      cash: isReal(b) ? (real ? real.cash(b.id) : 0) : b.cash,
      worth: w,
      pct: pctOf(b),
      gains: gainsOf(b),
      shown: b.shown,
      open: b.deals.size,
      deals: s.n,
      won: s.won || 0,
      spent: c.spent,
      lost: c.lost,
      last: m ? moveLine(m) : null,
    };
  };
  const moveLine = (m) => ({
    id: m.id,
    kind: m.kind,
    c: m.chain_id,
    a: m.token,
    s: m.symbol,
    usd: m.usd,
    pct: m.pct,
    why: m.why,
    at: m.at,
    net: m.chain_id ? keyOf(m.chain_id) : null,
  });
  const dealLine = (d) => ({
    id: d.id,
    c: d.c,
    a: d.a,
    s: d.s,
    net: keyOf(d.c),
    state: d.state,
    usd: d.usd,
    left: d.n ? d.left / d.n : 1,
    px: d.px,
    last: d.last,
    high: d.high,
    got: d.got,
    hit: d.hit,
    place: d.place,
    at: d.at,
    value: d.state === 'open' ? L.sell({ n: d.left, px: d.last || d.px, liq: d.liq || 1000, tax: d.tax }).usd : d.usd,
    leaving: d.order ? d.order.list[0].why : null,
    trouble: d.trouble || null,
    moving: !!(d.busy || d.flying),
  });
  const doneLine = (d) => ({
    id: d.id,
    c: d.chain_id,
    a: d.token,
    s: d.symbol,
    net: keyOf(d.chain_id),
    usd: d.usd,
    got: d.got,
    pct: (d.got / d.usd - 1) * 100,
    why: d.why,
    at: d.open_at,
    end: d.done_at,
    place: d.place,
  });
  const thin = (l, n = 240) =>
    l.length <= n
      ? l
      : l.filter(
          (_, i) => i % Math.ceil(l.length / n) === 0 || i === l.length - 1
        ); /** The line of a bot since its first day. With pretend money: what it is worth, hour after hour. With real money: what its trades won or lost, one after the other, because money that its owner puts in or takes back is neither a gain nor a loss */
  function lineOf(b) {
    if (!isReal(b)) return [...thin(q.curve.all(b.id)).map((x) => [x.at, x.usd]), [now(), L.round(worthOf(b), 8)]];
    let sum = 0;
    const l = q.results.all(b.id).map((x) => {
      sum += x.usd;
      return [x.at, L.round(sum, 8)];
    });
    return [[Math.min(b.since || b.at, l.length ? l[0][0] : now()), 0], ...thin(l), [now(), L.round(gainsOf(b), 8)]];
  }
  const full = (b) => ({
    ...short(b),
    opts: b.o,
    list: [...b.deals.values()].map(dealLine).sort((x, y) => y.at - x.at),
    past: q.recent.all(b.id, 60).map(doneLine),
    sum: q.sum.get(b.id),
    curve: lineOf(b),
    moves: q.moves.all(b.id, 30).map(moveLine),
    thoughts: b.thoughts.slice(0, 25).map(({ k, ...x }) => ({ ...x, net: keyOf(x.c) })),
    ...(isReal(b)
      ? {
          pockets: real ? real.of(b.id).map(real.line) : [],
          proofs: Object.fromEntries(
            [...[...b.deals.values()].map((d) => d.id), ...q.recent.all(b.id, 60).map((d) => d.id)].map((id) => [
              id,
              real ? real.deals(id).map((x) => ({ k: x.kind, h: x.hash, c: x.chain_id })) : [],
            ])
          ),
        }
      : {}),
  });
  /** those that were new to us in the last 24 hours, written in the database: a restart forgets none of them */ let fresh = {
    at: 0,
    n: 0,
  };
  const today = () => {
    if (now() - fresh.at > MIN || fresh.at > now())
      fresh = { at: now(), n: db.prepare('SELECT COUNT(*) n FROM tbot_known WHERE t > ?').get(now() - DAY).n };
    return fresh.n;
  };
  const sight = () => ({
    small: Math.max(judge.seen('small'), today()),
    large: judge.seen('large'),
    from: eyes.state.from,
    at: eyes.state.at,
    nets: eyes.mine().map(keyOf),
    learned: past ? past.about : null,
    ever: { n: before.n + extra, from: before.from || (db.prepare('SELECT MIN(at) t FROM tbots').get() || {}).t || now() },
  });
  const ofMine = (req) => [...bots.values()].filter((b) => b.user === rootOf(req.user) && b.state !== 'gone');
  const find = (req, res) => {
    const b = okId(req.params.id) ? bots.get(req.params.id) : null;
    if (!b || b.user !== rootOf(req.user) || b.state === 'gone') {
      fail(res, 404, 'Unknown bot.');
      return null;
    }
    return b;
  };
  const wrong = (res, field) => res.status(400).json({ error: 'One of the settings does not fit.', field });
  app.get('/api/bots', needUser, (req, res) => {
    if (!pass('read', req, res)) return undefined;
    return res.json({
      on,
      most: MANY,
      list: ofMine(req).map(short),
      house: L.KINDS.map((k) => bots.get(`house-${k}`))
        .filter(Boolean)
        .map(short),
      sight: sight(),
      now: now(),
    });
  });
  /** their islands in Fort City (public/js/world/agents.js): ours for everybody, then those of whoever asks, with the last things that each one did */
  app.get('/api/bots/island', (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const mine = req.user ? ofMine(req).filter((b) => b.state !== 'draft') : [];
    const line = (b, own) => {
      const s = short(b);
      return {
        id: own ? b.id : `house-${b.kind}${isReal(b) ? '-real' : ''}`,
        own,
        name: own || isReal(b) ? b.name : { careful: 'Cautious', balanced: 'Balanced', bold: 'Bold' }[b.kind],
        ours: !own && !isReal(b),
        sort: b.kind,
        kind: 'bot',
        look: own || isReal(b) ? b.look : [0, 2, 3][L.KINDS.indexOf(b.kind)],
        real: isReal(b),
        off: b.state !== 'on',
        pct: s.pct,
        open: s.open,
        ...(own ? { usd: s.worth } : {}),
        moves: q.moves
          .all(b.id, 20)
          .filter((m) => ['buy', 'sell'].includes(m.kind))
          .slice(0, 5)
          .map((m) => ({ id: m.id, kind: m.kind, bot: true, s: m.symbol, usd: m.usd, pct: m.pct, at: m.at })),
      };
    };
    return res.json({
      on,
      list: on
        ? [
            ...L.KINDS.map((k) => bots.get(`house-${k}`)),
            ...[...bots.values()].filter((b) => b.shown && isReal(b) && b.state === 'on' && !mine.includes(b)).slice(0, 1),
          ]
            .filter(Boolean)
            .map((b) => line(b, false))
            .concat(mine.map((b) => line(b, true)))
            .slice(0, 12)
        : [],
    });
  });
  /** the bots of the house: for everybody, all of it */
  app.get('/api/bots/record', (req, res) => {
    if (!pass('read', req, res)) return undefined;
    return res.json({
      on,
      sight: sight(),
      now: now(),
      list: L.KINDS.map((k) => bots.get(`house-${k}`))
        .filter(Boolean)
        .map((b) => {
          const f = full(b);
          return {
            kind: f.kind,
            since: f.since,
            put: f.put,
            worth: f.worth,
            pct: f.pct,
            open: f.open,
            sum: f.sum,
            curve: f.curve,
            past: f.past.slice(0, 12),
            opts: f.opts,
          };
        }),
      real: [...bots.values()]
        .filter((b) => b.shown && isReal(b) && b.state !== 'draft')
        .map((b) => {
          const f = full(b);
          return {
            name: f.name,
            kind: f.kind,
            look: f.look,
            state: f.state,
            since: f.since,
            put: f.put,
            worth: f.worth,
            gains: f.gains,
            pct: f.pct,
            sum: f.sum,
            curve: f.curve,
            list: f.list.map(({ id, c, s, a, net, usd, value, at, left, got }) => ({ id, c, s, a, net, usd, value, at, left, got })),
            past: f.past.slice(0, 30),
            proofs: f.proofs,
            pockets: f.pockets
              .filter((x) => x.state === 'open')
              .map(({ chainId, net, name, symbol, explorer, address, money, coin, usd }) => ({
                chainId,
                net,
                name,
                symbol,
                explorer,
                address,
                money,
                coin,
                usd,
              })),
          };
        }),
    });
  });
  app.get('/api/bots/one/:id', needUser, (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const b = find(req, res);
    return b ? res.json({ bot: full(b), sight: sight(), now: now() }) : undefined;
  });
  const tzOf = (x) => {
    const v = Math.round(Number(x));
    return Number.isFinite(v) && Math.abs(v) <= 840 ? v : 0;
  };
  app.post('/api/bots', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const x = req.body || {};
    if (!on) return fail(res, 503, 'The bots are resting. Try again later.');
    const c = L.check(String(x.kind), x.opts || {});
    if (c.why) return wrong(res, c.why);
    if (ofMine(req).length >= MANY) return fail(res, 409, 'You have twelve bots already. Remove one first.');
    const put = Number(x.put === undefined ? L.PAPER : x.put);
    if (!(put >= 20 && put <= 1e6)) return wrong(res, 'put');
    const name = clean(x.name, 24) || { careful: 'Cautious', balanced: 'Balanced', bold: 'Bold' }[x.kind];
    const id = newId();
    const look = Math.max(0, Math.min(7, Math.round(Number(x.look)) || 0));
    q.add.run(id, rootOf(req.user), req.user.id, name, look, x.kind, JSON.stringify(c.opts), put, put, tzOf(x.tz), now(), now());
    const b = load(db.prepare('SELECT * FROM tbots WHERE id = ?').get(id));
    say(b, 'born', null, { usd: put });
    return res.json({ bot: full(b) });
  });
  app.post('/api/bots/one/:id/opts', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    const x = req.body || {};
    const c = L.check(b.kind, x.opts || {});
    if (c.why) return wrong(res, c.why);
    if (isReal(b)) {
      const has = real ? real.of(b.id).map((p) => p.c) : [];
      c.opts.nets = c.opts.nets.filter((n) => has.includes(n));
      if (!c.opts.nets.length) return wrong(res, 'nets');
    }
    const tz = tzOf(x.tz ?? b.o.tz);
    q.opts.run(JSON.stringify(c.opts), tz, b.id);
    b.o = { ...c.opts, tz };
    say(b, 'opts', null);
    return res.json({ bot: full(b) });
  });
  app.post('/api/bots/one/:id/name', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    const x = req.body || {};
    const name = clean(x.name, 24);
    if (!name) return wrong(res, 'name');
    b.name = name;
    b.look = Math.max(0, Math.min(7, Math.round(Number(x.look ?? b.look)) || 0));
    q.name.run(b.name, b.look, b.id);
    return res.json({ bot: full(b) });
  });
  /** rest: it buys nothing more, and still sells what it has by its rules */
  app.post('/api/bots/one/:id/state', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    const s = (req.body || {}).on ? 'on' : 'rest';
    if (s !== b.state) {
      b.state = s;
      q.state.run(s, b.id);
      say(b, s === 'on' ? 'go' : 'stop', null);
    }
    return res.json({ bot: full(b) });
  });
  // ---------------- with real money ----------------
  const realOn = () => on && !!real && real.on().length > 0;
  const pocketOf = (req, res, b) => {
    const p = real && real.at(b.id, (req.body || {}).chainId);
    if (!p) {
      fail(res, 404, 'This bot has no pocket on this network.');
      return null;
    }
    return p;
  };
  const noWallet = 'Choose a wallet with an Ethereum-type address at the top of the page.';
  const noSol = 'Choose a wallet with a Solana address at the top of the page.';
  const ownersOf = (req) => ({ evm: req.user.address || null, sol: req.user.sol_address || null });
  const lacks = (o, ids) => (ids.includes(SOL) && !o.sol ? noSol : ids.some((id) => id !== SOL) && !o.evm ? noWallet : null);
  app.get('/api/bots/real', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const me = rootOf(req.user);
    const t = counter();
    return res.json({
      on: realOn(),
      nets: realOn() ? await real.nets() : [],
      usd: usdOf,
      ticket: t && t.has(me, 'bot') ? (t.gift(me, 'bot') ? 'free' : 'paid') : null,
      risk: realOn() && real.risk(me),
      owner: req.user.address || null,
      sol: req.user.sol_address || null,
      admin: isAdmin(req.account),
      brake,
    });
  });
  /** the same bot, with real money: another one beside it, with the same settings. The test goes on. Nothing is on a network yet: its owner signs the opening of each pocket */
  app.post('/api/bots/one/:id/real', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    const x = req.body || {};
    const me = rootOf(req.user);
    if (!realOn()) return fail(res, 503, 'Real money is not open on this site.');
    if (brake) return fail(res, 503, 'Real money is held back for the moment: no new pocket, and no purchase. Sales go on.');
    if (isReal(b)) return fail(res, 409, 'This bot has real money already.');
    if (x.risk !== true) return fail(res, 400, 'Read the risks and accept them first.');
    const ids = [...new Set([x.nets].flat().map(Number))].filter((id) => real.on().includes(id));
    if (!ids.length) return wrong(res, 'nets');
    const owners = ownersOf(req);
    if (lacks(owners, ids)) return fail(res, 400, lacks(owners, ids));
    if (ofMine(req).length >= MANY) return fail(res, 409, 'You have twelve bots already. Remove one first.');
    const { tz, ...o } = b.o;
    const c = L.check(b.kind, { ...o, nets: ids });
    if (c.why) return wrong(res, c.why);
    const id = newId();
    const t = counter();
    if (usdOf > 0 && t && !t.use(me, 'bot', id)) return fail(res, 402, 'This bot has to be paid first.');
    try {
      both(() => {
        q.add.run(id, me, req.user.id, b.name, b.look, b.kind, JSON.stringify(c.opts), 0, 0, tz || 0, now(), now());
        q.mode.run('real', 'draft', id);
      });
      real.sign(me);
      real.draft(id, owners, ids);
    } catch (e) {
      if (t) t.back(me, 'bot', id);
      throw e;
    }
    return res.json({ bot: full(load(db.prepare('SELECT * FROM tbots WHERE id = ?').get(id))) });
  });
  /** one more network for a bot that has real money */
  app.post('/api/bots/one/:id/net', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    const id = Number((req.body || {}).chainId);
    if (!isReal(b) || !realOn() || !real.on().includes(id)) return wrong(res, 'nets');
    const own = ownersOf(req);
    const first = real.of(b.id).find((p) => p.c !== SOL);
    if (first) own.evm = first.owner;
    /* all its pockets belong to the same wallet */ if (!real.at(b.id, id)) {
      if (lacks(own, [id])) return fail(res, 400, lacks(own, [id]));
      real.draft(b.id, own, [id]);
    }
    return res.json({ bot: full(b) });
  });
  /** the page sent the transaction that opens a pocket */
  app.post('/api/bots/one/:id/pocket', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    const p = pocketOf(req, res, b);
    if (!p) return undefined;
    const hash = (req.body || {}).hash;
    if (!real.okHash(p.c, hash)) return fail(res, 400, 'Not a transaction.');
    const was = p.state;
    const ok = await real.arrive(p, hash).catch(() => false);
    if (ok) {
      if (was === 'closed') say(b, 'opened', { id: null, c: p.c, a: null, s: null });
      if (!b.o.nets.includes(p.c)) {
        b.o.nets = L.NETS.filter((n) => b.o.nets.includes(n) || n === p.c);
        const { tz, ...o } = b.o;
        q.opts.run(JSON.stringify(o), tz || 0, b.id);
      }
      born(b);
    }
    return res.json({ ok, bot: full(b) });
  });
  /** the owner signed something with their own wallet: money put in or taken, a stop, new limits. The network is read again, and only what it says counts */
  const TOLD = new Set(['in', 'take', 'stop', 'go', 'limits', 'quit']);
  app.post('/api/bots/one/:id/told', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    const p = pocketOf(req, res, b);
    if (!p) return undefined;
    const x = req.body || {};
    if (!TOLD.has(x.what) || !real.okHash(p.c, x.hash)) return fail(res, 400, 'Not a transaction.');
    const r = await real.wait(p.c, x.hash, 30);
    if (!r) return res.json({ ok: false, bot: full(b) });
    const mine = [...b.deals.values()].filter((d) => d.c === p.c && d.state === 'open');
    const s = await real
      .refresh(
        p,
        mine.map((d) => d.a)
      )
      .catch(() => null);
    if (s && !real.away(p))
      mine.forEach((d, i) => {
        if (!d.busy && !d.flying) found(b, d, s.held[i]);
      });
    if (r.status === '0x1' && ['stop', 'go', 'limits', 'quit'].includes(x.what))
      say(b, { stop: 'shut', go: 'opened', limits: 'limits', quit: 'shut' }[x.what], { id: null, c: p.c, a: null, s: null });
    return res.json({ ok: r.status === '0x1', bot: full(b) });
  });
  /** another wallet for the program: its owner writes it in the contract with the next signature */ app.post(
    '/api/bots/one/:id/key',
    needUser,
    (req, res) => {
      if (!pass('write', req, res)) return undefined;
      const b = find(req, res);
      if (!b) return undefined;
      const p = pocketOf(req, res, b);
      if (!p) return undefined;
      return res.json({ program: real.nextKey(p), bot: full(b) });
    }
  );
  /** the owner of the site shows one of their own bots to everybody, with the addresses of its pockets: the whole world can check it */ app.post(
    '/api/bots/one/:id/show',
    needUser,
    (req, res) => {
      if (!pass('write', req, res)) return undefined;
      const b = find(req, res);
      if (!b) return undefined;
      if (!isAdmin(req.account) || !isReal(b)) return fail(res, 404, 'Not found.');
      b.shown = (req.body || {}).on === true;
      q.shown.run(b.shown ? 1 : 0, b.id);
      return res.json({ bot: full(b) });
    }
  );
  /** sold by hand: one of them, or all */
  app.post('/api/bots/one/:id/sell', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    const id = (req.body || {}).deal;
    const l = [...b.deals.values()].filter((d) => d.state === 'open' && (id === undefined || d.id === Number(id)));
    if (!l.length) return fail(res, 404, 'There is nothing to sell.');
    for (const d of l) {
      if (isReal(b)) {
        d.next = 0;
        void leave(b, d, [{ part: 1, why: 'hand' }]);
      } else d.order = { at: now(), list: [{ part: 1, why: 'hand' }] };
    }
    return res.json({ bot: full(b) });
  });
  /** the test begins again, with new pretend money */
  app.post('/api/bots/one/:id/again', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    if (b.mode !== 'test') return fail(res, 409, 'This bot does not play with pretend money.');
    const put = Number((req.body || {}).put ?? b.put);
    if (!(put >= 20 && put <= 1e6)) return wrong(res, 'put');
    both(() => {
      q.wipe.run(b.id);
      q.wipeMoves.run(b.id);
      q.wipeWorth.run(b.id);
      q.reset.run(put, put, now(), b.id);
    });
    Object.assign(b, { put, cash: put, since: now(), state: 'on', deals: new Map(), had: new Map(), buys: [], ends: [], thoughts: [] });
    say(b, 'born', null, { usd: put });
    return res.json({ bot: full(b) });
  });
  app.post('/api/bots/one/:id/gone', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = find(req, res);
    if (!b) return undefined;
    if (isReal(b) && real) {
      const l = real.of(b.id).filter((p) => p.state === 'open');
      for (const p of l) await real.refresh(p).catch(() => {});
      if (l.some((p) => real.usd(p.coin, p) > 0.5) || [...b.deals.values()].some((d) => d.state === 'wait' || valueOf(d) > 0.5))
        return fail(res, 409, 'There is still money in its pocket. Take it back first.');
      for (const p of real.of(b.id)) if (p.state !== 'draft') await real.sweep(p).catch((e) => log('sweep', e.message));
      /* what was left for the network fees goes back to its owner */ if (b.state === 'draft') giveBack(b);
      real.forget(b.id);
    }
    b.state = 'gone';
    q.state.run('gone', b.id);
    bots.delete(b.id);
    both(() => {
      q.wipe.run(b.id);
      q.wipeMoves.run(b.id);
      q.wipeWorth.run(b.id);
    });
    return res.json({ ok: true });
  });
  /** the same settings on the tokens of the past (past.js) */
  app.post('/api/bots/past', needUser, async (req, res) => {
    if (!pass('play', req, res)) return undefined;
    const x = req.body || {};
    const c = L.check(String(x.kind), x.opts || {});
    if (c.why) return wrong(res, c.why);
    if (!past || !past.about) return res.json({ none: true });
    return res.json(await past.play(String(x.kind), c.opts));
  });
  /** the three bots of the house, in a few numbers, for the public group (lib/herald.js) */ const brief = () => ({
    list: L.KINDS.map((k) => bots.get(`house-${k}`))
      .filter(Boolean)
      .map((b) => {
        const s = short(b);
        return { kind: s.kind, pct: s.pct };
      }),
    sight: sight(),
  });
  return {
    on,
    real,
    settle,
    realOn,
    sight,
    brief,
    realNets: () => (realOn() ? real.on() : []),
    about: past ? past.about : null,
    tick,
    scan,
    watch,
    grand,
    hour,
    fates,
    weigh,
    bots,
    eyes,
    judge,
    worthOf,
    step,
    full,
    sums: () => ({
      on,
      bots: [...bots.values()].filter((b) => b.user).length,
      people: new Set([...bots.values()].filter((b) => b.user).map((b) => b.user)).size,
      real: [...bots.values()]
        .filter((b) => isReal(b) && b.state !== 'draft')
        .map((b) => ({
          id: b.id,
          kind: b.kind,
          put: b.put,
          worth: worthOf(b),
          gains: gainsOf(b),
          nets: real
            .of(b.id)
            .filter((p) => p.state === 'open')
            .map((p) => p.c),
        })),
      nets: real ? real.on() : [],
      sight: sight(),
      house: L.KINDS.map((k) => bots.get(`house-${k}`))
        .filter(Boolean)
        .map((b) => ({ kind: b.kind, pct: (worthOf(b) / b.put - 1) * 100, ...q.sum.get(b.id) })),
    }),
  };
}
module.exports = { mountTradebots, MANY };
