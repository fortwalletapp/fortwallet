'use strict';
// Members' chat. One public room. Members pick a public name the first time; nothing else about them is shown.
// Fort Guard (lib/guard.js) checks every message: insults, spam, scams. A removed message is replaced, for everyone,
// by a notice saying whose message was removed and why. Repeat offenders are muted for a while.
const G = require('./guard');

const MAX_LEN = 500;
const PAGE = 100;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NAME_CHANGE_EVERY = 7 * DAY;

function mountChat(app, { db, needUser, fail, limiter, env = process.env }) {
  const q = {
    profile: db.prepare('SELECT * FROM chat_profiles WHERE user_id = ?'),
    byNick: db.prepare('SELECT user_id FROM chat_profiles WHERE nickname = ?'),
    insertProfile: db.prepare('INSERT INTO chat_profiles (user_id, nickname, changed_at) VALUES (?, ?, ?)'),
    renameProfile: db.prepare('UPDATE chat_profiles SET nickname = ?, changed_at = ? WHERE user_id = ?'),
    strike: db.prepare('UPDATE chat_profiles SET strikes = ?, strike_at = ?, muted_until = ? WHERE user_id = ?'),
    insert: db.prepare(
      'INSERT INTO chat_messages (user_id, nickname, body, same_key, created_at, removed, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ),
    sameRecent: db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE user_id = ? AND same_key = ? AND created_at > ?'),
    latest: db.prepare('SELECT * FROM chat_messages ORDER BY id DESC LIMIT ?'),
    changedSince: db.prepare('SELECT * FROM chat_messages WHERE changed_at > ? ORDER BY id ASC LIMIT 500'),
    byId: db.prepare('SELECT * FROM chat_messages WHERE id = ?'),
    remove: db.prepare('UPDATE chat_messages SET removed = ?, changed_at = ? WHERE id = ? AND removed IS NULL'),
    report: db.prepare('INSERT OR IGNORE INTO chat_reports (message_id, user_id, at) VALUES (?, ?, ?)'),
    reportCount: db.prepare('SELECT COUNT(*) AS n FROM chat_reports WHERE message_id = ?'),
    cleanup: db.prepare('DELETE FROM chat_messages WHERE created_at < ?'),
  };
  const postLimit = limiter(6, 30 * 1000); // at most 6 messages per 30 s per member
  const readLimit = limiter(120, MIN);
  const reportLimit = limiter(20, HOUR);

  // Strikes: 3 removals within 24 h mute the member for 1 hour; a further 3 for 24 hours.
  function addStrike(p, now) {
    const fresh = now - p.strike_at > DAY ? 0 : p.strikes;
    const strikes = fresh + 1;
    let muted = p.muted_until;
    if (strikes >= 6) muted = now + DAY;
    else if (strikes >= 3) muted = Math.max(muted, now + HOUR);
    q.strike.run(strikes, now, muted, p.user_id);
    return muted > now ? muted : 0;
  }

  const view = (m, me) => {
    const out = { id: m.id, nick: m.nickname, at: m.created_at, mine: !!me && m.user_id === me };
    if (m.removed) out.removed = m.removed;
    else out.body = m.body;
    return out;
  };

  app.get('/api/chat/me', needUser, (req, res) => {
    const p = q.profile.get(req.user.id);
    res.json({
      nickname: p ? p.nickname : null,
      mutedUntil: p && p.muted_until > Date.now() ? p.muted_until : 0,
      canRenameAt: p ? p.changed_at + NAME_CHANGE_EVERY : 0,
    });
  });

  app.post('/api/chat/nickname', needUser, (req, res) => {
    const nick = String((req.body || {}).nickname || '').trim();
    const bad = G.checkNickname(nick, env);
    if (bad) return fail(res, 400, bad);
    const taken = q.byNick.get(nick);
    if (taken && taken.user_id !== req.user.id) return fail(res, 409, 'This chat name is already taken. Choose another one.');
    const now = Date.now();
    const p = q.profile.get(req.user.id);
    if (!p) q.insertProfile.run(req.user.id, nick, now);
    else {
      if (p.nickname === nick) return res.json({ nickname: nick });
      if (now < p.changed_at + NAME_CHANGE_EVERY)
        return fail(
          res,
          429,
          `You can change your chat name once a week (next change from ${new Date(p.changed_at + NAME_CHANGE_EVERY).toUTCString()}).`
        );
      q.renameProfile.run(nick, now, req.user.id);
    }
    res.json({ nickname: nick });
  });

  // New and changed messages. ?since=<ms> returns everything added or changed (removed) after that moment.
  app.get('/api/chat/messages', needUser, (req, res) => {
    if (!readLimit.check(req.user.id)) return fail(res, 429, 'Too many requests. Slow down.');
    readLimit.hit(req.user.id);
    const since = Number(req.query.since || 0);
    const rows = since > 0 ? q.changedSince.all(since) : q.latest.all(PAGE).reverse();
    res.json({ messages: rows.map((m) => view(m, req.user.id)), now: Date.now() });
  });

  app.post('/api/chat/messages', needUser, (req, res) => {
    const p = q.profile.get(req.user.id);
    if (!p) return fail(res, 400, 'Choose your chat name first.');
    const now = Date.now();
    if (p.muted_until > now)
      return fail(res, 403, `Fort Guard muted you until ${new Date(p.muted_until).toUTCString()} after several removed messages.`);
    const body = String((req.body || {}).body || '')
      .replace(/\r/g, '')
      .trim();
    if (!body) return fail(res, 400, 'Message missing: write something first.');
    if (body.length > MAX_LEN) return fail(res, 400, `Too long: ${body.length} characters (the limit is ${MAX_LEN}).`);
    if (!postLimit.check(req.user.id)) return fail(res, 429, 'Slow down: you are sending messages too fast. Wait a few seconds.');
    postLimit.hit(req.user.id);
    const key = G.sameKey(body);
    const recentSame = key ? q.sameRecent.get(req.user.id, key, now - 10 * MIN).n : 0;
    const verdict = G.check(body, { recentSame }, env);
    if (verdict.action === 'block') return fail(res, 422, verdict.reason); // never stored, never shown to others
    const removed = verdict.action === 'remove' ? verdict.reason : null;
    const r = q.insert.run(req.user.id, p.nickname, removed ? null : body, key, now, removed, now);
    let mutedUntil = 0;
    if (removed) mutedUntil = addStrike(p, now);
    if (Math.random() < 0.02) q.cleanup.run(now - 30 * DAY); // keep 30 days of history
    const m = q.byId.get(Number(r.lastInsertRowid));
    res.json({ message: view(m, req.user.id), removed: removed || null, mutedUntil });
  });

  // Reports: 3 different members reporting the same message hide it.
  app.post('/api/chat/report', needUser, (req, res) => {
    const id = Number((req.body || {}).id);
    const m = Number.isInteger(id) ? q.byId.get(id) : null;
    if (!m) return fail(res, 404, 'This message no longer exists.');
    if (m.user_id === req.user.id) return fail(res, 400, 'You cannot report your own message.');
    if (m.removed) return res.json({ ok: true, hidden: true });
    if (!reportLimit.check(req.user.id)) return fail(res, 429, 'Too many reports. Try again later.');
    reportLimit.hit(req.user.id);
    q.report.run(id, req.user.id, Date.now());
    const n = q.reportCount.get(id).n;
    let hidden = false;
    if (n >= 3) {
      const now = Date.now();
      hidden = q.remove.run('reported by several members.', now, id).changes > 0;
      if (hidden && m.user_id) {
        const p = q.profile.get(m.user_id);
        if (p) addStrike(p, now);
      }
    }
    res.json({ ok: true, hidden, reports: n });
  });
}

module.exports = { mountChat, MAX_LEN };
