'use strict';
// How much a wallet gained or lost, in percent, for the people who chose to share it (lib/people.js). Looked at about once an hour.
// Between two looks, the gain is: what was already there and changed price, plus, for each exchange, what came in minus what went out at today's price.
//   - Money that is sent in or out is never a gain or a loss: a deposit does not make anybody a good trader.
//   - Percents are chained look after look, each against what the wallet held then: someone who adds money later is not favoured, nor punished.
//   - A small token can be given any price by whoever made it. So a token nobody lists counts for what its pool could really pay for it, and one whose
//     pool holds less than DEEP dollars can bring a loss, never a gain. A token without any price counts as money put aside: nothing gained, nothing lost.
// Only a list of tokens and quantities, read on public networks, is kept for the next look, and it is deleted when the person stops sharing.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DEEP = 10_000;
const KEEP = 9 * DAY;
const SETTLE = 3 * 60_000; // time left to the networks before an exchange is read
const low = (a) => String(a || '').toLowerCase();

/** One look on one network. h0: token -> [quantity, dollars for one, deep] at the last look. q1: token -> quantity now. px: token -> { usd, sure, liq }.
 *  swaps: [{ d: token -> quantity in (+) or out (-), fee in dollars }]. Returns { gain, added (money that came in), h1, value } */
function step({ h0 = {}, q1 = {}, px = new Map(), swaps = [] }) {
  const all = new Set([...Object.keys(h0), ...Object.keys(q1), ...swaps.flatMap((s) => Object.keys(s.d))]);
  const sum = new Map();
  for (const s of swaps) for (const [t, n] of Object.entries(s.d)) sum.set(t, (sum.get(t) || 0) + n);
  const now = new Map(); // token -> { p: dollars for one, kind }
  for (const t of all) {
    const x = px.get(t);
    if (!x || !(x.usd > 0)) {
      now.set(t, { p: 0, kind: 'none' });
      continue;
    }
    if (x.sure) {
      now.set(t, { p: x.usd, kind: 'good' });
      continue;
    }
    const half = Math.max(0, x.liq || 0) / 2;
    const q = q1[t] || 0;
    const p = half > 0 ? (x.usd * half) / (q * x.usd + half) : 0; // what the pool would really pay for all of it
    now.set(t, { p, deep: x.liq >= DEEP, kind: x.liq >= DEEP || (h0[t] && h0[t][2]) ? 'good' : 'thin' });
  }
  const paid = new Map(); // what small tokens cost (-) or brought back (+), in tokens that have a price
  for (const s of swaps) {
    const odd = Object.keys(s.d).filter((t) => now.get(t).kind !== 'good');
    if (!odd.length) continue;
    const v = Object.entries(s.d).reduce((n, [t, d]) => n + (now.get(t).kind === 'good' ? d * now.get(t).p : 0), 0);
    for (const t of odd) paid.set(t, (paid.get(t) || 0) + v / odd.length);
  }
  let gain = 0;
  let added = 0;
  let value = 0;
  const h1 = {};
  for (const t of all) {
    const [q0, was] = h0[t] || [0, null];
    const q = q1[t] || 0;
    const d = sum.get(t) || 0;
    const { p, kind, deep } = now.get(t);
    const p0 = was === null || was === undefined ? p : was;
    const rest = q - q0 - d;
    let keep = p;
    if (kind === 'none') {
      const f = paid.get(t) || 0;
      gain -= f;
      if (f > 0) added += f;
      keep = null;
    } else if (kind === 'good') {
      gain += q0 * (p - p0) + d * p;
      if (rest > 0) added += rest * p;
    } else {
      const own = q * p - q0 * p0 - (rest > 0 ? rest * p : rest * p0);
      const f = paid.get(t) || 0;
      const extra = Math.max(0, own + f);
      gain += own - extra;
      if (rest > 0) added += rest * p;
      keep = q > 0 ? Math.max(0, q * p - extra) / q : 0; // a rise that did not count is not a loss later
    }
    if (q > 0) {
      h1[t] = [q, keep, deep ? 1 : 0];
      value += q * (keep || 0);
    }
  }
  gain -= swaps.reduce((n, s) => n + (s.fee || 0), 0);
  return { gain, added, h1, value };
}
const worth = (h) => Object.values(h || {}).reduce((n, [q, p]) => n + q * (p || 0), 0);

/** The clock. nets(wallet) -> [network]; full(network, wallet) and light(network, wallet, [{ address, decimals }]) -> { token: [quantity, decimals] }, or an error; prices(network, tokens) -> Map */
function makePerf({ db, nets, full, light, prices, now = () => Date.now(), every = HOUR, bigUsd = 50 }) {
  db.exec(`CREATE TABLE IF NOT EXISTS perf_state ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, since INTEGER NOT NULL, at INTEGER NOT NULL, next INTEGER NOT NULL, idx REAL NOT NULL, state TEXT NOT NULL );
    CREATE TABLE IF NOT EXISTS perf_points ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, idx REAL NOT NULL, big INTEGER NOT NULL, PRIMARY KEY (user_id, at) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS perf_done ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, chain_id, hash) ) WITHOUT ROWID;`);
  const q = {
    get: db.prepare('SELECT * FROM perf_state WHERE user_id = ?'),
    add: db.prepare("INSERT OR REPLACE INTO perf_state (user_id, since, at, next, idx, state) VALUES (?, ?, 0, ?, 1, '{}')"),
    save: db.prepare('UPDATE perf_state SET at = ?, next = ?, idx = ?, state = ? WHERE user_id = ?'),
    later: db.prepare('UPDATE perf_state SET next = ? WHERE user_id = ?'),
    due: db.prepare('SELECT user_id FROM perf_state WHERE next <= ? ORDER BY next LIMIT ?'),
    many: db.prepare('SELECT COUNT(*) n FROM perf_state'),
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    point: db.prepare('INSERT OR REPLACE INTO perf_points (user_id, at, idx, big) VALUES (?, ?, ?, ?)'),
    points: db.prepare('SELECT at, idx, big FROM perf_points WHERE user_id = ? AND at >= ? ORDER BY at'),
    before: db.prepare('SELECT at, idx, big FROM perf_points WHERE user_id = ? AND at <= ? ORDER BY at DESC LIMIT 1'),
    old: db.prepare('DELETE FROM perf_points WHERE at < ?'),
    moves: db.prepare('SELECT * FROM moves WHERE user_id = ? AND at >= ? AND ok = 1'),
    fee: db.prepare('SELECT usd FROM move_fees WHERE user_id = ? AND chain_id = ? AND hash = ?'),
    done: db.prepare('INSERT OR IGNORE INTO perf_done (user_id, chain_id, hash, at) VALUES (?, ?, ?, ?)'),
    was: db.prepare('SELECT 1 FROM perf_done WHERE user_id = ? AND chain_id = ? AND hash = ?'),
    oldDone: db.prepare('DELETE FROM perf_done WHERE at < ?'),
    clear: ['perf_state', 'perf_points', 'perf_done'].map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ?`)),
  };
  /** the exchanges of a wallet since a moment: transactions where something left and something else came, whatever the site they were made on */
  function swapsOf(userId, from) {
    const by = new Map();
    for (const m of q.moves.all(userId, from)) {
      const k = `${m.chain_id}|${low(m.hash)}`;
      const s = by.get(k) || by.set(k, { chain: m.chain_id, hash: m.hash, at: m.at, d: {}, own: false, info: {} }).get(k);
      s.d[m.token] = (s.d[m.token] || 0) + ((m.dir === 'in' ? 1 : -1) * Number(m.raw)) / 10 ** m.decimals;
      s.at = Math.max(s.at, m.at);
      s.own = s.own || (m.dir === 'out' && !!m.known);
      s.info[m.token] = { symbol: m.symbol, decimals: m.decimals };
    }
    return [...by.values()]
      .filter((s) => {
        const v = Object.values(s.d);
        return s.own && v.some((n) => n > 0) && v.some((n) => n < 0);
      })
      .sort((a, b) => a.at - b.at);
  }
  function start(userId) {
    stop(userId);
    q.add.run(userId, now(), now());
    return look(userId).catch(() => false);
  }
  function stop(userId) {
    for (const c of q.clear) c.run(userId);
  }

  const jobs = new Map();
  function look(userId) {
    if (!jobs.has(userId))
      jobs.set(
        userId,
        one(userId).finally(() => jobs.delete(userId))
      );
    return jobs.get(userId);
  }
  async function one(userId) {
    const s = q.get.get(userId);
    const u = s && q.user.get(userId);
    if (!u) return false;
    const t = now();
    const state = JSON.parse(s.state);
    const swaps = swapsOf(userId, Math.max(s.since, t - 3 * DAY)).filter((x) => !q.was.get(userId, x.chain, x.hash));
    if (swaps.some((x) => t - x.at < SETTLE)) {
      q.later.run(t + SETTLE, userId);
      return false;
    } // both sides of a fresh exchange may not be written yet
    const recent = q.moves.all(userId, Math.max(s.since, t - 3 * DAY));
    let gain = 0;
    let added = 0;
    let good = 0;
    const done = [];
    const base = Object.values(state).reduce((n, h) => n + worth(h), 0);
    await Promise.all(
      nets(u).map(async (c) => {
        try {
          const h0 = state[c.id];
          const mine = swaps.filter((x) => x.chain === c.id);
          let got;
          if (!h0)
            got = await full(c, u); // the first look at this network: everything it holds
          else {
            const known = new Map(Object.entries(h0).map(([k, x]) => [k, x[3]]));
            for (const m of recent) if (m.chain_id === c.id && (m.known || known.has(m.token))) known.set(m.token, m.decimals);
            for (const x of mine) for (const [k, i] of Object.entries(x.info)) known.set(k, i.decimals);
            known.delete('native');
            got = await light(
              c,
              u,
              [...known].map(([address, decimals]) => ({ address, decimals }))
            );
          }
          const q1 = Object.fromEntries(Object.entries(got).map(([k, x]) => [k, x[0]]));
          const tokens = [...new Set([...Object.keys(h0 || {}), ...Object.keys(q1), ...mine.flatMap((x) => Object.keys(x.d))])];
          const px = tokens.length ? await prices(c, tokens) : new Map();
          const r = h0
            ? step({ h0, q1, px, swaps: mine.map((x) => ({ d: x.d, fee: (q.fee.get(userId, c.id, x.hash) || {}).usd || 0 })) })
            : step({ q1, px });
          for (const [k, x] of Object.entries(r.h1)) x[3] = got[k][1];
          state[c.id] = r.h1;
          good += 1;
          added += r.added;
          done.push(...mine);
          if (h0) gain += r.gain;
        } catch {
          /* this network did not answer: it stays as it was, and catches up at the next look */
        }
      })
    );
    if (!q.get.get(userId) || q.get.get(userId).since !== s.since) return false; // stopped, or started again, meanwhile
    if (!good) {
      q.later.run(t + 10 * 60_000, userId);
      return false;
    }
    const all = base + added;
    const rate = s.at && all >= 1 ? Math.min(20, Math.max(-1, gain / all)) : 0;
    const idx = Math.max(1e-6, s.idx * (1 + (Number.isFinite(rate) ? rate : 0)));
    const value = Object.values(state).reduce((n, h) => n + worth(h), 0);
    db.exec('BEGIN');
    try {
      q.save.run(t, t + Math.max(every, q.many.get().n * 8000), idx, JSON.stringify(state), userId);
      q.point.run(userId, t, idx, value >= bigUsd ? 1 : 0);
      for (const x of done) q.done.run(userId, x.chain, x.hash, x.at);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return true;
  }
  /** percent over the last days. null before the second look. days: how long it really covers; fresh: false when the networks have not answered for long; big: enough money in it, all along */
  function percent(userId, days) {
    const s = q.get.get(userId);
    if (!s) return null;
    const from = now() - days * DAY;
    const first = q.before.get(userId, from) || q.points.all(userId, 0)[0];
    const list = first ? q.points.all(userId, first.at) : [];
    if (list.length < 2) return { pct: null, since: s.since, days: 0, full: false, fresh: true, big: false };
    const last = list[list.length - 1];
    return {
      pct: (last.idx / first.idx - 1) * 100,
      since: s.since,
      days: (last.at - first.at) / DAY,
      full: first.at <= from + 2 * HOUR && s.since <= from + 2 * HOUR,
      fresh: now() - last.at < 12 * HOUR,
      big: list.filter((p) => p.big).length >= list.length * 0.95 && !!first.big && !!last.big,
    };
  }
  /** a curve of the last days: percent since the start of it, about every six hours */
  function curve(userId, days = 7) {
    const from = now() - days * DAY;
    const first = q.before.get(userId, from) || q.points.all(userId, 0)[0];
    if (!first) return [];
    const list = q.points.all(userId, first.at);
    const out = [];
    let next = 0;
    list.forEach((p, i) => {
      if (p.at >= next || i === list.length - 1) {
        out.push({ at: Math.max(p.at, from), pct: Math.round((p.idx / first.idx - 1) * 1000) / 10 });
        next = p.at + 6 * HOUR - 20 * 60_000;
      }
    });
    return out;
  }
  let busy = false;
  let swept = 0;
  async function tick(most = 6) {
    if (busy) return;
    busy = true;
    try {
      if (now() - swept > 6 * HOUR) {
        swept = now();
        q.old.run(now() - KEEP);
        q.oldDone.run(now() - 4 * DAY);
      }
      for (const r of q.due.all(now(), most))
        await look(r.user_id).catch(() => {
          q.later.run(now() + 10 * 60_000, r.user_id);
        });
    } finally {
      busy = false;
    }
  }
  return { start, stop, look, tick, percent, curve, swapsOf, state: (id) => q.get.get(id) };
}
module.exports = { makePerf, step, worth, DEEP };
