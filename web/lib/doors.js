'use strict';
// The doors of the fort. Everyone sees and tries everything with none of our token (chosen by the owner on 30 Dec 2026): ten free tries for each account, old or new, for the whole site, used
// on whatever one likes (FREE). After them the sections open for whoever holds DOORS_HOLD of the platform's token (50,000), in all the wallets of the account together, their vaults and their
// locks included (lib/holder.js). Nothing is spent nor locked: the tokens stay where they are, and the doors open at once.
//   - A try is what was really done: a lock that exists, a payment that left, a wallet that was read (used, called by each section). What failed is not counted, nor what a key had opened.
//   - A try is free for good: what costs a few dollars (a token, a lock, a pocket, a pact, a question, a sale) costs nothing with it. It is a ticket of the counter that nobody had to buy
//     (tickets, read by lib/counter.js): the thing and its price take one try together, never two.
//   - DOORS_TRIES: how many for each account, for everything (10); 0 for none.
//   - Without the tokens: thirty days of open doors, paid in dollars at the counter (lib/counter.js), at twice what these tokens cost, never less than DOORS_PASS_USD.
//   - What never has a door: sending, receiving, buying, swapping (one needs them to get the token), the vault, the backup, and everything that takes one's own money back: a lock that has
//     ended, a pocket, a pact, money received by a tweet. What was made before stays usable.
//   - The page shows a closed door (public/js/door.js), and this server refuses what is behind it (GATES). When the network does not answer, the doors are open: nobody waits outside for us.
//   - The chat has no door any more (1 Jan 2027): it is the public square of Fort City, and a square where most people cannot speak is empty. DOORS_LIST can still name it.
// Off while our token is not there, or with DOORS=0. DOORS_LIST=bet,opps... keeps only some of them.
const crypto = require('node:crypto');
const { rootOf } = require('./wallets');
const LIST = {
  launch: 'Fort Launch',
  sale: 'Fort Sale',
  bet: 'Fort Bet',
  opps: 'Opportunities',
  pocket: 'Shared pockets',
  pact: 'Pacts',
  post: 'Pay by tweet',
  lock: 'Token locker',
  track: 'Wallet tracker',
  alerts: 'Alerts',
  chat: 'Chat',
  agent: 'Agents',
};
const DAY = 86_400_000;
/** how many times an account uses what it likes before the doors ask for a key. A look at the opportunities lasts an hour; a wallet already read stays readable */
const FREE = 10;
/** what is paid at the counter -> the door that it belongs to */ const PAID = {
  lock: 'lock',
  launch: 'launch',
  sale: 'sale',
  pocket: 'pocket',
  pact: 'pact',
  question: 'bet',
  agent: 'agent',
};
const AT_ONCE = new Set(['alerts', 'chat']); /* done as soon as this server has said yes; the others say it themselves */
/* what this server refuses behind a closed door. They are routes like the others, so that an address written otherwise (a capital, a slash at the end) meets the same door */
const GATES = [
  ['post', '/api/launch/draft', 'launch'],
  ['post', '/api/bets/stake', 'bet'],
  ['post', '/api/bets/draft', 'bet'],
  ['post', '/api/pockets', 'pocket'],
  ['post', '/api/claims', 'pocket'] /* claiming from a pocket has no door */,
  ['post', '/api/pacts', 'pact'],
  ['post', '/api/agents', 'agent'] /* what an agent does afterwards has no door */,
  ['post', '/api/x/auto/on', 'post'],
  ['post', '/api/x/all/on', 'post'],
  ['post', '/api/x/all/send', 'post'],
  ['post', '/api/x/drops/:id/fund', 'post'] /* linking an X account has no door: it is how one takes the money that a tweet has sent */,
  ['get', '/api/x/pay/:ref', 'post'],
  ['get', '/api/locks/terms', 'lock'],
  ['get', '/api/sales/terms', 'sale'] /* buying from a sale has no door */,
  ['post', '/api/alerts', 'alerts'],
  ['post', '/api/chat/messages', 'chat'],
];
/** DOORS_TRIES of web/.env -> how many free tries each account has */
const triesOf = (env) => {
  const v = String(env.DOORS_TRIES ?? '').trim();
  return /^\d{1,4}$/.test(v) ? Number(v) : FREE;
};
const num = (v, d) => (v !== undefined && v !== '' && Number(v) >= 0 && Number.isFinite(Number(v)) ? Number(v) : d);

function mountDoors(
  app,
  {
    db,
    needUser,
    limiter,
    holder,
    ours = () => null,
    fortPrice = async () => null,
    shown = async () => null /* its price on the market, for the eyes, when the other one is not sure */,
    isAdmin = () => false,
    place = (req) => req.ip,
    env = process.env,
    now = () => Date.now(),
  }
) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS door_passes ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, until INTEGER NOT NULL ); CREATE TABLE IF NOT EXISTS door_seen ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, have INTEGER NOT NULL, at INTEGER NOT NULL ); CREATE TABLE IF NOT EXISTS door_tries ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, door TEXT NOT NULL, ref TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, door, ref) ) WITHOUT ROWID'
  );
  const q = {
    until: db.prepare('SELECT until FROM door_passes WHERE user_id = ?'),
    give: db.prepare('INSERT INTO door_passes (user_id, until) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET until = excluded.until'),
    seen: db.prepare('SELECT * FROM door_seen WHERE user_id = ?'),
    see: db.prepare(
      'INSERT INTO door_seen (user_id, have, at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET have = excluded.have, at = excluded.at'
    ),
    passes: db.prepare('SELECT COUNT(*) n FROM door_passes WHERE until > ?'),
    tried: db.prepare('SELECT COUNT(*) n FROM door_tries WHERE user_id = ?'),
    undo: db.prepare('DELETE FROM door_tries WHERE user_id = ? AND door = ? AND ref = ?'),
    has: db.prepare('SELECT 1 FROM door_tries WHERE user_id = ? AND door = ? AND ref = ?'),
    take: db.prepare('INSERT OR IGNORE INTO door_tries (user_id, door, ref, at) VALUES (?, ?, ?, ?)'),
    people: db.prepare('SELECT COUNT(DISTINCT user_id) n FROM door_tries'),
    root: db.prepare('SELECT COALESCE(parent_id, id) r FROM users WHERE id = ?'),
  };
  const HOLD = Math.floor(num(env.DOORS_HOLD, 50_000));
  const LEAST = num(env.DOORS_PASS_USD, 4);
  const MOST = Math.max(LEAST, num(env.DOORS_PASS_MOST_USD, 20));
  const DAYS = Math.max(1, Math.floor(num(env.DOORS_PASS_DAYS, 30)));
  const named = String(env.DOORS_LIST || '')
    .split(',')
    .map((x) => x.trim())
    .filter((k) => LIST[k]);
  const list = named.length ? named : Object.keys(LIST).filter((k) => k !== 'chat');
  const free = triesOf(env);
  const on = () => env.DOORS !== '0' && HOLD > 0 && !!ours() && !!holder().rule;
  const shuts = (key) => on() && list.includes(key);
  const within = (p, ms) => {
    let t;
    return Promise.race([
      p,
      new Promise((_, no) => {
        t = setTimeout(() => no(new Error('late')), ms);
      }),
    ]).finally(() => clearTimeout(t));
  };
  const each = async () => {
    const p = await within(Promise.resolve(fortPrice()), 4000).catch(() => null);
    return p && p.usd > 0 ? p : within(Promise.resolve(shown()), 3000).catch(() => null);
  };
  /** the thirty days, in dollars: twice what the tokens cost now, between two limits */
  async function passUsd() {
    if (!LEAST) return 0;
    const p = await each();
    return Math.min(MOST, Math.max(LEAST, p && p.usd > 0 ? Math.ceil(2 * HOLD * p.usd * 100) / 100 : 0));
  }
  /** are the doors open for this person? -> { open, by: 'off' | 'pass' | 'hold' | 'silent' | null, have, until } */
  async function state(user, fresh = false) {
    if (!on()) return { open: true, by: 'off', have: null, until: null };
    const root = rootOf(user);
    const p = q.until.get(root);
    const until = p && p.until > now() ? p.until : null;
    let have = null;
    const seen = q.seen.get(root);
    try {
      have = await within(holder().count(holder().ownersOf(user), fresh), 7000);
      if (!seen || seen.have !== have || now() - seen.at > DAY) q.see.run(root, have, now());
    } catch {
      return { open: true, by: until ? 'pass' : 'silent', have: seen ? seen.have : null, until };
    }
    return { open: have >= HOLD || !!until, by: have >= HOLD ? 'hold' : until ? 'pass' : null, have, until };
  }
  /** closed: somebody may have bought a minute ago, so the network is asked again before saying no */
  const asked = new Map();
  const open = async (user) => {
    const s = await state(user);
    const k = rootOf(user);
    if (s.open || now() - (asked.get(k) || 0) < 3000) return s;
    if (asked.size > 20_000) asked.clear();
    asked.set(k, now());
    return state(user, true);
  };
  const words = () => `Hold ${HOLD.toLocaleString('en-US')} $${ours().symbol} to open this door.`;
  const refuse = (res, key) => res.status(403).json({ error: words(), door: key });
  // ---- the free tries ----
  const left = (root) => Math.max(0, free - q.tried.get(root).n);
  const mark = (root, key, ref) => crypto.createHash('sha256').update(`${root}|${key}|${ref}`).digest('base64url').slice(0, 22); // which wallet somebody looked at is not written here
  /** did this account have a key when we last looked? Without asking the network */
  const keyed = (root) => {
    const p = q.until.get(root);
    if (p && p.until > now()) return true;
    const s = q.seen.get(root);
    return !!s && s.have >= HOLD && now() - s.at < 2 * DAY;
  };
  /** one try is used, by any wallet of the account: ref is the thing that was done, and the same thing never counts twice */
  function used(id, key, ref) {
    const x = id ? q.root.get(id) : null;
    const root = x && x.r;
    if (!root || !shuts(key) || !left(root) || keyed(root)) return;
    take(root, key, ref);
  }
  /** what was used a moment ago: the next answers to this account say it, whatever they are about, so that its page counts too (public/js/door.js, which hears it once) */
  const fresh = new Map();
  function take(root, key, ref) {
    if (!q.take.run(root, key, mark(root, key, ref), now()).changes) return;
    if (fresh.size > 20_000) fresh.clear();
    fresh.set(root, { key, at: now() });
  }
  /** may this person do it now, with a key or with a try? */
  async function may(user, key) {
    if (!shuts(key) || left(rootOf(user)) > 0) return true;
    return (await open(user)).open;
  }
  app.use('/api', (req, res, next) => {
    if (!req.account) return next();
    const root = rootOf(req.account);
    const json = res.json.bind(res);
    res.json = (b) => {
      const f = fresh.get(root);
      if (f && (now() - f.at > 40_000 || keyed(root))) fresh.delete(root);
      else if (f && !res.headersSent) res.set('X-Fort-Tries', `${f.key} ${left(root)} ${free}`);
      return json(b);
    };
    return next();
  });

  /** thirty days more. Called by the counter once the network has seen the payment */
  function extend(root) {
    const p = q.until.get(root);
    const from = Math.max(now(), p ? p.until : 0);
    q.give.run(root, from + DAYS * DAY);
    return from + DAYS * DAY;
  }

  for (const [m, path, key] of GATES)
    app[m](path, (req, res, next) => {
      if (!shuts(key) || !req.account) return next();
      const root = rootOf(req.account);
      if (!left(root)) return open(req.account).then((s) => (s.open ? next() : refuse(res, key)), next);
      if (AT_ONCE.has(key)) {
        const json = res.json.bind(res);
        res.json = (b) => {
          if (res.statusCode < 300) used(root, key, `${now()}|${crypto.randomUUID()}`);
          return json(b);
        };
      }
      return next();
    });
  const lim = limiter(60, 60_000);
  app.get('/api/doors', needUser, async (req, res) => {
    const k = rootOf(req.user);
    res.set('Cache-Control', 'no-store');
    if (!lim.check(k)) return res.status(429).json({ error: 'Too many requests. Wait a minute.' });
    lim.hit(k);
    if (!on()) return res.json({ on: false, open: true });
    const o = ours();
    const [s, usd, p] = await Promise.all([
      req.query.fresh === '1' ? state(req.user, true) : open(req.user) /* somebody without the key may have bought it a minute ago */,
      passUsd(),
      each(),
    ]);
    return res.json({
      on: true,
      open: s.open,
      by: s.by,
      have: s.have,
      until: s.until,
      hold: HOLD,
      symbol: o.symbol,
      chainId: o.chainId,
      address: o.address,
      each: p && p.usd > 0 ? p.usd : null,
      list,
      tries: { free, left: left(k) },
      pass: usd ? { usd, days: DAYS } : null,
    });
  });
  /** for a visitor: what the doors ask, and nothing about anybody */
  app.get('/api/doors/open', async (req, res) => {
    const k = place(req);
    res.set('Cache-Control', 'no-store');
    if (!lim.check(k)) return res.status(429).json({ error: 'Too many requests. Wait a minute.' });
    lim.hit(k);
    if (!on()) return res.json({ on: false, open: true });
    const o = ours();
    const p = await each();
    return res.json({
      on: true,
      open: false,
      have: 0,
      hold: HOLD,
      symbol: o.symbol,
      chainId: o.chainId,
      address: o.address,
      each: p && p.usd > 0 ? p.usd : null,
      list,
      tries: { free, left: free },
      pass: null,
    });
  });
  /** for what one looks at (a list, a wallet): null when this person may see it, else the key of the door. ref: the thing that is looked at, which uses a try the first time */
  async function shut(req, key, ref = null) {
    if (!shuts(key)) return null;
    if (!req.account) return key;
    const root = rootOf(req.account);
    if ((await open(req.account)).open) return null;
    if (ref === null || !free) return key;
    if (q.has.get(root, key, mark(root, key, ref))) return null;
    if (!left(root)) return key;
    take(root, key, ref);
    return null;
  }
  /** the free tries, as the counter sees them: a ticket for whatever has a price. The same ref as the section itself (used), so that both count as one */
  const tickets = {
    left: (root, what) => (on() && PAID[what] ? left(root) : 0),
    use: (root, what, ref) => {
      const key = PAID[what];
      if (!on() || !key) return false;
      if (q.has.get(root, key, mark(root, key, ref))) return true;
      if (!left(root)) return false;
      take(root, key, ref);
      return true;
    },
    back: (root, what, ref) => (PAID[what] ? q.undo.run(root, PAID[what], mark(root, PAID[what], ref)).changes : 0),
  };
  return {
    on,
    shuts,
    state,
    open,
    refuse,
    words,
    extend,
    passUsd,
    shut,
    hold: HOLD,
    days: DAYS,
    least: LEAST,
    list: () => (on() ? list : []),
    numbers: () => ({ passes: q.passes.get(now()).n, tried: q.people.get().n }),
    used,
    may,
    left,
    free,
    tickets,
    isAdmin,
  };
}
module.exports = { mountDoors, LIST, GATES, FREE, triesOf };
