'use strict';
// What people do with their wallet, counted once: the points of their badge, and the operation that opens the reward of the day (lib/hunt.js).
//   - Nothing new is read: the operations are those of the history (lib/moves.js), seen on the networks themselves. No page can declare one.
//   - An operation is one transaction: a swap, a bridge, money sent or money received. What arrives at the end of a bridge is the same operation, not a second one.
//   - Does not count: money moved between the wallets of one person, or between two accounts that share an internet connection; a coin that only changes its wrapping; what one takes out of a
//     contract oneself; a token that has no price; what comes from a chest or from a reward; and the deposits and withdrawals of the perpetual contracts, because nobody is rewarded here for
//     trading with leverage.
//   - Points: ten for an operation of a dollar or more, three a day at most, and ten more on the days when all three are there. They never go down, they are not money, and cannot be sold.
const { net } = require('./security');
const { rootOf } = require('./wallets');
const { CORE } = require('./moves');
const H = require('../public/js/huntlib');
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const LEAST = 1;
const dayOf = (ms) => Math.floor(ms / DAY);
const low = (a) => (/^0x/i.test(a || '') ? String(a).toLowerCase() : String(a || ''));
/** the bridge of Hyperliquid, on Arbitrum */
const HYPER = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';

function makeSeason({ db, skip = () => [], onLevel = async () => {}, onOp = async () => {}, now = () => Date.now(), step = 1500 }) {
  db.exec(`CREATE TABLE IF NOT EXISTS season_ops ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, kind TEXT NOT NULL, usd REAL NOT NULL, day INTEGER NOT NULL, at INTEGER NOT NULL, to_chain INTEGER, arrived INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, chain_id, hash) ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS season_ops_day ON season_ops(user_id, day); CREATE TABLE IF NOT EXISTS season_people ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, points INTEGER NOT NULL, level INTEGER NOT NULL, at INTEGER NOT NULL ); CREATE TABLE IF NOT EXISTS season_state ( name TEXT PRIMARY KEY, value INTEGER NOT NULL );`);
  const q = {
    state: db.prepare("SELECT value FROM season_state WHERE name = 'last'"),
    setState: db.prepare(
      "INSERT INTO season_state (name, value) VALUES ('last', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value"
    ),
    fresh: db.prepare('SELECT id, user_id, chain_id, hash FROM moves WHERE id > ? ORDER BY id LIMIT ?'),
    waits: db.prepare('SELECT MIN(id) id FROM moves WHERE ok = 0 AND at > ?'), // a Bitcoin payment that waits for its first confirmation is looked at again until it has it
    rows: db.prepare(
      'SELECT m.*, u.created_at born FROM moves m JOIN users u ON u.id = m.user_id WHERE m.chain_id = ? AND m.hash = ? AND (u.id = ?3 OR u.parent_id = ?3)'
    ),
    family: db.prepare('SELECT address, sol_address, btc_address FROM users WHERE id = ?1 OR parent_id = ?1'),
    user: db.prepare('SELECT id, parent_id FROM users WHERE id = ?'),
    owner: db.prepare('SELECT id, parent_id FROM users WHERE address = ?1 COLLATE NOCASE OR sol_address = ?1 OR btc_address = ?1 LIMIT 1'),
    ips: db.prepare(
      "SELECT ip FROM security_log WHERE user_id = ?1 AND at > ?2 AND ip IS NOT NULL AND ip != '' UNION SELECT ip FROM sessions WHERE user_id = ?1 AND ip IS NOT NULL AND ip != ''"
    ),
    cross: db.prepare('SELECT to_chain FROM crossings WHERE hash = ? COLLATE NOCASE'),
    put: db.prepare(
      'INSERT INTO season_ops (user_id, chain_id, hash, kind, usd, day, at, to_chain) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, chain_id, hash) DO UPDATE SET kind = excluded.kind, usd = excluded.usd, to_chain = COALESCE(excluded.to_chain, season_ops.to_chain)'
    ),
    drop: db.prepare('DELETE FROM season_ops WHERE user_id = ? AND chain_id = ? AND hash = ?'),
    get: db.prepare('SELECT * FROM season_ops WHERE user_id = ? AND chain_id = ? AND hash = ?'),
    bridge: db.prepare(
      "SELECT * FROM season_ops WHERE user_id = ? AND kind = 'bridge' AND to_chain = ? AND arrived = 0 AND at > ? AND at <= ? ORDER BY at LIMIT 1"
    ),
    here: db.prepare('UPDATE season_ops SET arrived = 1 WHERE user_id = ? AND chain_id = ? AND hash = ?'),
    days: db.prepare('SELECT day, COUNT(*) n FROM season_ops WHERE user_id = ? AND usd >= ? GROUP BY day'),
    today: db.prepare('SELECT * FROM season_ops WHERE user_id = ? AND day = ? ORDER BY at'),
    person: db.prepare('SELECT * FROM season_people WHERE user_id = ?'),
    save: db.prepare(
      'INSERT INTO season_people (user_id, points, level, at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET points = excluded.points, level = excluded.level, at = excluded.at'
    ),
    signed: db.prepare(
      'SELECT 1 FROM transactions WHERE user_id IN (SELECT id FROM users WHERE id = ?1 OR parent_id = ?1) AND chain_id = ?2 AND hash = ?3 COLLATE NOCASE UNION SELECT 1 FROM move_fees WHERE user_id IN (SELECT id FROM users WHERE id = ?1 OR parent_id = ?1) AND chain_id = ?2 AND hash = ?3'
    ),
    counts: db.prepare('SELECT level, COUNT(*) n FROM season_people GROUP BY level'),
    week: db.prepare('SELECT COUNT(*) n, COUNT(DISTINCT user_id) people FROM season_ops WHERE at > ?'),
  };
  const wraps = new Map(Object.entries(CORE).map(([id, l]) => [Number(id), new Set(l.filter((t) => t.like).map((t) => low(t.address)))])); // WETH and the others: their own contract is where a coin changes its wrapping
  const placesOf = (root) =>
    new Set(
      q.ips
        .all(root, now() - 30 * DAY)
        .map((r) => net(r.ip))
        .filter(Boolean)
    );
  /** do two accounts share an internet connection? */
  const near = (a, b) => {
    const x = placesOf(a);
    return [...placesOf(b)].some((ip) => x.has(ip));
  };

  /** one transaction, with all that it moved for this person: { kind, usd, at, to }, or null when it does not count */
  function read(root, chain, hash) {
    const own = new Set(
      q.family
        .all(root)
        .flatMap((w) => [w.address, w.sol_address, w.btc_address])
        .filter(Boolean)
        .map(low)
    );
    const out = new Set([...skip(), HYPER].filter(Boolean).map(low));
    const all = q.rows.all(chain, hash, root);
    if (!all.length || all.some((m) => !m.ok)) return null;
    if (all.some((m) => out.has(low(m.who)))) return null;
    const rows = all.filter((m) => m.known && !(m.who && own.has(low(m.who))) && m.at >= m.born - HOUR);
    if (!rows.length) return null; // before this wallet was here, its life was somewhere else
    const wrap = wraps.get(chain);
    const ins = rows.filter((m) => m.dir === 'in');
    const outs = rows.filter((m) => m.dir === 'out');
    const sum = (l) => l.reduce((n, m) => n + (m.usd || 0), 0);
    const usd = Math.max(sum(ins), sum(outs));
    const at = Math.min(...rows.map((m) => m.at));
    if (
      wrap &&
      rows.every((m) => (m.token === 'native' && (!m.who || wrap.has(low(m.who)))) || wrap.has(low(m.token))) &&
      rows.some((m) => wrap.has(low(m.who)) || (ins.length && outs.length))
    )
      return null;
    if (ins.length && outs.length) return { kind: 'swap', usd, at };
    for (const m of rows) {
      const o = m.who && q.owner.get(m.who);
      if (o && near(root, rootOf(o))) return null;
    }
    if (outs.length) {
      const c = q.cross.get(hash);
      const old = q.get.get(root, chain, hash);
      return c
        ? { kind: 'bridge', usd, at, to: c.to_chain }
        : old && old.kind === 'bridge'
          ? { kind: 'bridge', usd, at }
          : { kind: 'send', usd, at };
    }
    if (q.signed.get(root, chain, hash)) return null; // nobody sent this: they took it out of somewhere
    const b = q.bridge.get(root, chain, at - 12 * HOUR, at + 10 * 60_000);
    if (b && usd <= b.usd * 1.2 + 1) {
      q.here.run(root, b.chain_id, b.hash);
      return null;
    }
    return { kind: 'receive', usd, at };
  }
  async function note(root, chain, hash) {
    const old = q.get.get(root, chain, hash);
    const v = read(root, chain, hash);
    if (!v || !(v.usd >= LEAST)) {
      if (old) {
        q.drop.run(root, chain, hash);
        await weigh(root);
      }
      return;
    }
    q.put.run(root, chain, hash, v.kind, v.usd, dayOf(v.at), v.at, v.to || null);
    await weigh(root);
    await Promise.resolve(onOp(root, { chain, hash, ...v, usd: v.usd, was: old ? old.usd : 0 })).catch(() => {});
  }
  /** the points again, from what is written down: they cannot drift */
  let quiet = false; /* the first reading goes through months of history: nobody is told of each step */
  async function weigh(root) {
    const points = q.days.all(root, LEAST).reduce((n, d) => n + H.pointsOf(d.n), 0);
    const old = q.person.get(root);
    const had = old ? old.level : 0;
    const level = Math.max(H.levelOf(points), had);
    /* a badge is never taken back */ q.save.run(root, Math.max(points, 0), level, now());
    if (level > had && !quiet) await Promise.resolve(onLevel(root, level)).catch(() => {});
  }
  let job = null;
  /** what the history learned since the last time. One look at a time; the next ones wait for it */
  function look() {
    if (job) return job;
    job = (async () => {
      const s = q.state.get();
      quiet = !s;
      let last = s ? s.value : 0;
      const w = q.waits.get(now() - 14 * DAY);
      const floor = w && w.id ? w.id - 1 : Infinity;
      let from = Math.min(last, floor);
      for (let i = 0; i < 40; i += 1) {
        const l = q.fresh.all(from, step);
        if (!l.length) break;
        from = l[l.length - 1].id;
        const seen = new Set();
        for (const m of l) {
          const u = q.user.get(m.user_id);
          if (!u) continue;
          const root = rootOf(u);
          const k = `${root}|${m.chain_id}|${m.hash}`;
          if (seen.has(k)) continue;
          seen.add(k);
          await note(root, m.chain_id, m.hash);
          if (seen.size % 40 === 0)
            await new Promise((r) => {
              setImmediate(r);
            }); /* the site answers in between */
        }
        last = Math.max(last, from);
        q.setState.run(Math.min(last, floor));
        if (l.length < step) break;
        await new Promise((r) => {
          setImmediate(r);
        });
      }
    })().finally(() => {
      job = null;
      quiet = false;
    });
    return job;
  }
  const levelNow = (root) => {
    const p = q.person.get(root);
    return p ? p.level : 0;
  };
  /** for the page of one person */
  function view(root) {
    const p = q.person.get(root) || { points: 0, level: 0 };
    const ops = q.today.all(root, dayOf(now())).filter((o) => o.usd >= LEAST);
    const next = H.LEVELS[p.level + 1] || null;
    return {
      points: p.points,
      level: p.level,
      next: next ? { level: p.level + 1, at: next.at } : null,
      today: {
        n: ops.length,
        points: H.pointsOf(ops.length),
        ops: ops.slice(0, 12).map((o) => ({ kind: o.kind, chainId: o.chain_id, usd: Math.round(o.usd * 100) / 100, at: o.at })),
      },
    };
  }
  /** the operations of today worth so much or more, the first one first */
  const worth = (root, usd, t = now()) => q.today.all(root, dayOf(t)).filter((o) => o.usd >= usd);
  return {
    look,
    view,
    worth,
    level: levelNow,
    near,
    placesOf,
    dayOf,
    sums: () => ({ levels: q.counts.all(), week: q.week.get(now() - 7 * DAY) }),
  };
}
module.exports = { makeSeason, dayOf, HYPER, LEAST };
