'use strict';
// The chat of Fort Wallet: one public room, the same one in Fort City (on its map, and in the balloons that cross the town) and on its own page. Members write; whoever visits the town can read
// what was written since then. Members pick a public name the first time; nothing else about them is shown, except the figure they chose in the town and their badge: never an email, an address, an amount.
// Fort Guard (public/js/guardlib.js) reads every message before anybody else: secret words, scams, insults, spam. A removed message is replaced, for everyone, by a notice saying whose message was
// removed and why. Repeat offenders are muted for a while. Fort Guard also speaks: it says again and again that nobody from Fort Wallet writes to people, and it answers those who ask for help,
// because thieves read the chat to find them.
// The tokens that a message names get a card with their price (lib/mentions.js). The address of a wallet is refused: "send it here" is how people get robbed.
const { rootOf } = require('./wallets');
const G = require('./guard');
const L = require('../public/js/talklib');

const MAX_LEN = L.MOST;
const PAGE = 100;
const TOWN = 40;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NAME_CHANGE_EVERY = 7 * DAY;
/** what Fort Guard says by itself. Fixed sentences, so that each page shows them in the language of who reads */
const SAID = {
  care: 'A reminder from Fort Guard: Fort Wallet never writes to anybody, here or in private, and never asks for a key or 12 words. The people here are users like you. Be careful with what they propose.',
  help: 'Do you need help? The real answers are on the page Questions, and in the menu, under Security. Whoever offers to help you in private is a thief: never give a key or your 12 words to anybody.',
};
const BOT = 'Fort Guard';

function mountChat(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    place = (req) => req.ip,
    mentions = null,
    town = () => null /* lib/city.js: who rides, and what they look like */,
    badgeOf = () => 0,
    env = process.env,
    now = () => Date.now(),
  }
) {
  const has = (t, c) =>
    db
      .prepare(`PRAGMA table_info(${t})`)
      .all()
      .some((x) => x.name === c);
  if (!has('chat_messages', 'refs')) db.exec('ALTER TABLE chat_messages ADD COLUMN refs TEXT');
  if (!has('chat_messages', 'open')) db.exec('ALTER TABLE chat_messages ADD COLUMN open INTEGER NOT NULL DEFAULT 0');
  /* what was written before the town could be read by visitors stays between members */ if (!has('chat_messages', 'bot'))
    db.exec('ALTER TABLE chat_messages ADD COLUMN bot TEXT');
  if (!has('chat_profiles', 'rules')) db.exec('ALTER TABLE chat_profiles ADD COLUMN rules INTEGER NOT NULL DEFAULT 0');
  const q = {
    profile: db.prepare('SELECT * FROM chat_profiles WHERE user_id = ?'),
    byNick: db.prepare('SELECT user_id FROM chat_profiles WHERE nickname = ?'),
    insertProfile: db.prepare('INSERT INTO chat_profiles (user_id, nickname, changed_at) VALUES (?, ?, ?)'),
    renameProfile: db.prepare('UPDATE chat_profiles SET nickname = ?, changed_at = ? WHERE user_id = ?'),
    rules: db.prepare('UPDATE chat_profiles SET rules = ? WHERE user_id = ?'),
    strike: db.prepare('UPDATE chat_profiles SET strikes = ?, strike_at = ?, muted_until = ? WHERE user_id = ?'),
    insert: db.prepare(
      'INSERT INTO chat_messages (user_id, nickname, body, same_key, created_at, removed, changed_at, refs, open, bot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
    ),
    sameRecent: db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE user_id = ? AND same_key = ? AND created_at > ?'),
    latest: db.prepare('SELECT * FROM chat_messages ORDER BY id DESC LIMIT ?'),
    latestTown: db.prepare('SELECT * FROM chat_messages WHERE open = 1 AND removed IS NULL ORDER BY id DESC LIMIT ?'),
    changedSince: db.prepare('SELECT * FROM chat_messages WHERE changed_at > ? ORDER BY id ASC LIMIT 500'),
    last: db.prepare('SELECT changed_at FROM chat_messages ORDER BY changed_at DESC LIMIT 1'),
    byId: db.prepare('SELECT * FROM chat_messages WHERE id = ?'),
    remove: db.prepare('UPDATE chat_messages SET removed = ?, changed_at = ? WHERE id = ? AND removed IS NULL'),
    report: db.prepare('INSERT OR IGNORE INTO chat_reports (message_id, user_id, at) VALUES (?, ?, ?)'),
    reportCount: db.prepare(
      'SELECT COUNT(*) AS n FROM chat_reports r JOIN users u ON u.id = r.user_id WHERE r.message_id = ? AND u.created_at <= ?'
    ) /* accounts made this morning to make somebody silent do not count: a day is asked */,
    cleanup: db.prepare('DELETE FROM chat_messages WHERE created_at < ?'),
    said: db.prepare('SELECT MAX(created_at) at FROM chat_messages WHERE bot = ?'),
    people: db.prepare('SELECT COUNT(*) n FROM chat_messages WHERE bot IS NULL AND removed IS NULL AND created_at > ?'),
    age: db.prepare('SELECT created_at FROM users WHERE id = ?'),
    pushed: db.prepare('SELECT COUNT(*) n FROM chat_messages WHERE created_at > ? AND refs LIKE ?'),
    pushedBy: db.prepare('SELECT COUNT(*) n FROM chat_messages WHERE user_id = ? AND created_at > ? AND refs LIKE ?'),
  };
  const postLimit = limiter(6, 30 * 1000);
  /* at most 6 messages per 30 s per member */ const youngLimit = limiter(12, 10 * MIN);
  /* and 12 in ten minutes on the first day of an account */ const dayLimit = limiter(400, DAY);
  const SINCE = Math.max(0, Number(env.CHAT_REPORT_HOURS ?? 24)) * HOUR;
  const readLimit = limiter(120, MIN);
  const reportLimit = limiter(20, HOUR);
  const priceLimit = limiter(40, MIN);

  // Strikes: 3 removals within 24 h mute the member for 1 hour; a further 3 for 24 hours.
  function addStrike(p, t) {
    const fresh = t - p.strike_at > DAY ? 0 : p.strikes;
    const strikes = fresh + 1;
    let muted = p.muted_until;
    if (strikes >= 6) muted = t + DAY;
    else if (strikes >= 3) muted = Math.max(muted, t + HOUR);
    q.strike.run(strikes, t, muted, p.user_id);
    return muted > t ? muted : 0;
  }
  const tagsOf = (m) => {
    try {
      return JSON.parse(m.refs || '[]');
    } catch {
      return [];
    }
  }; /* [[mention, card]] */
  const view = (m, me) => {
    const out = { id: m.id, nick: m.nickname, at: m.created_at, mine: !!me && m.user_id === me };
    if (m.bot) out.bot = m.bot;
    if (m.removed) {
      out.removed = m.removed;
      return out;
    }
    out.body = m.body;
    const t = tagsOf(m);
    if (t.length) out.tags = t;
    const c = town();
    if (c && m.user_id) {
      const w = c.look(m.user_id);
      out.face = w.who;
      if (w.rider) out.rider = w.rider;
    }
    if (m.user_id) out.badge = badgeOf(m.user_id);
    return out;
  };
  const mutedOf = (p) => (p && p.muted_until > now() ? p.muted_until : 0);
  const mine = (id) => {
    const p = q.profile.get(id);
    return {
      nickname: p ? p.nickname : null,
      rules: !!(p && p.rules),
      mutedUntil: mutedOf(p),
      canRenameAt: p ? p.changed_at + NAME_CHANGE_EVERY : 0,
      badge: badgeOf(id),
    };
  };

  app.get('/api/chat/me', needUser, (req, res) => res.json(mine(req.user.id)));

  app.post('/api/chat/nickname', needUser, (req, res) => {
    const nick = String((req.body || {}).nickname || '').trim();
    const agreed = (req.body || {}).rules === true;
    const bad = G.checkNickname(nick, env);
    if (bad) return fail(res, 400, bad);
    const taken = q.byNick.get(nick);
    if (taken && taken.user_id !== req.user.id) return fail(res, 409, 'This chat name is already taken. Choose another one.');
    const t = now();
    const p = q.profile.get(req.user.id);
    if (!p)
      q.insertProfile.run(
        req.user.id,
        nick,
        t
      ); /* the same name serves the profile (public/js/people.js): the rules are asked before one writes, not before one has a name */
    else if (p.nickname !== nick) {
      if (t < p.changed_at + NAME_CHANGE_EVERY)
        return fail(
          res,
          429,
          `You can change your chat name once a week (next change from ${new Date(p.changed_at + NAME_CHANGE_EVERY).toUTCString()}).`
        );
      q.renameProfile.run(nick, t, req.user.id);
    }
    if (agreed) q.rules.run(1, req.user.id);
    if (town()) town().called(req.user.id);
    return res.json(mine(req.user.id));
  });
  /** those who had a name before the rules were written */
  app.post('/api/chat/rules', needUser, (req, res) => {
    q.rules.run(1, req.user.id);
    return res.json(mine(req.user.id));
  });

  // New and changed messages. ?since=<ms> returns everything added or changed (removed) after that moment.
  app.get('/api/chat/messages', needUser, (req, res) => {
    if (!readLimit.check(req.user.id)) return fail(res, 429, 'Too many requests. Slow down.');
    readLimit.hit(req.user.id);
    const since = Number(req.query.since || 0);
    const rows = since > 0 ? q.changedSince.all(since) : q.latest.all(PAGE).reverse();
    return res.json({ messages: rows.map((m) => view(m, req.user.id)), now: now() });
  });
  /** the same room, seen from the town by anybody: what was written since it can be read there */
  app.get('/api/chat/town', (req, res) => {
    const me = req.account ? rootOf(req.account) : null;
    const who = me || place(req);
    if (!readLimit.check(who)) return fail(res, 429, 'Too many requests. Slow down.');
    readLimit.hit(who);
    res.set('Cache-Control', 'no-store');
    const since = Number(req.query.since || 0);
    const rows = since > 0 ? q.changedSince.all(since).filter((m) => m.open) : q.latestTown.all(TOWN).reverse();
    return res.json({ messages: rows.map((m) => view(m, me)), now: now(), ...(me ? { me: mine(me) } : {}) });
  });
  /** the price of the tokens on the screen, as it is now */
  app.get('/api/chat/prices', async (req, res) => {
    const who = place(req);
    if (!priceLimit.check(who)) return fail(res, 429, 'Too many requests. Slow down.');
    priceLimit.hit(who);
    const keys = String(req.query.k || '')
      .split(',')
      .filter((k) => /^(px:[A-Z0-9]{1,12}|\d{1,9}:[0-9A-Za-z]{20,60})$/.test(k))
      .slice(0, 24);
    res.set('Cache-Control', 'public, max-age=8');
    try {
      return res.json(mentions && keys.length ? await mentions.prices(keys) : {});
    } catch {
      return fail(res, 502, 'The market does not answer right now. Try again in a moment.');
    }
  });

  /** the cards of the tokens that a message names. An address that is not a token is refused */
  async function tags(body, id) {
    const refs = L.refs(body);
    const out = [];
    if (!refs.length) return out;
    const t = now();
    const young = t - ((q.age.get(id) || {}).created_at || 0) < 2 * DAY;
    if (refs.filter((r) => L.kind(r) !== 'sym').length > L.REFS)
      throw Object.assign(new Error(`At most ${L.REFS} addresses of tokens in one message.`), { status: 422 });
    for (const r of refs) {
      const address = L.kind(r) !== 'sym';
      if (!address && out.length >= L.REFS) continue;
      let c = null;
      try {
        const look = mentions ? mentions.look(r) : null;
        c = address
          ? await look
          : await Promise.race([
              look,
              new Promise((ok) => {
                setTimeout(ok, 2500, null).unref();
              }),
            ]); /* a name: the message does not wait for a slow market, it goes without its card */
      } catch {
        if (address)
          throw Object.assign(new Error('Fort Guard cannot check this address right now. Try again in a moment.'), { status: 503 });
      }
      if (!c && address)
        throw Object.assign(
          new Error(
            'Fort Guard did not publish this: it is not the address of a token. The address of a wallet cannot be written here, because "send it to this address" is how people get robbed. To be paid, use the page Ask.'
          ),
          { status: 422 }
        );
      if (!c) continue;
      if (address) {
        const like = `%"${c.k}"%`;
        if (q.pushedBy.get(id, t - HOUR, like).n >= 3 || (young && q.pushed.get(t - HOUR / 2, like).n >= 6))
          throw Object.assign(new Error('This token was named again and again: wait an hour before you write its address again.'), {
            status: 429,
          });
      }
      if (!out.some((x) => x[1].k === c.k)) out.push([L.key(r), c]);
    }
    return out;
  }
  const speak = (code) => {
    const t = now();
    q.insert.run(null, BOT, SAID[code], null, t, null, t, null, code);
  };
  /** after what somebody wrote: the answer to a cry for help, or a reminder when people have talked for a while */
  function watch(body) {
    const t = now();
    const since = (c) => t - (q.said.get(c).at || 0);
    if (G.asksHelp(body)) {
      if (since('help') > 4 * MIN) speak('help');
      return;
    }
    const quiet = Math.min(since('care'), since('help'));
    if (quiet > 30 * MIN && q.people.get(t - quiet).n >= 15) speak('care');
  }

  app.post('/api/chat/messages', needUser, async (req, res) => {
    const id = req.user.id;
    const p = q.profile.get(id);
    if (!p) return fail(res, 400, 'Choose your chat name first.');
    if (!p.rules) return fail(res, 403, 'Read the rules of the chat, and tick the box.');
    const t = now();
    if (p.muted_until > t)
      return fail(res, 403, `Fort Guard muted you until ${new Date(p.muted_until).toUTCString()} after several removed messages.`);
    const body = String((req.body || {}).body || '')
      .replace(/\r/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!body) return fail(res, 400, 'Message missing: write something first.');
    if (body.length > MAX_LEN) return fail(res, 400, `Too long: ${body.length} characters (the limit is ${MAX_LEN}).`);
    const young = t - ((q.age.get(id) || {}).created_at || 0) < DAY;
    if (!postLimit.check(id) || !dayLimit.check(id) || (young && !youngLimit.check(id)))
      return fail(res, 429, 'Slow down: you are sending messages too fast. Wait a few seconds.');
    postLimit.hit(id);
    dayLimit.hit(id);
    if (young) youngLimit.hit(id);
    const key = G.sameKey(body);
    const recentSame = key ? q.sameRecent.get(id, key, t - 10 * MIN).n : 0;
    const verdict = G.check(body, { recentSame }, env);
    if (verdict.action === 'block') return fail(res, 422, verdict.reason); // never stored, never shown to others
    const removed = verdict.action === 'remove' ? verdict.reason : null;
    let refs = [];
    if (!removed) {
      try {
        refs = await tags(body, id);
      } catch (e) {
        return fail(res, e.status || 502, e.status ? e.message : 'The market does not answer right now. Try again in a moment.');
      }
    }
    const at = now();
    const r = q.insert.run(id, p.nickname, removed ? null : body, key, at, removed, at, refs.length ? JSON.stringify(refs) : null, null);
    let mutedUntil = 0;
    if (removed) mutedUntil = addStrike(p, at);
    else watch(body);
    if (Math.random() < 0.02) q.cleanup.run(at - 30 * DAY); // keep 30 days of history
    return res.json({ message: view(q.byId.get(Number(r.lastInsertRowid)), id), removed: removed || null, mutedUntil });
  });

  // Reports: 3 different members reporting the same message hide it (members for a day at least).
  app.post('/api/chat/report', needUser, (req, res) => {
    const id = Number((req.body || {}).id);
    const m = Number.isInteger(id) ? q.byId.get(id) : null;
    if (!m) return fail(res, 404, 'This message no longer exists.');
    if (m.bot) return fail(res, 400, 'Fort Guard wrote this one.');
    if (m.user_id === req.user.id) return fail(res, 400, 'You cannot report your own message.');
    if (m.removed) return res.json({ ok: true, hidden: true });
    if (!reportLimit.check(req.user.id)) return fail(res, 429, 'Too many reports. Try again later.');
    reportLimit.hit(req.user.id);
    q.report.run(id, req.user.id, now());
    const n = q.reportCount.get(id, now() - SINCE).n;
    let hidden = false;
    if (n >= 3) {
      const t = now();
      hidden = q.remove.run('reported by several members.', t, id).changes > 0;
      if (hidden && m.user_id) {
        const p = q.profile.get(m.user_id);
        if (p) addStrike(p, t);
      }
    }
    return res.json({ ok: true, hidden, reports: n });
  });
  return {
    /** the last moment when something changed in the room */ at: () => (q.last.get() || {}).changed_at || 0,
    nick: (id) => (q.profile.get(id) || {}).nickname || null,
    ready: (id) => {
      const p = q.profile.get(id);
      return !!(p && p.rules);
    },
    muted: (id) => mutedOf(q.profile.get(id)),
    authorOf: (n) => {
      const m = Number.isInteger(n) ? q.byId.get(n) : null;
      return m && !m.bot && !m.removed ? m.user_id : null;
    },
    mute: (id, until) => {
      const p = q.profile.get(id);
      if (p) q.strike.run(p.strikes, now(), Math.max(p.muted_until, until), id);
    },
  };
}

module.exports = { mountChat, MAX_LEN, SAID, BOT };
