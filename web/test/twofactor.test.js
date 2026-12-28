'use strict';
// The login code (lib/twofactor.js), at the choice of each person: node --test test/twofactor.test.js
process.env.KEYSTORE_MIN_SCRYPT_N = '1024';
process.env.FW_TEST_KEYSTORES = '1';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { Wallet, encryptKeystoreJson, keccak256, toUtf8Bytes } = require('ethers');
const SOL = require('../shared/solana');
const { createApp } = require('../server');
const T = require('../lib/twofactor');
const STEP = 30_000;
const from32 = (k) => {
  let bits = '';
  for (const c of k) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
};

test('the digits are the ones every authenticator app shows (RFC 6238), and the key is written the way they read it', () => {
  const secret = Buffer.from('12345678901234567890'); // the RFC's own examples, 8 digits there, the last 6 here
  for (const [t, code] of [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])
    assert.equal(T.codeAt(secret, Math.floor(t / 30)), code.slice(2));
  assert.equal(T.base32(Buffer.from('12345678901234567890')), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(from32(T.base32(secret)), secret);
  const now = 1_800_000_000_000;
  const s = Math.floor(now / STEP);
  assert.equal(T.match(secret, T.codeAt(secret, s), 0, now), s);
  assert.equal(T.match(secret, T.codeAt(secret, s - 1), 0, now), s - 1);
  assert.equal(T.match(secret, T.codeAt(secret, s + 1), 0, now), s + 1);
  assert.equal(T.match(secret, T.codeAt(secret, s - 2), 0, now), 0);
  assert.equal(T.match(secret, T.codeAt(secret, s + 2), 0, now), 0);
  assert.equal(T.match(secret, T.codeAt(secret, s), s, now), 0, 'a code works once');
  assert.equal(T.tidy(' 123 456 '), '123456');
  for (const bad of ['', '12345', '1234567', 'abcdef', null, undefined, {}, ['123456', '1'], '１２３４５６'])
    assert.equal(T.tidy(bad), null);
});
test('the secret kept in the database opens only with the login key of its owner', () => {
  const secret = crypto.randomBytes(20);
  const a = 'ab'.repeat(32);
  const box = T.seal(secret, a, 7);
  assert.deepEqual(T.unseal(box, a, 7), secret);
  assert.equal(T.unseal(box, 'cd'.repeat(32), 7), null);
  assert.equal(T.unseal(box, a, 8), null, 'moved to another account, it does not open');
  assert.equal(T.unseal(null, a, 7), null);
  assert.equal(T.unseal('x.y', a, 7), null);
  const p = box.split('.');
  p[2] = Buffer.from(crypto.randomBytes(20)).toString('base64url');
  assert.equal(T.unseal(p.join('.'), a, 7), null);
  assert.ok(!box.includes(secret.toString('base64url')) && !box.includes(T.base32(secret)));
  const q = box.split('.');
  q[3] = q[3].slice(0, 6);
  assert.equal(T.unseal(q.join('.'), a, 7), null, 'a shortened seal is refused');
});

async function site(t, over = {}) {
  const clock = { t: Date.now() };
  const file = `/tmp/fw-2fa-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`;
  const app = createApp({
    dev: true,
    dbFile: file,
    chains: [],
    solana: null,
    stocksEnabled: false,
    noTimers: true,
    codeNow: () => clock.t,
    ...over,
  });
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  t.after(() => {
    srv.close();
    for (const x of ['', '-wal', '-shm']) require('node:fs').rmSync(file + x, { force: true });
  });
  const db = new (require('node:sqlite').DatabaseSync)(file);
  t.after(() => db.close());
  /** a browser: its cookies, its name */
  const browser = (ua = 'Chrome/140 (Windows)') => {
    const jar = {};
    const call = async (m, p, body) => {
      const r = await fetch(base + p, {
        method: m,
        headers: {
          'Content-Type': 'application/json',
          Origin: base,
          'User-Agent': ua,
          Cookie: Object.entries(jar)
            .map(([k, v]) => `${k}=${v}`)
            .join('; '),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      for (const c of r.headers.getSetCookie()) {
        const [, k, v] = c.match(/^([^=]+)=([^;]*)/);
        if (v) jar[k] = v;
        else delete jar[k];
      }
      return { status: r.status, body: await r.json().catch(() => ({})), cookies: r.headers.getSetCookie() };
    };
    return { jar, call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}) };
  };
  const w = Wallet.createRandom();
  const keystore = await encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, 'x', { scrypt: { N: 1024 } });
  const sol = () => {
    const k = SOL.fromSeed(crypto.randomBytes(64));
    return { solAddress: k.address, solProof: SOL.sign(k.secret, `Fort Wallet Solana key\nAccount: ${w.address}`) };
  };
  const auth = 'aa'.repeat(32);
  const home = browser();
  assert.equal((await home.post('/api/signup', { email: 'paul@example.com', auth, address: w.address, keystore, ...sol() })).status, 200);
  const codeOf = (key, steps = 0) => T.codeAt(from32(key), Math.floor(clock.t / STEP) + steps);
  const on = async (b = home) => {
    await b.post('/api/backup-confirmed');
    const s = await b.post('/api/2fa/start', { auth });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const r = await b.post('/api/2fa/on', { auth, code: codeOf(s.body.key) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    clock.t += STEP;
    return s.body.key;
  };
  return {
    app,
    clock,
    db,
    browser,
    home,
    auth,
    w,
    keystore,
    codeOf,
    on,
    login: (b, extra = {}) => b.post('/api/login', { email: 'paul@example.com', auth, second: true, ...extra }),
  };
}

test('it is a choice: nothing changes for who does not want it, and "no" is remembered', async (t) => {
  const s = await site(t);
  assert.equal((await s.home.get('/api/2fa')).body.state, 'off');
  const other = s.browser('Firefox/130');
  assert.equal((await s.login(other)).body.ok, true, 'the password is enough');
  assert.equal((await s.home.post('/api/2fa/no')).status, 200);
  assert.equal((await s.home.get('/api/2fa')).body.state, 'no');
  assert.equal((await s.login(s.browser())).body.ok, true);
  const r = await s.home.post('/api/2fa/start', { auth: s.auth });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /12 words first/, 'without the 12 words, a lost phone would lock the owner out');
  assert.equal((await s.browser().get('/api/2fa')).status, 401);
});

test('on: a new device needs the code, a known one does not, and nothing leaves before the code', async (t) => {
  const s = await site(t);
  const old = s.browser('Old laptop');
  await s.login(old);
  assert.equal((await old.get('/api/me')).status, 200);
  await s.home.post('/api/backup-confirmed');
  assert.equal((await s.home.post('/api/2fa/start', { auth: 'bb'.repeat(32) })).status, 400, 'the password is asked');
  const st = await s.home.post('/api/2fa/start', { auth: s.auth });
  assert.match(st.body.uri, /^otpauth:\/\/totp\/Fort%20Wallet:paul%40example\.com\?secret=[A-Z2-7]{32}&issuer=Fort%20Wallet$/);
  assert.equal((await s.home.post('/api/2fa/on', { auth: s.auth, code: '000000' })).status, 400);
  assert.equal((await s.home.get('/api/2fa')).body.state, 'off', 'not on before a right code');
  const ok = await s.home.post('/api/2fa/on', { auth: s.auth, code: s.codeOf(st.body.key) });
  assert.equal(ok.status, 200);
  s.clock.t += STEP;
  const key = st.body.key;
  assert.equal((await old.get('/api/me')).status, 401, 'a device already inside is put out');
  assert.equal((await s.home.get('/api/me')).status, 200);
  const c = ok.cookies.find((x) => x.startsWith('fw_device_'));
  assert.match(c, /HttpOnly/);
  assert.match(c, /SameSite=Lax/);
  // the database holds neither the key nor the cookie
  const row = s.db.prepare('SELECT * FROM login_codes').get();
  assert.ok(!JSON.stringify(row).includes(key));
  assert.equal(T.unseal(row.box, 'bb'.repeat(32), row.user_id), null);
  assert.deepEqual(T.unseal(row.box, s.auth, row.user_id), from32(key));
  assert.ok(
    !JSON.stringify(s.db.prepare('SELECT * FROM devices').all()).includes(
      Object.entries(s.home.jar).find(([k]) => k.startsWith('fw_device_'))[1]
    )
  );
  const thief = s.browser('Thief');
  const a = await s.login(thief);
  assert.deepEqual(Object.keys(a.body).sort(), ['need', 'ticket']);
  assert.equal(a.cookies.length, 0, 'no session yet');
  for (const p of ['/api/me', '/api/wallet/keystore', '/api/portfolio', '/api/sessions', '/api/2fa'])
    assert.equal((await thief.get(p)).status, 401, p);
  assert.equal((await thief.post('/api/login/code', { ticket: a.body.ticket, code: '123456' })).status, 401);
  assert.equal((await thief.get('/api/me')).status, 401);
  const wrongPw = await s.browser().post('/api/login', { email: 'paul@example.com', auth: 'cc'.repeat(32), second: true });
  assert.equal(wrongPw.status, 401);
  assert.ok(!wrongPw.body.ticket, 'a wrong password says nothing about the code');
  // the owner, on a new phone
  const phone = s.browser('iPhone');
  const b = await s.login(phone);
  const used = s.codeOf(key);
  assert.equal((await phone.post('/api/login/code', { ticket: b.body.ticket, code: `${used.slice(0, 3)} ${used.slice(3)}` })).status, 200);
  assert.equal((await phone.get('/api/me')).status, 200);
  await phone.post('/api/logout');
  assert.equal((await s.login(phone)).body.ok, true, 'once per device');
  assert.equal((await s.login(s.home)).body.ok, true);
  // the same code a second time, by someone who saw it
  const c2 = await s.login(thief);
  assert.equal((await thief.post('/api/login/code', { ticket: c2.body.ticket, code: used })).status, 401, 'already used');
  assert.equal((await thief.post('/api/login/code', { ticket: b.body.ticket, code: s.codeOf(key, 1) })).status, 401, 'a ticket works once');
  // "do not remember this device"
  s.clock.t += 2 * STEP;
  const cafe = s.browser('Library');
  const d = await s.login(cafe);
  const r = await cafe.post('/api/login/code', { ticket: d.body.ticket, code: s.codeOf(key), trust: false });
  assert.equal(r.status, 200);
  assert.ok(!r.cookies.some((x) => x.startsWith('fw_device_')));
  await cafe.post('/api/logout');
  assert.equal((await s.login(cafe)).body.need, 'code');
  // 90 days later
  s.clock.t += 91 * 86_400_000;
  assert.equal((await s.login(phone)).body.need, 'code');
});

test("attacks: guessing, old tickets, another account's device, a cookie made up, two codes at the same instant", async (t) => {
  const s = await site(t);
  const key = await s.on();
  const thief = s.browser('Thief');
  let bad = 0;
  let blocked = null;
  for (let n = 0; n < 6 && !blocked; n += 1) {
    const a = await s.login(thief);
    for (let i = 0; i < 6; i += 1) {
      const r = await thief.post('/api/login/code', { ticket: a.body.ticket, code: String(100000 + bad) });
      if (r.status === 429) {
        blocked = bad;
        break;
      }
      bad += 1;
      if (i === 4) assert.match(r.body.error, /took too long/, 'five wrong codes end the try');
    }
  }
  assert.ok(blocked !== null && blocked <= 13, `guessing stops (${blocked})`);
  const note = s.db.prepare("SELECT code FROM notices WHERE code = 'code_wrong'").all();
  assert.equal(note.length, 1, 'the owner is told once, not flooded');
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM security_log WHERE event = 'code_wrong'").get().n >= 10, true);
  s.clock.t += 0;
  const jar = Object.entries(s.home.jar).find(([k]) => k.startsWith('fw_device_'));
  const other = s.browser('B');
  other.jar[jar[0]] = 'A'.repeat(43);
  assert.equal((await s.login(other)).body.need, 'code', 'a made-up cookie is nothing');
  other.jar[jar[0]] = jar[1];
  assert.equal((await s.login(other, { auth: 'cc'.repeat(32) })).status, 401, 'the device alone is nothing without the password');
  // another account on the same browser never uses the trust of the first
  const w2 = Wallet.createRandom();
  const k2 = await encryptKeystoreJson({ address: w2.address, privateKey: w2.privateKey }, 'x', { scrypt: { N: 1024 } });
  const sk = SOL.fromSeed(crypto.randomBytes(64));
  const eve = s.browser('Eve');
  await eve.post('/api/signup', {
    email: 'eve@example.com',
    auth: s.auth,
    address: w2.address,
    keystore: k2,
    solAddress: sk.address,
    solProof: SOL.sign(sk.secret, `Fort Wallet Solana key\nAccount: ${w2.address}`),
  });
  await eve.post('/api/backup-confirmed');
  const st = await eve.post('/api/2fa/start', { auth: s.auth });
  await eve.post('/api/2fa/on', { auth: s.auth, code: s.codeOf(st.body.key) });
  const e = Object.entries(eve.jar).find(([k]) => k.startsWith('fw_device_'));
  const mix = s.browser('Mix');
  mix.jar[jar[0]] = e[1];
  assert.equal((await s.login(mix)).body.need, 'code', 'the device of Eve is not a device of Paul');
  // a ticket kept too long, and a ticket from before a new password
  const s2 = await site(t);
  const key2 = await s2.on();
  const x = s2.browser();
  const a = await s2.login(x);
  s2.clock.t += 6 * 60_000;
  assert.equal((await x.post('/api/login/code', { ticket: a.body.ticket, code: s2.codeOf(key2) })).status, 401);
  const b = await s2.login(x);
  const keystore = await encryptKeystoreJson({ address: s2.w.address, privateKey: s2.w.privateKey }, 'y', { scrypt: { N: 1024 } });
  assert.equal((await s2.home.post('/api/password', { auth: s2.auth, newAuth: 'dd'.repeat(32), keystore })).status, 200);
  assert.equal(
    (await x.post('/api/login/code', { ticket: b.body.ticket, code: s2.codeOf(key2) })).status,
    401,
    'the old password is over, its open tries too'
  );
  s2.clock.t += 2 * STEP;
  const n = s2.browser();
  const c = await n.post('/api/login', { email: 'paul@example.com', auth: 'dd'.repeat(32), second: true });
  assert.equal(c.body.need, 'code');
  assert.equal(
    (await n.post('/api/login/code', { ticket: c.body.ticket, code: s2.codeOf(key2) })).status,
    200,
    'the same app works after a new password'
  );
  s2.clock.t += 2 * STEP;
  const p1 = s2.browser();
  const p2 = s2.browser();
  const nw = { auth: 'dd'.repeat(32) };
  const [t1, t2] = [await s2.login(p1, nw), await s2.login(p2, nw)];
  const one = s2.codeOf(key2);
  const both = await Promise.all([
    p1.post('/api/login/code', { ticket: t1.body.ticket, code: one }),
    p2.post('/api/login/code', { ticket: t2.body.ticket, code: one }),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 401], 'one code opens one door');
  for (const body of [{}, { ticket: 5, code: '1' }, { ticket: ['a'], code: '123456' }, { ticket: 'zz', code: null }, null])
    assert.ok((await p1.post('/api/login/code', body)).status >= 400);
});

test('a lost phone: the devices logged out are forgotten, the 12 words bring the account back, and nobody else can switch it off', async (t) => {
  const s = await site(t);
  const key = await s.on();
  const phone = s.browser('Lost phone');
  const a = await s.login(phone);
  await phone.post('/api/login/code', { ticket: a.body.ticket, code: s.codeOf(key) });
  s.clock.t += STEP;
  const list = (await s.home.get('/api/sessions')).body.sessions;
  assert.equal(list.length, 2);
  assert.ok(list.every((x) => x.trusted));
  await s.home.post('/api/sessions/revoke', { id: list.find((x) => !x.current).id });
  assert.equal((await phone.get('/api/me')).status, 401);
  assert.equal((await s.login(phone)).body.need, 'code', 'logged out from the list: its trust is gone too');
  assert.equal((await s.login(s.home)).body.ok, true);
  const tab = s.browser('Tablet');
  const b = await s.login(tab);
  await tab.post('/api/login/code', { ticket: b.body.ticket, code: s.codeOf(key) });
  s.clock.t += STEP;
  await s.home.post('/api/sessions/revoke-others');
  assert.equal((await s.login(tab)).body.need, 'code');
  assert.equal((await s.home.post('/api/2fa/off', { auth: s.auth, code: '000000' })).status, 400);
  assert.equal(
    (await s.home.post('/api/2fa/off', { auth: 'bb'.repeat(32), code: s.codeOf(key) })).status,
    400,
    'a session left open does not switch it off'
  );
  assert.equal((await s.home.post('/api/2fa/no')).status, 200);
  assert.equal((await s.home.get('/api/2fa')).body.state, 'on', '"not now" never switches it off');
  // the extension already in the stores, and pages kept from an older version, cannot ask for a code: they are told what to do
  const ext = await s.browser('Extension').post('/api/login', { email: 'paul@example.com', auth: s.auth });
  assert.equal(ext.status, 403);
  assert.match(ext.body.error, /www\.fortwallet\.app/);
  assert.equal(ext.cookies.length, 0);
  const known = s.browser();
  known.jar = s.home.jar;
  assert.equal(
    (await s.home.post('/api/login', { email: 'paul@example.com', auth: s.auth })).body.ok,
    true,
    'in a browser that is known, the extension logs in as before'
  );
  // the 12 words
  const back = s.browser('New phone');
  const ch = (await back.post('/api/recover/challenge', { email: 'paul@example.com' })).body;
  const signature = s.w.signingKey.sign(keccak256(toUtf8Bytes(ch.message))).serialized;
  const r = await back.post('/api/recover', { nonce: ch.nonce, signature, newAuth: 'ee'.repeat(32), keystore: s.keystore });
  assert.equal(r.status, 200);
  assert.equal(r.body.codeOff, true);
  assert.equal((await back.get('/api/2fa')).body.state, 'off');
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM devices').get().n, 0);
  assert.ok(s.db.prepare("SELECT 1 FROM notices WHERE code = 'code_lost'").get());
  assert.equal((await s.browser().post('/api/login', { email: 'paul@example.com', auth: 'ee'.repeat(32), second: true })).body.ok, true);
});

test('switched off by its owner, and nothing stays behind; an account deleted takes everything with it', async (t) => {
  const s = await site(t);
  let key = await s.on();
  const x = s.browser();
  assert.equal((await s.login(x)).body.need, 'code');
  assert.equal((await s.home.post('/api/2fa/start', { auth: s.auth })).status, 400, 'already on: a second key cannot replace the first');
  assert.equal((await s.home.post('/api/2fa/off', { auth: s.auth, code: s.codeOf(key) })).status, 200);
  assert.equal((await s.login(x)).body.ok, true);
  assert.equal(s.db.prepare('SELECT (SELECT COUNT(*) FROM login_codes) + (SELECT COUNT(*) FROM devices) n').get().n, 0);
  s.clock.t += 2 * STEP;
  key = await s.on();
  assert.equal((await s.home.post('/api/2fa/forget')).status, 200);
  await s.home.post('/api/logout');
  assert.equal((await s.login(s.home)).body.need, 'code', 'asked again everywhere');
  const n = await s.login(s.home);
  await s.home.post('/api/login/code', { ticket: n.body.ticket, code: s.codeOf(key) });
  assert.equal((await s.home.post('/api/account/delete', { auth: s.auth })).status, 200);
  assert.equal(
    s.db.prepare('SELECT (SELECT COUNT(*) FROM login_codes) + (SELECT COUNT(*) FROM devices) + (SELECT COUNT(*) FROM users) n').get().n,
    0
  );
});
test('a password known to someone else is told to its owner, even when no code is ever tried', async (t) => {
  const s = await site(t);
  const key = await s.on();
  const notes = () =>
    s.db
      .prepare("SELECT code FROM notices WHERE code IN ('code_left', 'code_wrong')")
      .all()
      .map((r) => r.code);
  const { twofa } = s.app.locals;
  // the owner, on a new phone, takes a minute to find the code: nothing to say
  const phone = s.browser('iPhone');
  const a = await s.login(phone);
  s.clock.t += 60_000;
  assert.equal((await phone.post('/api/login/code', { ticket: a.body.ticket, code: s.codeOf(key) })).status, 200);
  s.clock.t += 20 * 60_000;
  twofa.look();
  assert.deepEqual(notes(), []);
  // someone types the right password and goes no further; the same from the extension, which cannot ask for a code
  await s.login(s.browser('Thief'));
  twofa.look();
  assert.deepEqual(notes(), [], 'not at once: it may be the owner');
  s.clock.t += 11 * 60_000;
  twofa.look();
  assert.deepEqual(notes(), ['code_left']);
  await s.login(s.browser('Thief'));
  s.clock.t += 11 * 60_000;
  twofa.look();
  assert.equal(notes().length, 1, 'once every six hours');
  s.clock.t += 7 * 3600_000;
  const old = await s.login(s.browser('Extension'), { second: undefined });
  assert.equal(old.status, 403);
  s.clock.t += 11 * 60_000;
  twofa.look();
  assert.equal(notes().length, 2);
  // two wrong codes, a new try, three more: five in all
  s.clock.t += 7 * 3600_000;
  const thief = s.browser('Thief');
  for (const k of [2, 3]) {
    const x = await s.login(thief);
    for (let i = 0; i < k; i += 1) await thief.post('/api/login/code', { ticket: x.body.ticket, code: '000001' });
  }
  assert.deepEqual(notes().filter((c) => c === 'code_wrong').length, 1);
});
