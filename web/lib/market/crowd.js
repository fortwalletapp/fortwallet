'use strict';
// The purchases and the sales of the people who chose to show them to everybody (lib/people.js, the choice "open"): their name, their photo, the token, the moment, and how much only if they
// ticked that too. They are taken from what the networks wrote (lib/moves.js, lib/perf.js), never from what a browser says: nobody can boast about an exchange that did not happen.
// Someone who closes this choice disappears from the charts at once, with all that was written here.
const { isMoney } = require('../people');
const { clean, norm, NETS } = require('./feeds');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const KEEP = 90 * DAY;
const RIPE = 4000;
const PER_DAY = 200;

function makeCrowd({ db, perf, feeds, now = () => Date.now(), noTimers = false }) {
  db.exec(`CREATE TABLE IF NOT EXISTS market_trades ( id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, wallet_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, token TEXT NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL, qty REAL NOT NULL, price REAL, at INTEGER NOT NULL, UNIQUE (wallet_id, chain_id, hash, token) );
    CREATE INDEX IF NOT EXISTS market_trades_token ON market_trades(chain_id, token, at); CREATE INDEX IF NOT EXISTS market_trades_user ON market_trades(user_id, at); CREATE INDEX IF NOT EXISTS market_trades_at ON market_trades(at);`);
  const COLS =
    't.id, t.chain_id c, t.token a, t.symbol s, t.side, t.qty, t.price px, t.at, p.nickname name, CASE WHEN f.hidden = 0 THEN f.key END photo, s.amounts, t.user_id uid';
  const FROM =
    'FROM market_trades t JOIN people_shares s ON s.user_id = t.user_id AND s.open = 1 JOIN chat_profiles p ON p.user_id = t.user_id LEFT JOIN people_photos f ON f.user_id = t.user_id';
  const q = {
    open: db.prepare('SELECT user_id, wallet_id, open_at FROM people_shares WHERE open = 1'),
    have: db.prepare('SELECT 1 FROM market_trades WHERE wallet_id = ? AND chain_id = ? AND hash = ? LIMIT 1'),
    add: db.prepare(
      'INSERT OR IGNORE INTO market_trades (user_id, wallet_id, chain_id, hash, token, symbol, side, qty, price, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    today: db.prepare('SELECT COUNT(*) n FROM market_trades WHERE user_id = ? AND at > ?'),
    drop: db.prepare('DELETE FROM market_trades WHERE user_id = ?'),
    old: db.prepare('DELETE FROM market_trades WHERE at < ?'),
    bare: db.prepare('SELECT id, chain_id, token, at FROM market_trades WHERE price IS NULL AND at > ? ORDER BY at DESC LIMIT 12'),
    price: db.prepare('UPDATE market_trades SET price = ? WHERE id = ?'),
    token: db.prepare(`SELECT ${COLS} ${FROM} WHERE t.chain_id = ? AND t.token = ? AND t.at > ? ORDER BY t.at DESC LIMIT 400`),
    feed: db.prepare(`SELECT ${COLS} ${FROM} WHERE t.id < ? ORDER BY t.id DESC LIMIT ?`),
    mine: db.prepare(
      `SELECT ${COLS} ${FROM} JOIN people_follows w ON w.followed = t.user_id AND w.follower = ? WHERE t.id < ? ORDER BY t.id DESC LIMIT ?`
    ),
    user: db.prepare(`SELECT ${COLS} ${FROM} WHERE t.user_id = ? ORDER BY t.at DESC LIMIT ?`),
    newest: db.prepare('SELECT MAX(id) n FROM market_trades'),
    top: db.prepare('SELECT MAX(rowid) n FROM moves'),
    loved: db.prepare(
      `SELECT t.chain_id c, t.token a, COUNT(DISTINCT t.user_id) people, COUNT(*) n, SUM(CASE WHEN t.side = 'buy' THEN 1 ELSE 0 END) buys, MAX(t.at) at ${FROM} WHERE t.at > ? GROUP BY t.chain_id, t.token ORDER BY people DESC, n DESC LIMIT 40`
    ),
    follows: db.prepare('SELECT followed FROM people_follows WHERE follower = ?'),
  };
  /** a line for the page. The dollars only when their owner shows them */
  const view = (r) => ({
    id: r.id,
    c: r.c,
    a: r.a,
    s: r.s,
    buy: r.side === 'buy',
    at: r.at,
    px: r.px,
    name: r.name,
    photo: r.photo || null,
    ...(r.amounts && r.px ? { usd: Math.round(r.qty * r.px * 100) / 100 } : {}),
  });
  /** what a wallet exchanged since a moment -> one line for each token bought or sold, coins and dollars aside */
  let green = false;
  /* something was too fresh to be read */ function read(s, from) {
    let n = 0;
    for (const x of perf.swapsOf(s.wallet_id, from)) {
      if (now() - x.at < RIPE) {
        green = true;
        continue;
      }
      if (!NETS[x.chain] || q.have.get(s.wallet_id, x.chain, x.hash)) continue;
      if (q.today.get(s.user_id, now() - DAY).n >= PER_DAY) break; // a robot is not a person
      for (const [token, d] of Object.entries(x.d)) {
        const i = x.info[token] || {};
        if (token === 'native' || Math.abs(d) < 1e-15 || isMoney(x.chain, token, i.symbol || '')) continue;
        n += q.add.run(
          s.user_id,
          s.wallet_id,
          x.chain,
          x.hash,
          norm(x.chain, token),
          clean(i.symbol, 20).replace(/\s*\(unverified\)$/i, '') || '?',
          d > 0 ? 'buy' : 'sell',
          Math.abs(d),
          null,
          x.at
        ).changes;
      }
    }
    return n;
  }
  let busy = false;
  let swept = 0;
  let seen = -1;
  let last = 0; // seen: the last movement that was looked at. Nothing new: nobody is read again, except twice a minute
  async function tick() {
    if (busy) return 0;
    busy = true;
    let n = 0;
    try {
      if (now() - swept > HOUR) {
        swept = now();
        q.old.run(now() - KEEP);
      }
      const top = q.top.get().n || 0;
      if (top !== seen || green || now() - last > 30_000 || now() < last) {
        green = false;
        seen = top;
        last = now();
        for (const s of q.open.all()) n += read(s, Math.max(s.open_at, now() - 6 * HOUR));
      }
      for (const r of q.bare.all(now() - DAY)) {
        const px = await feeds.priceAt(r.chain_id, r.token, r.at).catch(() => null);
        if (px > 0) q.price.run(px, r.id);
      }
    } finally {
      busy = false;
    }
    return n;
  }
  if (!noTimers)
    setInterval(() => {
      tick().catch((e) => console.error('market', e.message));
    }, 2500).unref();
  return {
    tick,
    gone: (id) => q.drop.run(id),
    token: (c, a, from = now() - 30 * DAY) => q.token.all(c, norm(c, a), from).map(view),
    feed: (before = Number.MAX_SAFE_INTEGER, n = 40) => q.feed.all(before, n).map(view),
    following: (id, before = Number.MAX_SAFE_INTEGER, n = 40) => q.mine.all(id, before, n).map(view),
    user: (id, n = 40) => q.user.all(id, n).map(view),
    newest: () => q.newest.get().n || 0,
    loved: (from) => q.loved.all(from),
  };
}
module.exports = { makeCrowd };
