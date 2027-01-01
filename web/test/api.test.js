'use strict';
// Server tests: node --test test/
process.env.KEYSTORE_MIN_SCRYPT_N = process.env.KEYSTORE_MIN_SCRYPT_N || '1024'; // fast test keystores
process.env.FW_TEST_KEYSTORES = '1'; // audit I-22: the low floor needs this flag
const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../server');
const S = require('../lib/security');
const http = require('node:http');
const { Wallet, encryptKeystoreJson, keccak256, toUtf8Bytes } = require('ethers');
const proof = (w, message) => w.signingKey.sign(keccak256(toUtf8Bytes(message))).serialized; // as public/js/recover.js signs it
const SOL = require('../shared/solana');
const crypto = require('node:crypto');
// a dedicated Solana key and its proof for an EVM address, as the sign-up page makes them
const solFor = (evm) => {
  const k = SOL.fromSeed(crypto.randomBytes(64));
  return { solAddress: k.address, solProof: SOL.sign(k.secret, `Fort Wallet Solana key\nAccount: ${evm}`) };
};
// fast keystore for tests (the browser uses the strong default)
const seal = (w, pw) => encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, pw, { scrypt: { N: 1024 } });
// raw HTTP so that the Host header can be set
function raw(base, path, { method = 'GET', headers = {}, body } = {}) {
  const u = new URL(base + path);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method, headers }, (res) => {
      let d = '';
      res.on('data', (c) => {
        d += c;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: d }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function start(opts = {}) {
  const app = createApp({ dev: true, dbFile: ':memory:', chains: [], solana: null, stocksEnabled: false, noTimers: true, ...opts }); // stock tokens: their own test (stocks.test.js), offline
  return new Promise((resolve) => {
    const srv = app.listen(0, () => resolve({ srv, db: app.locals.db, base: `http://127.0.0.1:${srv.address().port}` }));
  });
}
const post = (base, path, body, headers = {}) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, ...headers },
    body: JSON.stringify(body),
  });

test('login key hash: right key passes, wrong key fails', async () => {
  const a = 'ab'.repeat(32);
  const { salt, hash } = await S.hashAuth(a);
  assert.ok(await S.checkAuth(a, salt, hash));
  assert.ok(!(await S.checkAuth('cd'.repeat(32), salt, hash)));
});

test('keystore must belong to the claimed address', async () => {
  const w = Wallet.createRandom();
  const ks = await seal(w, 'a long test password');
  assert.ok(S.validKeystore(ks, w.address));
  assert.ok(!S.validKeystore(ks, Wallet.createRandom().address));
  assert.ok(!S.validKeystore('{"version":3}', w.address));
});

test('API: signup, cross-site block, login rate limit, recovery proof', async (t) => {
  const { srv, base } = await start();
  t.after(() => srv.close());
  const w = Wallet.createRandom();
  const keystore = await seal(w, 'a long test password');
  const auth = 'aa'.repeat(32);

  const sp = solFor(w.address);
  let r;
  r = await post(
    base,
    '/api/signup',
    { email: 'x@example.com', auth, address: w.address, keystore, ...sp },
    { Origin: 'https://evil.example' }
  );
  assert.equal(r.status, 403, 'cross-site signup blocked');
  r = await post(base, '/api/signup', { email: 'x@example.com', auth, address: w.address, keystore: '{}', ...sp });
  assert.equal(r.status, 400, 'bad keystore refused');
  r = await post(base, '/api/signup', {
    email: 'x@example.com',
    auth,
    address: w.address,
    keystore,
    ...solFor(Wallet.createRandom().address),
  });
  assert.equal(r.status, 400, 'a Solana proof made for another account is refused');
  r = await post(base, '/api/signup', { email: 'x@example.com', auth, address: w.address, keystore, ...sp });
  assert.equal(r.status, 200, 'signup works');
  r = await post(base, '/api/signup', { email: 'X@example.com', auth, address: w.address, keystore, ...sp });
  assert.equal(r.status, 409, 'email is unique, any letter case');

  r = await post(base, '/api/login', { email: 'nobody@example.com', auth });
  assert.equal(r.status, 401, 'unknown email gives the same answer as a wrong password');
  let last = 0;
  for (let i = 0; i < 9; i++) {
    last = (await post(base, '/api/login', { email: 'x@example.com', auth: 'bb'.repeat(32) })).status;
  }
  assert.equal(last, 429, 'too many attempts are slowed down');

  // recovery: someone else's phrase cannot take the account
  const c = await (await post(base, '/api/recover/challenge', { email: 'x@example.com' })).json();
  const intruder = Wallet.createRandom();
  r = await post(base, '/api/recover', { nonce: c.nonce, signature: proof(intruder, c.message), newAuth: 'cc'.repeat(32), keystore });
  assert.equal(r.status, 400, 'wrong wallet cannot recover');
  r = await post(base, '/api/recover', { nonce: c.nonce, signature: proof(w, c.message), newAuth: 'cc'.repeat(32), keystore });
  assert.equal(r.status, 400, 'a challenge can be used only once');
  const c2 = await (await post(base, '/api/recover/challenge', { email: 'x@example.com' })).json();
  r = await post(base, '/api/recover', { nonce: c2.nonce, signature: proof(w, c2.message), newAuth: 'cc'.repeat(32), keystore });
  assert.equal(r.status, 200, 'the real owner recovers');
});

test('API: username accounts', async (t) => {
  const { srv, base } = await start();
  t.after(() => srv.close());
  const w = Wallet.createRandom();
  const keystore = await seal(w, 'a long test password');
  const auth = 'aa'.repeat(32);
  const sp = solFor(w.address);
  let r;
  for (const bad of [
    'ab',
    'a'.repeat(25),
    'bad name',
    'x..y',
    '-start',
    'end_',
    'fortwallet',
    'fort-wallet-help',
    'admin',
    'the.support.desk',
    'root',
  ])
    assert.equal(
      (await post(base, '/api/signup', { email: bad, auth, address: w.address, keystore, ...sp })).status,
      400,
      `username "${bad}" refused`
    );
  r = await post(base, '/api/signup', { email: 'Satoshi_92', auth, address: w.address, keystore, ...sp });
  assert.equal(r.status, 200, 'username signup works');
  const w2 = Wallet.createRandom();
  r = await post(base, '/api/signup', {
    email: 'satoshi_92',
    auth,
    address: w2.address,
    keystore: await seal(w2, 'x'),
    ...solFor(w2.address),
  });
  assert.equal(r.status, 409, 'username is unique, any letter case');
  assert.match((await r.json()).error, /username is taken/);
  r = await post(base, '/api/login', { email: 'SATOSHI_92', auth });
  assert.equal(r.status, 200, 'login with the username, any letter case');
  const me = await (await fetch(base + '/api/me', { headers: { Cookie: r.headers.get('set-cookie').split(';')[0] } })).json();
  assert.equal(me.loginKind, 'username');
  assert.equal(me.email, 'satoshi_92');
  r = await post(base, '/api/login', { email: 'satoshi_92', auth: 'bb'.repeat(32) });
  assert.equal((await r.json()).error, 'Wrong login or password.');
  const c = await (await post(base, '/api/recover/challenge', { email: 'satoshi_92' })).json();
  assert.match(c.message, /\nUsername: satoshi_92\n/);
  r = await post(base, '/api/recover', { nonce: c.nonce, signature: proof(w, c.message), newAuth: 'cc'.repeat(32), keystore });
  assert.equal(r.status, 200, 'a username account recovers with its 12 words');
});

test('production: HSTS, canonical host, secure cookie', async (t) => {
  const { srv, base } = await start({ dev: false, canonicalHost: 'www.fortwallet.app' });
  t.after(() => srv.close());
  let r = await raw(base, '/', { headers: { Host: 'fortwallet.app' } });
  assert.equal(r.status, 301);
  assert.equal(r.headers.location, 'https://www.fortwallet.app/');
  r = await raw(base, '/health', { headers: { Host: 'www.fortwallet.app' } });
  assert.ok(r.headers['strict-transport-security']);
  const w = Wallet.createRandom();
  const keystore = await seal(w, 'a long test password');
  const body = JSON.stringify({ email: 'p@example.com', auth: 'aa'.repeat(32), address: w.address, keystore, ...solFor(w.address) });
  r = await raw(base, '/api/signup', {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
      Host: 'www.fortwallet.app',
      'X-Forwarded-Proto': 'https',
      Origin: 'https://www.fortwallet.app',
    },
  });
  assert.equal(r.status, 200, r.body);
  const cookie = String(r.headers['set-cookie']);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
});

test('vault factories: test networks only, unless explicitly allowed after an audit', () => {
  const Chains = require('../lib/chains');
  const env = {
    TESTNET_ENABLED: '1',
    TESTNET_TUSD: '0x' + '11'.repeat(20),
    VAULT_FACTORIES: JSON.stringify({ 46630: '0x' + 'aa'.repeat(20), 4663: '0x' + 'bb'.repeat(20), 8453: 'nonsense' }),
  };
  const list = Chains.load(env);
  const t = list.find((c) => c.id === 46630);
  assert.ok(t && t.testnet, 'testnet listed when enabled');
  assert.equal(t.tokens[0].symbol, 'tUSD');
  assert.deepEqual(Object.keys(Chains.loadVaultFactories(list, env)), ['46630'], 'mainnet factory ignored');
  assert.deepEqual(Object.keys(Chains.loadVaultFactories(list, { ...env, VAULT_ALLOW_MAINNET: '1' })).sort(), ['4663', '46630']);
  assert.ok(!Chains.load({}).some((c) => c.id === 46630), 'testnet off by default');
});

test('portfolio quick=1: a network that never answers does not hold the balance back', async (t) => {
  // an RPC that accepts the connection and never answers
  const hang = http.createServer(() => {});
  await new Promise((r) => hang.listen(0, r));
  const slow = {
    id: 99901,
    key: 'slow',
    name: 'Slow chain',
    short: 'SLOW',
    symbol: 'ETH',
    priceId: null,
    color: '#999',
    rpc: `http://127.0.0.1:${hang.address().port}`,
    explorer: '',
    tokens: [],
  };
  const { srv, base } = await start({ chains: [slow], holdingsScanLimit: 0 });
  t.after(() => {
    srv.close();
    hang.closeAllConnections();
    hang.close();
  });
  const w = Wallet.createRandom();
  const r = await post(base, '/api/signup', {
    email: 'quick@example.com',
    auth: 'aa'.repeat(32),
    address: w.address,
    keystore: await seal(w, 'x'),
    ...solFor(w.address),
  });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const t0 = Date.now();
  const pf = await (await fetch(base + '/api/portfolio?quick=1', { headers: { Cookie: cookie } })).json();
  const took = Date.now() - t0;
  assert.ok(took < 4000, `answered in ${took} ms`);
  assert.equal(pf.updating, true);
  assert.equal(pf.chains[0].updating, true);
});

test('chat: names, Fort Guard, reports, mutes, privacy', async (t) => {
  const { srv, db, base } = await start();
  t.after(() => srv.close());
  const users = [];
  for (const name of ['alice', 'bob', 'carol', 'dave']) {
    const w = Wallet.createRandom();
    const r = await post(base, '/api/signup', {
      email: `${name}@chat.test`,
      auth: 'aa'.repeat(32),
      address: w.address,
      keystore: await seal(w, 'x'),
      ...solFor(w.address),
    });
    users.push({ name, cookie: r.headers.get('set-cookie').split(';')[0], address: w.address });
  }
  const as = (u) => ({ Cookie: u.cookie });
  const get = async (u, path) => (await fetch(base + path, { headers: as(u) })).json();
  const [A, B, C, D] = users;

  assert.equal((await get(A, '/api/chat/me')).nickname, null);
  let r = await post(base, '/api/chat/messages', { body: 'hi' }, as(A));
  assert.match((await r.json()).error, /chat name first/);
  for (const bad of ['Fort Wallet', 'admin', 'x', A.address.slice(0, 12)])
    assert.equal((await post(base, '/api/chat/nickname', { nickname: bad }, as(A))).status, 400, bad);
  for (const [u, n] of [
    [A, 'Alpha'],
    [B, 'Bravo'],
    [C, 'Charlie'],
    [D, 'Delta'],
  ])
    assert.equal((await post(base, '/api/chat/nickname', { nickname: n, rules: true }, as(u))).status, 200);
  r = await post(base, '/api/chat/nickname', { nickname: 'alpha' }, as(B));
  assert.equal(r.status, 409, 'name unique, any case');
  r = await post(base, '/api/chat/nickname', { nickname: 'Alpha2' }, as(A));
  assert.equal(r.status, 429, 'one change a week');

  r = await (await post(base, '/api/chat/messages', { body: 'Hello world' }, as(A))).json();
  assert.equal(r.message.body, 'Hello world');
  assert.equal(r.removed, null);
  const firstId = r.message.id;

  // insult: removed, everyone sees who and why, never the words
  r = await (await post(base, '/api/chat/messages', { body: 'Bravo t es un connard' }, as(A))).json();
  assert.match(r.removed, /insults/);
  let feed = await get(B, '/api/chat/messages');
  const rem = feed.messages.find((m) => m.removed);
  assert.equal(rem.nick, 'Alpha');
  assert.match(rem.removed, /insults/);
  assert.equal(rem.body, undefined);
  // privacy: nothing but chat names in the feed
  const raw = JSON.stringify(feed);
  for (const u of users) {
    assert.ok(!raw.includes(u.address), 'no address');
    assert.ok(!raw.includes(`${u.name}@chat.test`), 'no email');
  }

  // secret words: refused, never stored, nobody else sees anything
  const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
  r = await post(base, '/api/chat/messages', { body: phrase }, as(B));
  assert.equal(r.status, 422);
  assert.match((await r.json()).error, /NOT published/);
  feed = await get(C, '/api/chat/messages');
  assert.ok(!JSON.stringify(feed).includes('abandon'));

  // spam: the third identical message is removed; a third removal mutes
  await post(base, '/api/chat/messages', { body: 'BUY NOW' }, as(C));
  await post(base, '/api/chat/messages', { body: 'buy now!' }, as(C));
  r = await (await post(base, '/api/chat/messages', { body: 'Buy now' }, as(C))).json();
  assert.match(r.removed, /again and again/);
  await post(base, '/api/chat/messages', { body: 'visit scam-site.xyz' }, as(C));
  r = await (await post(base, '/api/chat/messages', { body: 'fuck you' }, as(C))).json();
  assert.ok(r.mutedUntil > Date.now(), 'three removals: muted');
  r = await post(base, '/api/chat/messages', { body: 'hello?' }, as(C));
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /muted you until/);

  // reports: own message no, 3 different members hide it
  r = await post(base, '/api/chat/report', { id: firstId }, as(A));
  assert.equal(r.status, 400);
  for (const u of [B, C]) assert.equal((await (await post(base, '/api/chat/report', { id: firstId }, as(u))).json()).hidden, false);
  await post(base, '/api/chat/report', { id: firstId }, as(B)); // the same member twice counts once
  r = await (await post(base, '/api/chat/report', { id: firstId }, as(D))).json();
  assert.equal(r.hidden, false, 'three accounts made a minute ago silence nobody');
  db.prepare('UPDATE users SET created_at = created_at - 90000000').run();
  r = await (await post(base, '/api/chat/report', { id: firstId }, as(D))).json();
  assert.equal(r.hidden, true);
  // the change reaches clients asking for "what changed since"
  feed = await get(D, `/api/chat/messages?since=${Date.now() - 2000}`);
  assert.match(feed.messages.find((m) => m.id === firstId).removed, /reported/);

  // flood: 6 messages per 30 s
  let last;
  for (let i = 0; i < 7; i++) last = await post(base, '/api/chat/messages', { body: `msg ${i} ${'x'.repeat(i)}` }, as(D));
  assert.equal(last.status, 429);
  assert.equal((await post(base, '/api/chat/messages', { body: 'y'.repeat(501) }, as(B))).status, 400);
});

test('vaults on real-money networks: only for the accounts listed', async (t) => {
  const main = {
    id: 8453,
    key: 'base',
    name: 'Base',
    short: 'BASE',
    symbol: 'ETH',
    priceId: null,
    color: '#0052FF',
    rpc: 'http://127.0.0.1:1',
    explorer: '',
    tokens: [],
  };
  const test46630 = { ...main, id: 46630, key: 'rht', name: 'RH test', testnet: true };
  const { srv, base } = await start({
    chains: [main, test46630],
    vaultFactories: { 8453: '0x' + '11'.repeat(20), 46630: '0x' + '22'.repeat(20) },
    vaultMainnetUsers: 'owner@fort.test',
  });
  t.after(() => srv.close());
  const mk = async (email) => {
    const w = Wallet.createRandom();
    const r = await post(base, '/api/signup', {
      email,
      auth: 'aa'.repeat(32),
      address: w.address,
      keystore: await seal(w, 'x'),
      ...solFor(w.address),
    });
    return r.headers.get('set-cookie').split(';')[0];
  };
  const owner = await mk('owner@fort.test');
  const other = await mk('someone@fort.test');
  const vaults = async (c) =>
    Object.keys((await (await fetch(base + '/api/chains', { headers: c ? { Cookie: c } : {} })).json()).vaults).sort();
  assert.deepEqual(await vaults(owner), ['46630', '8453']);
  assert.deepEqual(await vaults(other), ['46630']);
  assert.deepEqual(await vaults(null), ['46630']);
  assert.equal((await fetch(base + '/api/vault/8453', { headers: { Cookie: other } })).status, 404);
  assert.equal((await fetch(base + '/api/guardian/8453?vault=0x' + '33'.repeat(20), { headers: { Cookie: other } })).status, 404);
});

test('vaults: open to everyone only with VAULT_MAINNET_PUBLIC, auditor name shown only if set', async (t) => {
  const main = {
    id: 8453,
    key: 'base',
    name: 'Base',
    short: 'BASE',
    symbol: 'ETH',
    priceId: null,
    color: '#0052FF',
    rpc: 'http://127.0.0.1:1',
    explorer: '',
    tokens: [],
  };
  const a = await start({ chains: [main], vaultFactories: { 8453: '0x' + '11'.repeat(20) } });
  const b = await start({
    chains: [main],
    vaultFactories: { 8453: '0x' + '11'.repeat(20) },
    vaultMainnetPublic: true,
    vaultAuditName: 'Example Audits',
  });
  t.after(() => {
    a.srv.close();
    b.srv.close();
  });
  const ja = await (await fetch(a.base + '/api/chains')).json();
  const jb = await (await fetch(b.base + '/api/chains')).json();
  assert.deepEqual(Object.keys(ja.vaults), []);
  assert.equal(ja.vaultAudit, 'Claude (Anthropic), 2 audit rounds, all findings fixed'); // default
  assert.deepEqual(Object.keys(jb.vaults), ['8453']);
  assert.equal(jb.vaultAudit, 'Example Audits');
});

test('audit W5: a weakly encrypted keystore is refused', async () => {
  const w = Wallet.createRandom();
  const weak = await encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, 'pw', { scrypt: { N: 1024 } });
  const old = process.env.KEYSTORE_MIN_SCRYPT_N;
  process.env.KEYSTORE_MIN_SCRYPT_N = '131072';
  try {
    assert.equal(S.validKeystore(weak, w.address), false);
    assert.equal(S.validKeystore(await w.encrypt('pw'), w.address), true);
  } finally {
    process.env.KEYSTORE_MIN_SCRYPT_N = old;
  }
});

test('sign-up: a login already used cannot be registered', async (t) => {
  const { srv, base } = await start();
  t.after(() => srv.close());
  const mk = async (email) => {
    const w = Wallet.createRandom();
    return (
      await post(base, '/api/signup', {
        email,
        auth: 'aa'.repeat(32),
        address: w.address,
        keystore: await seal(w, 'x'),
        ...solFor(w.address),
      })
    ).status;
  };
  assert.equal(await mk('one@user.test'), 200);
  assert.equal(await mk(' ONE@user.test'), 409);
});
