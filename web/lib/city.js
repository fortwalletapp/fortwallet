'use strict';
// Fort City (views/world.js), its people and its shop.
//   - Who is riding at this moment: a place in the town and the look of a coin, kept in memory for a few seconds and never written down. No wallet, no amount, no number that would let one
//     recognise somebody: a name only for those who chose one to be seen with, in the chat (lib/chat.js) or in the ranking (lib/people.js). Nobody is seen who does not ride.
//   - The shop: looks for the coin that one rides, a wake behind it, and fireworks that everyone in the town sees. Paid at the counter (lib/counter.js), in our token or twice as much in
//     dollars. They change nothing else: no advantage, nothing to win, and nothing that can be sold again.
//   - The badge of a rider (lib/season.js) is seen above them: how active they are, and nothing about their wallet.
//   - What one rides (public/js/world/mounts.js): a horse, a sports car or a gold coin for everybody, and a helicopter, sold for a fixed number of our tokens.
const crypto = require('node:crypto');
const { rootOf } = require('./wallets');
const MIN = 60_000;
/** key, kind, name, colour, dollars. fort: a fixed number of our tokens instead (in dollars, twice what they are worth at that moment: lib/counter.js) */
const ITEMS = [
  ['emerald', 'coin', 'Emerald coin', '#1FBF75', 1],
  ['ruby', 'coin', 'Ruby coin', '#E0304C', 1],
  ['sapphire', 'coin', 'Sapphire coin', '#2F6BFF', 1],
  ['amethyst', 'coin', 'Amethyst coin', '#9A5BFF', 1],
  ['obsidian', 'coin', 'Obsidian coin', '#30343F', 2],
  ['stardust', 'wake', 'A wake of stardust', '#FFE3A0', 1],
  ['comet', 'wake', 'A wake of light', '#8FE3FF', 1],
  ['ember', 'wake', 'A wake of embers', '#FF7A3C', 1],
  ['fireworks', 'sky', 'Fireworks for the whole town', '#FFD98A', 1],
]
  .map(([k, kind, name, color, usd]) => ({ k, kind, name, color, usd }))
  .concat([{ k: 'copter', kind: 'steed', name: 'Helicopter', color: '#1B4A8F', fort: 50_000 }]);
/** what one can ride; the last one has to be bought */
const STEEDS = ['horse', 'car', 'coin', 'copter'];

/** who one can be in the town: the figures of public/js/world/people.js. Free, and seen by those who ride at the same time */
const FOLK = ['m07', 'f01', 'm12', 'f08', 'm04', 'f14', 'm17', 'f11', 'm03', 'f05', 'm08', 'f07', 'm22', 'f24', 'm31', 'm32'];

function mountCity(
  app,
  {
    db,
    needAccount,
    fail,
    limiter,
    place,
    counter = () => null,
    nameOf = () => null,
    badgeOf = () => 0 /* lib/season.js */,
    hunt = () => null /* how many chests are hidden, and the last one that was found: lib/hunt.js */,
    talk = () => 0 /* the last moment when something was said in the chat: lib/chat.js */,
    mail = () => 0 /* private messages that wait: lib/whispers.js */,
    now = () => Date.now(),
  }
) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS city_things ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, item TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, item) ); CREATE TABLE IF NOT EXISTS city_wear ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, coin TEXT, wake TEXT )'
  );
  if (
    !db
      .prepare('PRAGMA table_info(city_wear)')
      .all()
      .some((c) => c.name === 'who')
  )
    db.exec('ALTER TABLE city_wear ADD COLUMN who TEXT');
  if (
    !db
      .prepare('PRAGMA table_info(city_wear)')
      .all()
      .some((c) => c.name === 'steed')
  )
    db.exec('ALTER TABLE city_wear ADD COLUMN steed TEXT');
  const q = {
    mine: db.prepare('SELECT item FROM city_things WHERE user_id = ?'),
    give: db.prepare('INSERT OR IGNORE INTO city_things (user_id, item, at) VALUES (?, ?, ?)'),
    wear: db.prepare('SELECT coin, wake, who, steed FROM city_wear WHERE user_id = ?'),
    put: db.prepare(
      'INSERT INTO city_wear (user_id, coin, wake, who, steed) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET coin = excluded.coin, wake = excluded.wake, who = excluded.who, steed = excluded.steed'
    ),
  };
  const item = (k) => ITEMS.find((x) => x.k === k) || null;
  const has = (root, k) => q.mine.all(root).some((x) => x.item === k);
  const wear = (root) => {
    const w = q.wear.get(root);
    return {
      coin: (w && w.coin) || null,
      wake: (w && w.wake) || null,
      who: w && FOLK.includes(w.who) ? w.who : null,
      steed: w && STEEDS.includes(w.steed) && (w.steed !== 'copter' || has(root, 'copter')) ? w.steed : null,
    };
  };
  const put = (root, w) => q.put.run(root, w.coin, w.wake, w.who, w.steed);
  /** worn at once: what was just bought is on the coin */
  function give(root, k) {
    const x = item(k);
    if (!x || x.kind === 'sky') return;
    q.give.run(root, k, now());
    const w = wear(root);
    w[x.kind] = k;
    put(root, w);
    const r = riders.get(root);
    if (r) Object.assign(r, w);
  }
  /** for the counter: what is paid under the name city-... */
  const thing = (what, root) => {
    const x = item(String(what).slice(5));
    if (!x || (x.kind !== 'sky' && root && has(root, x.k))) return null;
    return {
      ...(x.fort ? { fort: x.fort } : { usd: x.usd }),
      name: x.name,
      ...(x.kind === 'sky'
        ? {}
        : {
            done: (t, consume) => {
              if (consume()) give(t.user_id, x.k);
            },
          }),
    };
  };

  // ---- who is riding now ----
  const riders = new Map();
  let show = { n: 0, by: null, at: 0 };
  const GONE = 9000;
  const lim = { here: limiter(150, MIN), shop: limiter(40, MIN) };
  const num = (v, most) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= most ? Math.round(v * 100) / 100 : null);
  const others = (me, x = 0, z = 0) => {
    const t = now();
    const l = [];
    for (const [id, r] of riders) {
      if (t - r.at > GONE) {
        riders.delete(id);
        continue;
      }
      if (id !== me) l.push(r);
    }
    const n = l.length;
    l.sort((a, b) => (a.x - x) ** 2 + (a.z - z) ** 2 - (b.x - x) ** 2 - (b.z - z) ** 2);
    return {
      n,
      who: l
        .slice(0, 40)
        .map((r) => [r.id, r.x, r.z, r.a, r.coin, r.wake, r.name, r.who, r.steed || 'coin', r.steed === 'copter' ? r.h : 0, r.badge || 0]),
      ...(hunt() ? { hunt: hunt() } : {}),
      talk: talk(),
      ...(me ? { mail: mail(me) } : {}),
      sky: { n: show.n, by: t - show.at < MIN ? show.by : null },
    };
  };
  const pass = (k, req, res, who) => {
    if (!lim[k].check(who)) {
      fail(res, 429, 'Too many requests. Wait a minute.');
      return false;
    }
    lim[k].hit(who);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  app.get('/api/city/here', (req, res) =>
    pass('here', req, res, req.account ? `u${rootOf(req.account)}` : place(req))
      ? res.json(others(req.account ? rootOf(req.account) : null))
      : undefined
  );
  app.post('/api/city/here', needAccount, (req, res) => {
    const root = rootOf(req.account);
    if (!pass('here', req, res, `u${root}`)) return undefined;
    const b = req.body || {};
    const x = num(b.x, 340);
    const z = num(b.z, 340);
    const a = num(b.a, 100);
    const h = b.h === undefined ? 0 : num(b.h, 200);
    if (x === null || z === null || a === null || h === null) return fail(res, 400, 'Not a place of the town.');
    let r = riders.get(root);
    if (!r) {
      if (riders.size > 3000) return res.json(others(root, x, z));
      r = {
        id: crypto.randomBytes(5).toString('hex'),
        name: String(nameOf(root) || '').slice(0, 24) || null,
        ...wear(root),
        badge: badgeOf(root),
      };
      riders.set(root, r);
    }
    Object.assign(r, { x, z, a, h: Math.max(0, h), at: now() });
    return res.json(others(root, x, z)); // a new number at each ride: nobody can be followed from one day to the next
  });

  // ---- the shop ----
  const shop = (root) => {
    const mine = new Set(q.mine.all(root).map((x) => x.item));
    return {
      items: ITEMS.map((x) => ({
        ...x,
        mine: mine.has(x.k),
        ready: x.kind === 'sky' && !!counter() ? counter().has(root, `city-${x.k}`) : 0,
      })),
      wear: wear(root),
    };
  };
  app.get('/api/city', needAccount, (req, res) =>
    pass('shop', req, res, `u${rootOf(req.account)}`) ? res.json(shop(rootOf(req.account))) : undefined
  );
  app.post('/api/city/wear', needAccount, (req, res) => {
    const root = rootOf(req.account);
    if (!pass('shop', req, res, `u${root}`)) return undefined;
    const b = req.body || {};
    const w = wear(root);
    for (const kind of ['coin', 'wake'])
      if (kind in b) {
        if (b[kind] === null) w[kind] = null;
        else {
          const x = item(b[kind]);
          if (!x || x.kind !== kind || !has(root, x.k)) return fail(res, 400, 'You do not have this one yet.');
          w[kind] = x.k;
        }
      }
    if ('who' in b) {
      if (b.who !== null && !FOLK.includes(b.who)) return fail(res, 400, 'Nobody looks like this in the town.');
      w.who = b.who;
    }
    if ('steed' in b) {
      if (b.steed !== null && !STEEDS.includes(b.steed)) return fail(res, 400, 'Nobody rides this in the town.');
      if (b.steed === 'copter' && !has(root, 'copter')) return fail(res, 400, 'You do not have this one yet.');
      w.steed = b.steed;
    }
    put(root, w);
    const r = riders.get(root);
    if (r) Object.assign(r, w);
    return res.json(shop(root));
  });
  /** the ticket is used here: everyone who is in the town sees them a few seconds later */
  app.post('/api/city/fireworks', needAccount, (req, res) => {
    const root = rootOf(req.account);
    if (!pass('shop', req, res, `u${root}`)) return undefined;
    if (now() - show.at < 20_000) return fail(res, 409, 'Some fireworks are already in the sky. Try again in a few seconds.');
    if (!counter() || !counter().use(root, 'city-fireworks', `f${now()}-${root}`)) return fail(res, 402, 'Pay for them first.');
    show = { n: show.n + 1, by: String(nameOf(root) || '').slice(0, 24) || null, at: now() };
    return res.json({ ok: true, n: show.n });
  });
  /** the look of somebody, and the number under which they ride at this moment */
  const look = (root) => {
    const r = riders.get(root);
    return { who: wear(root).who, rider: r && now() - r.at <= GONE ? r.id : null };
  };
  return {
    thing,
    give,
    ITEMS,
    riders: () => riders.size,
    look,
    /** who rides under this number: for a private message (lib/whispers.js), never told to anybody */ rootOf: (id) => {
      for (const [root, r] of riders) if (r.id === id && now() - r.at <= 4 * GONE) return root;
      return null;
    },
    /** somebody has just chosen a name */ called: (root) => {
      const r = riders.get(root);
      if (r) r.name = String(nameOf(root) || '').slice(0, 24) || null;
    },
  };
}
module.exports = { mountCity, ITEMS, FOLK, STEEDS };
