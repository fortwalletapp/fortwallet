'use strict';
// Private messages between two people who met in Fort City (or in its chat). What they write is sealed on the device of the one who writes, for the devices of both, and opened there: this server
// carries envelopes that it cannot open, and a copy of its database would not give one word (public/js/whisperlib.js). What it knows: who wrote to whom, and when.
//   - A device has a pair of keys of its own, made by its browser, which never gives the secret one to anybody, not even to the page. This server only keeps the public ones. (It could hand out a
//     wrong public key: the seal protects from who reads the database, not from a server that would lie. SECURITY-MODEL.md says it.)
//   - Since 1 January 2027 a device also gives a second public key (ML-KEM-1024, made against quantum computers), and an envelope of version 2 is closed with both. This server only looks at their size.
//   - To write to somebody one has to have met them: they ride in the town at this moment, or they wrote in the public chat. The first time, they see the name, two messages at most, and choose:
//     answer, or not. One can close one's door to everybody.
//   - Fort Guard reads what arrives on the device that opens it, the only place where it can be read, and hides what looks like a scam.
//   - Whoever reports somebody sends the last messages of that conversation, as their own device opened them, and says so to nobody else. Three people who report the same person: a week of silence.
//   - Nothing stays longer than thirty days.
const crypto = require('node:crypto');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const KEEP = 30 * DAY;
const DEVICES = 5;
const FIRST = 2;
const NEW = 15;
const BIG = 9000;
const BIG2 = 32_000; /* ten devices, each with a box of 1,568 bytes */
const newId = () => crypto.randomBytes(12).toString('base64url');
const okKey = (s) => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(s)) return false;
  const b = Buffer.from(s, 'base64url');
  return b.length === 65 && b[0] === 4;
};
const okBoxes = (x) =>
  !!x.q &&
  typeof x.q === 'object' &&
  !Array.isArray(x.q) &&
  !!x.k &&
  typeof x.k === 'object' &&
  Object.keys(x.q).sort().join() === Object.keys(x.k).sort().join() &&
  Object.values(x.q).every((b) => typeof b === 'string' && /^[A-Za-z0-9_-]{2091}$/.test(b));
const okKem = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{2091}$/.test(s); /* 1,568 bytes */
/** an envelope: { v, e: the key made for it, n: a number used once, c: the sealed words, k: { device: the sealed key of the envelope }, q (version 2): { device: the box of the second lock } } */
const okSeal = (x) =>
  !!x &&
  (x.v === 1 ? x.q === undefined : x.v === 2 && okBoxes(x)) &&
  okKey(x.e) &&
  /^[A-Za-z0-9_-]{16}$/.test(x.n || '') &&
  typeof x.c === 'string' &&
  /^[A-Za-z0-9_-]{20,7000}$/.test(x.c) &&
  !!x.k &&
  typeof x.k === 'object' &&
  !Array.isArray(x.k) &&
  Object.keys(x.k).length >= 1 &&
  Object.keys(x.k).length <= DEVICES * 2 &&
  Object.entries(x.k).every(([d, w]) => /^[A-Za-z0-9_-]{16}$/.test(d) && typeof w === 'string' && /^[A-Za-z0-9_-]{60,70}$/.test(w));

function mountWhispers(
  app,
  { db, needUser, fail, limiter, chat = () => null, town = () => null, badgeOf = () => 0, tell = async () => {}, now = () => Date.now() }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS whisper_keys ( id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, pub TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, seen INTEGER NOT NULL ); CREATE INDEX IF NOT EXISTS whisper_keys_user ON whisper_keys(user_id);
    CREATE TABLE IF NOT EXISTS whisper_threads ( id TEXT PRIMARY KEY, a INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, b INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, state TEXT NOT NULL DEFAULT 'asked', at INTEGER NOT NULL, last INTEGER NOT NULL, a_seen INTEGER NOT NULL DEFAULT 0, b_seen INTEGER NOT NULL DEFAULT 0, UNIQUE (a, b) ); CREATE INDEX IF NOT EXISTS whisper_threads_b ON whisper_threads(b);
    CREATE TABLE IF NOT EXISTS whispers ( id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL REFERENCES whisper_threads(id) ON DELETE CASCADE, who INTEGER NOT NULL, at INTEGER NOT NULL, seal TEXT NOT NULL ); CREATE INDEX IF NOT EXISTS whispers_thread ON whispers(thread, id);
    CREATE TABLE IF NOT EXISTS whisper_blocks ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, other INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY (user_id, other) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS whisper_reports ( id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, other INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, words TEXT NOT NULL, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0 );
    CREATE TABLE IF NOT EXISTS whisper_doors ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, shut INTEGER NOT NULL )`);
  if (
    !db
      .prepare('PRAGMA table_info(whisper_keys)')
      .all()
      .some((c) => c.name === 'kem')
  )
    db.exec('ALTER TABLE whisper_keys ADD COLUMN kem TEXT');
  const q = {
    key: db.prepare('INSERT INTO whisper_keys (id, user_id, pub, at, seen, kem) VALUES (?, ?, ?, ?, ?, ?)'),
    kem: db.prepare('UPDATE whisper_keys SET kem = ? WHERE id = ?'),
    byPub: db.prepare('SELECT * FROM whisper_keys WHERE pub = ?'),
    seen: db.prepare('UPDATE whisper_keys SET seen = ? WHERE id = ?'),
    keys: db.prepare('SELECT id, pub, kem FROM whisper_keys WHERE user_id = ? ORDER BY seen DESC LIMIT ?'),
    trim: db.prepare(
      'DELETE FROM whisper_keys WHERE user_id = ?1 AND id NOT IN (SELECT id FROM whisper_keys WHERE user_id = ?1 ORDER BY seen DESC LIMIT ?2)'
    ),
    of: db.prepare('SELECT * FROM whisper_threads WHERE id = ?'),
    pair: db.prepare('SELECT * FROM whisper_threads WHERE (a = ?1 AND b = ?2) OR (a = ?2 AND b = ?1)'),
    open: db.prepare('INSERT INTO whisper_threads (id, a, b, at, last) VALUES (?, ?, ?, ?, ?)'),
    state: db.prepare('UPDATE whisper_threads SET state = ? WHERE id = ?'),
    last: db.prepare('UPDATE whisper_threads SET last = ? WHERE id = ?'),
    aSeen: db.prepare('UPDATE whisper_threads SET a_seen = ? WHERE id = ?'),
    bSeen: db.prepare('UPDATE whisper_threads SET b_seen = ? WHERE id = ?'),
    mine: db.prepare(
      'SELECT * FROM whisper_threads WHERE (a = ?1 OR b = ?1) AND EXISTS (SELECT 1 FROM whispers w WHERE w.thread = whisper_threads.id) ORDER BY last DESC LIMIT 60'
    ),
    asked: db.prepare('SELECT COUNT(*) n FROM whisper_threads WHERE a = ? AND at > ?'),
    drop: db.prepare('DELETE FROM whisper_threads WHERE id = ?'),
    waiting: db.prepare(
      'SELECT COUNT(*) n FROM whisper_threads t JOIN whispers w ON w.thread = t.id WHERE ((t.a = ?1 AND w.id > t.a_seen AND NOT EXISTS (SELECT 1 FROM whisper_blocks x WHERE (x.user_id = ?1 AND x.other = t.b) OR (x.user_id = t.b AND x.other = ?1))) OR (t.b = ?1 AND w.id > t.b_seen AND NOT EXISTS (SELECT 1 FROM whisper_blocks x WHERE (x.user_id = ?1 AND x.other = t.a) OR (x.user_id = t.a AND x.other = ?1)))) AND w.who != ?1'
    ),
    put: db.prepare('INSERT INTO whispers (thread, who, at, seal) VALUES (?, ?, ?, ?)'),
    read: db.prepare(
      'SELECT * FROM (SELECT id, who, at, seal FROM whispers WHERE thread = ? AND id > ? ORDER BY id DESC LIMIT 80) ORDER BY id'
    ),
    from: db.prepare('SELECT COUNT(*) n FROM whispers WHERE thread = ? AND who = ?'),
    top: db.prepare('SELECT MAX(id) id FROM whispers WHERE thread = ?'),
    unread: db.prepare('SELECT COUNT(*) n FROM whispers WHERE thread = ? AND who != ? AND id > ?'),
    old: db.prepare('DELETE FROM whispers WHERE at < ?'),
    bare: db.prepare('DELETE FROM whisper_threads WHERE last < ?'),
    block: db.prepare('INSERT OR IGNORE INTO whisper_blocks (user_id, other, at) VALUES (?, ?, ?)'),
    unblock: db.prepare('DELETE FROM whisper_blocks WHERE user_id = ? AND other = ?'),
    blocked: db.prepare('SELECT 1 FROM whisper_blocks WHERE user_id = ? AND other = ?'),
    report: db.prepare('INSERT INTO whisper_reports (user_id, other, words, at) VALUES (?, ?, ?, ?)'),
    reporters: db.prepare('SELECT COUNT(DISTINCT user_id) n FROM whisper_reports WHERE other = ? AND at > ?'),
    blockers: db.prepare('SELECT COUNT(*) n FROM whisper_blocks WHERE other = ? AND at > ?'),
    door: db.prepare('SELECT shut FROM whisper_doors WHERE user_id = ?'),
    shut: db.prepare('INSERT INTO whisper_doors (user_id, shut) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET shut = excluded.shut'),
    user: db.prepare('SELECT id FROM users WHERE id = ?'),
  };
  const lim = {
    read: limiter(150, MIN),
    send: limiter(20, MIN),
    act: limiter(40, MIN),
    day: limiter(800, DAY) /* envelopes that a day can add: what nobody can read must not fill the disk */,
  };
  const pass = (k, req, res) => {
    const id = req.user.id;
    if (!lim[k].check(id)) {
      fail(res, 429, 'Slow down: you are sending messages too fast. Wait a few seconds.');
      return false;
    }
    lim[k].hit(id);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  const other = (t, me) => (t.a === me ? t.b : t.a);
  const seenBy = (t, me) => (t.a === me ? t.a_seen : t.b_seen);
  const closed = (id) => !!(q.door.get(id) || {}).shut;
  const apart = (x, y) => !!q.blocked.get(x, y) || !!q.blocked.get(y, x);
  /** how somebody is shown to the person they talk with */
  const face = (id) => {
    const c = town();
    const w = c ? c.look(id) : {};
    return { nick: (chat() && chat().nick(id)) || null, face: w.who || null, badge: badgeOf(id), ...(w.rider ? { rider: w.rider } : {}) };
  };
  const said = (t, me) => {
    const o = other(t, me);
    return {
      id: t.id,
      ...face(o),
      state: apart(me, o) ? 'shut' : t.state === 'open' ? 'open' : t.a === me ? 'asked' : 'ask',
      last: t.last,
      unread: q.unread.get(t.id, me, seenBy(t, me)).n,
    };
  };
  const find = (req, res) => {
    const t = q.of.get(String(req.params.id));
    if (!t || (t.a !== req.user.id && t.b !== req.user.id)) {
      fail(res, 404, 'This conversation does not exist any more.');
      return null;
    }
    return t;
  };
  /** how many messages wait for somebody, all conversations together */ const waiting = (id) => q.waiting.get(id).n;
  const told = new Map();
  let swept = 0;
  const sweep = () => {
    const t = now();
    if (t - swept < HOUR) return;
    swept = t;
    q.old.run(t - KEEP);
    q.bare.run(t - KEEP);
    if (told.size > 5000) told.clear();
  };

  app.get('/api/whispers', needUser, (req, res) => {
    if (!pass('read', req, res)) return undefined;
    sweep();
    const me = req.user.id;
    return res.json({
      you: crypto
        .createHash('sha256')
        .update(`whisper|${me}`)
        .digest('base64url')
        .slice(0, 16) /* the name of this account on the device, which may hold the keys of several */,
      list: q.mine
        .all(me)
        .map((t) => said(t, me))
        .filter((t) => t.state !== 'shut'),
      shut: closed(me),
      named: !!(chat() && chat().ready(me)),
    });
  });
  /** this device can open envelopes: its public key */
  app.post('/api/whispers/key', needUser, (req, res) => {
    if (!pass('act', req, res)) return undefined;
    const { pub, kem } = req.body || {};
    if (!okKey(pub) || (kem !== undefined && !okKem(kem))) return fail(res, 400, 'This is not a key.');
    const t = now();
    const me = req.user.id;
    const old = q.byPub.get(pub);
    if (old && old.user_id !== me) return fail(res, 409, 'This key belongs to somebody else.');
    const id = old ? old.id : newId();
    if (old) {
      q.seen.run(t, id);
      if (kem && old.kem !== kem) q.kem.run(kem, id);
    } else {
      q.key.run(id, me, pub, t, t, kem || null);
      q.trim.run(me, DEVICES);
    }
    return res.json({ id });
  });
  app.post('/api/whispers/door', needUser, (req, res) => {
    if (!pass('act', req, res)) return undefined;
    q.shut.run(req.user.id, (req.body || {}).shut === true ? 1 : 0);
    return res.json({ shut: closed(req.user.id) });
  });
  /** a conversation with somebody who rides now ({ rider }), or who wrote in the chat ({ message }) */
  app.post('/api/whispers/open', needUser, (req, res) => {
    if (!pass('act', req, res)) return undefined;
    const me = req.user.id;
    const b = req.body || {};
    const c = chat();
    if (!c || !c.ready(me)) return fail(res, 403, 'Choose your chat name first.');
    const o = b.rider ? town() && town().rootOf(String(b.rider)) : c.authorOf(Number(b.message));
    if (!o || !q.user.get(o)) return fail(res, 404, 'This person has just left.');
    if (o === me) return fail(res, 400, 'This is you.');
    if (q.blocked.get(me, o)) q.unblock.run(me, o);
    /* writing to somebody opens one's own door to them again */ let t = q.pair.get(me, o);
    if (!t && (closed(o) || q.blocked.get(o, me))) return fail(res, 403, 'This person does not take private messages.');
    if (!t) {
      const at = now();
      if (q.asked.get(me, at - DAY).n >= NEW) return fail(res, 429, 'You wrote to many new people today. Try again tomorrow.');
      const id = newId();
      q.open.run(id, me, o, at, at);
      t = q.of.get(id);
    }
    return res.json(said(t, me));
  });
  app.get('/api/whispers/:id', needUser, (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const t = find(req, res);
    if (!t) return undefined;
    const me = req.user.id;
    const o = other(t, me);
    const after = Number(req.query.after) || 0;
    const l = q.read.all(t.id, Number.isInteger(after) && after > 0 ? after : 0);
    const top = (q.top.get(t.id) || {}).id || 0;
    if (top > seenBy(t, me)) (t.a === me ? q.aSeen : q.bSeen).run(top, t.id);
    return res.json({
      ...said(q.of.get(t.id), me),
      list: l.map((x) => ({ id: x.id, mine: x.who === me, at: x.at, seal: JSON.parse(x.seal) })),
      keys: { theirs: q.keys.all(o, DEVICES), mine: q.keys.all(me, DEVICES) },
      left: t.state === 'open' || t.b === me ? null : Math.max(0, FIRST - q.from.get(t.id, me).n),
    });
  });
  app.post('/api/whispers/:id', needUser, async (req, res) => {
    if (!pass('send', req, res) || !pass('day', req, res)) return undefined;
    const t = find(req, res);
    if (!t) return undefined;
    const me = req.user.id;
    const o = other(t, me);
    const { seal } = req.body || {};
    const c = chat();
    const m = c ? c.muted(me) : 0;
    if (m) return fail(res, 403, `Fort Guard muted you until ${new Date(m).toUTCString()} after several removed messages.`);
    if (apart(me, o)) return fail(res, 403, 'This person does not take private messages.');
    if (!okSeal(seal) || JSON.stringify(seal).length > (seal.v === 2 ? BIG2 : BIG))
      return fail(res, 400, 'This message could not be sealed. Reload the page and try again.');
    if (t.state !== 'open') {
      if (t.b === me) q.state.run('open', t.id); /* an answer opens the door */
      else if (q.from.get(t.id, me).n >= FIRST) return fail(res, 403, 'Wait for an answer before you write again.');
    }
    const at = now();
    const clean = { v: seal.v, e: seal.e, n: seal.n, c: seal.c, k: seal.k, ...(seal.v === 2 ? { q: seal.q } : {}) };
    const r = q.put.run(t.id, me, at, JSON.stringify(clean));
    q.last.run(at, t.id);
    const id = Number(r.lastInsertRowid);
    if (seenBy(t, me) < id) (t.a === me ? q.aSeen : q.bSeen).run(id, t.id);
    const k = `${o}|${t.id}`;
    const w = town();
    if (at - (told.get(k) || 0) > 20 * MIN && !(w && w.look(o).rider)) {
      told.set(k, at);
      tell(o, 'whisper', { name: (c && c.nick(me)) || 'Fort City' }, `/app/world?talk=${t.id}`).catch(() => {});
    }
    return res.json({ id, at, state: said(q.of.get(t.id), me).state });
  });
  app.post('/api/whispers/:id/accept', needUser, (req, res) => {
    if (!pass('act', req, res)) return undefined;
    const t = find(req, res);
    if (!t) return undefined;
    if (t.b === req.user.id && t.state !== 'open') q.state.run('open', t.id);
    return res.json(said(q.of.get(t.id), req.user.id));
  });
  app.post('/api/whispers/:id/block', needUser, (req, res) => {
    if (!pass('act', req, res)) return undefined;
    const t = find(req, res);
    if (!t) return undefined;
    const me = req.user.id;
    const o = other(t, me);
    /* who never wrote to me did nothing to me: my closed door says nothing about them */ q.block.run(
      me,
      o,
      q.from.get(t.id, o).n ? now() : 0
    );
    if (q.blockers.get(o, now() - DAY).n >= 6 && chat()) chat().mute(o, now() + DAY);
    return res.json({ ok: true });
  });
  /** what is reported is what this person's own device opened: words that they choose to send */
  app.post('/api/whispers/:id/report', needUser, (req, res) => {
    if (!pass('act', req, res)) return undefined;
    const t = find(req, res);
    if (!t) return undefined;
    const me = req.user.id;
    const o = other(t, me);
    const words = String((req.body || {}).words || '')
      .slice(0, 4000)
      .trim();
    if (!words || !q.from.get(t.id, o).n) return fail(res, 400, 'Nothing to report.');
    q.report.run(me, o, words, now());
    q.block.run(me, o, now());
    if (q.reporters.get(o, now() - 7 * DAY).n >= 3 && chat()) chat().mute(o, now() + 7 * DAY);
    return res.json({ ok: true });
  });
  return { waiting, okSeal, okKey, okKem };
}
module.exports = { mountWhispers, okSeal, okKey, okKem, FIRST, NEW };
