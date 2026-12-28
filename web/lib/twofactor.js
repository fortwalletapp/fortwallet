'use strict';
// The login code: a second lock that each person chooses, or not. When it is on, a login from a device the account does not know asks
// for the 6 digits of an authenticator app (Google Authenticator, Microsoft Authenticator, 2FAS, the iPhone's Passwords app: RFC 6238).
//   - The secret is made here, shown once, and kept encrypted with a key made from the person's login key: a stolen copy of the
//     database gives no codes, and neither can we read it once they have logged in.
//   - A code works once, for about 90 seconds. Five wrong ones end the try, and the tries are counted per account.
//   - Phone lost: the 12 words open the account again (page "Recover") and switch the code off. Nobody here can switch it off for someone.
//   - The owner is told when their right password was typed somewhere and the code did not follow: that password is no longer a secret.
// What it stops: a stolen password alone. What it does not stop: a fake site that asks for the code too, at the same moment.
const crypto = require('node:crypto');
const STEP = 30_000;
const MIN = 60_000;
const DAY = 86_400_000;
const TRUST = 90 * DAY;
const TRIES = 5;
const LIFE = 5 * MIN;
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(buf) {
  let bits = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) out += ABC[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
/** the 6 digits of one half minute (RFC 4226 with SHA-1, what every app understands) */
function codeAt(secret, step) {
  const m = Buffer.alloc(8);
  m.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', secret).update(m).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** the half minute this code belongs to, never one already used; 0 for a wrong code. One before and one after: clocks are not perfect */
function match(secret, code, last, now) {
  const t = Math.floor(now / STEP);
  let found = 0;
  const given = Buffer.from(String(code));
  if (given.length !== 6) return 0;
  for (const s of [t - 1, t, t + 1]) if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, s)), given) && s > last && !found) found = s;
  return found;
}
const keyOf = (auth, salt, id) =>
  Buffer.from(crypto.hkdfSync('sha256', Buffer.from(auth, 'hex'), salt, `fortwallet login code v1|${id}`, 32));
function seal(secret, auth, id) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyOf(auth, salt, id), iv);
  const body = Buffer.concat([c.update(secret), c.final()]);
  return [salt, iv, body, c.getAuthTag()].map((x) => x.toString('base64url')).join('.');
}
function unseal(box, auth, id) {
  try {
    const [salt, iv, body, tag] = String(box)
      .split('.')
      .map((x) => Buffer.from(x, 'base64url'));
    const d = crypto.createDecipheriv('aes-256-gcm', keyOf(auth, salt, id), iv, { authTagLength: 16 });
    d.setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]);
  } catch {
    return null;
  }
}
/** "482 913" or "482913", as typed; null for anything else */
const tidy = (c) => {
  const x = String(c ?? '').replace(/[\s-]/g, '');
  return /^\d{6}$/.test(x) ? x : null;
};

function mountTwoFactor(
  app,
  { db, needUser, fail, S, log, ip, startSession, cookieOpts, tell = async () => {}, known = () => false, now = () => Date.now() }
) {
  const q = {
    get: db.prepare('SELECT * FROM login_codes WHERE user_id = ?'),
    del: db.prepare('DELETE FROM login_codes WHERE user_id = ?'),
    on: db.prepare(
      "INSERT INTO login_codes (user_id, state, box, last_step, since) VALUES (?, 'on', ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET state = 'on', box = excluded.box, last_step = excluded.last_step, since = excluded.since"
    ),
    no: db.prepare(
      "INSERT INTO login_codes (user_id, state, box, last_step, since) VALUES (?, 'no', NULL, 0, ?) ON CONFLICT(user_id) DO UPDATE SET since = excluded.since WHERE login_codes.state != 'on'"
    ),
    used: db.prepare('UPDATE login_codes SET last_step = ?1 WHERE user_id = ?2 AND last_step < ?1'),
    rebox: db.prepare('UPDATE login_codes SET box = ? WHERE user_id = ?'),
    dev: db.prepare('SELECT * FROM devices WHERE token_hash = ? AND user_id = ? AND seen_at > ?'),
    addDev: db.prepare('INSERT INTO devices (token_hash, user_id, at, seen_at, ua) VALUES (?, ?, ?, ?, ?)'),
    seen: db.prepare('UPDATE devices SET seen_at = ? WHERE token_hash = ?'),
    devs: db.prepare('SELECT * FROM devices WHERE user_id = ? AND seen_at > ? ORDER BY seen_at DESC'),
    forget: db.prepare('DELETE FROM devices WHERE user_id = ?'),
    forgetOthers: db.prepare('DELETE FROM devices WHERE user_id = ? AND token_hash != ?'),
    forgetOne: db.prepare('DELETE FROM devices WHERE token_hash = ? AND user_id = ?'),
    old: db.prepare('DELETE FROM devices WHERE seen_at < ?'),
    trim: db.prepare(
      'DELETE FROM devices WHERE user_id = ?1 AND token_hash NOT IN (SELECT token_hash FROM devices WHERE user_id = ?1 ORDER BY seen_at DESC LIMIT 20)'
    ),
    mark: db.prepare('UPDATE sessions SET device = ? WHERE token_hash = ?'),
    ofSession: db.prepare('SELECT device FROM sessions WHERE token_hash = ?'),
    others: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?'),
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
  };
  const tickets = new Map();
  const fresh = new Map();
  const warned = new Map(); // logins waiting for their code; secrets shown and not confirmed yet; when we last warned someone
  const hour = S.limiter(10, 60 * MIN);
  const day = S.limiter(20, DAY);
  const place = S.limiter(40, 15 * MIN);
  const keys = S.limiter(10, 15 * MIN); // wrong codes per account, per place, and password checks here
  const row = (id) => {
    const r = q.get.get(id);
    return r && r.state === 'on' ? r : null;
  };
  const name = (id) => `fw_device_${id}`;
  const devOpts = { ...cookieOpts, maxAge: TRUST };
  const carried = (req, id) => {
    const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name(id)}=([A-Za-z0-9_-]{20,})`));
    return m ? S.sha256(m[1]) : null;
  };
  const agent = (req) => String(req.get('user-agent') || '').slice(0, 300);
  /** this device will not be asked for a code again, for 90 days after its last login */
  function trust(res, id, req) {
    const t = S.newToken();
    const h = S.sha256(t);
    q.addDev.run(h, id, now(), now(), agent(req));
    q.trim.run(id);
    res.cookie(name(id), t, devOpts);
    return h;
  }
  const sweep = () => {
    for (const [k, v] of tickets) if (v.exp < now()) tickets.delete(k);
    for (const [k, v] of fresh) if (v.exp < now()) fresh.delete(k);
  };

  /** at most one message of a kind every six hours */
  function warn(id, code) {
    const k = `${id}|${code}`;
    if (now() - (warned.get(k) || 0) < 6 * 60 * MIN) return;
    if (warned.size > 50_000) warned.clear();
    warned.set(k, now());
    tell(id, code, {}, '/app/settings').catch(() => {});
  }
  const waits = new Map();
  const wrongs = new Map(); // right passwords that wait for their code, by account and place; wrong codes in a row, by account
  function look() {
    for (const [k, x] of waits)
      if (now() - x.at > 10 * MIN) {
        waits.delete(k);
        warn(x.id, 'code_left');
      }
  }
  setInterval(look, MIN).unref();
  const asked = new Map();
  const note = (id, req) => {
    if (waits.size > 50_000) waits.clear();
    waits.set(`${id}|${ip(req)}`, { id, at: now() });
    if (now() - (asked.get(id) || 0) < MIN) return;
    if (asked.size > 50_000) asked.clear();
    asked.set(id, now());
    log(id, 'code_asked', req);
  }; // one line a minute: a loop does not fill the disk
  /** The password was right. Can this login go on? { ok, device }, or { ticket }: then a code is needed, and nothing of the account is given before it.
   *  `can`: the page that asks knows how to ask for a code. If not: { ask }. */
  function gate(u, auth, req, res, can = true) {
    const r = row(u.id);
    if (!r) return { ok: true, device: null };
    const h = carried(req, u.id);
    if (h && q.dev.get(h, u.id, now() - TRUST)) {
      q.seen.run(now(), h);
      const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name(u.id)}=([A-Za-z0-9_-]{20,})`));
      res.cookie(name(u.id), m[1], devOpts);
      return { ok: true, device: h };
    }
    note(u.id, req);
    if (!can) return { ask: true };
    sweep();
    if (tickets.size > 20_000) return { busy: true };
    const secret = unseal(r.box, auth, u.id);
    const t = S.newToken();
    tickets.set(S.sha256(t), { id: u.id, secret, left: TRIES, exp: now() + LIFE, hash: u.auth_hash });
    return { ticket: t };
  }
  const wrong = 'This code is not right. Type the 6 digits your app shows now, and check that your phone sets its clock by itself.';
  const over = 'This login took too long, or had too many wrong codes. Start again with your password.';
  app.post('/api/login/code', async (req, res) => {
    const { ticket, code, trust: keep } = req.body || {};
    const k = typeof ticket === 'string' ? S.sha256(ticket) : '';
    const t = tickets.get(k);
    const here = ip(req);
    if (!t || t.exp < now()) {
      tickets.delete(k);
      return fail(res, 401, over);
    }
    const u = q.user.get(t.id);
    const r = u && row(u.id);
    if (!r || u.auth_hash !== t.hash) {
      tickets.delete(k);
      return fail(res, 401, over);
    } // the password or the code changed meanwhile
    if (!t.secret) {
      tickets.delete(k);
      return fail(res, 401, 'The code of this account cannot be checked. Recover your account with your 12 words.');
    }
    const who = known(u.id, here) ? `${u.id}|${here}` : String(u.id); // someone who guesses from elsewhere does not lock the owner out at home
    if (!hour.check(who) || !day.check(who) || !place.check(here))
      return fail(res, 429, 'Too many wrong codes. Wait an hour, or recover your account with your 12 words.');
    const c = tidy(code);
    if (!c) return fail(res, 400, 'Type the 6 digits of the code.');
    const step = match(t.secret, c, r.last_step, now());
    if (!step || !q.used.run(step, u.id).changes) {
      hour.hit(who);
      day.hit(who);
      place.hit(here);
      t.left -= 1;
      log(u.id, 'code_wrong', req);
      const n = (wrongs.get(u.id) || 0) + 1;
      wrongs.set(u.id, n);
      if (n >= TRIES) {
        wrongs.delete(u.id);
        waits.delete(`${u.id}|${here}`);
        warn(u.id, 'code_wrong');
      } // counted across tries: four wrong codes, then a new try, does not stay unseen
      if (t.left <= 0) {
        // the password was right: whoever this is knows it
        tickets.delete(k);
        return fail(res, 401, over);
      }
      return fail(res, 401, wrong);
    }
    tickets.delete(k);
    wrongs.delete(u.id);
    waits.delete(`${u.id}|${here}`);
    const device = keep === false ? null : trust(res, u.id, req);
    log(u.id, 'login_code', req);
    startSession(res, u.id, req, device);
    return res.json({ ok: true });
  });

  app.get('/api/2fa', needUser, (req, res) => {
    const r = q.get.get(req.user.id);
    const mine = (q.ofSession.get(req.tokenHash) || {}).device;
    const list = r && r.state === 'on' ? q.devs.all(req.user.id, now() - TRUST) : [];
    res.json({
      state: r ? r.state : 'off',
      since: r && r.state === 'on' ? r.since : null,
      backup: !!req.user.backup_confirmed,
      devices: list.map((d) => ({ ua: d.ua || '', at: d.at, seenAt: d.seen_at, current: d.token_hash === mine })),
    });
  });
  const password = async (req, res) => {
    // each of these steps asks for the password again: a session left open is not enough
    const u = req.user;
    const { auth } = req.body || {};
    if (!keys.check(u.id)) {
      fail(res, 429, 'Too many attempts. Wait 15 minutes.');
      return false;
    }
    keys.hit(u.id);
    if (!S.validAuth(auth) || !(await S.checkAuth(auth, u.auth_salt, u.auth_hash))) {
      fail(res, 400, 'Your password is wrong.');
      return false;
    }
    keys.back(u.id);
    return true; // 400: the pages of the account read 401 as "logged out"
  };
  app.post('/api/2fa/start', needUser, async (req, res) => {
    const u = req.user;
    if (row(u.id)) return fail(res, 400, 'The login code is already on.');
    if (!u.backup_confirmed) return fail(res, 400, 'Save your 12 words first: they are the only way back in if you lose your phone.');
    if (!(await password(req, res))) return undefined;
    sweep();
    const secret = crypto.randomBytes(20);
    fresh.set(u.id, { secret, exp: now() + 15 * MIN, tries: 10 });
    const key = base32(secret);
    return res.json({
      key,
      uri: `otpauth://totp/${encodeURIComponent('Fort Wallet')}:${encodeURIComponent(u.email)}?secret=${key}&issuer=${encodeURIComponent('Fort Wallet')}`,
    });
  });
  app.post('/api/2fa/on', needUser, async (req, res) => {
    const u = req.user;
    const { auth, code } = req.body || {};
    const f = fresh.get(u.id);
    if (row(u.id)) return fail(res, 400, 'The login code is already on.');
    if (!f || f.exp < now()) return fail(res, 400, 'This took too long. Start again.');
    if (!(await password(req, res))) return undefined;
    const c = tidy(code);
    if (!c) return fail(res, 400, 'Type the 6 digits of the code.');
    const step = match(f.secret, c, 0, now());
    if (!step) {
      f.tries -= 1;
      if (f.tries <= 0) fresh.delete(u.id);
      return fail(res, 400, wrong);
    }
    if (fresh.get(u.id) !== f) return fail(res, 400, 'This took too long. Start again.'); // pressed twice, or started again meanwhile
    fresh.delete(u.id);
    q.on.run(u.id, seal(f.secret, auth, u.id), step, now());
    q.forget.run(u.id);
    q.others.run(u.id, req.tokenHash); // a thief already inside is put out: every other device logs in again, with a code
    q.mark.run(trust(res, u.id, req), req.tokenHash);
    log(u.id, 'code_on', req);
    tell(u.id, 'code_on', {}, '/app/settings').catch(() => {});
    return res.json({ ok: true });
  });
  app.post('/api/2fa/off', needUser, async (req, res) => {
    const u = req.user;
    const { auth, code } = req.body || {};
    const r = row(u.id);
    if (!r) return res.json({ ok: true });
    const who = String(u.id);
    if (!hour.check(who) || !day.check(who))
      return fail(res, 429, 'Too many wrong codes. Wait an hour, or recover your account with your 12 words.');
    if (!(await password(req, res))) return undefined;
    const secret = unseal(r.box, auth, u.id);
    const c = tidy(code);
    if (!c) return fail(res, 400, 'Type the 6 digits of the code.');
    const step = secret ? match(secret, c, r.last_step, now()) : 0;
    if (!step || !q.used.run(step, u.id).changes) {
      hour.hit(who);
      day.hit(who);
      log(u.id, 'code_wrong', req);
      return fail(res, 400, wrong);
    }
    drop(u.id);
    log(u.id, 'code_off', req);
    tell(u.id, 'code_off', {}, '/app/settings').catch(() => {});
    return res.json({ ok: true });
  });
  app.post('/api/2fa/no', needUser, (req, res) => {
    q.no.run(req.user.id, now());
    res.json({ ok: true });
  }); // "not now": respected, and never asked again
  app.post('/api/2fa/forget', needUser, (req, res) => {
    q.forget.run(req.user.id);
    log(req.user.id, 'devices_forgotten', req);
    res.json({ ok: true });
  });

  function drop(id) {
    q.del.run(id);
    q.forget.run(id);
    fresh.delete(id);
  }
  return {
    gate,
    drop,
    on: (id) => !!row(id),
    /** a new password: the same secret, locked with the new login key. Null when there is none; throws when it does not open (nothing may change then) */
    rebox(id, auth, newAuth) {
      const r = row(id);
      if (!r) return null;
      const s = unseal(r.box, auth, id);
      if (!s) throw new Error('login code');
      return seal(s, newAuth, id);
    },
    setBox: (id, box) => q.rebox.run(box, id),
    /** devices logged out from a list lose their trust too: that is what one does with a lost phone */
    loseOthers(id, tokenHash) {
      const d = (q.ofSession.get(tokenHash) || {}).device;
      q.forgetOthers.run(id, d || '');
    },
    lose: (id, hash) => {
      if (hash) q.forgetOne.run(hash, id);
    },
    purge: () => q.old.run(now() - TRUST),
    look,
    codes: { tickets, fresh },
  };
}
module.exports = { mountTwoFactor, base32, codeAt, match, seal, unseal, tidy };
