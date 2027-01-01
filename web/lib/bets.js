'use strict';
// Fort Bet (public/js/betlib.js, lib/betfacts.js): people bet points on what a blockchain will say. This is the server's side.
//   - Points are not money. They are given, never sold, never bought back, never sent to somebody else, and nothing here turns them into anything. It must stay so: a stake that costs money and
//     a gain that is worth some is a game of chance, that the law reserves to licensed operators (in France, the ANJ).
//   - Our site opens questions all the time. A member can open one: $4 in the coin of the network, or half of it in the platform's token, which is destroyed. It pays for the question, not for a stake.
//   - Those who are right share the points of the others, in proportion of their stakes. A tenth of what they win is destroyed. Fort Wallet puts 250 points on each side, so that there is always somebody opposite.
//   - Nobody bets in the second half: the end is too near, and the last one would know the answer.
//   - The answer is read on the network, with its proof. When it cannot be read, everybody gets the points back.
const crypto = require('node:crypto');
const { Interface, getAddress } = require('ethers');
const L = require('../public/js/betlib');
const { makeFacts, ASSETS, SLEEPERS, DOLLARS, SURE, tokenKey, DEAD } = require('./betfacts');
const { rootOf } = require('./wallets');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MOVED = new Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
const low = (a) => String(a || '').toLowerCase();
const PAGE = 60;
const GIVE_UP = 6 * HOUR;
const PAIRS = [
  ['ETH', 'SOL'],
  ['BTC', 'XAU'],
  ['DOGE', 'PEPE'],
  ['BNB', 'ETH'],
  ['BTC', 'ETH'],
  ['LINK', 'UNI'],
  ['AVAX', 'SOL'],
  ['XRP', 'ADA'],
  ['SHIB', 'DOGE'],
];
const STOCKS = ['TSLA', 'NVDA', 'AAPL', 'SPY'];

function mountBets(
  app,
  {
    db,
    needUser,
    needAdmin,
    fail,
    limiter,
    call,
    ask,
    btc,
    token = null,
    tokenInfo = async () => null,
    ours = () => null,
    places = () => ({}),
    fortPrice = async () => null,
    coinUsd = async () => null,
    payTo,
    usd = 4,
    counter = () => null /* lib/counter.js */,
    used = () => {} /* lib/doors.js: one free try of this section is used */,
    nameOf = () => null,
    photoOf = () => null,
    idOf = () => null,
    tell = async () => {},
    log = () => {},
    facts = null,
    net: NET = 4663 /* where a question is paid: Robinhood Chain */,
    env = process.env,
    now = () => Date.now(),
    noTimers = false,
  }
) {
  if (env.BETS !== '1') return { on: () => false, tick: async () => {}, find: () => null };
  db.exec(`CREATE TABLE IF NOT EXISTS bets ( id TEXT PRIMARY KEY, slot TEXT UNIQUE, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, spec TEXT NOT NULL, k TEXT NOT NULL, grp TEXT NOT NULL, hours REAL NOT NULL, at INTEGER NOT NULL, close_at INTEGER NOT NULL, end_at INTEGER NOT NULL, state TEXT NOT NULL, base TEXT, result TEXT, won INTEGER, burned INTEGER NOT NULL DEFAULT 0, pay TEXT, raw TEXT, hash TEXT UNIQUE, done_at INTEGER );
    CREATE INDEX IF NOT EXISTS bets_state ON bets(state, end_at); CREATE INDEX IF NOT EXISTS bets_done ON bets(done_at) WHERE done_at IS NOT NULL;
    CREATE TABLE IF NOT EXISTS bet_stakes ( bet TEXT NOT NULL REFERENCES bets(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, side INTEGER NOT NULL, points INTEGER NOT NULL, at INTEGER NOT NULL, gain INTEGER, done_at INTEGER, PRIMARY KEY (bet, user_id) ) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS bet_stakes_user ON bet_stakes(user_id, at); CREATE INDEX IF NOT EXISTS bet_stakes_done ON bet_stakes(done_at);
    CREATE TABLE IF NOT EXISTS bet_players ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, points INTEGER NOT NULL, day TEXT NOT NULL DEFAULT '', streak INTEGER NOT NULL DEFAULT 0, show INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL );`); // state: 'draft', 'sent', 'open', 'shut' (no more stakes), 'done', 'void', 'unpaid', 'failed'
  const COLS = 'id, slot, user_id, spec, k, grp, hours, at, close_at, end_at, state, base, result, won, burned, pay, raw, hash, done_at';
  const q = {
    house: db.prepare(
      "INSERT OR IGNORE INTO bets (id, slot, spec, k, grp, hours, at, close_at, end_at, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')"
    ),
    slot: db.prepare('SELECT 1 FROM bets WHERE slot = ?'),
    draft: db.prepare(
      "INSERT INTO bets (id, user_id, spec, k, grp, hours, at, close_at, end_at, state, pay, raw) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 'draft', ?, ?)"
    ),
    get: db.prepare(`SELECT ${COLS} FROM bets WHERE id = ?`),
    sent: db.prepare("UPDATE bets SET state = 'sent', hash = ? WHERE id = ? AND state IN ('draft', 'failed')"),
    end: db.prepare('UPDATE bets SET state = ? WHERE id = ?'),
    begin: db.prepare("UPDATE bets SET state = 'open', at = ?, close_at = ?, end_at = ? WHERE id = ? AND state = 'sent'"),
    running: db.prepare(`SELECT ${COLS} FROM bets WHERE state IN ('open', 'shut') ORDER BY close_at`),
    waiting: db.prepare(`SELECT ${COLS} FROM bets WHERE state = 'sent' ORDER BY at LIMIT 40`),
    shut: db.prepare("UPDATE bets SET state = 'shut' WHERE state = 'open' AND close_at <= ?"),
    base: db.prepare('UPDATE bets SET base = ? WHERE id = ?'),
    done: db.prepare('UPDATE bets SET state = ?, won = ?, result = ?, burned = ?, done_at = ? WHERE id = ?'),
    last: db.prepare(`SELECT ${COLS} FROM bets WHERE done_at IS NOT NULL ORDER BY done_at DESC LIMIT 30`),
    old: db.prepare(
      "DELETE FROM bets WHERE (state IN ('draft', 'failed') AND at < ?1) OR (user_id IS NULL AND done_at < ?1 AND NOT EXISTS (SELECT 1 FROM bet_stakes s WHERE s.bet = bets.id))"
    ),
    usedHash: db.prepare('SELECT 1 FROM bets WHERE hash = ?'),
    paidBy: db.prepare("SELECT 1 FROM bets WHERE hash = ? AND user_id = ? AND state NOT IN ('draft', 'failed', 'unpaid')"),
    free: db.prepare(
      "UPDATE bets SET hash = NULL, state = 'failed' WHERE hash = ? AND user_id = ? AND id <> ? AND state IN ('sent', 'failed')"
    ),
    mineOpen: db.prepare("SELECT COUNT(*) n FROM bets WHERE user_id = ? AND state IN ('sent', 'open', 'shut')"),
    pools: db.prepare('SELECT side, SUM(points) p, COUNT(*) n FROM bet_stakes WHERE bet = ? GROUP BY side'),
    stakes: db.prepare('SELECT * FROM bet_stakes WHERE bet = ?'),
    stake: db.prepare('SELECT * FROM bet_stakes WHERE bet = ? AND user_id = ?'),
    put: db.prepare(
      'INSERT INTO bet_stakes (bet, user_id, side, points, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (bet, user_id) DO UPDATE SET points = points + excluded.points, at = excluded.at'
    ),
    gain: db.prepare('UPDATE bet_stakes SET gain = ?, done_at = ? WHERE bet = ? AND user_id = ?'),
    faces: db.prepare(
      'SELECT s.user_id u, s.side FROM bet_stakes s JOIN bet_players p ON p.user_id = s.user_id AND p.show = 1 AND p.blocked = 0 WHERE s.bet = ? ORDER BY s.points DESC LIMIT 6'
    ),
    mine: db.prepare(
      `SELECT s.side mside, s.points mpoints, s.gain, ${COLS.split(', ')
        .map((c) => `b.${c}`)
        .join(
          ', '
        )} FROM bet_stakes s JOIN bets b ON b.id = s.bet WHERE s.user_id = ? ORDER BY COALESCE(b.done_at, 9e15) DESC, b.end_at LIMIT 60`
    ),
    player: db.prepare('SELECT * FROM bet_players WHERE user_id = ?'),
    join: db.prepare('INSERT OR IGNORE INTO bet_players (user_id, points, at) VALUES (?, ?, ?)'),
    take: db.prepare('UPDATE bet_players SET points = points - ?1 WHERE user_id = ?2 AND points >= ?1 AND blocked = 0'),
    give: db.prepare('UPDATE bet_players SET points = points + ? WHERE user_id = ?'),
    daily: db.prepare('UPDATE bet_players SET points = points + ?, day = ?, streak = ? WHERE user_id = ? AND day <> ? AND blocked = 0'),
    show: db.prepare('UPDATE bet_players SET show = ? WHERE user_id = ?'),
    block: db.prepare('UPDATE bet_players SET blocked = ? WHERE user_id = ?'),
    ranks: db.prepare(
      'SELECT s.user_id u, SUM(s.gain) g, COUNT(*) n, SUM(CASE WHEN s.gain > 0 THEN 1 ELSE 0 END) w FROM bet_stakes s JOIN bet_players p ON p.user_id = s.user_id AND p.show = 1 AND p.blocked = 0 WHERE s.done_at > ? AND s.gain IS NOT NULL GROUP BY s.user_id HAVING g > 0 ORDER BY g DESC, n LIMIT 40'
    ),
    own: db.prepare(
      'SELECT SUM(gain) g, COUNT(*) n, SUM(CASE WHEN gain > 0 THEN 1 ELSE 0 END) w FROM bet_stakes WHERE user_id = ? AND done_at > ? AND gain IS NOT NULL'
    ),
    addresses: db.prepare("SELECT LOWER(address) a FROM users WHERE (id = ?1 OR parent_id = ?1) AND address != ''"),
    byLogin: db.prepare('SELECT id, parent_id FROM users WHERE email = ? COLLATE NOCASE'),
    count: db.prepare(
      "SELECT (SELECT COUNT(*) FROM bet_players) players, (SELECT COUNT(*) FROM bet_players WHERE blocked = 1) blocked, (SELECT COUNT(*) FROM bet_stakes) stakes, (SELECT COALESCE(SUM(burned), 0) FROM bets) burned, (SELECT COUNT(*) FROM bets WHERE state = 'void') void, (SELECT COUNT(*) FROM bets WHERE user_id IS NOT NULL AND state IN ('open', 'shut', 'done', 'void')) paid"
    ),
    blockedOnes: db.prepare('SELECT u.id, u.email FROM bet_players p JOIN users u ON u.id = p.user_id WHERE p.blocked = 1 LIMIT 100'),
  };
  const F = facts || makeFacts({ call, ask, btc, token, ours, places, now });
  const newId = () => {
    const A = '23456789abcdefghjkmnpqrstuvwxyz';
    return Array.from(crypto.randomBytes(10), (b) => A[b % A.length]).join('');
  };
  const specOf = (b) => JSON.parse(b.spec);
  const kept = new Map();
  const till = getAddress(payTo);
  const price = Number(env.BETS_PRICE_USD) >= 0 && env.BETS_PRICE_USD ? Number(env.BETS_PRICE_USD) : usd;

  /** a question asked by a member, checked piece by piece -> { spec } or { error } */
  async function checked(x) {
    const a = String(x.a || '').toUpperCase();
    const num = Number(x.x);
    const near = (v, live) => Number.isFinite(v) && v > 0 && live > 0 && v > live / 20 && v < live * 20;
    const tk = tokenKey(x.a);
    let n = null;
    if (tk) {
      if (Number(tk[1]) !== NET || !token) return { error: 'Only the tokens of Robinhood Chain can be used here.' };
      const i = await tokenInfo(NET, tk[2]);
      if (!i) return { error: 'We found no market for this token on Robinhood Chain.' };
      if (!(i.liq >= 1000)) return { error: 'The market of this token is too small: anybody could move its price.' };
      n = i.symbol;
    }
    const asset = tk ? x.a : Object.hasOwn(ASSETS, a) ? a : null;
    const named = n ? { n } : {};
    if (x.k === 'up') return asset ? { spec: { k: 'up', a: asset, ...named } } : { error: 'Choose a coin.' };
    if (x.k === 'above') {
      if (!asset) return { error: 'Choose a coin.' };
      const l = await F.live({ k: 'up', a: asset });
      if (!l) return { error: 'The price cannot be read right now. Try again in a moment.' };
      const v = Number(num.toPrecision(6));
      return near(v, l) ? { spec: { k: 'above', a: asset, x: v, ...named } } : { error: 'This price is too far from the one of now.' };
    }
    if (x.k === 'duel') {
      const b = String(x.b || '').toUpperCase();
      return Object.hasOwn(ASSETS, a) && Object.hasOwn(ASSETS, b) && a !== b
        ? { spec: { k: 'duel', a, b } }
        : { error: 'Choose two different coins.' };
    }
    if (x.k === 'moves') return Object.hasOwn(SLEEPERS, x.w) ? { spec: { k: 'moves', w: x.w } } : { error: 'Choose an address.' };
    if (x.k === 'gas') {
      const v = Number(num.toPrecision(3));
      return v > 0.001 && v < 1000 ? { spec: { k: 'gas', x: v } } : { error: 'Enter a number of gwei.' };
    }
    if (x.k === 'more') return Object.hasOwn(DOLLARS, x.w) ? { spec: { k: 'more', w: x.w } } : { error: 'Choose a dollar.' };
    if (x.k === 'block') {
      const t = (await F.tip()).height;
      return Number.isInteger(x.h) && x.h > t + 2 && x.h < t + 6000
        ? { spec: { k: 'block', h: x.h } }
        : { error: 'Choose a block that is still to come.' };
    }
    return { error: 'Choose a question.' };
  }

  // ---- the questions that our site opens by itself ----
  const open = (slot, spec, hours, from = now(), end = from + hours * HOUR) =>
    q.house.run(newId(), slot, JSON.stringify(spec), spec.k, L.group(spec, ASSETS), hours, from, from + (end - from) / 2, end).changes;
  async function ensure() {
    const t = now();
    const hour = Math.floor(t / HOUR) * HOUR;
    const day = Math.floor(t / DAY) * DAY;
    const d = day / DAY;
    const week = Math.floor((d + 3) / 7);
    const monday = (week * 7 - 3) * DAY;
    const fresh = (slot) => !q.slot.get(slot);
    let n = 0;
    let px = null;
    const P = async () => {
      px = px || (await F.nows());
      return px;
    };
    const at = async (a) => ((await P())[a] || {}).usd || null;
    if (t - hour < 20 * MIN)
      for (const a of ['BTC', 'ETH', 'SOL']) if (fresh(`h|${a}|${hour}`)) n += open(`h|${a}|${hour}`, { k: 'up', a }, 1, hour);
    const half = Math.floor(t / (12 * HOUR)) * 12 * HOUR;
    const h2 = half / (12 * HOUR);
    const part = async (f) => {
      try {
        await f();
      } catch {
        /* a source that is silent keeps its own questions waiting, not the others */
      }
    };
    await part(async () => {
      for (const [i, a] of [['BTC', 'ETH', 'SOL', 'BNB'][h2 % 4], ['DOGE', 'PEPE', 'SHIB'][h2 % 3], ['BTC', 'ETH'][(h2 + 1) % 2]].entries())
        if (t - half < 9 * HOUR && fresh(`a|${i}|${half}`)) {
          const v = await at(a);
          if (v) n += open(`a|${i}|${half}`, { k: 'above', a, x: L.nice(v, i === 2 ? 1 : 0) }, 24, half);
        }
    });
    await part(async () => {
      if (t - half < 9 * HOUR && fresh(`d|${half}`)) {
        const [a, b] = PAIRS[h2 % PAIRS.length];
        n += open(`d|${half}`, { k: 'duel', a, b }, 24, half);
      }
    });
    await part(async () => {
      if (t - day < 20 * HOUR) {
        const wd = new Date(day).getUTCDay();
        if (wd > 0 && wd < 5 && fresh(`s|${day}`)) {
          const a = STOCKS[d % 4];
          const v = await at(a);
          if (v) n += open(`s|${day}`, { k: 'above', a, x: L.nice(v) }, 48, day);
        }
        if (wd > 0 && wd < 5 && fresh(`w|${day}`)) {
          const a = ['XAU', 'EUR', 'GBP', 'JPY'][d % 4];
          if (await at(a)) n += open(`w|${day}`, { k: 'up', a }, 48, day);
        }
      }
    });
    await part(async () => {
      if (t - half < 9 * HOUR) {
        if (fresh(`g|${half}`)) {
          const v = await F.live({ k: 'gas' });
          if (v) n += open(`g|${half}`, { k: 'gas', x: Number((v < 0.1 ? 0.1 : v * 1.2).toPrecision(2)) }, 24, half);
        }
        if (h2 % 2 === 0 && fresh(`b|${half}`)) {
          const tip = (await F.tip()).height;
          const left = (half + DAY - t) / (10 * MIN);
          n += open(`b|${half}`, { k: 'block', h: tip + Math.max(3, Math.round(left)) }, 24, half);
        }
      }
    });
    await part(async () => {
      if (t - monday < 6.5 * DAY) {
        const w = Object.keys(SLEEPERS);
        for (const x of ['satoshi', w[1 + (week % (w.length - 1))]])
          if (fresh(`m|${x}|${week}`)) n += open(`m|${x}|${week}`, { k: 'moves', w: x }, 168, t, monday + 7 * DAY);
        for (const x of ['USDT', 'USDC'])
          if (week % 2 === (x === 'USDT' ? 0 : 1) && fresh(`c|${x}|${week}`))
            n += open(`c|${x}|${week}`, { k: 'more', w: x }, 168, t, monday + 7 * DAY);
        for (const x of ['burned', 'launches', 'locks'])
          if (F.known(x) && fresh(`f|${x}|${week}`)) {
            const v = await F.live({ k: 'least', w: x });
            if (v !== null)
              n += open(
                `f|${x}|${week}`,
                {
                  k: 'least',
                  w: x,
                  x: x === 'burned' ? Math.max(10_000, L.nice(Math.max(1, v) * 1.5)) : Math.max(3, Math.ceil(v * 1.4) + 2),
                },
                168,
                t,
                monday + 7 * DAY
              );
          }
      }
    });
    await part(async () => {
      const tip = ((await F.tip().catch(() => null)) || {}).height;
      if (tip) {
        const h = Math.floor(tip / 2016 + 1) * 2016;
        if (h - tip > 40 && fresh(`r|${h}`)) n += open(`r|${h}`, { k: 'hard', h }, Math.round((h - tip) / 6), t, t + (h - tip) * 10 * MIN);
      }
    });
    return n;
  }

  // ---- the end of a bet ----
  /** what the network says. -> { side, facts } | { tie } | { wait } | { lost } */
  async function verdict(b) {
    const s = specOf(b);
    const t = now();
    if (s.k !== 'block' && s.k !== 'hard' && t < b.end_at + SURE) return { wait: true };
    const at = (a, m) => F.price(a, m);
    if (s.k === 'above') {
      const e = await at(s.a, b.end_at);
      return e ? { side: e.usd > s.x ? 0 : 1, facts: { end: e } } : { lost: true };
    }
    if (s.k === 'up') {
      const [c, e] = [await at(s.a, b.close_at), await at(s.a, b.end_at)];
      if (!c || !e) return { lost: true };
      const f = { base: c, end: e };
      return c.usd === e.usd ? { tie: true, facts: f } : { side: e.usd > c.usd ? 0 : 1, facts: f };
    }
    if (s.k === 'duel') {
      const r = [];
      for (const a of [s.a, s.b]) {
        const [c, e] = [await at(a, b.close_at), await at(a, b.end_at)];
        if (!c || !e) return { lost: true };
        r.push({ base: c, end: e, pct: (e.usd / c.usd - 1) * 100 });
      }
      return Math.abs(r[0].pct - r[1].pct) < 1e-9
        ? { tie: true, facts: { two: r } }
        : { side: r[0].pct > r[1].pct ? 0 : 1, facts: { two: r } };
    }
    if (s.k === 'gas') {
      const g = await F.gas(b.end_at);
      return { side: g.v > s.x ? 0 : 1, facts: { end: { v: g.v, block: g.block, net: 1 } } };
    }
    if (s.k === 'moves') {
      if (t < b.end_at + 30 * MIN) return { wait: true };
      const m = await F.left(s.w, b.close_at, b.end_at);
      return m ? { side: m.none ? 1 : 0, facts: m.none ? { none: true, at: SLEEPERS[s.w].at } : { tx: m.tx, when: m.at } } : { lost: true };
    }
    if (s.k === 'block') {
      const x = await F.block(s.h);
      if (!x) return t > b.end_at + HOUR ? { side: 1, facts: { none: true } } : { wait: true };
      return { side: x.at <= b.end_at ? 0 : 1, facts: { when: x.at, hash: x.hash } };
    }
    if (s.k === 'hard') {
      const x = await F.block(s.h);
      if (!x) return { wait: true, late: true };
      const y = await F.block(s.h - 1);
      if (!y) return { wait: true };
      const f = { base: { v: y.difficulty }, end: { v: x.difficulty }, hash: x.hash };
      return x.difficulty === y.difficulty ? { tie: true, facts: f } : { side: x.difficulty > y.difficulty ? 0 : 1, facts: f };
    }
    if (s.k === 'more') {
      const c = b.base ? JSON.parse(b.base) : null;
      const e = await F.counter(s.w, b.end_at);
      return c && e ? { side: e.v > c.v ? 0 : 1, facts: { base: c, end: { ...e, net: 1 } } } : { lost: true };
    }
    if (s.k === 'least') {
      const e = await F.counter(s.w, b.end_at);
      return e ? { side: e.v >= s.x ? 0 : 1, facts: { end: { ...e, net: NET } } } : { lost: true };
    }
    return { lost: true };
  }
  const pools = (id) => {
    const p = [L.SEED, L.SEED];
    let n = 0;
    for (const r of q.pools.all(id)) {
      p[r.side] += r.p;
      n += r.n;
    }
    return { p, n };
  };
  /** the points are shared at once, or given back. won: 0, 1, or null when it is cancelled */
  function settle(b, won, result) {
    const t = now();
    const told = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      const cur = q.get.get(b.id);
      if (!cur || cur.done_at) {
        db.exec('COMMIT');
        return false;
      }
      const { p } = pools(b.id);
      let burned = 0;
      for (const s of q.stakes.all(b.id)) {
        if (won === null) {
          q.give.run(s.points, s.user_id);
          q.gain.run(0, t, b.id, s.user_id);
          told.push([s, 0]);
        } else if (s.side === won) {
          const total = L.back(s.points, won, p);
          const gross = Math.floor(s.points * (p[1 - won] / p[won]));
          burned += gross - (total - s.points);
          q.give.run(total, s.user_id);
          q.gain.run(total - s.points, t, b.id, s.user_id);
          told.push([s, total - s.points]);
        } else {
          q.gain.run(-s.points, t, b.id, s.user_id);
          told.push([s, -s.points]);
        }
      }
      q.done.run(won === null ? 'void' : 'done', won, JSON.stringify(result || {}), burned, t, b.id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    kept.clear();
    if (b.hours >= 6)
      for (const [s, g] of told)
        tell(
          s.user_id,
          won === null ? 'bet_back' : g > 0 ? 'bet_won' : 'bet_lost',
          { n: L.whole(won === null ? s.points : Math.abs(g)) },
          `/app/bet/${b.id}`
        ).catch(() => {});
    return true;
  }

  // ---- a question paid by a member ----
  const quote = async () => {
    const [c, f] = await Promise.all([coinUsd().catch(() => null), fortPrice().catch(() => null)]);
    const up = (n, d) => {
      const x = 10n ** BigInt(Math.max(0, d - 6));
      return ((BigInt(Math.ceil(n * 1e6)) * 10n ** BigInt(d)) / 1_000_000n / x) * x;
    };
    const t = ours();
    return {
      usd: price,
      to: till,
      chainId: NET,
      coin: c > 0 ? { raw: String(up(price / c, 18)), symbol: 'ETH' } : null,
      token:
        f && f.usd > 0 && t && t.chainId === NET
          ? {
              raw: String(up(price / 2 / f.usd, t.decimals)),
              symbol: t.symbol,
              address: t.address,
              decimals: t.decimals,
              usd: price / 2,
              to: DEAD,
            }
          : null,
    };
  };
  /** did this transaction pay? Only what the network wrote counts: from a wallet of this account, the whole sum, after the draft */
  async function paid(b) {
    const end = (s) => {
      q.end.run(s, b.id);
      return s;
    };
    const r = await call(NET, 'eth_getTransactionReceipt', [b.hash]).catch(() => undefined);
    if (r === undefined) return 'sent';
    if (!r) return now() - b.at > HOUR ? end('failed') : 'sent';
    if (r.status === '0x0') return end('failed');
    const mine = new Set(q.addresses.all(b.user_id).map((x) => x.a));
    let good = false;
    if (b.pay === 'token') {
      const t = ours();
      good =
        !!t &&
        (r.logs || []).some((l) => {
          if (low(l.address) !== low(t.address)) return false;
          try {
            const e = MOVED.parseLog(l);
            return !!e && mine.has(low(e.args.from)) && low(e.args.to) === low(DEAD) && e.args.value >= BigInt(b.raw);
          } catch {
            return false;
          }
        });
    } else {
      const x = await call(NET, 'eth_getTransactionByHash', [b.hash]).catch(() => null);
      if (!x) return 'sent';
      good = low(x.to) === low(till) && mine.has(low(x.from)) && BigInt(x.value) >= BigInt(b.raw);
    }
    const k = await call(NET, 'eth_getBlockByNumber', [r.blockNumber, false]).catch(() => null);
    if (!k) return 'sent';
    if (!good || Number(k.timestamp) * 1000 < b.at - 2 * MIN) return end('unpaid');
    const t = now();
    q.begin.run(t, t + (b.hours * HOUR) / 2, t + b.hours * HOUR, b.id);
    kept.clear();
    used(b.user_id, 'bet', `q:${b.id}`);
    tell(b.user_id, 'bet_on', {}, `/app/bet/${b.id}`).catch(() => {});
    return 'open';
  }

  let busy = false;
  let swept = 0;
  let made = 0;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const t = now();
      if (q.shut.run(t).changes) kept.clear();
      if (t - swept > HOUR || t < swept) {
        swept = t;
        q.old.run(t - DAY);
      }
      if (t - made > 50_000 || t < made) {
        made = t;
        if (
          await ensure().catch((e) => {
            console.error('bets', e.message);
            return 0;
          })
        )
          kept.clear();
      }
      for (const b of q.waiting.all()) await paid(b).catch(() => {});
      for (const b of q.running.all()) {
        const s = specOf(b);
        if (b.close_at + SURE < t && !b.base && ['up', 'duel', 'more'].includes(s.k)) {
          try {
            const v =
              s.k === 'more'
                ? await F.counter(s.w, b.close_at)
                : s.k === 'up'
                  ? await F.price(s.a, b.close_at)
                  : [await F.price(s.a, b.close_at), await F.price(s.b, b.close_at)];
            if (v && (!Array.isArray(v) || v.every(Boolean))) {
              b.base = JSON.stringify(v);
              q.base.run(b.base, b.id);
              kept.clear();
            }
          } catch {
            /* the next time */
          }
        }
        if (t < b.end_at && s.k !== 'block') continue;
        if (s.k === 'block' && t < b.end_at && t < b.close_at) continue;
        let v;
        try {
          v = await verdict(b);
        } catch {
          v = null;
        }
        if (v && v.wait && !(v.late && t > b.end_at + 5 * DAY)) continue;
        if (v && (v.side === 0 || v.side === 1)) settle(b, v.side, v.facts);
        else if (v && v.tie) settle(b, null, { ...v.facts, tie: true });
        else if (t > b.end_at + GIVE_UP) settle(b, null, { lost: true });
      }
    } finally {
      busy = false;
    }
  }
  if (!noTimers)
    setInterval(() => {
      tick().catch((e) => console.error('bets', e.message));
    }, 15_000).unref();

  // ---- what the pages are given ----
  const person = (id) => {
    const n = nameOf(id);
    return n ? { name: n, photo: photoOf(id) } : null;
  };
  const shown = (id) => {
    const p = q.player.get(id);
    return p && p.show && !p.blocked ? person(id) : null;
  };
  async function view(b, uid = null) {
    const s = specOf(b);
    const { p, n } = pools(b.id);
    const m = uid ? q.stake.get(b.id, uid) : null;
    return {
      id: b.id,
      s,
      group: b.grp,
      hours: b.hours,
      at: b.at,
      close: b.close_at,
      end: b.end_at,
      state: b.state,
      pools: p,
      n,
      by: b.user_id ? shown(b.user_id) || {} : null,
      faces: q.faces
        .all(b.id)
        .map((x) => ({ ...person(x.u), side: x.side }))
        .filter((x) => x.name),
      ...(b.state === 'open' || b.state === 'shut' ? { now: await F.live(s) } : {}),
      base: b.base ? JSON.parse(b.base) : null,
      result: b.result ? JSON.parse(b.result) : null,
      won: b.won,
      done: b.done_at,
      ...(m ? { mine: { side: m.side, points: m.points, gain: m.gain } } : {}),
    };
  }
  const ranking = (from) =>
    q.ranks
      .all(from)
      .map((r) => ({ ...person(r.u), gain: r.g, n: r.n, won: r.w, u: r.u }))
      .filter((x) => x.name)
      .slice(0, 20);
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const memo = async (k, ms, f) => {
    const h = kept.get(k);
    if (h && now() - h.at < ms) return h.v;
    const v = await f();
    if (kept.size > 500) kept.clear();
    kept.set(k, { at: now(), v });
    return v;
  };
  const shared = () =>
    memo('all', 6000, async () => {
      const l = q.running.all();
      const open2 = await Promise.all(l.map((b) => view(b)));
      return { open: open2, last: await Promise.all(q.last.all().map((b) => view(b))), week: ranking(now() - 7 * DAY), ever: ranking(0) };
    });
  const me = (uid) => {
    q.join.run(uid, L.START, now());
    const p = q.player.get(uid);
    const w = q.own.get(uid, now() - 7 * DAY);
    return {
      points: p.points,
      daily: p.day !== day(),
      streak: p.streak,
      next: L.DAILY + 20 * Math.min(5, p.day === new Date(now() - DAY).toISOString().slice(0, 10) ? p.streak : 0),
      show: !!p.show,
      blocked: !!p.blocked,
      name: nameOf(uid),
      week: w.g || 0,
      played: q.own.get(uid, 0).n,
      won: q.own.get(uid, 0).w || 0,
    };
  };
  const root = (req) => (req.user ? rootOf(req.user) : null);
  const lim = { read: limiter(90, MIN), write: limiter(40, MIN), pay: limiter(20, HOUR) };
  const who = (req) => (req.user ? `u${req.user.id}` : req.ip);
  const pass = (k, req, res) => {
    const w = who(req);
    if (!lim[k].check(w)) {
      fail(res, 429, 'Too many requests. Wait a little, then try again.');
      return false;
    }
    lim[k].hit(w);
    res.set('Cache-Control', 'no-store');
    return true;
  };

  app.get('/api/bets', async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const uid = root(req);
    const all = await shared();
    if (!uid)
      return res.json({ ...all, week: all.week.map(({ u, ...x }) => x), ever: all.ever.map(({ u, ...x }) => x), me: null, mine: [] });
    const mine = q.mine.all(uid);
    const by = new Map(mine.map((m) => [m.id, { side: m.mside, points: m.mpoints, gain: m.gain }]));
    const tag = (b) => (by.has(b.id) ? { ...b, mine: by.get(b.id) } : b);
    const r = (l) => l.map(({ u, ...x }) => ({ ...x, mine: u === uid }));
    return res.json({
      open: all.open.map(tag),
      last: all.last.map(tag),
      week: r(all.week),
      ever: r(all.ever),
      me: me(uid),
      mine: await Promise.all(
        mine
          .filter((m) => m.state !== 'open' && m.state !== 'shut')
          .slice(0, 20)
          .map((m) => view(m, uid))
      ),
    });
  });
  app.get('/api/bets/one/:id', async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const b = q.get.get(String(req.params.id));
    if (!b || !['open', 'shut', 'done', 'void'].includes(b.state)) return fail(res, 404, 'This bet does not exist.');
    const uid = root(req);
    return res.json({ bet: await view(b, uid), me: uid ? me(uid) : null });
  });
  app.post('/api/bets/stake', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const uid = root(req);
    const x = req.body || {};
    const points = Number(x.points);
    const side = Number(x.side);
    if (!Number.isInteger(points) || points < L.LEAST || (side !== 0 && side !== 1)) return fail(res, 400, `At least ${L.LEAST} points.`);
    q.join.run(uid, L.START, now());
    let error = null;
    db.exec('BEGIN IMMEDIATE');
    try {
      const b = q.get.get(String(x.id || ''));
      const s = b && q.stake.get(b.id, uid);
      if (!b || b.state !== 'open' || b.close_at <= now()) error = [409, 'It is too late: the bets are closed.'];
      else if (q.player.get(uid).blocked) error = [403, 'You cannot play here any more. Write to us if this is a mistake.'];
      else if (s && s.side !== side) error = [409, 'You already chose the other side.'];
      else if ((s ? s.points : 0) + points > L.MOST) error = [400, `At most ${L.whole(L.MOST)} points on one bet.`];
      else if (!q.take.run(points, uid).changes) error = [400, 'You do not have enough points.'];
      else q.put.run(b.id, uid, side, points, now());
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    if (error) return fail(res, ...error);
    kept.clear();
    used(uid, 'bet', `s:${x.id}`);
    const { p, n } = pools(String(x.id));
    const m = q.stake.get(String(x.id), uid);
    return res.json({ ok: true, points: q.player.get(uid).points, pools: p, n, mine: { side: m.side, points: m.points, gain: null } });
  });
  app.post('/api/bets/daily', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const uid = root(req);
    const m = me(uid);
    if (m.blocked) return fail(res, 403, 'You cannot play here any more. Write to us if this is a mistake.');
    const p = q.player.get(uid);
    const run = p.day === new Date(now() - DAY).toISOString().slice(0, 10) ? p.streak + 1 : 1;
    if (!q.daily.run(m.next, day(), run, uid, day()).changes) return fail(res, 409, 'You already took the points of today.');
    return res.json({ ok: true, got: m.next, me: me(uid) });
  });
  app.post('/api/bets/show', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const uid = root(req);
    me(uid);
    const on = (req.body || {}).on === true;
    if (on && !nameOf(uid)) return fail(res, 400, 'Choose a public name first, on the page Top wallets.');
    q.show.run(on ? 1 : 0, uid);
    kept.clear();
    return res.json({ ok: true, me: me(uid) });
  });
  app.get('/api/bets/new', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const [prices, cost, tip, gas] = await Promise.all([
      F.nows().catch(() => ({})),
      quote(),
      F.tip().catch(() => null),
      F.live({ k: 'gas' }),
    ]);
    return res.json({
      assets: Object.entries(ASSETS).map(([k, x]) => ({ k, group: x[1], name: x[2], usd: (prices[k] || {}).usd || null })),
      sleepers: Object.entries(SLEEPERS).map(([k, x]) => ({ k, name: x.name, line: x.line })),
      dollars: Object.keys(DOLLARS),
      hours: L.HOURS,
      tip: tip && tip.height,
      gas,
      cost: {
        ...cost,
        ...(price > 0 && counter()
          ? {
              counter: 'question',
              ticket: counter().has(root(req), 'question') > 0 && (counter().gift(root(req), 'question') ? 'free' : true),
            }
          : {}),
      },
      tokens: !!token,
    });
  });
  app.get('/api/bets/token/:a', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const a = low(req.params.a);
    const i = /^0x[0-9a-f]{40}$/.test(a) && token ? await tokenInfo(NET, a).catch(() => null) : null;
    return i
      ? res.json({ a: `t:${NET}:${a}`, symbol: i.symbol, usd: i.usd, liq: i.liq })
      : fail(res, 404, 'We found no market for this token on Robinhood Chain.');
  });
  app.post('/api/bets/draft', needUser, async (req, res) => {
    if (!pass('pay', req, res)) return undefined;
    const uid = root(req);
    if (me(uid).blocked) return fail(res, 403, 'You cannot play here any more. Write to us if this is a mistake.');
    const x = req.body || {};
    const hours = Number(x.hours);
    if (!L.HOURS.includes(hours)) return fail(res, 400, 'Choose how long it lasts.');
    if (q.mineOpen.get(uid).n >= 5) return fail(res, 400, 'You already have five bets open. Wait for the end of one.');
    let c;
    try {
      c = await checked(x.spec || {});
    } catch {
      return fail(res, 503, 'The network does not answer right now. Try again in a moment.');
    }
    if (c.error) return fail(res, 400, c.error);
    const twin = q.running.all().find((b) => b.state === 'open' && L.key(specOf(b)) === L.key(c.spec) && b.hours === hours);
    if (twin) return res.json({ twin: twin.id });
    const cost = await quote();
    if (x.pay === 'ticket') {
      const id = newId();
      if (!counter() || !counter().use(uid, 'question', id)) return fail(res, 409, 'This was not paid yet.');
      const t = now();
      q.draft.run(id, uid, JSON.stringify(c.spec), c.spec.k, L.group(c.spec, ASSETS), hours, t, 'ticket', '0');
      q.sent.run(`ticket-${id}`, id);
      q.begin.run(t, t + (hours * HOUR) / 2, t + hours * HOUR, id);
      kept.clear();
      return res.json({ id, state: q.get.get(id).state });
    }
    const way = x.pay === 'token' ? cost.token : cost.coin;
    if (price > 0 && !way) return fail(res, 503, 'The price cannot be read right now. Try again in a moment.');
    const id = newId();
    q.draft.run(
      id,
      uid,
      JSON.stringify(c.spec),
      c.spec.k,
      L.group(c.spec, ASSETS),
      hours,
      now(),
      x.pay === 'token' ? 'token' : 'coin',
      way ? way.raw : '0'
    );
    return res.json({
      id,
      spec: c.spec,
      hours,
      pay: x.pay === 'token' ? 'token' : 'coin',
      way,
      to: x.pay === 'token' ? DEAD : till,
      chainId: NET,
    });
  });
  app.post('/api/bets/sent', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const x = req.body || {};
    const b = q.get.get(String(x.id || ''));
    const hash = low(x.hash);
    if (!b || b.user_id !== root(req)) return fail(res, 404, 'This bet does not exist.');
    if (!/^0x[0-9a-f]{64}$/.test(hash)) return fail(res, 400, 'Not a transaction.');
    if (b.hash !== hash) {
      if (now() - b.at > 30 * MIN) return fail(res, 409, 'This price is too old. Start again.');
      q.free.run(hash, b.user_id, b.id);
      /* the same transaction signed again after a first try that never left: it pays for one question only */ if (
        q.usedHash.get(hash) ||
        (counter() && counter().known(b.user_id, hash))
      )
        return fail(res, 409, 'This payment was already used.');
      if (!q.sent.run(hash, b.id).changes) return fail(res, 409, 'This bet was already paid.');
    }
    const c = q.get.get(b.id);
    return res.json({ state: c.state === 'sent' ? await paid(c) : c.state });
  });

  // the photo of a player who chose to be in the ranking: anyone may see it
  const facePic = (() => {
    try {
      return db.prepare(
        'SELECT f.jpeg FROM people_photos f JOIN bet_players p ON p.user_id = f.user_id AND p.show = 1 AND p.blocked = 0 WHERE f.key = ? AND f.hidden = 0'
      );
    } catch {
      return null;
    }
  })();
  app.get('/api/bets/face/:key', (req, res) => {
    const p = facePic && /^[0-9a-f]{24}$/.test(req.params.key) ? facePic.get(req.params.key) : null;
    if (!p) return fail(res, 404, 'Not found.');
    return res
      .set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=600',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Disposition': 'inline; filename="photo.jpg"',
      })
      .send(Buffer.from(p.jpeg));
  });

  return {
    on: () => true,
    tick,
    ensure,
    verdict,
    settle,
    paid,
    view,
    find: (id) => {
      const b = q.get.get(String(id));
      return b && ['open', 'shut', 'done', 'void'].includes(b.state) ? { id: b.id, question: L.question(specOf(b)), state: b.state } : null;
    },
    facts: F,
    price,
    player: (id) => q.player.get(id),
    /** did this transaction already pay for a question of this account? */ paidBy: (id, hash) =>
      !!q.paidBy.get(String(hash).toLowerCase(), id),
  };
}
module.exports = { mountBets };
