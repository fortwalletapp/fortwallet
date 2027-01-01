'use strict';
// People who follow each other. Nothing here is on by itself: a person chooses to share one wallet of their account, after reading what it means.
//   - What others see: a public name (the one of the chat), a photo, a percentage. Never an amount, an address, an email, or what the wallet holds.
//   - If they also agree to it, those who follow them are told when this wallet buys something: which token, on which network, never how much.
//   - If they also choose to, everybody sees their purchases and sales on the charts, with their name and photo (lib/market/crowd.js): the token, the moment, the price, and how much only if
//     they tick that too. It is a choice of its own, off by default, and closing it deletes what was shown.
//   - The best five of the last five days: a percentage, and nothing else. Who can enter it, and why, is in lib/perf.js.
// An exchange is public on its network: somebody patient can find the address of a wallet from what it buys and when. The page says so before one agrees.
const crypto = require('node:crypto');
const { tidy, MOST } = require('./photo');
const { MONEY } = require('./pnl');
const { CORE } = require('./moves');
const { DEEP } = require('./perf');
const { nameOf, rootOf } = require('./wallets');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const TOP = 5;
const DAYS = 5;
const VERSION = 1;
const OPEN = 1;
/* the text of the choice to show one's trades to everybody */ const MOST_FOLLOWED = 200;
const REPORTS = 3;
const low = (a) => String(a || '').toLowerCase();
const newKey = () => crypto.randomBytes(12).toString('hex');
const round = (n) => (n === null || !Number.isFinite(n) ? null : Math.abs(n) >= 1000 ? Math.round(n) : Math.round(n * 10) / 10);
/** money, and not a purchase: coins of networks, dollars, and the same under another name */
const isMoney = (id, token, symbol) => {
  if (token === 'native') return true;
  const c = (CORE[id] || []).find((x) => low(x.address) === low(token));
  return !!(c && (c.usd || c.like)) || (id === 501 && MONEY.test(symbol));
};
/** the name of a token for a message. Its maker chose it: one that looks like the address of a site is not repeated */
const sayable = (s) => {
  const v = String(s || '').trim();
  return !v || /[.](?=[a-z]{2,})|www|http/i.test(v.replace(/\(unverified\)/, '')) ? null : v;
};

function mountPeople(
  app,
  {
    db,
    needUser,
    needAdmin = null,
    isAdmin = () => false,
    fail,
    limiter,
    perf,
    log,
    tell = async () => {},
    admins = () => [],
    chainName = (id) => String(id),
    quality = async () => null,
    badgeOf = () => 0 /* lib/season.js */,
    trade = () => false,
    noTimers = false,
    now = () => Date.now(),
    bigUsd = 50,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS people_photos ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL UNIQUE, jpeg BLOB NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL );
    CREATE TABLE IF NOT EXISTS people_shares ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, wallet_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, buys INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL, at INTEGER NOT NULL, buys_at INTEGER NOT NULL DEFAULT 0 );
    CREATE TABLE IF NOT EXISTS people_follows ( follower INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, followed INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, tell INTEGER NOT NULL DEFAULT 1, at INTEGER NOT NULL, PRIMARY KEY (follower, followed) );
    CREATE INDEX IF NOT EXISTS people_followed ON people_follows(followed);
    CREATE TABLE IF NOT EXISTS people_reports ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, by_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY (user_id, by_user) );
    CREATE TABLE IF NOT EXISTS people_told ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, token TEXT, at INTEGER NOT NULL, PRIMARY KEY (user_id, chain_id, hash) );
    CREATE TABLE IF NOT EXISTS people_closed ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL );`); // profiles that the owner of the site closed
  {
    const have = new Set(
      db
        .prepare('PRAGMA table_info(people_shares)')
        .all()
        .map((c) => c.name)
    );
    for (const k of ['open', 'amounts', 'open_at'])
      if (!have.has(k)) db.exec(`ALTER TABLE people_shares ADD COLUMN ${k} INTEGER NOT NULL DEFAULT 0`);
  }
  const q = {
    name: db.prepare('SELECT nickname FROM chat_profiles WHERE user_id = ?'),
    byName: db.prepare('SELECT user_id FROM chat_profiles WHERE nickname = ?'),
    wallets: db.prepare('SELECT * FROM users WHERE id = ?1 OR parent_id = ?1 ORDER BY parent_id IS NOT NULL, id'),
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    share: db.prepare('SELECT * FROM people_shares WHERE user_id = ?'),
    shares: db.prepare('SELECT s.*, c.nickname FROM people_shares s JOIN chat_profiles c ON c.user_id = s.user_id'),
    setShare: db.prepare(
      'INSERT INTO people_shares (user_id, wallet_id, buys, version, at, buys_at, open, amounts, open_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET wallet_id = excluded.wallet_id, buys = excluded.buys, version = excluded.version, at = excluded.at, buys_at = excluded.buys_at, open = excluded.open, amounts = excluded.amounts, open_at = excluded.open_at'
    ),
    unshare: db.prepare('DELETE FROM people_shares WHERE user_id = ?'),
    agreed: db.prepare("INSERT INTO risk_acceptances (user_id, kind, version, at) VALUES (?, 'share', ?, ?)"),
    agreedOpen: db.prepare("INSERT INTO risk_acceptances (user_id, kind, version, at) VALUES (?, 'share-open', ?, ?)"),
    closed: db.prepare('SELECT 1 FROM people_closed WHERE user_id = ?'),
    close: db.prepare('INSERT OR IGNORE INTO people_closed (user_id, at) VALUES (?, ?)'),
    reopen: db.prepare('DELETE FROM people_closed WHERE user_id = ?'),
    photo: db.prepare('SELECT key, hidden, at FROM people_photos WHERE user_id = ?'),
    byKey: db.prepare('SELECT user_id, jpeg, hidden FROM people_photos WHERE key = ?'),
    setPhoto: db.prepare(
      'INSERT INTO people_photos (user_id, key, jpeg, hidden, at) VALUES (?, ?, ?, 0, ?) ON CONFLICT(user_id) DO UPDATE SET key = excluded.key, jpeg = excluded.jpeg, hidden = 0, at = excluded.at'
    ),
    delPhoto: db.prepare('DELETE FROM people_photos WHERE user_id = ?'),
    hidePhoto: db.prepare('UPDATE people_photos SET hidden = 1 WHERE user_id = ?'),
    follow: db.prepare('INSERT INTO people_follows (follower, followed, tell, at) VALUES (?, ?, 1, ?) ON CONFLICT DO NOTHING'),
    unfollow: db.prepare('DELETE FROM people_follows WHERE follower = ? AND followed = ?'),
    one: db.prepare('SELECT tell FROM people_follows WHERE follower = ? AND followed = ?'),
    setTell: db.prepare('UPDATE people_follows SET tell = ? WHERE follower = ? AND followed = ?'),
    mine: db.prepare(
      'SELECT f.followed, f.tell, c.nickname FROM people_follows f JOIN chat_profiles c ON c.user_id = f.followed WHERE f.follower = ? ORDER BY f.at DESC'
    ),
    count: db.prepare('SELECT COUNT(*) n FROM people_follows WHERE follower = ?'),
    fans: db.prepare('SELECT COUNT(*) n FROM people_follows WHERE followed = ?'),
    listeners: db.prepare('SELECT follower FROM people_follows WHERE followed = ? AND tell = 1 AND at <= ?'),
    find: db.prepare(
      "SELECT s.user_id, c.nickname FROM people_shares s JOIN chat_profiles c ON c.user_id = s.user_id WHERE c.nickname LIKE ? ESCAPE '\\' ORDER BY LENGTH(c.nickname), c.nickname LIMIT 8"
    ),
    report: db.prepare('INSERT OR IGNORE INTO people_reports (user_id, by_user, at) VALUES (?, ?, ?)'),
    reports: db.prepare('SELECT COUNT(*) n FROM people_reports WHERE user_id = ?'),
    forgive: db.prepare('DELETE FROM people_reports WHERE user_id = ?'),
    told: db.prepare('SELECT 1 FROM people_told WHERE user_id = ? AND chain_id = ? AND hash = ?'),
    mark: db.prepare('INSERT OR IGNORE INTO people_told (user_id, chain_id, hash, token, at) VALUES (?, ?, ?, ?, ?)'),
    same: db.prepare('SELECT 1 FROM people_told WHERE user_id = ? AND chain_id = ? AND token = ? AND at > ?'),
    day: db.prepare('SELECT COUNT(*) n FROM people_told WHERE user_id = ? AND token IS NOT NULL AND at > ?'),
    oldTold: db.prepare('DELETE FROM people_told WHERE at < ?'),
    crossed: db.prepare('SELECT * FROM trades WHERE user_id = ? AND at > ? AND in_chain != out_chain'),
    came: db.prepare("SELECT symbol FROM moves WHERE user_id = ? AND chain_id = ? AND token = ? AND dir = 'in' AND at >= ? LIMIT 1"),
  };
  const lim = {
    write: limiter(40, MIN),
    read: limiter(90, MIN),
    photo: limiter(10, HOUR),
    report: limiter(10, DAY),
    share: limiter(10, HOUR),
  };
  const spend = (l, req, res) => {
    if (l.check(req.user.id)) {
      l.hit(req.user.id);
      return true;
    }
    fail(res, 429, 'Too many requests. Wait a little, then try again.');
    return false;
  };
  const leaving = [];
  /* told when somebody stops showing their trades */ const gone = (id) => {
    for (const f of leaving) f(id);
  };
  const me = (req) => req.account.id;
  const label = (id) => (q.name.get(id) || {}).nickname || null;
  /** the photo that others see: only of someone who shares, and only while it is not set aside */
  const photoOf = (id) => {
    const p = q.photo.get(id);
    return p && !p.hidden ? p.key : null;
  };
  const idOf = (name) => {
    const r = typeof name === 'string' && name.length <= 40 ? q.byName.get(name.trim()) : null;
    return r ? r.user_id : null;
  };
  /** what one person sees of another: a name, a photo, a percentage */
  function card(id, viewer, days = 7) {
    const s = q.share.get(id);
    const p = s && perf.percent(s.wallet_id, days);
    const f = q.one.get(viewer, id);
    return {
      name: label(id),
      photo: s ? photoOf(id) : null,
      badge: s ? badgeOf(id) : null /* whoever stops sharing shows nothing any more */,
      shares: !!s,
      pct: p ? round(p.pct) : null,
      days: p ? Math.min(days, Math.round(p.days * 10) / 10) : 0,
      fresh: p ? p.fresh : true,
      buys: !!(s && s.buys),
      open: !!(s && s.open),
      following: !!f,
      tell: !!(f && f.tell),
      mine: id === viewer,
    };
  }

  let best = { at: 0, list: [], n: 0, first: null };
  function top() {
    if (now() - best.at < MIN) return best;
    const all = q.shares.all().map((s) => ({ id: s.user_id, at: s.at, p: perf.percent(s.wallet_id, DAYS) }));
    const waiting = all.filter((x) => x.p && !x.p.full).map((x) => x.p.since + DAYS * DAY);
    best = {
      at: now(),
      n: all.length,
      list: all
        .filter((x) => x.p && x.p.full && x.p.fresh && x.p.big && round(x.p.pct) > 0)
        .sort((a, b) => b.p.pct - a.p.pct || a.at - b.at)
        .slice(0, TOP)
        .map((x) => ({ id: x.id, pct: round(x.p.pct) })),
      first: waiting.length ? Math.min(...waiting) : null,
    };
    return best;
  }
  const ranking = (viewer) => {
    const b = top();
    const list = b.list.filter((x) => q.share.get(x.id));
    return {
      list: list.map((x) => ({
        name: label(x.id),
        photo: photoOf(x.id),
        badge: badgeOf(x.id),
        pct: x.pct,
        mine: x.id === viewer,
        following: !!q.one.get(viewer, x.id),
      })),
      days: DAYS,
      minUsd: bigUsd,
      people: b.n,
      first: list.length ? null : b.first,
    };
  };

  app.get('/api/people', needUser, (req, res) => {
    if (!spend(lim.read, req, res)) return undefined;
    const id = me(req);
    const s = q.share.get(id);
    const ph = q.photo.get(id);
    const p = s && perf.percent(s.wallet_id, 7);
    return res.json({
      version: VERSION,
      openVersion: OPEN,
      trade: trade(),
      top: ranking(id),
      following: q.mine.all(id).map((f) => card(f.followed, id)),
      me: {
        name: label(id),
        photo: ph ? ph.key : null,
        hidden: !!(ph && ph.hidden),
        closed: !!q.closed.get(id),
        followers: q.fans.get(id).n,
        wallets: q.wallets
          .all(id)
          .map((w) => ({ id: w.parent_id ? w.wallet_ref : 'main', name: w.label || null, no: w.wallet_no || null })),
        share: s
          ? {
              wallet: (q.user.get(s.wallet_id) || {}).wallet_ref || 'main',
              buys: !!s.buys,
              open: !!s.open,
              amounts: !!s.amounts,
              at: s.at,
              pct: round(p ? p.pct : null),
              days: p ? Math.round(p.days * 10) / 10 : 0,
            }
          : null,
      },
    });
  });
  app.get('/api/people/top', needUser, (req, res) => (spend(lim.read, req, res) ? res.json(ranking(me(req))) : undefined));
  app.get('/api/people/u/:name', needUser, (req, res) => {
    if (!spend(lim.read, req, res)) return undefined;
    const id = idOf(req.params.name);
    if (!id) return fail(res, 404, 'Nobody has this name here.');
    const s = q.share.get(id);
    return res.json({ ...card(id, me(req)), curve: s ? perf.curve(s.wallet_id, 7) : [] });
  });
  app.get('/api/people/find', needUser, (req, res) => {
    if (!spend(lim.read, req, res)) return undefined;
    const t = String(req.query.q || '')
      .trim()
      .slice(0, 20);
    if (t.length < 2) return res.json({ list: [] });
    return res.json({ list: q.find.all(`%${t.replace(/[\\%_]/g, '\\$&')}%`).map((r) => card(r.user_id, me(req))) });
  });
  app.post('/api/people/follow', needUser, (req, res) => {
    if (!spend(lim.write, req, res)) return undefined;
    const id = me(req);
    const b = req.body || {};
    const other = idOf(b.name);
    if (!other) return fail(res, 404, 'Nobody has this name here.');
    if (other === id) return fail(res, 400, 'This is you.');
    if (b.on === false) {
      q.unfollow.run(id, other);
      return res.json(card(other, id));
    }
    if (!q.share.get(other)) return fail(res, 400, 'This person does not share a wallet.');
    if (!q.one.get(id, other) && q.count.get(id).n >= MOST_FOLLOWED) return fail(res, 400, `You can follow up to ${MOST_FOLLOWED} people.`);
    q.follow.run(id, other, now());
    if (typeof b.tell === 'boolean') q.setTell.run(b.tell ? 1 : 0, id, other);
    return res.json(card(other, id));
  });

  // ---- sharing: a choice, undone at any moment ----
  app.post('/api/people/share', needUser, (req, res) => {
    const id = me(req);
    const b = req.body || {};
    if (!spend(b.on === false ? lim.write : lim.share, req, res)) return undefined; // stopping is always possible
    if (b.on === false) {
      const s = q.share.get(id);
      if (s) {
        q.unshare.run(id);
        perf.stop(s.wallet_id);
        gone(id);
        best.at = 0;
        log(id, 'sharing_off', req);
      }
      return res.json({ ok: true });
    }
    if (q.closed.get(id)) return fail(res, 403, 'This profile was closed by Fort Wallet.');
    if (!label(id)) return fail(res, 400, 'Choose your public name first.');
    const w = q.wallets.all(id).find((x) => (x.parent_id ? x.wallet_ref : 'main') === String(b.wallet || 'main'));
    if (!w) return fail(res, 404, 'This wallet is not in your account any more. Reload the page.');
    if (b.agree !== VERSION || (b.open === true && b.agreeOpen !== OPEN)) return fail(res, 400, 'Read the text, then tick the box.');
    const old = q.share.get(id);
    const same = old && old.wallet_id === w.id;
    const t = now();
    const buys = b.buys === true ? 1 : 0;
    const open = b.open === true ? 1 : 0;
    const was = !!(old && old.open && same);
    if (old && old.open && !(open && same)) gone(id); // closed, or another wallet: what was shown of the first one goes away
    q.setShare.run(
      id,
      w.id,
      buys,
      VERSION,
      same ? old.at : t,
      buys && same && old.buys ? old.buys_at : t,
      open,
      open && b.amounts === true ? 1 : 0,
      open ? (was ? old.open_at : t) : 0
    );
    q.agreed.run(id, VERSION, t);
    if (open && !was) q.agreedOpen.run(id, OPEN, t);
    best.at = 0;
    if (!same) {
      if (old) perf.stop(old.wallet_id);
      perf.start(w.id);
    }
    log(id, 'sharing_on', req);
    return res.json({ ok: true }); // another wallet: its story begins now
  });

  // ---- the photo ----
  app.post('/api/people/photo', needUser, (req, res) => {
    const id = me(req);
    const b = req.body || {};
    if (b.jpeg === null) {
      q.delPhoto.run(id);
      return res.json({ photo: null });
    }
    if (!spend(lim.photo, req, res)) return undefined;
    if (q.closed.get(id)) return fail(res, 403, 'This profile was closed by Fort Wallet.');
    const jpeg = typeof b.jpeg === 'string' && b.jpeg.length <= (MOST + 16 * 1024) * 1.4 ? tidy(Buffer.from(b.jpeg, 'base64')) : null;
    if (!jpeg) return fail(res, 400, 'This photo could not be read. Choose another one.');
    const key = newKey();
    q.setPhoto.run(id, key, jpeg, now());
    return res.json({ photo: key });
  });
  app.get('/api/people/photo/:key', needUser, (req, res) => {
    const p = /^[0-9a-f]{24}$/.test(req.params.key) ? q.byKey.get(req.params.key) : null;
    if (!p || (p.user_id !== me(req) && (p.hidden || !q.share.get(p.user_id)) && !isAdmin(req.account)))
      return fail(res, 404, 'Not found.');
    return res
      .set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=3600',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Disposition': 'inline; filename="photo.jpg"',
      })
      .send(Buffer.from(p.jpeg));
  });
  app.post('/api/people/report', needUser, async (req, res) => {
    const id = idOf((req.body || {}).name);
    if (!id || !q.share.get(id)) return fail(res, 404, 'Nobody has this name here.');
    if (id === me(req)) return fail(res, 400, 'This is you.');
    if (!spend(lim.report, req, res)) return undefined;
    if (q.report.run(id, me(req), now()).changes && q.reports.get(id).n === REPORTS) {
      q.hidePhoto.run(id);
      for (const a of admins()) await tell(a, 'people_reported', { name: label(id) }, '/app').catch(() => {});
    }
    return res.json({ ok: true });
  });

  // ---- "she bought something" ----
  /** the purchases of a wallet since a moment, as the networks tell them. Not told yet, and old enough to have been written down whole */
  function bought(s) {
    const from = Math.max(s.buys_at, now() - 2 * HOUR);
    const out = [];
    for (const x of perf.swapsOf(s.wallet_id, from)) {
      if (now() - x.at < 90_000 || q.told.get(s.wallet_id, x.chain, x.hash)) continue;
      const t = Object.entries(x.d).filter(([k, n]) => n > 0 && !isMoney(x.chain, k, x.info[k].symbol));
      out.push({
        chain: x.chain,
        hash: x.hash,
        token: t.length === 1 ? t[0][0] : null,
        symbol: t.length === 1 ? x.info[t[0][0]].symbol : null,
      });
    } // several at once: a pool, a deposit; not a purchase
    for (const t of q.crossed.all(s.wallet_id, from)) {
      if (q.told.get(s.wallet_id, t.out_chain, t.hash) || isMoney(t.out_chain, t.out_token, t.out_symbol) || MONEY.test(t.out_symbol))
        continue;
      const c = q.came.get(s.wallet_id, t.out_chain, t.out_token, t.at - MIN);
      if (c) out.push({ chain: t.out_chain, hash: t.hash, token: t.out_token, symbol: c.symbol });
    } // paid on one network, received on another: told once it has arrived
    return out;
  }
  let busy = false;
  let swept = 0;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      if (now() - swept > HOUR) {
        swept = now();
        q.oldTold.run(now() - 3 * DAY);
      }
      for (const s of q.shares.all()) {
        if (!s.buys) continue;
        for (const b of bought(s)) {
          const again =
            !b.token || q.same.get(s.wallet_id, b.chain, b.token, now() - 6 * HOUR) || q.day.get(s.wallet_id, now() - DAY).n >= 10;
          q.mark.run(s.wallet_id, b.chain, b.hash, again ? null : b.token, now());
          if (again) continue; // the same token in small pieces, or a robot: once is enough
          const list = q.listeners.all(s.user_id, now());
          if (!list.length) continue;
          const x = await quality(b.chain, b.token).catch(() => null);
          const good = !!x && (x.sure || x.liq >= DEEP);
          const symbol = sayable(b.symbol);
          const data = { name: s.nickname, symbol: symbol || `${b.token.slice(0, 6)}…${b.token.slice(-4)}`, network: chainName(b.chain) };
          for (let i = 0; i < list.length; i += 20)
            await Promise.all(
              list
                .slice(i, i + 20)
                .map((f) =>
                  tell(
                    f.follower,
                    good ? 'follow_buy' : 'follow_buy_small',
                    data,
                    trade()
                      ? `/app/buy?chain=${b.chain}&ca=${encodeURIComponent(b.token)}`
                      : `/app/people?u=${encodeURIComponent(s.nickname)}`
                  ).catch(() => {})
                )
            );
        }
      }
    } finally {
      busy = false;
    }
  }
  if (!noTimers) {
    setInterval(() => {
      tick().catch(() => {});
      perf.tick().catch(() => {});
    }, 30_000).unref();
  }

  return {
    tick,
    top,
    bought,
    card,
    quality,
    idOf,
    nameOf: label,
    photoOf,
    isOpen: (id) => !!(q.share.get(id) || {}).open,
    onGone: (f) => leaving.push(f),
  };
}
module.exports = { mountPeople, isMoney, sayable, round, VERSION, nameOf, rootOf };
