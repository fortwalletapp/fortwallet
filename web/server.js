'use strict';
// Fort Wallet web server: public pages, accounts and the account area.
// Security model (see /security on the site and docs/SECURITY-MODEL.md):
//   - the wallet key is created in the user's browser and encrypted there with the user's password;
//   - the server receives only the encrypted keystore and the public address;
//   - the password never leaves the browser: login uses a key derived from it (PBKDF2, 600k rounds).
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { recoverAddress, keccak256, toUtf8Bytes } = require('ethers');
const { open } = require('./lib/db');
const S = require('./lib/security');
const V = require('./views/pages');
const Files = require('./lib/files');
const Chains = require('./lib/chains');
const RPC = require('./lib/rpc');
const Alchemy = require('./lib/alchemy');
const SOL = require('./shared/solana');
const BTC = require('./shared/bitcoin');
const BtcApi = require('./lib/btcapi');
const I18N = require('./lib/i18n');
const LIFI = require('./lib/lifi');
const Holder = require('./lib/holder');
const Coin = require('./lib/coin');
const Dex = require('./lib/dex');
const { ZERO } = Dex;
const Holdings = require('./lib/holdings');
const Wallets = require('./lib/wallets');
const { rootOf } = Wallets;

const DAY = 24 * 3600 * 1000;
const SESSION_DAYS = 30;

function createApp(opts = {}) {
  const dev = !!opts.dev;
  const db = open(opts.dbFile || path.join(__dirname, 'data', 'fortwallet.db'));
  const origins = new Set(opts.origins || []);
  const canonical = opts.canonicalHost || '';
  const COOKIE = 'fw_session';
  const chains = opts.chains || Chains.load();
  const chainById = new Map(chains.map((c) => [c.id, c]));
  // Robinhood Stock Tokens (Robinhood Chain): official registry and prices; STOCKS_ENABLED=0 turns them off.
  // STOCKS_API / STOCKS_CHAIN exist for tests (a local copy of the registry on a local chain).
  const stockChain = Number(process.env.STOCKS_CHAIN || opts.stocksChain || 4663);
  const stocks = require('./lib/stocks').makeStocks({
    api: process.env.STOCKS_API || opts.stocksApi || 'https://api.robinhood.com/rhj',
    chainId: stockChain,
    enabled: chainById.has(stockChain) && process.env.STOCKS_ENABLED !== '0' && opts.stocksEnabled !== false,
    fetchImpl: opts.stocksFetch || fetch,
  });
  const history = require('./lib/pricehist').makeHistory(db);
  // every 10 minutes: remember every stock token's price, so the 24-hour change is known for all of them
  const recordStocks = async () => {
    try {
      await stocks.registry();
      const p = await stocks.prices();
      history.recordMany([...p.byAddr].map(([a, v]) => [`${stockChain}:${a}`, v.usd]));
    } catch {
      /* next time */
    }
  };
  if (stocks.enabled && !opts.noTimers) {
    setTimeout(recordStocks, 5000).unref();
    setInterval(recordStocks, 10 * 60_000).unref();
  }
  const vaultFactories = opts.vaultFactories || Chains.loadVaultFactories(chains);
  const solana = opts.solana === undefined ? Chains.loadSolana() : opts.solana;
  const solProofText = (evmAddress) => `Fort Wallet Solana key\nAccount: ${evmAddress}`;
  // Bitcoin: holdings, receive and send (no vault). Off with BTC_ENABLED=0.
  const bitcoin = opts.bitcoin === undefined ? Chains.loadBitcoin() : opts.bitcoin;
  const btcApi = bitcoin ? opts.btcApi || BtcApi.makeApi(bitcoin) : null;
  const btcProofOk = (btcAddress, evmAddress, proof) =>
    typeof btcAddress === 'string' &&
    BTC.isAddress(btcAddress) &&
    BTC.addressType(btcAddress) === 'p2wpkh' &&
    BTC.verifyProof(btcAddress, evmAddress, String(proof || ''));

  const q = {
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    insertUser: db.prepare(`INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?)`),
    updateAuth: db.prepare('UPDATE users SET auth_salt = ?, auth_hash = ?, keystore = ?, updated_at = ? WHERE id = ?'),
    setBackup: db.prepare('UPDATE users SET backup_confirmed = 1, updated_at = ? WHERE id = ?'),
    setSol: db.prepare('UPDATE users SET sol_address = ?, updated_at = ? WHERE id = ? AND sol_address IS NULL'),
    setBtc: db.prepare('UPDATE users SET btc_address = ?, updated_at = ? WHERE id = ? AND btc_address IS NULL'),
    deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
    insertSession: db.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ua, ip, last_seen, device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    touchSession: db.prepare('UPDATE sessions SET last_seen = ?, ip = ? WHERE token_hash = ?'),
    userSessions: db.prepare(
      'SELECT token_hash, created_at, last_seen, ua, ip, device FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen DESC'
    ),
    deleteUserSession: db.prepare('DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?'),
    insertTx: db.prepare(`INSERT OR IGNORE INTO transactions (user_id, chain_id, hash, recipient, token, amount, kind, status, created_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`),
    userTxs: db.prepare(
      'SELECT chain_id, hash, recipient, token, amount, kind, status, created_at FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 25'
    ),
    setTxStatus: db.prepare('UPDATE transactions SET status = ? WHERE chain_id = ? AND hash = ?'),
    recipients: db.prepare(
      'SELECT DISTINCT recipient AS address FROM transactions WHERE recipient IS NOT NULL AND user_id IN (SELECT id FROM users WHERE id = ?1 OR parent_id = ?1)'
    ),
    contacts: db.prepare('SELECT address, label FROM contacts WHERE user_id = ? ORDER BY label'),
    upsertContact: db.prepare(
      'INSERT INTO contacts (user_id, address, label) VALUES (?, ?, ?) ON CONFLICT(user_id, address) DO UPDATE SET label = excluded.label'
    ),
    deleteContact: db.prepare('DELETE FROM contacts WHERE user_id = ? AND address = ?'),
    recordTrade: db.prepare(`INSERT INTO transactions (user_id, chain_id, hash, recipient, token, amount, kind, status, created_at)
                             VALUES (?, ?, ?, ?, ?, ?, 'trade', 'pending', ?)
                             ON CONFLICT(chain_id, hash) DO UPDATE SET kind = 'trade', recipient = excluded.recipient, token = excluded.token, amount = excluded.amount
                             WHERE transactions.user_id = excluded.user_id`),
    addWatched: db.prepare('INSERT OR IGNORE INTO watched_tokens (user_id, chain_id, token, symbol, decimals) VALUES (?, ?, ?, ?, ?)'),
    watched: db.prepare('SELECT token, symbol, decimals FROM watched_tokens WHERE user_id = ? AND chain_id = ? LIMIT 200'),
    session: db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteOtherSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?'),
    deleteAllSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
    log: db.prepare('INSERT INTO security_log (user_id, event, at, ip) VALUES (?, ?, ?, ?)'),
    recentLog: db.prepare('SELECT event, at, ip FROM security_log WHERE user_id = ? ORDER BY at DESC LIMIT 12'),
    places: db.prepare(
      "SELECT DISTINCT ip FROM security_log WHERE user_id = ? AND event IN ('login', 'login_code', 'account_created', 'recovered_with_phrase') ORDER BY at DESC LIMIT 60"
    ),
    purgeLog: db.prepare('DELETE FROM security_log WHERE at < ?'),
  };
  const purge = () => {
    q.purgeSessions.run(Date.now());
    q.purgeLog.run(Date.now() - 90 * DAY);
  };
  purge();
  setInterval(purge, 3600_000).unref();

  const loginLimitEmail = S.limiter(8, 15 * 60_000); // failed logins per account, from anywhere it never logged in from
  const loginLimitHome = S.limiter(8, 15 * 60_000); // failed logins per account and place it already logged in from: a stranger's tries do not lock its owner out
  const loginLimitIp = S.limiter(30, 15 * 60_000); // failed logins per IP (shared networks)
  const signupLimit = S.limiter(20, 60 * 60_000); // new accounts per IP
  const takenLimit = S.limiter(20, 60 * 60_000); // "this login is taken" answers per IP: nobody tries a list of emails here
  const sensitiveLimit = S.limiter(10, 15 * 60_000); // password change, delete, recovery
  const challenges = new Map(); // recovery nonces, 10 minutes

  const app = express();
  // Express 4 does not look at the promise of an async answer: an error inside one would leave its request without an answer, and Node would stop the whole site
  for (const m of ['get', 'post', 'use']) {
    const add = app[m].bind(app);
    app[m] = (...a) =>
      m === 'get' && a.length === 1
        ? add(...a)
        : add(
            ...a.map((h) =>
              typeof h === 'function' && h.length < 4 && !h.handle
                ? (req, res, next) => {
                    const r = h(req, res, next);
                    if (r && typeof r.catch === 'function') r.catch(next);
                  }
                : h
            )
          );
  }
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // one proxy in front of the site

  // ---- headers ----
  // Only the Fort Wallet extension (its store ids, from EXTENSION_IDS) may show the site inside its side panel;
  // every other site is still refused (clickjacking protection).
  const extFrames = [...origins].filter((o) => /^chrome-extension:\/\/[a-p]{32}$/.test(o));
  const CSP =
    "default-src 'self'; script-src 'self'; style-src 'self'; " +
    "font-src 'self'; img-src 'self' data:; connect-src 'self' https://api.pwnedpasswords.com; " +
    `frame-ancestors ${["'self'", ...extFrames].join(' ')}; ` + // our own pages too: Fort City opens them in a panel (views/world.js)
    "base-uri 'none'; form-action 'self'; object-src 'none'";
  app.use((req, res, next) => {
    if (canonical && req.hostname !== canonical && req.hostname.endsWith(canonical.replace(/^www\./, ''))) {
      return res.redirect(301, `https://${canonical}${req.originalUrl}`);
    }
    res.set({
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      ...(extFrames.length ? {} : { 'X-Frame-Options': 'SAMEORIGIN' }), // frame-ancestors above says who may frame the site
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
    if (!dev) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  const PUBLIC = path.join(__dirname, 'public');
  app.use(Files.small(PUBLIC, { dev })); // made small once, kept by the browsers for a year: lib/files.js
  app.use(
    express.static(PUBLIC, {
      index: false,
      maxAge: dev ? 0 : '1h',
      setHeaders: (res, p) => {
        if (!dev) res.set('Cache-Control', Files.keep(res, p, PUBLIC, V.version));
        if (/[\\/](?:folk|mat|ride)[\\/]/.test(p)) {
          res.set('Cache-Control', dev ? 'public, max-age=0' : 'public, max-age=2592000, immutable');
          if (p.endsWith('.bin'))
            res.set('Content-Type', 'application/x-protobuf'); /* a name that Caddy makes smaller on the way: half of it */
        } /* the figures, the stones, the trees and the mounts of Fort City: public/js/world asks for them with a version */
      },
    })
  );
  I18N.mount(app);
  app.use('/api/x/all/send', express.json({ limit: '100kb' })); // twenty signed rules, and a list of limits for hundreds of stocks
  app.use('/api/people/photo', express.json({ limit: '96kb' })); // a profile photo, already made small by the page (lib/photo.js)
  app.use('/api/launch/draft', express.json({ limit: '96kb' })); // the picture of a token, made small in the same way
  app.use('/api/whispers', express.json({ limit: '40kb' })); // a private message, closed with two locks for each device of two people (lib/whispers.js)
  app.use(express.json({ limit: '24kb' }));
  const Admin = require('./lib/operator');
  const mx = Admin.metrics();
  app.use('/api', mx.middleware);

  // ---- sessions ----
  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: !dev, path: '/', maxAge: SESSION_DAYS * DAY };
  function readCookie(req) {
    const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{20,})`));
    return m ? m[1] : null;
  }
  function startSession(res, userId, req, device = null) {
    // device: the mark of a device that is not asked for the login code again (lib/twofactor.js)
    const token = S.newToken();
    const now = Date.now();
    q.insertSession.run(
      S.sha256(token),
      userId,
      now,
      now + SESSION_DAYS * DAY,
      String(req.get('user-agent') || '').slice(0, 300),
      req.ip || '',
      now,
      device
    );
    res.cookie(COOKIE, token, cookieOpts);
    return token;
  }
  const wallets = Wallets.makeWallets({ db });
  const visits = require('./lib/visits').makeVisits(db);
  app.use((req, res, next) => {
    const token = readCookie(req);
    if (token) {
      const s = q.session.get(S.sha256(token), Date.now());
      if (s) {
        const account = q.userById.get(s.user_id);
        req.tokenHash = s.token_hash;
        // Several wallets in one account (lib/wallets.js). req.account: the account, its login and its password. req.wallet and req.user: the wallet this request is
        // about, a row of the same table: what is counted, listed and signed by wallet works as if it were alone. The routes about the account itself use needAccount.
        const said = req.path.startsWith('/api/')
          ? (req.get('X-Fort-Wallet') ?? req.query.wallet)
          : req.path.startsWith('/app')
            ? req.query.w
            : undefined;
        const chosen = wallets.pick(account, s.wallet_id);
        const w = said === undefined ? chosen : wallets.pick(account, null, String(said)) || (req.path.startsWith('/api/') ? null : chosen);
        if (!w) return res.status(409).json({ error: 'This wallet is not in your account any more. Reload the page.' });
        req.account = account;
        req.chosen = chosen;
        req.user = req.wallet = w;
        if (!s.last_seen || Date.now() - s.last_seen > 5 * 60_000) q.touchSession.run(Date.now(), req.ip || '', s.token_hash);
      }
    }
    return next();
  });
  const ip = (req) => S.net(req.ip); // for the limits: one home, one count
  const log = (uid, event, req) =>
    q.log.run(req.account && req.user && uid === req.user.id ? req.account.id : uid, event, Date.now(), req.ip || ''); // the security log is the account's
  // a program that asks without stopping is slowed down before it costs anything: per account, else per place. Far above what a page needs
  const pace = opts.pace || [1500, 4000];
  const perUser = S.limiter(pace[0], 60_000);
  const perPlace = S.limiter(pace[1], 60_000);
  app.use('/api', (req, res, next) => {
    const [l, k] = req.account ? [perUser, req.account.id] : [perPlace, ip(req)];
    if (!l.check(k)) return res.status(429).json({ error: 'Too many requests. Wait a minute.' });
    l.hit(k);
    return next();
  });

  // ---- API guard: same-origin JSON only ----
  function api(req, res, next) {
    const o = req.headers.origin;
    const self = `${req.protocol}://${req.get('host')}`;
    if (req.method !== 'GET' && !(o === self || origins.has(o))) return res.status(403).json({ error: 'Request blocked.' });
    if (req.method !== 'GET' && !req.is('application/json')) return res.status(415).json({ error: 'Request blocked.' });
    res.set('Cache-Control', 'no-store');
    next();
  }
  const needUser = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please log in again.' }));
  /** for what belongs to the account and not to one of its wallets: login, devices, contacts, alerts, chat, invites */
  const needAccount = (req, res, next) => {
    if (!req.account) return res.status(401).json({ error: 'Please log in again.' });
    req.user = req.account;
    return next();
  };
  const NOWHERE = 'This wallet has no address on this network. Choose another wallet at the top of the page.';
  const fail = (res, code, msg) => res.status(code).json({ error: msg });

  app.use('/api', api);
  // the doors that our token opens (lib/doors.js), before the pages and the questions that they close, and the counter where things are paid (lib/counter.js), mounted further down
  let counter = null;
  const doors = require('./lib/doors').mountDoors(app, {
    db,
    needUser,
    limiter: S.limiter,
    holder: () => holdNow(),
    ours: () => Coin.live(),
    fortPrice: () => fortNow(),
    shown: async () => {
      const c = Coin.live();
      const h = c && market ? await market.feeds.head(c.chainId, c.chainId === 501 ? c.address : c.address.toLowerCase()) : null;
      return h ? { usd: h.usd } : null;
    },
    isAdmin: (u) => admin.isAdmin(u),
    place: (req) => ip(req),
    ...(opts.doors || {}),
  });
  app.locals.doors = doors;

  // the login code, for those who want it: asked on a device the account does not know (lib/twofactor.js)
  const knownPlace = (id, here) => q.places.all(id).some((r) => S.net(r.ip) === here);
  const twofa = require('./lib/twofactor').mountTwoFactor(app, {
    db,
    needUser: needAccount,
    fail,
    S,
    log,
    ip,
    startSession,
    cookieOpts,
    known: knownPlace,
    tell: (...a) => alerts.tell(...a),
    ...(opts.codeNow ? { now: opts.codeNow } : {}),
  });
  twofa.purge();
  setInterval(() => twofa.purge(), DAY).unref();
  app.locals.twofa = twofa;

  // networks and tokens each user adds (lib/networks.js), and invites (lib/referrals.js)
  const permissions = require('./lib/permissions').mountPermissions(app, {
    db,
    needUser,
    elsewhere: (a) => app.locals.score.score(a).then((v) => v.permissions),
    fail,
    limiter: S.limiter,
    RPC,
    chainFor: (u, id) => chainFor(u, id),
    exchangeContracts: (id) => LIFI.contractsFor(id),
    nameFor: (id, a) => (String(xpay.chain.at(id) || '').toLowerCase() === a ? 'Payments by tweet (Fort Wallet)' : null),
    tweets: (u) => xpay.all.where(u),
  });
  const nets = require('./lib/networks').mountNetworks(app, {
    db,
    chains,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    tradeOn: () => tradeOn,
    onChange: (u) => forgetHoldings(u),
    reservedIds: [solana && solana.id, bitcoin && bitcoin.id, 501, 20000000000001].filter(Boolean),
  });
  const chainFor = (user, id) => chainById.get(Number(id)) || nets.find(user, id);
  const Rewards = require('./lib/rewards');
  const rewardsEnv = opts.rewardsEnv || process.env;
  const swapConfirmed = async (t) => {
    if (t.status === 'confirmed') return true;
    if (t.status === 'failed') return false;
    if (solana && t.chain_id === solana.id) {
      const s = ((await RPC.call(solana, 'getSignatureStatuses', [[t.hash], { searchTransactionHistory: true }], 8000)).value || [])[0];
      return !s ? null : s.err ? false : s.confirmationStatus !== 'processed' || null;
    }
    const c = chainById.get(t.chain_id) || nets.catalog.get(t.chain_id);
    if (!c) return false;
    const r = await RPC.call(c, 'eth_getTransactionReceipt', [t.hash], 8000);
    return r ? r.status === '0x1' : null; // null: not known yet
  };
  const referrals = require('./lib/referrals').makeReferrals({
    db,
    shared: () => !!Rewards.settings(rewardsEnv),
    hasVault: async (address) => {
      const ids = Object.keys(vaultFactories)
        .map((id) => chainById.get(Number(id)))
        .filter((c) => c && (!c.testnet || c.id === 31337));
      const r = await Promise.all(
        ids.map((c) =>
          RPC.call(c, 'eth_call', [{ to: vaultFactories[c.id], data: VF.encodeFunctionData('vaultOf', [address]) }, 'latest'], 8000)
            .then((x) => BigInt(x === '0x' ? 0 : x) !== 0n)
            .catch(() => false)
        )
      );
      return r.some(Boolean);
    },
    confirmed: swapConfirmed,
  });
  app.get('/api/referrals', needAccount, async (req, res) => {
    await Promise.race([referrals.refresh(req.user.id).catch(() => {}), new Promise((ok) => setTimeout(ok, 6000))]);
    res.json({ ...referrals.status(req.user.id), fee: tradeOn ? lifiCfg.fee : 0 });
  });

  app.post('/api/signup', async (req, res) => {
    if (!signupLimit.check(ip(req))) return fail(res, 429, 'Too many new accounts from here. Try again later.');
    const { email, auth, address, keystore, solAddress, solProof, btcAddress, btcProof } = req.body || {};
    // "email" carries the login name: an email address or a username.
    if (typeof email === 'string' && !email.includes('@')) {
      if (!S.validUsername(email)) return fail(res, 400, 'Choose another username: 3 to 24 letters, numbers, dots, dashes or underscores.');
    } else if (!S.validEmail(email)) return fail(res, 400, 'Enter a valid email address.');
    if (!SOL.isAddress(solAddress) || !SOL.verify(solAddress, solProofText(address), String(solProof || '')))
      return fail(res, 400, 'Your wallet could not be created. Reload the page and try again.');
    // the Bitcoin address is optional (older pages did not send it) but, when sent, it must be proven
    if (btcAddress !== undefined && btcAddress !== null && !btcProofOk(btcAddress, address, btcProof))
      return fail(res, 400, 'Your wallet could not be created. Reload the page and try again.');
    if (!S.validAuth(auth) || !S.validAddress(address) || !S.validKeystore(keystore, address))
      return fail(res, 400, 'Your wallet could not be created. Reload the page and try again.');
    const e = email.trim().toLowerCase();
    const taken = () => {
      takenLimit.hit(ip(req));
      return fail(
        res,
        409,
        S.loginKind(e) === 'email'
          ? 'An account already exists with this email. Log in instead.'
          : 'This username is taken. Choose another one.'
      );
    };
    if (!takenLimit.check(ip(req))) return fail(res, 429, 'Too many attempts. Wait 15 minutes and try again.');
    if ((Admin.adminLogins().has(e) && process.env.ADMIN_SIGNUP !== '1') || q.userByEmail.get(e)) return taken();
    const { salt, hash } = await S.hashAuth(auth);
    const now = Date.now();
    let r;
    try {
      r = q.insertUser.run(e, salt, hash, address, keystore, now, now);
    } catch (x) {
      if (/UNIQUE/.test(x.message)) return taken();
      throw x;
    } // two at the same moment
    signupLimit.hit(ip(req));
    const uid = Number(r.lastInsertRowid);
    q.setSol.run(solAddress, now, uid);
    if (btcAddress) q.setBtc.run(btcAddress, now, uid);
    referrals.join(uid, (req.body || {}).ref, req.ip || '', address);
    log(uid, 'account_created', req);
    startSession(res, uid, req);
    res.json({ ok: true });
  });

  app.post('/api/login', async (req, res) => {
    const { email, auth } = req.body || {};
    if (!S.validLogin(email) || !S.validAuth(auth)) return fail(res, 400, 'Wrong login or password.');
    const e = email.trim().toLowerCase();
    const here = ip(req);
    const u = q.userByEmail.get(e);
    const home = !!u && knownPlace(u.id, here);
    const [count, key] = home ? [loginLimitHome, `${e}|${here}`] : [loginLimitEmail, e];
    if (!loginLimitIp.check(here) || !count.check(key)) return fail(res, 429, 'Too many attempts. Wait 15 minutes and try again.');
    loginLimitIp.hit(here);
    count.hit(key); // counted now, given back if the password is right
    if (!u) {
      await S.dummyCheck(auth);
      return fail(res, 401, 'Wrong login or password.');
    }
    if (!(await S.checkAuth(auth, u.auth_salt, u.auth_hash))) {
      log(u.id, 'login_failed', req);
      return fail(res, 401, 'Wrong login or password.');
    }
    loginLimitIp.back(here);
    count.back(key);
    const g = twofa.gate(u, auth, req, res, (req.body || {}).second === true);
    if (g.busy) return fail(res, 503, 'Too many logins right now. Try again in a minute.');
    if (g.ask)
      return fail(
        res,
        403,
        'This account asks for a code on a new device. Log in once on www.fortwallet.app in this browser, then come back here.'
      ); // the extension, or a page kept from an older version
    if (g.ticket) return res.json({ need: 'code', ticket: g.ticket });
    log(u.id, 'login', req);
    startSession(res, u.id, req, g.device);
    res.json({ ok: true });
  });

  app.post('/api/logout', (req, res) => {
    if (req.tokenHash) q.deleteSession.run(req.tokenHash);
    res.clearCookie(COOKIE, { ...cookieOpts, maxAge: undefined });
    res.json({ ok: true });
  });

  app.get('/api/me', needUser, (req, res) => {
    const u = req.user;
    const a = req.account;
    res.json({
      email: a.email,
      loginKind: S.loginKind(a.email),
      address: u.address || null,
      solAddress: u.sol_address || null,
      btcAddress: u.btc_address || null,
      backupConfirmed: !!a.backup_confirmed,
      createdAt: a.created_at,
      main: a.address,
      wallet: wallets.view(u),
    }); // main: the address of the account's own wallet, whose 12 words open the others
  });

  app.get('/api/activity', needAccount, (req, res) => res.json({ events: q.recentLog.all(req.user.id) }));

  // The encrypted keystore of the account. Only its owner can fetch it, and only the owner's password opens it (in the browser). wallet: the locked key of the
  // imported wallet this request is about, that the 12 words inside the keystore open. all=1 (the browser extension): the locked keys of all of them.
  const opened = new Map();
  app.get('/api/wallet/keystore', needUser, (req, res) => {
    const a = req.account;
    if (Date.now() - (opened.get(a.id) || 0) > 60_000) {
      if (opened.size > 50_000) opened.clear();
      opened.set(a.id, Date.now());
      log(a.id, 'keystore_opened', req);
    } // one line a minute: a loop does not fill the disk
    res.json({
      keystore: a.keystore,
      address: a.address,
      wallet: req.wallet.parent_id ? wallets.sealed(req.wallet) : null,
      ...(req.query.all === '1' ? { wallets: wallets.family(a).slice(1).map(wallets.sealed) } : {}),
    });
  });
  Wallets.mountWallets(app, { db, wallets, needUser, fail, S, log, onRemove: (w) => forgetHoldings(w) });

  // Accounts created before Solana support add their dedicated Solana address once, with the password
  // (login key) and a signature from the Solana key itself, so a stolen session cannot plant an address.
  app.post('/api/wallet/solana', needAccount, async (req, res) => {
    const { auth, solAddress, solProof } = req.body || {};
    const u = req.user;
    if (u.sol_address) return res.json({ ok: true, solAddress: u.sol_address });
    if (!sensitiveLimit.check(`add:${u.id}`)) return fail(res, 429, 'Too many attempts. Wait 15 minutes.');
    sensitiveLimit.hit(`add:${u.id}`);
    if (!S.validAuth(auth) || !(await S.checkAuth(auth, u.auth_salt, u.auth_hash))) return fail(res, 401, 'Your password is wrong.');
    sensitiveLimit.back(`add:${u.id}`);
    if (!SOL.isAddress(solAddress) || !SOL.verify(solAddress, solProofText(u.address), String(solProof || '')))
      return fail(res, 400, 'Invalid Solana key proof.');
    q.setSol.run(solAddress, Date.now(), u.id);
    log(u.id, 'solana_added', req);
    res.json({ ok: true, solAddress });
  });

  // Accounts created before Bitcoin support add their Bitcoin address once, the same way (password + key proof).
  app.post('/api/wallet/bitcoin', needAccount, async (req, res) => {
    const { auth, btcAddress, btcProof } = req.body || {};
    const u = req.user;
    if (!bitcoin) return fail(res, 404, 'Bitcoin is not available.');
    if (u.btc_address) return res.json({ ok: true, btcAddress: u.btc_address });
    if (!sensitiveLimit.check(`add:${u.id}`)) return fail(res, 429, 'Too many attempts. Wait 15 minutes.');
    sensitiveLimit.hit(`add:${u.id}`);
    if (!S.validAuth(auth) || !(await S.checkAuth(auth, u.auth_salt, u.auth_hash))) return fail(res, 401, 'Your password is wrong.');
    sensitiveLimit.back(`add:${u.id}`);
    if (!btcProofOk(btcAddress, u.address, btcProof)) return fail(res, 400, 'Invalid Bitcoin key proof.');
    q.setBtc.run(btcAddress, Date.now(), u.id);
    log(u.id, 'bitcoin_added', req);
    res.json({ ok: true, btcAddress });
  });

  app.post('/api/backup-confirmed', needAccount, (req, res) => {
    q.setBackup.run(Date.now(), req.user.id);
    log(req.user.id, 'backup_confirmed', req);
    res.json({ ok: true });
  });

  app.post('/api/password', needAccount, async (req, res) => {
    if (!sensitiveLimit.check('pw:' + req.user.id)) return fail(res, 429, 'Too many attempts. Wait 15 minutes.');
    const { auth, newAuth, keystore } = req.body || {};
    const u = req.user;
    if (!S.validAuth(auth) || !S.validAuth(newAuth)) return fail(res, 400, 'Something went wrong. Try again.');
    sensitiveLimit.hit('pw:' + u.id);
    if (!(await S.checkAuth(auth, u.auth_salt, u.auth_hash))) {
      log(u.id, 'password_change_failed', req);
      return fail(res, 401, 'Your current password is wrong.');
    }
    sensitiveLimit.back('pw:' + u.id);
    if (!S.validKeystore(keystore, u.address)) return fail(res, 400, 'Your wallet could not be re-encrypted. Nothing was changed.');
    const { salt, hash } = await S.hashAuth(newAuth);
    let box;
    try {
      box = twofa.rebox(u.id, auth, newAuth);
    } catch {
      return fail(
        res,
        409,
        'Your login code could not be kept with a new password. Switch it off, change your password, then switch it on again.'
      );
    }
    q.updateAuth.run(salt, hash, keystore, Date.now(), u.id);
    if (box) twofa.setBox(u.id, box);
    twofa.loseOthers(u.id, req.tokenHash);
    q.deleteOtherSessions.run(u.id, req.tokenHash);
    log(u.id, 'password_changed', req);
    res.json({ ok: true });
  });

  app.post('/api/account/delete', needAccount, async (req, res) => {
    if (!sensitiveLimit.check('del:' + req.user.id)) return fail(res, 429, 'Too many attempts. Wait 15 minutes.');
    const { auth } = req.body || {};
    sensitiveLimit.hit('del:' + req.user.id);
    if (!S.validAuth(auth) || !(await S.checkAuth(auth, req.user.auth_salt, req.user.auth_hash)))
      return fail(res, 401, 'Your password is wrong.');
    sensitiveLimit.back('del:' + req.user.id);
    q.deleteUser.run(req.user.id);
    res.clearCookie(COOKIE, { ...cookieOpts, maxAge: undefined });
    res.json({ ok: true });
  });

  // ---- recovery with the 12-word phrase (no email needed, nothing we can reset for anyone) ----
  const recoveryMessage = (email, nonce) =>
    `Fort Wallet account recovery\n${S.loginKind(email) === 'email' ? 'Email' : 'Username'}: ${email}\nNonce: ${nonce}`;
  // Its bare fingerprint is signed, not the text as a message: a wallet can be asked by any site to sign a message, never this. Before 26 December 2026
  // a site could have someone sign this text and replace the wallet kept on this server: the account was lost for whoever had not written down the 12 words.
  const recoveryDigest = (email, nonce) => keccak256(toUtf8Bytes(recoveryMessage(email, nonce)));
  app.post('/api/recover/challenge', (req, res) => {
    const { email } = req.body || {};
    if (!S.validLogin(email)) return fail(res, 400, 'Enter the email or username of the account.');
    if (!sensitiveLimit.check('rc:' + ip(req))) return fail(res, 429, 'Too many attempts. Wait 15 minutes.');
    sensitiveLimit.hit('rc:' + ip(req));
    const e = email.trim().toLowerCase();
    const nonce = crypto.randomBytes(16).toString('hex');
    challenges.set(nonce, { email: e, exp: Date.now() + 10 * 60_000 });
    for (const [k, v] of challenges) if (v.exp < Date.now()) challenges.delete(k);
    res.json({ message: recoveryMessage(e, nonce), nonce }); // same answer whether or not the account exists
  });

  app.post('/api/recover', async (req, res) => {
    if (!sensitiveLimit.check('rv:' + ip(req))) return fail(res, 429, 'Too many attempts. Wait 15 minutes.');
    const { nonce, signature, newAuth, keystore, solAddress, solProof, btcAddress, btcProof } = req.body || {};
    const generic = 'This recovery phrase does not match this account.';
    const c = typeof nonce === 'string' && challenges.get(nonce);
    if (!c || c.exp < Date.now()) return fail(res, 400, 'This recovery attempt expired. Start again.');
    challenges.delete(nonce);
    const u = q.userByEmail.get(c.email);
    if (!u || typeof signature !== 'string' || !S.validAuth(newAuth)) return fail(res, 400, generic);
    let signer;
    try {
      signer = recoverAddress(recoveryDigest(c.email, nonce), signature);
    } catch {
      return fail(res, 400, generic);
    }
    if (signer.toLowerCase() !== u.address.toLowerCase()) {
      sensitiveLimit.hit('rv:' + ip(req));
      log(u.id, 'recovery_failed', req);
      return fail(res, 400, generic);
    }
    if (!S.validKeystore(keystore, u.address)) return fail(res, 400, generic);
    const { salt, hash } = await S.hashAuth(newAuth);
    const hadCode = twofa.on(u.id);
    q.updateAuth.run(salt, hash, keystore, Date.now(), u.id);
    q.deleteAllSessions.run(u.id);
    twofa.drop(u.id); // the 12 words are the way back for whoever lost the phone of the login code
    if (!u.sol_address && SOL.isAddress(solAddress) && SOL.verify(solAddress, solProofText(u.address), String(solProof || '')))
      q.setSol.run(solAddress, Date.now(), u.id);
    if (bitcoin && !u.btc_address && btcProofOk(btcAddress, u.address, btcProof)) q.setBtc.run(btcAddress, Date.now(), u.id);
    log(u.id, 'recovered_with_phrase', req);
    if (hadCode) alerts.tell(u.id, 'code_lost', {}, '/app/settings').catch(() => {});
    startSession(res, u.id, req);
    res.json({ ok: true, codeOff: hadCode });
  });

  // ---- networks, portfolio, blockchain proxy ----
  // Vaults on real-money networks (only with VAULT_ALLOW_MAINNET=1) are shown ONLY to the accounts listed in
  // VAULT_MAINNET_USERS (logins, comma-separated): the owner's own tests before an audit. Everyone else: test networks.
  const mainnetUsers = new Set(
    String(process.env.VAULT_MAINNET_USERS || opts.vaultMainnetUsers || '')
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean)
  );
  const vaultAllowed = (user, chainId) => {
    const c = chainById.get(Number(chainId));
    if (!c || !vaultFactories[c.id]) return false;
    // After the audit: VAULT_MAINNET_PUBLIC=1 opens mainnet vaults to everyone.
    return (
      !!c.testnet ||
      process.env.VAULT_MAINNET_PUBLIC === '1' ||
      !!opts.vaultMainnetPublic ||
      (!!user && mainnetUsers.has(String(user.email).toLowerCase()))
    );
  };
  const vaultsFor = (user) => Object.fromEntries(Object.entries(vaultFactories).filter(([id]) => vaultAllowed(user, id)));
  // VAULT_AUDIT_NAME: who audited the vault contracts (shown in the app). Without it the app says "not audited".
  // Default: the two audit rounds by Claude (Anthropic); VAULT_AUDIT_NAME can name a later audit, "none" removes it.
  const auditRaw = process.env.VAULT_AUDIT_NAME || opts.vaultAuditName || 'Claude (Anthropic), 2 audit rounds, all findings fixed';
  const auditName = auditRaw === 'none' ? '' : String(auditRaw).slice(0, 80);
  app.get('/api/chains', (req, res) =>
    res.json({
      chains: [...chains, ...nets.added(req.user)].map(Chains.publicView),
      solana: Chains.publicSolana(solana),
      bitcoin: Chains.publicBitcoin(bitcoin),
      vaults: vaultsFor(req.user),
      vaultAudit: auditName || null,
    })
  );

  const movers = opts.movers || require('./lib/movers').makeMovers({ chains: [...chains, ...nets.catalog.values()], solana, bitcoin });
  if (!opts.noTimers && movers.start) movers.start();
  app.get('/api/movers', async (req, res) => {
    let m = movers.read();
    if (!m.list.length && m.running) {
      await Promise.race([
        m.running,
        new Promise((r) => {
          setTimeout(r, 5000);
        }),
      ]);
      m = movers.read();
    }
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ list: m.list, at: m.at });
  });

  const pricing = require('./lib/prices').makePrices({
    ids: () => [
      ...chains.map((c) => c.priceId),
      ...[...nets.catalog.values()].map((c) => c.priceId),
      ...Object.values(require('./lib/known')).map((k) => k.priceId),
      solana && solana.priceId,
      bitcoin && bitcoin.priceId,
    ],
  });
  const prices = pricing.state;
  const getPrices = pricing.read;

  // Holdings per network, kept 60 s (a full scan reads hundreds of token balances). After a transaction the
  // user's entries are dropped.
  const holdCache = new Map();
  const freshLimit = S.limiter(10, 60_000);
  const forgetHoldings = (u) => {
    const a = u.parent_id ? q.userById.get(u.parent_id) : u;
    const all = new Set([u, ...(a ? wallets.family(a) : [])].flatMap((w) => [w.address, w.sol_address, w.btc_address]).filter(Boolean));
    for (const m of [holdCache, whole])
      for (const [k, v] of m)
        if (all.has(k.split('|')[0])) {
          if (m === whole) v.at = Math.min(v.at, Date.now() - WHOLE + 60_000);
          else m.delete(k);
        }
  }; // of every wallet of this person: money often goes from one to another. In a minute, all the tokens are looked at again
  const LIFI_IDS = new Set([1, 10, 56, 137, 4663, 8453, 42161, 501]); // networks the route service lists tokens for
  const scanEnv = opts.holdingsScanLimit ?? process.env.HOLDINGS_SCAN_LIMIT; // tests on forks set 0 (forks fetch each contract upstream)
  const scanMax = scanEnv === undefined || scanEnv === '' ? Infinity : Math.max(0, Number(scanEnv) || 0);
  // a network added by hand has its own RPC per user: its balances are never shared between two accounts
  const holdKey = (c, owner, userId) => `${owner}|${c.id}${c.custom ? `|${userId}` : ''}`;
  // every token that arrived at an address, even on no list (lib/arrivals.js): looked for while the page is answered, and shown a moment later
  const arrivals = require('./lib/arrivals').makeArrivals({
    db,
    call: RPC.call,
    fetchImpl: Alchemy.door,
    key: String(process.env.ALCHEMY_KEY || '').trim(),
    nodeOf: (id, k) => require('./lib/track').nodeOf(id, k),
    picture: (...a) => logos.hint(...a),
    ...(opts.arrivals || {}),
  });
  const lookFor = (c, owner, u, fresh) =>
    c.testnet || c.custom || scanMax === 0
      ? null
      : arrivals.look(c, owner, { born: u.parent_id ? 0 : u.created_at, fresh }).then(
          (n) => {
            if (n) holdCache.delete(holdKey(c, owner, u.id));
            return n;
          },
          () => null
        );
  async function solRow(c, owner, list, extra) {
    // a token that no list knows is named a moment later, for the next look
    const names = { get: (mint) => arrivals.names(c.id, [mint]).get(mint) };
    const r = await Holdings.sol(c, owner, { call: RPC.call, list, extra, names });
    const mute = r.assets.filter((a) => a.symbol === 'Unknown token').map((a) => a.token);
    if (mute.length && scanMax > 0)
      arrivals.learn(c.id, 'solana', mute).then(
        (n) => {
          if (n) for (const k of holdCache.keys()) if (k.startsWith(`${owner}|${c.id}`)) holdCache.delete(k);
        },
        () => {}
      );
    return r; // (their pictures come with their names)
  }
  // The lists hold 18,000 tokens. All of them are looked at when a wallet is seen for the first time, then every five minutes, or a minute after its owner moved money. In between, one reads what it
  // holds, what was bought here and what arrived (lib/arrivals.js). The same question is never on its way twice, and eight networks at most are read whole at the same time, for the whole site: on
  // 31 December 2026, pages that asked again every two seconds each started a whole reading, and the site answered nobody any more.
  const whole = new Map();
  const WHOLE = 5 * 60_000;
  const reading = new Map();
  let busyWhole = 0;
  const line = [];
  const inTurn = async (f) => {
    while (busyWhole >= 8)
      await new Promise((ok) => {
        line.push(ok);
      });
    busyWhole += 1;
    try {
      return await f();
    } finally {
      busyWhole -= 1;
      const next = line.shift();
      if (next) next();
    }
  };
  function holdingsRow(c, owner, userId, isSol, fresh) {
    const k = holdKey(c, owner, userId);
    const hit = holdCache.get(k);
    if (hit && !fresh && Date.now() - hit.at < 60_000) return Promise.resolve(hit.row);
    const on = reading.get(k);
    if (on && (!fresh || on.all || Date.now() - on.at < 3000)) return on.p;
    const w = whole.get(k);
    const all = !isSol && (!w || Date.now() - w.at > (fresh ? 60_000 : WHOLE));
    const me = { all, at: Date.now() };
    me.p = readRow(c, owner, userId, isSol, { k, hit, all, w }).finally(() => {
      if (reading.get(k) === me) reading.delete(k);
    });
    reading.set(k, me);
    return me.p;
  }
  async function readRow(c, owner, userId, isSol, { k, hit, all, w }) {
    try {
      let lost = false;
      const list =
        LIFI_IDS.has(c.id) || nets.catalog.has(c.id)
          ? await tokenList(c.id).catch(() => {
              lost = true;
              return [];
            })
          : []; // lost: no list at this moment, so no whole reading either
      const fort = Coin.live();
      const extra = [
        ...(fort && fort.chainId === c.id && !isSol
          ? [{ address: fort.address, symbol: fort.symbol, name: fort.name, decimals: fort.decimals }]
          : []),
        ...q.watched
          .all(userId, c.id)
          .map((w) => ({ address: w.token, symbol: w.symbol, name: w.symbol, decimals: w.decimals, mine: true })),
      ]; // our own token is always read, even when one has none
      // (HOLDINGS_SCAN_LIMIT=0, on test forks, also skips them: a fork fetches each contract from upstream)
      const scan =
        stocks.enabled && c.id === stockChain && scanMax > 0
          ? (await stocks.registry()).list.map((t) => ({ address: t.address, symbol: t.symbol, name: t.name, decimals: t.decimals }))
          : [];
      const ask = () =>
        Holdings.evm(c, owner, {
          call: RPC.call,
          list,
          extra,
          scan,
          max: scanMax,
          found: arrivals.of(c.id, owner),
          pick: all ? null : w.pick,
          held: w ? w.pick : null,
        });
      const r = isSol ? await solRow(c, owner, list, extra) : all && list.length > 400 ? await inTurn(ask) : await ask();
      if (lost && all && !isSol) r.partial = true;
      // a token whose network did not answer keeps its last amount: a node that is silent must not make somebody believe that their dollars are gone
      if (r.missed && r.missed.length) {
        const mute = new Set(r.missed);
        for (const a of (hit && hit.row.assets) || [])
          if (a.token && a.balance && a.balance !== '0' && mute.has(a.token.toLowerCase())) r.assets.push({ ...a, late: true });
      }
      if (!isSol) {
        const held = r.assets.filter((a) => a.token).map((a) => a.token.toLowerCase());
        if (!all) held.forEach((t) => w.pick.add(t));
        else {
          if (whole.size > 20_000) whole.clear();
          const ever = !r.partial || Boolean(w && w.ever);
          const tries = ever ? 0 : ((w && w.tries) || 0) + 1;
          whole.set(k, {
            at: r.partial ? Date.now() - WHOLE + (ever ? 120_000 : [12_000, 18_000, 30_000, 60_000][tries - 1] || 120_000) : Date.now(),
            pick: new Set([...(r.partial && w ? w.pick : []), ...held]),
            partial: r.partial,
            ever,
            tries,
          });
        }
      } // a network that refused a part of it is looked at whole again in two minutes; as long as it never gave everything, after a few seconds, and until then the page says that it is still reading (five times at most: a network that never answers does not keep the page waiting for ever)
      const seen = isSol ? null : whole.get(k);
      const early = Boolean(seen && !seen.ever && seen.tries < 6);
      const row = {
        chainId: c.id,
        assets: r.assets,
        partial: r.partial || (!all && !isSol && w.partial),
        ...(r.missed && r.missed.length ? { missing: true } : {}),
        at: Date.now(),
        ...(early ? { updating: true } : {}),
      };
      holdCache.set(k, { at: Date.now() - (early ? 60_000 - Math.min(60_000, Math.max(1000, seen.at + WHOLE - Date.now())) : 0), row }); // kept until the next whole reading
      return row;
    } catch {
      // keep showing the last balances we read, marked as such
      return hit
        ? { ...hit.row, stale: true, error: 'Network unreachable right now.' }
        : { chainId: c.id, assets: [], error: 'Network unreachable right now.' };
    }
  }
  // Bitcoin balance (confirmed + unconfirmed), same 60 s cache and "last known" fallback as the other networks
  async function btcRow(addr, fresh) {
    const k = `${addr}|${bitcoin.id}`;
    const hit = holdCache.get(k);
    if (hit && !fresh && Date.now() - hit.at < 60_000) return hit.row;
    try {
      const bal = await btcApi.balance(addr);
      const row = {
        chainId: bitcoin.id,
        assets: [{ symbol: 'BTC', name: 'Bitcoin', token: null, decimals: 8, balance: bal.toString(), price: null, known: true }],
        partial: false,
        at: Date.now(),
      };
      holdCache.set(k, { at: Date.now(), row });
      return row;
    } catch {
      return hit
        ? { ...hit.row, stale: true, error: 'Network unreachable right now.' }
        : { chainId: bitcoin.id, assets: [], error: 'Network unreachable right now.' };
    }
  }
  /** an answer that one waits for, but not for long: null after that */ const within = (p, ms) =>
    Promise.race([
      Promise.resolve(p).catch(() => null),
      new Promise((ok) => {
        setTimeout(() => ok(null), ms).unref();
      }),
    ]);
  /** the same, and whether it is only late: a price that did not come in time is asked again two seconds later by the page */ const soon =
    async (p, ms) => {
      let out = false;
      const v = await Promise.race([
        Promise.resolve(p).catch(() => null),
        new Promise((ok) => {
          setTimeout(() => {
            out = true;
            ok(null);
          }, ms).unref();
        }),
      ]);
      return { v, late: v === null && out };
    };
  /** what our token is worth, for the eyes: the sure price first (lib/tokenprice.js), else the one of its market. Nobody pays with this one */
  const fortSeen = async () => {
    const p = await fortNow().catch(() => null);
    if (p && p.usd > 0) return p.usd;
    const c = Coin.live();
    const h = c && market ? await market.feeds.head(c.chainId, c.chainId === 501 ? c.address : c.address.toLowerCase()) : null;
    return h && h.usd > 0 ? h.usd : null;
  };
  /** the prices of the last ten minutes: while a new one is on its way, the total never falls because of it */
  const lastPx = new Map();
  const keepPx = (k, usd) => {
    if (lastPx.size > 20_000) lastPx.clear();
    lastPx.set(k, { usd, at: Date.now() });
    return usd;
  };
  const hadPx = (k) => {
    const x = lastPx.get(k);
    return x && Date.now() - x.at < 600_000 ? x.usd : null;
  };
  /** the price of the tokens that the list of the route service does not price: bought here on their first day, or received from somebody. The deepest market speaks, and it needs $1,000 (lib/spot.js) */
  async function latePrices(rows, ms) {
    const out = new Map();
    await Promise.all(
      rows.map(async (r) => {
        const c = chainById.get(r.chainId) || (solana && solana.id === r.chainId ? solana : null);
        if (!c || c.testnet) return;
        const l = r.assets
          .filter((a) => a.token && a.price === null && a.balance && a.balance !== '0' && !Coin.isOurs(r.chainId, a.token))
          .map((a) => a.token)
          .slice(0, 90);
        if (!l.length) return;
        const m = await soon(spot.prices(r.chainId, l), ms);
        if (m.v) for (const [t, v] of m.v) out.set(`${r.chainId}|${t}`, keepPx(`${r.chainId}|${t}`, v));
        if (m.late)
          for (const t of l) {
            const k = `${r.chainId}|${r.chainId === 501 ? t : t.toLowerCase()}`;
            const v = hadPx(k);
            if (v) out.set(k, v);
            else out.set(`late|${r.chainId}`, true);
          }
      })
    );
    return out;
  }
  app.get('/api/portfolio', needUser, async (req, res) => {
    const addr = req.user.address;
    // "Refresh" reads everything again, up to 10 times a minute per user (then the 60 s copy is used)
    const fresh = Boolean(req.query.fresh) && freshLimit.check(req.user.id);
    if (fresh) freshLimit.hit(req.user.id);
    const pricesP = getPrices(); // in parallel with the balance reads below
    // quick=1 (dashboard, Send): answer within PORTFOLIO_SOFT_MS with what is ready. A slow network keeps loading in the
    // background (its result fills the 60 s cache) and is marked "updating", with its last known balances if any.
    const quick = req.query.quick === '1';
    const only = /^\d{1,12}$/.test(String(req.query.only || '')) ? Number(req.query.only) : null;
    const want = (c) => only === null || c.id === only; // only=8453: this network alone, for a page that works on one of them
    const soft = Number(process.env.PORTFOLIO_SOFT_MS || 2500);
    const race = (c, p) =>
      !quick
        ? p
        : Promise.race([
            p,
            new Promise((ok) =>
              setTimeout(() => {
                const hit = holdCache.get(
                  holdKey(
                    c,
                    c.id === (solana && solana.id) ? req.user.sol_address : c.id === (bitcoin && bitcoin.id) ? req.user.btc_address : addr,
                    req.user.id
                  )
                );
                ok(hit ? { ...hit.row, updating: true } : { chainId: c.id, assets: [], updating: true });
              }, soft)
            ),
          ]);
    const mine = nets.added(req.user);
    const mineById = new Map(mine.map((c) => [c.id, c]));
    // a network is read while one looks for tokens that just arrived there: when there is a new one, its balances are read once more
    const withNew = async (c, p, look) => {
      const row = await p;
      const n = await within(look, quick ? 700 : 6000);
      return n ? holdingsRow(c, addr, req.user.id, false, true) : row;
    };
    const rows = await Promise.all([
      ...(addr ? [...chains, ...mine] : [])
        .filter(want)
        .map((c) => race(c, withNew(c, holdingsRow(c, addr, req.user.id, false, fresh), lookFor(c, addr, req.user, fresh)))), // an imported Solana or Bitcoin key has no address on these networks
      ...(solana && want(solana) && req.user.sol_address
        ? [race(solana, holdingsRow(solana, req.user.sol_address, req.user.id, true, fresh))]
        : []),
      ...(bitcoin && want(bitcoin) && req.user.btc_address ? [race(bitcoin, btcRow(req.user.btc_address, fresh))] : []),
    ]);
    const px = await pricesP;
    const pxChange = prices.change;
    const more = await latePrices(rows, quick ? 1200 : 7000);
    const fort = Coin.live();
    const fortGot = fort && rows.some((r) => r.chainId === fort.chainId) ? await soon(fortSeen(), quick ? 1200 : 7000) : { v: null };
    const fortKey = fort ? `${fort.chainId}|${fort.address}` : '';
    const fortUsd = fortGot.v ? keepPx(fortKey, fortGot.v) : fort ? hadPx(fortKey) : null;
    if (fortGot.late && !fortUsd) more.set(`late|${fort.chainId}`, true);
    const stockPx =
      stocks.enabled && rows.some((r) => r.chainId === stockChain)
        ? await stocks.prices().catch(() => ({ byAddr: new Map() }))
        : { byAddr: new Map() };
    const seen = [];
    const out = rows.map((row) => {
      const c =
        chainById.get(row.chainId) ||
        mineById.get(row.chainId) ||
        (solana && solana.id === row.chainId ? solana : null) ||
        (bitcoin && bitcoin.id === row.chainId ? bitcoin : null);
      return {
        ...row,
        ...((addr && arrivals.first(row.chainId, addr)) || more.has(`late|${row.chainId}`) ? { updating: true } : {}),
        assets: row.assets.map((a) => {
          const stock = a.token ? stocks.find(row.chainId, a.token) : null;
          const sp = stock ? stockPx.byAddr.get(a.token.toLowerCase()) : null;
          const own = Coin.isOurs(row.chainId, a.token);
          const usd = sp
            ? sp.usd
            : a.token
              ? (a.price ??
                (own ? fortUsd : null) ??
                more.get(`${row.chainId}|${row.chainId === 501 ? a.token : a.token.toLowerCase()}`) ??
                null)
              : (px[c.priceId] ?? (c.ownPriceOnly ? null : a.price) ?? null);
          // change over 24 h: the price source's own figure for network coins; for tokens, against the price this
          // site saw 24 hours ago (none for dollar tokens priced at $1, none before 24 hours of history)
          const fixed =
            a.token && (c.tokens || []).some((t) => String(t.address || t.mint).toLowerCase() === String(a.token).toLowerCase());
          const key = a.token ? `${row.chainId}:${row.chainId === (solana && solana.id) ? a.token : a.token.toLowerCase()}` : null;
          if (key && usd && !fixed) seen.push([key, usd]);
          const change24h = !a.token ? (pxChange[c.priceId] ?? null) : fixed ? null : history.change24h(key, usd);
          return {
            symbol: a.symbol,
            name: stock ? stock.name : a.name,
            token: a.token,
            decimals: a.decimals,
            balance: a.balance,
            known: a.known || !!stock,
            usd: a.found ? null : usd,
            ...(a.found && usd ? { about: usd } : {}) /* nobody checked it: its price is shown apart, and no page adds it to a total */,
            change24h: change24h === null || !Number.isFinite(change24h) ? null : Math.round(change24h * 100) / 100,
            ...(stock ? { stock: true } : {}),
            ...(own ? { ours: true } : a.mine ? { mine: true } : a.found ? { found: true } : {}),
          };
        }),
      };
    });
    try {
      history.recordMany(seen);
    } catch {
      /* the history is optional */
    }
    if (scanMax > 0)
      for (const r of rows) {
        const l = r.assets.filter((a) => a.token && (a.found || a.mine)).map((a) => a.token);
        if (l.length) arrivals.learn(r.chainId, require('./lib/logos').DS_CHAIN[r.chainId], l).catch(() => {});
      } // the pictures of what no list knows
    res.json({
      address: addr || null,
      solAddress: req.user.sol_address || null,
      btcAddress: req.user.btc_address || null,
      chains: out,
      ...(fort && (fort.chainId === 501 ? req.user.sol_address : addr) && (fort.chainId === 501 ? solana : chainById.get(fort.chainId))
        ? { fort: { chainId: fort.chainId, token: fort.address, symbol: fort.symbol, name: fort.name, decimals: fort.decimals } }
        : {}),
      at: Date.now(),
      updating: out.some((r) => r.updating),
    });
  });

  // Robinhood Stock Tokens, for the Buy screen: the official list with prices and the change over 24 hours.
  app.get('/api/stocks', async (req, res) => {
    if (!stocks.enabled) return res.json({ chainId: stockChain, stocks: [] });
    try {
      const [r, p] = await Promise.all([stocks.registry(), stocks.prices()]);
      res.set('Cache-Control', 'public, max-age=30');
      res.json({
        chainId: stockChain,
        issuer: 'Robinhood Assets (Jersey) Limited',
        stocks: r.list.map((t) => {
          const v = p.byAddr.get(t.address.toLowerCase());
          const ch = v ? history.change24h(`${stockChain}:${t.address.toLowerCase()}`, v.usd) : null;
          return {
            address: t.address,
            symbol: t.symbol,
            company: t.company,
            name: t.name,
            usd: v ? v.usd : null,
            halted: v ? v.halted : false,
            change24h: ch === null ? null : Math.round(ch * 100) / 100,
          };
        }),
      });
    } catch {
      res.json({ chainId: stockChain, stocks: [] });
    }
  });

  // ---- vaults (testnet only until audited): everything the vault screen shows, read in one request ----
  const { Interface, id: topicId, zeroPadValue } = require('ethers');
  const VF = new Interface(['function vaultOf(address) view returns (address)', 'function isVault(address) view returns (bool)']);
  const VV = new Interface([
    'function delay() view returns (uint64)',
    'function minDelay() view returns (uint64)',
    'function frozen() view returns (bool)',
    'function ownerFrozen() view returns (bool)',
    'function unfreezeEta() view returns (uint64)',
    'function guardianFreezeUntil() view returns (uint64)',
    'function epoch() view returns (uint32)',
    'function transferCount() view returns (uint256)',
    'function pendingDelay() view returns (uint64)',
    'function pendingDelayEta() view returns (uint64)',
    'function guardianList() view returns (address[])',
    'function threshold() view returns (uint8)',
    'function emergencyKey() view returns (address)',
    'function owner() view returns (address)',
    'function limits(address) view returns (uint256, uint256)',
    'function pendingLimits(address) view returns ((uint256, uint256), uint64)',
    'function spentToday(address) view returns (uint256)',
    'function trusted(address) view returns (bool)',
    'function trustedEta(address) view returns (uint64)',
    'function transfers(uint256) view returns (address, address, uint256, uint64, bool, uint32)',
    'function isGuardian(address) view returns (bool)',
    'function trustedOnly() view returns (bool)',
    'function trustedOnlyOffEta() view returns (uint64)',
    'function guardianChange() view returns (address, address, uint8, uint64)',
    'function exitTo() view returns (address)',
    'function exitEta() view returns (uint64)',
    'function exitApprovals() view returns (uint8)',
    'function exitCancelAt() view returns (uint64)',
    'function pendingEmergencyKey() view returns (address)',
    'function emergencyKeyEta() view returns (uint64)',
    'function recovery() view returns (address, uint64, uint8, bool)',
    'function recoveryCancelAt() view returns (uint64)',
    'function pendingSwaps(uint256) view returns (address router, address tokenIn, uint256 amountIn, address tokenOut, uint256 minOut, bytes32 dataHash, uint64 executeAfter, bool done, uint32 epoch)',
    'function routerEta(address) view returns (uint64)',
    'function bridgeEta(address) view returns (uint64)',
    'function twinVaultEta(uint64) view returns (uint64)',
    'function pendingTwinVault(uint64) view returns (bytes32)',
  ]);
  // Audit W2: everything someone must react to in time (exit, emergency-key change, recovery, guardian change).
  async function safetyOf(r) {
    const [xTo, xEta, xApp, xCancel, pek, pekEta, rec, recCancel, gc] = await Promise.all([
      r('exitTo'),
      r('exitEta'),
      r('exitApprovals'),
      r('exitCancelAt'),
      r('pendingEmergencyKey'),
      r('emergencyKeyEta'),
      r('recovery'),
      r('recoveryCancelAt'),
      r('guardianChange'),
    ]);
    return {
      exit: xEta[0] > 0n ? { to: xTo[0], eta: Number(xEta[0]), approvals: Number(xApp[0]), cancelAt: Number(xCancel[0]) } : null,
      emergencyKeyChange: pekEta[0] > 0n ? { key: pek[0], eta: Number(pekEta[0]) } : null,
      recovery: /^0x0{40}$/i.test(rec[0])
        ? null
        : { newOwner: rec[0], eta: Number(rec[1]), approvals: Number(rec[2]), backed: rec[3], cancelAt: Number(recCancel[0]) },
      guardianChange: gc[3] > 0n ? { oldGuardian: gc[0], newGuardian: gc[1], threshold: Number(gc[2]), eta: Number(gc[3]) } : null,
    };
  }
  const BAL = new Interface(['function balanceOf(address) view returns (uint256)']);
  const vaultLimit = S.limiter(60, 60_000);
  const ADDR = /^0x[0-9a-fA-F]{40}$/;
  // Audit W9/W10: a vault is real only if this network's factory created it. Never ask the contract itself.
  // New factories answer isVault(); older ones (none in production) are checked through their VaultCreated log,
  // from the block given in VAULT_FACTORY_BLOCKS (JSON {"chainId": block}) when the provider limits log ranges.
  const VAULT_CREATED = topicId('VaultCreated(address,address)');
  let factoryBlocks = {};
  try {
    factoryBlocks = JSON.parse(process.env.VAULT_FACTORY_BLOCKS || '{}');
  } catch {
    factoryBlocks = {};
  }
  const realVaults = new Map(); // `${chainId}:${address}` -> true (only positive answers are kept)
  async function isFactoryVault(c, addr, t = 15000) {
    const factory = vaultFactories[c.id];
    if (!factory || !ADDR.test(String(addr))) return false;
    const k = `${c.id}:${String(addr).toLowerCase()}`;
    if (realVaults.has(k)) return true;
    let ok = false;
    try {
      [ok] = VF.decodeFunctionResult(
        'isVault',
        await RPC.call(c, 'eth_call', [{ to: factory, data: VF.encodeFunctionData('isVault', [addr]) }, 'latest'], t)
      );
    } catch {
      const from = factoryBlocks[c.id] !== undefined ? '0x' + Number(factoryBlocks[c.id]).toString(16) : '0x0';
      const logs = await RPC.call(
        c,
        'eth_getLogs',
        [{ address: factory, fromBlock: from, toBlock: 'latest', topics: [VAULT_CREATED, null, zeroPadValue(addr, 32)] }],
        t
      ).catch(() => []);
      ok = Array.isArray(logs) && logs.length > 0;
    }
    if (ok) realVaults.set(k, true);
    return !!ok;
  }
  // Audit W11: every transfer that can still run, biggest first (not only the last 25), with a cap.
  const MAX_DELAY_S = 30 * 86400;
  const EXECUTION_WINDOW_S = 14 * 86400;
  async function waitingTransfers(r, epoch, now, cap = 400) {
    const n = Number((await r('transferCount'))[0]);
    const held = [];
    let next = n - 1;
    let truncated = false;
    scan: while (next >= 0) {
      const ids = [];
      for (let i = next; i >= 0 && ids.length < 25; i--) ids.push(i);
      if (n - 1 - ids[ids.length - 1] >= cap) {
        truncated = true;
        break;
      }
      const rows = await Promise.all(ids.map((i) => r('transfers', [i])));
      for (let k = 0; k < rows.length; k++) {
        const [token, to, amount, after, done, ep] = rows[k];
        if (Number(after) + MAX_DELAY_S + EXECUTION_WINDOW_S < now) break scan; // this one and all older ones expired
        if (!done && Number(ep) === epoch && Number(after) + EXECUTION_WINDOW_S >= now)
          held.push({ id: ids[k], token, to, amount: amount.toString(), after: Number(after) });
      }
      next = ids[ids.length - 1] - 1;
    }
    held.sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : BigInt(b.amount) < BigInt(a.amount) ? -1 : 0));
    return { held, truncated };
  }
  // Audit W11 / W2: held swaps and router, bridge and twin-vault proposals, from the vault's own logs.
  const VLOG = new Interface([
    'event SwapHeld(uint256 indexed id, address indexed tokenIn, uint256 amountIn, address indexed tokenOut, uint64 executeAfter)',
    'event RouterProposed(address indexed router, uint64 eta)',
    'event BridgeProposed(address indexed adapter, uint64 eta)',
    'event TwinVaultProposed(uint64 indexed chainId, bytes32 vault, uint64 eta)',
  ]);
  async function pendingFromLogs(c, vault, r, epoch, now, t) {
    const out = { swaps: [], routers: [], bridges: [], twins: [], logsOk: true };
    let fromBlock = '0x0';
    try {
      const head = Number(await RPC.call(c, 'eth_blockNumber', [], t));
      const secs = Number(c.blockSeconds) || (c.id === 1 ? 12 : 2);
      fromBlock = '0x' + Math.max(0, head - Math.ceil((MAX_DELAY_S + EXECUTION_WINDOW_S) / Math.max(0.05, secs))).toString(16);
    } catch {
      /* from genesis */
    }
    let logs;
    try {
      logs = await RPC.call(c, 'eth_getLogs', [{ address: vault, fromBlock, toBlock: 'latest' }], t);
    } catch {
      out.logsOk = false;
      return out;
    }
    const seen = new Set();
    for (const lg of Array.isArray(logs) ? logs : []) {
      let ev;
      try {
        ev = VLOG.parseLog(lg);
      } catch {
        continue;
      }
      if (!ev) continue;
      if (ev.name === 'SwapHeld') {
        const id = Number(ev.args.id);
        if (seen.has('s' + id)) continue;
        seen.add('s' + id);
        try {
          const p = await r('pendingSwaps', [id]);
          const after = Number(p.executeAfter);
          const done = p.done;
          const ep = Number(p.epoch);
          if (!done && ep === epoch && after + EXECUTION_WINDOW_S >= now)
            out.swaps.push({ id, router: p.router, tokenIn: p.tokenIn, amountIn: p.amountIn.toString(), tokenOut: p.tokenOut, after });
        } catch {
          /* skip */
        }
      } else if (ev.name === 'RouterProposed' || ev.name === 'BridgeProposed') {
        const who = ev.args[0];
        const key = ev.name[0] + who.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const fn = ev.name === 'RouterProposed' ? 'routerEta' : 'bridgeEta';
        try {
          const eta = Number((await r(fn, [who]))[0]);
          if (eta > 0) (ev.name === 'RouterProposed' ? out.routers : out.bridges).push({ address: who, eta });
        } catch {
          /* skip */
        }
      } else if (ev.name === 'TwinVaultProposed') {
        const cid = Number(ev.args.chainId);
        if (seen.has('t' + cid)) continue;
        seen.add('t' + cid);
        try {
          const eta = Number((await r('twinVaultEta', [cid]))[0]);
          if (eta > 0) out.twins.push({ chainId: cid, vault: (await r('pendingTwinVault', [cid]))[0], eta });
        } catch {
          /* skip */
        }
      }
    }
    return out;
  }
  app.get('/api/vault/:chainId', needUser, async (req, res) => {
    const c = chainById.get(Number(req.params.chainId));
    const factory = c && vaultFactories[c.id];
    if (!factory || !vaultAllowed(req.user, c.id)) return fail(res, 404, 'Vaults are not available on this network.');
    if (!req.user.address) return fail(res, 400, NOWHERE);
    if (!vaultLimit.check(req.user.id)) return fail(res, 429, 'Too many requests. Slow down.');
    vaultLimit.hit(req.user.id);
    const t = 15000;
    const ec = (to, iface, fn, args = []) =>
      RPC.call(c, 'eth_call', [{ to, data: iface.encodeFunctionData(fn, args) }, 'latest'], t).then((r) =>
        iface.decodeFunctionResult(fn, r)
      );
    try {
      let [vault] = await ec(factory, VF, 'vaultOf', [req.user.address]);
      const asked = String(req.query.vault || '');
      if (/^0x0{40}$/i.test(vault) && ADDR.test(asked) && (await isFactoryVault(c, asked, t))) {
        // Audit I-1: after a recovery the factory still lists the old owner. Accept the vault if it is ours now,
        // and only if this network's factory created it (audit W10: never a look-alike contract).
        const [o] = await ec(asked, VV, 'owner').catch(() => ['']);
        if (String(o).toLowerCase() === req.user.address.toLowerCase()) vault = asked;
      }
      if (/^0x0{40}$/i.test(vault)) return res.json({ vault: null, factory });
      const r = (fn, args) => ec(vault, VV, fn, args);
      const [cur] = await r('owner');
      if (String(cur).toLowerCase() !== req.user.address.toLowerCase())
        return res.json({ vault: null, factory, movedVault: vault, newOwner: cur });
      const assets = ['0x0000000000000000000000000000000000000000', ...(c.tokens || []).map((x) => x.address)];
      const trustedAsk = String(req.query.trusted || '')
        .split(',')
        .filter((x) => ADDR.test(x))
        .slice(0, 20);
      const [
        delay,
        minDelay,
        frozen,
        ownerFrozen,
        unfreezeEta,
        gUntil,
        epoch,
        count,
        pDelay,
        pDelayEta,
        guardians,
        threshold,
        ek,
        owner,
        block,
        tOnly,
        tOnlyEta,
      ] = await Promise.all([
        r('delay'),
        r('minDelay'),
        r('frozen'),
        r('ownerFrozen'),
        r('unfreezeEta'),
        r('guardianFreezeUntil'),
        r('epoch'),
        r('transferCount'),
        r('pendingDelay'),
        r('pendingDelayEta'),
        r('guardianList'),
        r('threshold'),
        r('emergencyKey'),
        r('owner'),
        RPC.call(c, 'eth_getBlockByNumber', ['latest', false], t),
        r('trustedOnly'),
        r('trustedOnlyOffEta'),
      ]);
      const gc = await r('guardianChange');
      const safety = await safetyOf(r);
      const perAsset = await Promise.all(
        assets.map(async (a) => {
          const isEth = /^0x0{40}$/.test(a);
          const [l, p, sp, bal] = await Promise.all([
            r('limits', [a]),
            r('pendingLimits', [a]),
            r('spentToday', [a]),
            isEth ? RPC.call(c, 'eth_getBalance', [vault, 'latest'], t) : ec(a, BAL, 'balanceOf', [vault]).then((x) => x[0]),
          ]);
          return {
            asset: a,
            dailyLimit: l[0].toString(),
            holdAbove: l[1].toString(),
            spent: sp[0].toString(),
            balance: BigInt(bal).toString(),
            pending: p[1] > 0n ? { dailyLimit: p[0][0].toString(), holdAbove: p[0][1].toString(), eta: Number(p[1]) } : null,
          };
        })
      );
      const { held, truncated: heldTruncated } = await waitingTransfers(r, Number(epoch[0]), Number(block.timestamp));
      const later = await pendingFromLogs(c, vault, r, Number(epoch[0]), Number(block.timestamp), t);
      const trusted = await Promise.all(
        trustedAsk.map(async (w) => ({ address: w, on: (await r('trusted', [w]))[0], eta: Number((await r('trustedEta', [w]))[0]) }))
      );
      res.json({
        factory,
        vault,
        owner: owner[0],
        now: Number(block.timestamp),
        delay: Number(delay[0]),
        minDelay: Number(minDelay[0]),
        frozen: frozen[0],
        ownerFrozen: ownerFrozen[0],
        unfreezeEta: Number(unfreezeEta[0]),
        guardianFreezeUntil: Number(gUntil[0]),
        pendingDelay: Number(pDelay[0]),
        pendingDelayEta: Number(pDelayEta[0]),
        guardians: [...guardians[0]],
        threshold: Number(threshold[0]),
        emergencyKey: ek[0],
        assets: perAsset,
        held,
        heldTruncated,
        later,
        trusted,
        trustedOnly: tOnly[0],
        trustedOnlyOffEta: Number(tOnlyEta[0]),
        safety,
        guardianChange: gc[3] > 0n ? { oldGuardian: gc[0], newGuardian: gc[1], threshold: Number(gc[2]), eta: Number(gc[3]) } : null,
      });
    } catch {
      fail(res, 502, 'The network did not answer. Try again.');
    }
  });

  // A guardian's view of someone else's vault: only for an account that is one of its guardians.
  app.get('/api/guardian/:chainId', needUser, async (req, res) => {
    const c = chainById.get(Number(req.params.chainId));
    if (!c || !vaultAllowed(req.user, c.id)) return fail(res, 404, 'Vaults are not available on this network.');
    if (!req.user.address) return fail(res, 400, NOWHERE);
    const vault = String(req.query.vault || '');
    if (!ADDR.test(vault)) return fail(res, 400, 'This vault address is not valid.');
    if (!vaultLimit.check(req.user.id)) return fail(res, 429, 'Too many requests. Slow down.');
    vaultLimit.hit(req.user.id);
    const t = 15000;
    if (!(await isFactoryVault(c, vault, t)))
      return fail(res, 404, 'This address is not a Fort Wallet vault on this network. Check it against your paper sheet.');
    const r = (fn, args = []) =>
      RPC.call(c, 'eth_call', [{ to: vault, data: VV.encodeFunctionData(fn, args) }, 'latest'], t).then((x) =>
        VV.decodeFunctionResult(fn, x)
      );
    try {
      const [isG] = await r('isGuardian', [req.user.address]);
      if (!isG)
        return fail(
          res,
          403,
          'Your wallet is not a guardian of this vault. Check that you are signed in with the account whose address the owner added.'
        );
      const [owner, frozen, gUntil, delay, epoch, count, guardians, threshold, block] = await Promise.all([
        r('owner'),
        r('frozen'),
        r('guardianFreezeUntil'),
        r('delay'),
        r('epoch'),
        r('transferCount'),
        r('guardianList'),
        r('threshold'),
        RPC.call(c, 'eth_getBlockByNumber', ['latest', false], t),
      ]);
      const { held, truncated: heldTruncated } = await waitingTransfers(r, Number(epoch[0]), Number(block.timestamp));
      const later = await pendingFromLogs(c, vault, r, Number(epoch[0]), Number(block.timestamp), t);
      const lt = String(req.query.limits || '');
      let settings = null;
      if (req.query.delay === '1' || req.query.newaddr === '1' || ADDR.test(lt)) {
        const [pd, pde, d, to, toe] = await Promise.all([
          r('pendingDelay'),
          r('pendingDelayEta'),
          r('delay'),
          r('trustedOnly'),
          r('trustedOnlyOffEta'),
        ]);
        settings = {
          delay: Number(d[0]),
          pendingDelay: Number(pd[0]),
          pendingDelayEta: Number(pde[0]),
          trustedOnly: to[0],
          trustedOnlyOffEta: Number(toe[0]),
          newaddr: req.query.newaddr === '1',
        };
        if (ADDR.test(lt)) {
          const [cur, p] = await Promise.all([r('limits', [lt]), r('pendingLimits', [lt])]);
          settings.limits = {
            token: lt,
            dailyLimit: cur[0].toString(),
            holdAbove: cur[1].toString(),
            pending: p[1] > 0n ? { dailyLimit: p[0][0].toString(), holdAbove: p[0][1].toString(), eta: Number(p[1]) } : null,
          };
        }
      }
      const ask = String(req.query.trusted || '')
        .split(',')
        .filter((x) => ADDR.test(x))
        .slice(0, 5);
      const trusted = await Promise.all(
        ask.map(async (w) => ({ address: w, on: (await r('trusted', [w]))[0], eta: Number((await r('trustedEta', [w]))[0]) }))
      );
      const safety = await safetyOf(r);
      res.json({
        vault,
        owner: owner[0],
        frozen: frozen[0],
        guardianFreezeUntil: Number(gUntil[0]),
        delay: Number(delay[0]),
        guardians: [...guardians[0]],
        threshold: Number(threshold[0]),
        now: Number(block.timestamp),
        held,
        heldTruncated,
        later,
        trusted,
        settings,
        safety,
      });
    } catch {
      fail(res, 502, 'The network did not answer, or this is not a Fort Wallet vault.');
    }
  });

  // The emergency screen (paper key): the public state of one vault. Everything here is public on-chain.
  app.get('/api/vaultstate/:chainId', needUser, async (req, res) => {
    const c = chainById.get(Number(req.params.chainId));
    if (!c || !vaultAllowed(req.user, c.id)) return fail(res, 404, 'Vaults are not available on this network.');
    const vault = String(req.query.vault || '');
    if (!ADDR.test(vault)) return fail(res, 400, 'This vault address is not valid.');
    if (!vaultLimit.check(req.user.id)) return fail(res, 429, 'Too many requests. Slow down.');
    vaultLimit.hit(req.user.id);
    const t = 15000;
    if (!(await isFactoryVault(c, vault, t)))
      return fail(res, 404, 'This address is not a Fort Wallet vault on this network. Check it against your paper sheet.');
    const r = (fn, args = []) =>
      RPC.call(c, 'eth_call', [{ to: vault, data: VV.encodeFunctionData(fn, args) }, 'latest'], t).then((x) =>
        VV.decodeFunctionResult(fn, x)
      );
    try {
      const [owner, ek, frozen, epoch, count, guardians, threshold, block] = await Promise.all([
        r('owner'),
        r('emergencyKey'),
        r('frozen'),
        r('epoch'),
        r('transferCount'),
        r('guardianList'),
        r('threshold'),
        RPC.call(c, 'eth_getBlockByNumber', ['latest', false], t),
      ]);
      const { held, truncated: heldTruncated } = await waitingTransfers(r, Number(epoch[0]), Number(block.timestamp));
      const later = await pendingFromLogs(c, vault, r, Number(epoch[0]), Number(block.timestamp), t);
      res.json({
        vault,
        owner: owner[0],
        emergencyKey: ek[0],
        frozen: frozen[0],
        guardians: [...guardians[0]],
        threshold: Number(threshold[0]),
        now: Number(block.timestamp),
        held,
        heldTruncated,
        later,
        safety: await safetyOf(r),
      });
    } catch {
      fail(res, 502, 'The network did not answer, or this is not a Fort Wallet vault.');
    }
  });

  // Standard JSON-RPC for the browser's signer, one request at a time, allowed methods only.
  // A raw transaction is relayed only if the logged-in user's own wallet signed it, for this chain.
  const rpcLimit = S.limiter(240, 60_000);
  const rpcTimeout = Number(process.env.RPC_TIMEOUT_MS) || 8000; // reads and simulations (tests on cold forks use more)
  // Audit W9: the only vault functions a paper key may send through our relay.
  const PAPER_KEY_CALLS = new Set(
    [
      'startEmergencyExit(address)',
      'completeEmergencyExit(address[])',
      'cancelEmergencyExit()',
      'backRecovery(address)',
      'cancelRecovery()',
      'cancelGuardianChange()',
      'freeze()',
      'cancel(uint256)',
      'cancelSwap(uint256)',
      'cancelPendingLimits(address)',
      'cancelPendingDelay()',
      'requireTrustedForInstant()',
      'removeTrusted(address)',
      'removeRouter(address)',
      'removeBridge(address)',
      'removeTwinVault(uint64)',
      'revokeMany(address[],address[])',
    ].map((f) => topicId(f).slice(0, 10))
  );
  // The dollar value of each route served, remembered by the exact transaction it asks to sign: when that transaction
  // comes back signed, its value is known without asking the browser (used only to count invites, and the fees that are shared).
  const routes = new Map();
  const solMsg = (b64) => {
    const b = Buffer.from(String(b64), 'base64');
    return b.subarray(1 + 64 * (b[0] || 0)).toString('base64');
  };
  const routeKey = (uid, id, data) => `${uid}|${id}|${S.sha256(id === 501 ? solMsg(data) : String(data).toLowerCase())}`;
  // sound: paid with the coin of the network, or with a token of its short list (lib/moves.js). Anyone can make two tokens, give them a price, and exchange
  // them: our fee, taken in the token that is paid, is then worth nothing. Only a sound swap counts when fees are shared (lib/rewards.js).
  const CORE_TOKENS = require('./lib/moves').CORE;
  const soundToken = (id, a) => {
    const x = String(a || '').toLowerCase();
    const c = chainById.get(id) || nets.catalog.get(id) || {};
    return (
      /^0x0{40}$/.test(x) ||
      x === '0x' + 'e'.repeat(40) ||
      x === '1'.repeat(32) ||
      (!!c.nativeAlias && x === c.nativeAlias.toLowerCase()) ||
      (CORE_TOKENS[id] || []).some((t) => String(t.address).toLowerCase() === x) ||
      (c.tokens || []).some((t) => !c.custom && String(t.address).toLowerCase() === x)
    );
  };
  function rememberRoute(uid, id, quote, fee = 0, fromToken = null) {
    const e = quote.estimate || {};
    const paid = Number(e.fromAmountUSD) || 0;
    const sound = paid > 0 && soundToken(id, fromToken);
    const usd = sound ? paid : Math.min(paid, (Number(e.toAmountUSD) || 0) * 1.1);
    if (!(usd > 0) || !quote.transactionRequest || !quote.transactionRequest.data) return;
    if (routes.size > 5000) for (const [k, v] of routes) if (Date.now() - v.at > 600_000 || routes.size > 5000) routes.delete(k);
    routes.set(routeKey(uid, id, quote.transactionRequest.data), { usd, fee: sound ? usd * fee : null, at: Date.now() });
  }
  const routeUsd = (uid, id, data) => {
    if (!data || data === '0x') return null;
    return routes.get(routeKey(uid, id, data)) || null;
  };
  /** whose signature is this? Another wallet of the same account may have signed: a page left open, or the browser extension. It is then recorded there. Else: the wallet of the request */
  const signedBy = (req, field, address) => {
    const w = wallets
      .family(req.account)
      .find((x) => x[field] && (field === 'address' ? x.address.toLowerCase() === String(address).toLowerCase() : x[field] === address));
    return w ? { ...w, email: req.account.email } : req.user;
  };
  app.post('/api/rpc/solana', needUser, async (req, res) => {
    const b = req.body || {};
    const reply = (obj) => res.json({ jsonrpc: '2.0', id: b.id ?? 1, ...obj });
    if (!solana || !wallets.family(req.account).some((w) => w.sol_address))
      return reply({ error: { code: -32000, message: 'Solana is not set up for this account.' } }); // any wallet of the account: one of them may take money from a shared pocket while the page shows another
    if (Array.isArray(b) || !RPC.SOL_ALLOWED.has(b.method)) return reply({ error: { code: -32601, message: 'Method not allowed.' } });
    if (!rpcLimit.check(req.user.id)) return reply({ error: { code: -32005, message: 'Too many requests. Slow down.' } });
    rpcLimit.hit(req.user.id);
    const params = Array.isArray(b.params) ? b.params : [];
    if (b.method === 'getMultipleAccounts' && !(Array.isArray(params[0]) && params[0].length <= 20))
      return reply({ error: { code: -32602, message: 'Too many accounts.' } });
    let decoded = null;
    if (b.method === 'sendTransaction') {
      try {
        decoded = SOL.decodeTx(String(params[0]));
      } catch {
        return reply({ error: { code: -32602, message: 'Invalid transaction.' } });
      }
      if (decoded.valid && decoded.signer !== req.user.sol_address) req.user = signedBy(req, 'sol_address', decoded.signer);
      if (!decoded.valid || decoded.signer !== req.user.sol_address || (params[1] || {}).encoding !== 'base64')
        return reply({ error: { code: -32602, message: 'This transaction was not signed by your Solana key.' } });
    }
    const post =
      decoded && b.xpay !== undefined
        ? xpay.leaving(req.user, b.xpay, solana.id, {
            kind: decoded.kind,
            recipient: decoded.recipient,
            token: decoded.token,
            amount: decoded.amount || decoded.lamports || 0,
            hash: decoded.signature,
            raw: String(params[0]),
          })
        : null;
    if (post && post.error) return reply({ error: { code: -32602, message: post.error } });
    try {
      const result = decoded ? await RPC.send(solana, b.method, params, decoded.signature) : await RPC.call(solana, b.method, params, 8000);
      if (post) post.sent();
      if (decoded) {
        q.insertTx.run(
          req.user.id,
          solana.id,
          decoded.signature,
          decoded.recipient,
          decoded.token || null,
          decoded.amount || decoded.lamports,
          decoded.kind,
          Date.now()
        );
        const usd = routeUsd(req.user.id, solana.id, String(params[0]));
        if (usd) referrals.recordUsd(req.user.id, solana.id, decoded.signature, usd.usd, usd.fee);
        log(req.user.id, 'transaction_sent', req);
        forgetHoldings(req.user);
      }
      reply({ result });
    } catch (e) {
      if (e.unsure && decoded) {
        q.insertTx.run(
          req.user.id,
          solana.id,
          decoded.signature,
          decoded.recipient,
          decoded.token || null,
          decoded.amount || decoded.lamports,
          decoded.kind,
          Date.now()
        );
        forgetHoldings(req.user);
      } // it may have left: listed, and followed
      if (post && !e.unsure) post.refused();
      reply({ error: e.rpc || { code: -32000, message: 'The network did not answer. Try again.' } });
    }
  });

  app.post('/api/rpc/:chainId', needUser, async (req, res) => {
    const c = chainFor(req.user, req.params.chainId);
    const b = req.body || {};
    const reply = (obj) => res.json({ jsonrpc: '2.0', id: b.id ?? 1, ...obj });
    if (!c) return reply({ error: { code: -32000, message: 'Unknown network.' } });
    if (Array.isArray(b) || !RPC.allowed(b)) return reply({ error: { code: -32601, message: 'Method not allowed.' } });
    if (!rpcLimit.check(req.user.id)) return reply({ error: { code: -32005, message: 'Too many requests. Slow down.' } });
    rpcLimit.hit(req.user.id);
    let decoded = null;
    if (b.method === 'eth_sendRawTransaction') {
      try {
        decoded = RPC.decodeRaw(String((b.params || [])[0]));
      } catch {
        return reply({ error: { code: -32602, message: 'Invalid transaction.' } });
      }
      if (decoded.from.toLowerCase() !== req.user.address.toLowerCase()) req.user = signedBy(req, 'address', decoded.from);
      let mine = decoded.from.toLowerCase() === req.user.address.toLowerCase();
      if (
        !mine &&
        decoded.chainId === c.id &&
        decoded.kind === 'contract' &&
        decoded.value === '0' &&
        ADDR.test(decoded.to || '') &&
        PAPER_KEY_CALLS.has(decoded.selector) &&
        vaultAllowed(req.user, c.id) &&
        (await isFactoryVault(c, decoded.to, rpcTimeout))
      ) {
        // The emergency screen: a paper key may only call a REAL vault (created by this network's factory, audit W9)
        // whose emergency key it is, and only the paper key's own stop/exit functions (defence in depth).
        try {
          const [ek] = VV.decodeFunctionResult(
            'emergencyKey',
            await RPC.call(c, 'eth_call', [{ to: decoded.to, data: VV.encodeFunctionData('emergencyKey') }, 'latest'], rpcTimeout)
          );
          mine = String(ek).toLowerCase() === decoded.from.toLowerCase();
        } catch {
          mine = false;
        }
      }
      if (!mine || decoded.chainId !== c.id)
        return reply({ error: { code: -32602, message: 'This transaction was not signed by your wallet for this network.' } });
      // a network node that lies about fees could make a wallet burn its coins: past $500 for one transaction, by our own price, it does not leave
      const px = await coinUsd(c).catch(() => null);
      if (px && (Number(decoded.maxFee) / 1e18) * px > 500)
        return reply({
          error: {
            code: -32602,
            message: 'The network fee of this transaction is far too high (over $500). It was not sent, to protect you. Try again later.',
          },
        });
    }
    // a site that someone connected cannot make them sign rules that let its own posts pay (lib/xpay/all.js)
    const never = decoded && decoded.from.toLowerCase() === req.user.address.toLowerCase() ? xpay.all.guard(req.user, c.id, decoded) : null;
    if (never) return reply({ error: { code: -32602, message: never } });
    // a payment prepared by a post (lib/xpay): what leaves is exactly what was confirmed, and it leaves once
    const post = decoded && b.xpay !== undefined ? xpay.leaving(req.user, b.xpay, c.id, decoded) : null;
    if (post && post.error) return reply({ error: { code: -32602, message: post.error } });
    try {
      const params = Array.isArray(b.params) ? b.params : [];
      const result = decoded ? await RPC.send(c, b.method, params, decoded.hash) : await RPC.call(c, b.method, params, rpcTimeout);
      if (post) post.sent();
      if (decoded) {
        q.insertTx.run(req.user.id, c.id, decoded.hash, decoded.recipient, decoded.token, decoded.amount, decoded.kind, Date.now());
        if (decoded.from.toLowerCase() === req.user.address.toLowerCase()) permissions.record(req.user.id, c.id, decoded);
        const usd = routeUsd(req.user.id, c.id, decoded.data);
        if (usd) referrals.recordUsd(req.user.id, c.id, decoded.hash, usd.usd, usd.fee);
        log(req.user.id, 'transaction_sent', req);
        forgetHoldings(req.user);
      }
      reply({ result });
    } catch (e) {
      if (e.unsure && decoded) {
        q.insertTx.run(req.user.id, c.id, decoded.hash, decoded.recipient, decoded.token, decoded.amount, decoded.kind, Date.now());
        forgetHoldings(req.user);
      }
      if (post && !e.unsure) post.refused();
      reply({ error: e.rpc || { code: -32000, message: 'The network did not answer. Try again.' } });
    }
  });

  // ---- Bitcoin: coins to spend, fee rates, relay of a transaction signed in the browser ----
  const needBtc = (req, res, next) =>
    !bitcoin
      ? fail(res, 404, 'Bitcoin is not available.')
      : !req.user.btc_address
        ? fail(res, 400, 'Activate Bitcoin on your wallet page first.')
        : next();
  const btcFail = (res, e) =>
    res
      .status(502)
      .json({
        error:
          e && e.name === 'AbortError'
            ? 'The Bitcoin network did not answer. Try again.'
            : 'The Bitcoin network is unreachable right now. Try again in a moment.',
      });
  app.get('/api/btc/utxos', needUser, needBtc, async (req, res) => {
    if (!rpcLimit.check(req.user.id)) return fail(res, 429, 'Too many requests. Slow down.');
    rpcLimit.hit(req.user.id);
    try {
      res.json({ address: req.user.btc_address, utxos: await btcApi.utxos(req.user.btc_address) });
    } catch (e) {
      btcFail(res, e);
    }
  });
  const btcFees = { at: 0, v: null };
  app.get('/api/btc/fees', needUser, needBtc, async (req, res) => {
    try {
      if (!btcFees.v || Date.now() - btcFees.at > 30_000) {
        btcFees.v = await btcApi.fees();
        btcFees.at = Date.now();
      }
      res.json(btcFees.v);
    } catch (e) {
      btcFail(res, e);
    }
  });
  app.post('/api/btc/broadcast', needUser, needBtc, async (req, res) => {
    const hex = String((req.body || {}).hex || '');
    if (!rpcLimit.check(req.user.id)) return fail(res, 429, 'Too many requests. Slow down.');
    rpcLimit.hit(req.user.id);
    // only a transaction that spends this account's own Bitcoin key is relayed
    let tx;
    try {
      if (hex.length > 200_000) throw new Error('too large');
      tx = BTC.parse(hex);
    } catch {
      return fail(res, 400, 'Invalid transaction.');
    }
    if (!BTC.spentOnlyBy(hex, req.user.btc_address)) return fail(res, 400, 'This transaction was not signed by your Bitcoin key.');
    const own = BTC.toHex(BTC.outputScript(req.user.btc_address));
    const pay = tx.outputs.find((o) => BTC.toHex(o.script) !== own) || tx.outputs[0];
    const post =
      (req.body || {}).xpay !== undefined
        ? xpay.leaving(req.user, req.body.xpay, bitcoin.id, {
            kind: 'native',
            recipient: BTC.addressOfScript(pay.script),
            amount: pay.value.toString(),
            hash: tx.txid,
          })
        : null;
    if (post && post.error) return fail(res, 400, post.error);
    try {
      const txid = await btcApi.broadcast(hex);
      if (post) post.sent();
      if (!/^[0-9a-f]{64}$/.test(txid)) throw new Error('unexpected answer');
      q.insertTx.run(req.user.id, bitcoin.id, txid, BTC.addressOfScript(pay.script), null, pay.value.toString(), 'native', Date.now());
      log(req.user.id, 'transaction_sent', req);
      forgetHoldings(req.user);
      res.json({ txid });
    } catch (e) {
      if (e.refused) {
        if (post) post.refused();
        return fail(res, 400, `The Bitcoin network refused this transaction: ${String(e.message).slice(0, 160)}`);
      }
      btcFail(res, e);
    }
  });

  app.get('/api/transactions', needUser, async (req, res) => {
    const rows = await settle(req.user);
    for (const t of rows) {
      const p = xpay.named(t.hash);
      if (p) t.tweet = p;
    }
    res.json({ transactions: rows });
  });
  /** the last transactions sent from here; those still waiting are looked up on their network */
  async function settle(user) {
    const rows = q.userTxs.all(user.id);
    await Promise.all(
      rows
        .filter((t) => t.status === 'pending')
        .map(async (t) => {
          if (bitcoin && t.chain_id === bitcoin.id) {
            try {
              const st = await btcApi.status(t.hash);
              if (st && st.confirmed) {
                t.status = 'confirmed';
                q.setTxStatus.run(t.status, t.chain_id, t.hash);
              }
            } catch {
              /* stays pending */
            }
            return;
          }
          if (solana && t.chain_id === solana.id) {
            try {
              const r = await RPC.call(solana, 'getSignatureStatuses', [[t.hash], { searchTransactionHistory: true }], 8000); // older ones too
              const st = r.value && r.value[0];
              if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
                t.status = st.err ? 'failed' : 'confirmed';
                q.setTxStatus.run(t.status, t.chain_id, t.hash);
              }
            } catch {
              /* stays pending */
            }
            return;
          }
          const c = chainFor(user, t.chain_id);
          if (!c) return;
          try {
            const r = await RPC.call(c, 'eth_getTransactionReceipt', [t.hash], 8000);
            if (r) {
              t.status = r.status === '0x1' ? 'confirmed' : 'failed';
              q.setTxStatus.run(t.status, t.chain_id, t.hash);
            }
          } catch {
            /* stays pending */
          }
        })
    );
    return rows;
  }

  app.get('/api/address-book', needAccount, (req, res) => {
    res.json({
      recipients: q.recipients.all(req.account.id).map((r) => r.address),
      contacts: q.contacts.all(req.account.id),
      own: wallets
        .family(req.account)
        .filter((w) => w.id !== req.wallet.id)
        .map(wallets.view),
    }); // own: the other wallets of the same person
  });
  app.post('/api/contacts', needAccount, (req, res) => {
    const { address, label } = req.body || {};
    // EVM and bc1 addresses are stored in lower case; Solana and legacy Bitcoin addresses are case-sensitive and kept as they are.
    const key = S.validAddress(address)
      ? address.toLowerCase()
      : SOL.isAddress(address)
        ? address
        : BTC.isAddress(address)
          ? /^bc1/i.test(address)
            ? address.toLowerCase()
            : address
          : null;
    if (!key) return fail(res, 400, 'Invalid address.');
    const l = typeof label === 'string' ? label.trim().slice(0, 40) : '';
    if (!l) q.deleteContact.run(req.user.id, key);
    else {
      const mine = q.contacts.all(req.user.id);
      if (mine.length >= 500 && !mine.some((c) => c.address === key))
        return fail(res, 400, 'Your address book is full. Remove an address first.');
      q.upsertContact.run(req.user.id, key, l);
    }
    res.json({ ok: true });
  });

  // ---- buy and bridge (LI.FI) ----  OFF unless TRADE_ENABLED=1 (written 19 Dec 2026, not yet tested end to end)
  const tradeOn = opts.tradeEnabled ?? process.env.TRADE_ENABLED === '1';
  app.use('/api/trade', (req, res, next) => (tradeOn ? next() : fail(res, 404, 'Not available yet.')));
  const lifiCfg = opts.lifi || LIFI.settings();
  const lifiGet = opts.lifiGet || LIFI.get; // tests replace the route service
  const tradeIds = new Set([...chains.map((c) => c.id), ...(solana ? [solana.id] : [])]);
  // networks this user can trade on: ours, and those added from our checked list (never one added by hand)
  // or a network added by hand once it has an exchange (lib/dex.js)
  const canTrade = (user, id) => {
    if (tradeIds.has(id)) return true;
    const c = nets.find(user, id);
    return !!c && (!c.custom || !!nets.exchanges(user, c));
  };
  const usesLifi = (id) => tradeIds.has(id) || !!(nets.catalog.get(id) || {}).diamond; // the others are traded on their own exchanges only
  const coinUsd = async (c, maxAge) => {
    if (!c || !c.priceId) return null;
    const p = (await getPrices().catch(() => ({})))[c.priceId];
    return p > 0 && !(maxAge && Date.now() - prices.good > maxAge) ? p : null;
  }; // maxAge: for amounts worked out of the price
  // no fee: five friends invited. Lower in steps for holders of the platform's token (lib/holder.js, off until HOLDER_TOKEN is set)
  // The rule can also come from the token of the home page (lib/coin.js): it then starts, changes and stops without a restart
  // At once: what counts is what the wallets of the account, their vaults and their locks hold now
  const vaultAt = (chainId, c) => async (a) => {
    const f = vaultFactories[chainId];
    if (!f) return null;
    const x = await RPC.call(c, 'eth_call', [{ to: f, data: VF.encodeFunctionData('vaultOf', [a]) }, 'latest'], 6000);
    return BigInt(x === '0x' ? 0 : x) ? '0x' + x.slice(26, 66) : null;
  };
  const holderOf = (rule, c) =>
    Holder.makeHolder({
      rule,
      chain: c,
      call: opts.holderCall || RPC.call,
      now: opts.holderNow,
      family: (u) => [q.userById.get(rootOf(u)) || u, ...wallets.q.all.all(rootOf(u))],
      vaultOf: rule ? vaultAt(rule.chainId, c) : undefined,
      locksOf: (list) => (locks && rule ? locks.of(rule.chainId, rule.address, list) : []),
    });
  let locks = null;
  let launch = null; // the locker and the launchpad come later (lib/locks.js, lib/launch.js)
  let holder = null;
  let ruleKey = null;
  const holdNow = () => {
    const holdRule = opts.holder === undefined ? Holder.settings() : opts.holder;
    const key = holdRule ? JSON.stringify(holdRule) : '';
    if (key === ruleKey) return holder;
    ruleKey = key;
    const holdChain =
      holdRule &&
      (solana && holdRule.chainId === solana.id ? solana : chainById.get(holdRule.chainId) || nets.catalog.get(holdRule.chainId));
    if (process.env.HOLDER_TOKEN && !holdChain)
      console.warn('HOLDER_TOKEN: not understood, ignored. Write it as <network id>:<token address>, for example 8453:0x...');
    holder = holderOf(holdChain ? holdRule : null, holdChain);
    return holder;
  };
  holdNow();
  // { fee, holder }: holder says why it is lower
  const feeOf = async (user) => {
    if (!lifiCfg.fee || referrals.isFree(rootOf(user))) return { fee: 0, holder: null };
    const h = await holdNow().status(user);
    return { fee: h ? Math.min(h.fee, lifiCfg.fee) : lifiCfg.fee, holder: h }; // the token held by all the wallets of the account together
  };
  const tokenCache = new Map();
  const tradeLimit = S.limiter(60, 60_000);
  const lifiFail = (res, e) =>
    e.status === 429
      ? res.status(503).json({ error: 'Prices are busy right now. Try again in a minute.' })
      : res
          .status(502)
          .json({ error: e.name === 'AbortError' ? 'The route service did not answer. Try again.' : e.message || 'No route found.' });
  // The same quote asked again within 15 seconds is answered from memory: LI.FI limits how many quotes a server
  // may ask for (75 per 2 hours without an API key), and a refresh by several tabs should not count twice.
  const quoteCache = new Map();
  const quoteCacheMs = opts.quoteCacheMs ?? 15_000;

  app.get('/api/trade/config', needUser, async (req, res) =>
    res.json({
      ...(await feeOf(req.user)),
      anubis: bridge6714.enabled() ? [1, 56, 137].filter((i) => chainById.has(i)) : [],
      direct: nets
        .added(req.user)
        .map((c) => c.id)
        .filter((id) => !usesLifi(id)),
      freeForGood: referrals.isFree(req.account.id),
      chains: [
        ...tradeIds,
        ...nets
          .added(req.user)
          .filter((c) => canTrade(req.user, c.id))
          .map((c) => c.id),
      ],
    })
  );

  // The route service's full token list per network (cached 10 minutes). "Listed" means on this full list; the
  // browser gets the first 400 for the picker.
  const directList = (c, usd) => [
    {
      address: c.nativeAlias || ZERO,
      symbol: c.symbol,
      name: c.name,
      decimals: 18,
      priceUSD: usd,
      verificationStatus: 'verified',
      logoURI: null,
    },
    ...((Dex.LISTED[c.id] || {}).tokens || []).map((t) => ({ ...t, priceUSD: null, verificationStatus: 'verified', logoURI: null })),
  ];
  // what this user can pick on a network: LI.FI's list, or the network's coin and the tokens they follow there
  async function pickList(user, id) {
    const c = nets.find(user, id);
    if (!c || usesLifi(id)) return tokenList(id);
    const list = c.custom
      ? [
          ...directList(c, await coinUsd(c)),
          ...c.tokens.map((t) => ({ ...t, name: t.symbol, priceUSD: null, verificationStatus: 'verified', logoURI: null })),
        ]
      : await tokenList(id);
    return [
      ...list,
      ...q.watched
        .all(user.id, id)
        .filter((w) => !list.some((t) => t.address.toLowerCase() === w.token))
        .map((w) => ({
          address: w.token,
          symbol: w.symbol,
          name: w.symbol,
          decimals: w.decimals,
          priceUSD: null,
          verificationStatus: 'unlisted',
          logoURI: null,
        })),
    ];
  }
  // a second "USDG" on Robinhood Chain that exists in 1,100 copies and has no market: only the real one (Global Dollar) is offered
  const DEAD = { 4663: new Set(['0x0a3b763d66c0e8c7555c986a3701e1dc1bf3954f']) };
  const sanePrice = (p) => (Number(p) > 0 && Number(p) < 1_000_000 ? Number(p) : null); // the lists hold a few absurd prices (billions for one token): better none than a false balance
  // Kept ten minutes, and asked once for everybody. For ten more minutes the last list is given at once while the next one is on its way: nobody waits for it. When the route service does not answer, the
  // last one stays: without it, the tokens of a wallet would vanish from its page. After an hour, without its prices: nobody is told an old price
  const listAsk = new Map();
  const LIST = 10 * 60_000;
  const aged = (h) => {
    if (!h.bare && Date.now() - h.from > 6 * LIST) {
      h.list = h.list.map((t) => ({ ...t, priceUSD: null }));
      h.bare = true;
    }
    return h.list;
  };
  async function tokenList(id) {
    if (!usesLifi(id)) {
      const c = nets.catalog.get(id);
      return c ? directList(c, await coinUsd(c)) : [];
    }
    const mark = Coin.version();
    const hit = tokenCache.get(id);
    const had = hit && hit.mark === mark ? hit : null;
    if (had && Date.now() - had.at < LIST) return aged(had);
    let on = listAsk.get(id);
    if (!on || on.mark !== mark) {
      on = {
        mark,
        p: readList(id, mark)
          .catch((e) => {
            const old = tokenCache.get(id);
            if (!old || old.mark !== mark) throw e;
            if (Date.now() - old.at >= LIST) {
              old.at = Date.now() - LIST + 60_000;
              old.failed = true;
            }
            return aged(old);
          })
          .finally(() => {
            if (listAsk.get(id) === on) listAsk.delete(id);
          }),
      };
      listAsk.set(id, on); // (after a failure, asked again in a minute)
    }
    if (had && (had.failed || Date.now() - had.from < 2 * LIST)) {
      on.p.catch(() => {});
      return aged(had);
    }
    return on.p;
  }
  if (!opts.noTimers)
    setTimeout(() => {
      for (const id of LIFI_IDS) if (chainById.has(id) || (solana && solana.id === id)) tokenList(id).catch(() => {});
    }, 500).unref(); // the first member after a restart does not wait for them either
  async function readList(id, mark) {
    const j = await lifiGet('/tokens', { chains: LIFI.toLifi(id) }, lifiCfg);
    const list = (j.tokens[String(LIFI.toLifi(id))] || [])
      .filter((t) => !(DEAD[id] && DEAD[id].has(String(t.address).toLowerCase())))
      .map((t) => ({
        address: t.address,
        symbol: t.symbol,
        name: t.name,
        decimals: t.decimals,
        priceUSD: sanePrice(t.priceUSD),
        verificationStatus: t.verificationStatus || 'unverified',
        logoURI: typeof t.logoURI === 'string' && t.logoURI.length < 400 ? t.logoURI : null,
      }));
    const ours = Coin.live();
    if (ours && ours.chainId === id) {
      const i = list.findIndex((t) => Coin.isOurs(id, t.address));
      const [was] = i >= 0 ? list.splice(i, 1) : [];
      list.splice(Math.min(1, list.length), 0, {
        address: ours.address,
        symbol: ours.symbol,
        name: ours.name,
        decimals: ours.decimals,
        priceUSD: was ? was.priceUSD : null,
        verificationStatus: 'verified',
        logoURI: null,
        ours: true,
      });
    } // our own token: the owner of the site gave its address (lib/coin.js)
    const had = tokenCache.get(id);
    if (!list.length && had && had.list.length) throw new Error('an empty list, where there was one');
    tokenCache.set(id, { at: Date.now(), from: Date.now(), list, mark });
    return list;
  }

  app.get('/api/trade/tokens', needUser, async (req, res) => {
    const id = Number(req.query.chain);
    if (!canTrade(req.user, id)) return fail(res, 400, 'Unknown network.');
    // flagged tokens are left out of the picker; they can still be pasted, and Fort Check then warns
    try {
      res.json({ tokens: (await pickList(req.user, id)).filter((t) => t.verificationStatus !== 'flagged').slice(0, 400) });
    } catch (e) {
      lifiFail(res, e);
    }
  });

  // A pasted contract address: known to the route service or not (Fort Check shows "unverified").
  app.get('/api/trade/token', needUser, async (req, res) => {
    const id = Number(req.query.chain);
    const addr = String(req.query.address || '');
    if (!canTrade(req.user, id) || !(id === 501 ? SOL.isAddress(addr) : S.validAddress(addr)))
      return fail(res, 400, 'Invalid token address.');
    if (!usesLifi(id)) {
      // read from the contract itself
      const known = (await pickList(req.user, id)).find((t) => t.address.toLowerCase() === addr.toLowerCase());
      if (known) return res.json({ token: known, listed: known.verificationStatus === 'verified', status: known.verificationStatus });
      try {
        const c = chainFor(req.user, id);
        const call = (fn) =>
          RPC.call(c, 'eth_call', [{ to: addr, data: TI.encodeFunctionData(fn) }, 'latest'], 8000).then(
            (x) => TI.decodeFunctionResult(fn, x)[0]
          );
        const [symbol, decimals] = await Promise.all([call('symbol'), call('decimals')]);
        return res.json({
          token: { address: addr, symbol: plain(symbol, 20) || '?', name: '', decimals: Number(decimals), priceUSD: null },
          listed: false,
          status: 'unlisted',
        });
      } catch {
        return res.status(404).json({ error: 'This token was not found on this network.' });
      }
    }
    let found = null;
    try {
      found = (await tokenList(id)).find((t) => (id === 501 ? t.address === addr : t.address.toLowerCase() === addr.toLowerCase())) || null;
    } catch {
      /* unknown = unverified */
    }
    const status = found ? found.verificationStatus : 'unlisted';
    const listed = status === 'verified';
    try {
      const t = await lifiGet('/token', { chain: LIFI.toLifi(id), token: addr }, lifiCfg);
      res.json({
        token: {
          address: t.address,
          symbol: t.symbol,
          name: t.name,
          decimals: t.decimals,
          priceUSD: t.priceUSD ? Number(t.priceUSD) : null,
        },
        listed,
        status,
      });
    } catch (e) {
      if (e.status === 400 || e.status === 404) return res.status(404).json({ error: 'This token was not found on this network.' });
      lifiFail(res, e);
    }
  });

  // "Can it be sold again?": a simulated purchase and sale, and GoPlus's database (lib/trap.js)
  const trap =
    opts.trap || require('./lib/trap').makeTrap({ own: (id, t) => (launch && launch.has(id, t) ? { rule: launch.rule(id, t) } : null) });
  app.get('/api/trade/trap', needUser, async (req, res) => {
    const id = Number(req.query.chain);
    const addr = String(req.query.address || '').trim();
    if (!canTrade(req.user, id) || !(id === 501 ? SOL.isAddress(addr) : S.validAddress(addr)))
      return fail(res, 400, 'This is not a valid token contract address for this network.');
    if (!tradeLimit.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
    tradeLimit.hit(req.user.id);
    const chain = id === 501 ? solana : chainFor(req.user, id);
    if (
      /^0x0{40}$/.test(addr) ||
      addr === '11111111111111111111111111111111' ||
      (chain.nativeAlias && addr.toLowerCase() === chain.nativeAlias.toLowerCase())
    )
      return res.json({ level: 'ok', notes: [] });
    const same = (t) => (id === 501 ? t.address === addr : t.address.toLowerCase() === addr.toLowerCase());
    const listed = await pickList(req.user, id)
      .then((l) => l.find(same))
      .catch(() => null);
    try {
      return res.json(
        await trap.check({
          chain,
          exchanges: id === 501 ? null : nets.exchanges(req.user, chain),
          token: id === 501 ? addr : addr.toLowerCase(),
          coinUsd: await coinUsd(chain),
          trusted: !!listed && listed.verificationStatus === 'verified',
          key: chain.custom ? `${req.user.id}:` : '',
        })
      );
    } catch {
      return res.json({ level: 'unknown', notes: [] });
    }
  });

  // Buy screen: everything we can tell about a token before buying it, from the route service AND the chain itself.
  // Nothing here makes a token "safe": it helps the user see red flags (mint authority, no contract, flagged...).
  const TI = new Interface([
    'function name() view returns (string)',
    'function symbol() view returns (string)',
    'function decimals() view returns (uint8)',
    'function totalSupply() view returns (uint256)',
    'function owner() view returns (address)',
  ]);
  const tokenInfoCache = new Map();
  const plain = (s, n) =>
    String(s === null || s === undefined ? '' : s)
      .replace(/[\u0000-\u001f<>]/g, '')
      .slice(0, n);
  app.get('/api/trade/tokeninfo', needUser, async (req, res) => {
    const id = Number(req.query.chain);
    const addr = String(req.query.address || '').trim();
    if (!canTrade(req.user, id) || !(id === 501 ? SOL.isAddress(addr) : S.validAddress(addr)))
      return fail(res, 400, 'This is not a valid token contract address for this network.');
    if (!tradeLimit.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
    tradeLimit.hit(req.user.id);
    const chain = id === 501 ? solana : chainFor(req.user, id);
    const ck = `${chain.custom ? `${req.user.id}:` : ''}${id}:${id === 501 ? addr : addr.toLowerCase()}:${Coin.version()}`; // a network added by hand answers for its own user only
    const hit = tokenInfoCache.get(ck);
    if (hit && Date.now() - hit.at < 60_000) return res.json(hit.v);
    let found = null;
    try {
      found =
        (await pickList(req.user, id)).find((t) => (id === 501 ? t.address === addr : t.address.toLowerCase() === addr.toLowerCase())) ||
        null;
    } catch {
      /* unknown = unverified */
    }
    const status = found ? found.verificationStatus : 'unlisted';
    let lifi = null;
    if (usesLifi(id))
      try {
        const t = await lifiGet('/token', { chain: LIFI.toLifi(id), token: addr }, lifiCfg);
        lifi = {
          address: t.address,
          symbol: t.symbol,
          name: t.name,
          decimals: t.decimals,
          priceUSD: t.priceUSD ? Number(t.priceUSD) : null,
        };
      } catch {
        /* not routable yet */
      }
    const onchain = { checked: false };
    try {
      if (id === 501) {
        const r = await RPC.call(chain, 'getAccountInfo', [addr, { encoding: 'jsonParsed', commitment: 'confirmed' }], 8000);
        const v = r && r.value;
        const info = v && v.data && v.data.parsed && v.data.parsed.type === 'mint' ? v.data.parsed.info : null;
        Object.assign(onchain, {
          checked: true,
          isToken: !!info,
          program: v ? (v.owner === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' ? 'Token-2022' : 'SPL Token') : null,
        });
        if (info)
          Object.assign(onchain, {
            decimals: info.decimals,
            supply: String(info.supply),
            mintAuthority: info.mintAuthority || null,
            freezeAuthority: info.freezeAuthority || null,
          });
      } else {
        const call = (fn) =>
          RPC.call(chain, 'eth_call', [{ to: addr, data: TI.encodeFunctionData(fn) }, 'latest'], 8000)
            .then((x) => TI.decodeFunctionResult(fn, x)[0])
            .catch(() => null);
        const code = await RPC.call(chain, 'eth_getCode', [addr, 'latest'], 8000);
        const [name, symbol, decimals, supply, owner] = await Promise.all([
          call('name'),
          call('symbol'),
          call('decimals'),
          call('totalSupply'),
          call('owner'),
        ]);
        Object.assign(onchain, {
          checked: true,
          hasCode: !!code && code !== '0x',
          codeSize: code && code !== '0x' ? (code.length - 2) / 2 : 0,
          isToken: decimals !== null && supply !== null,
          name,
          symbol,
          decimals: decimals === null ? null : Number(decimals),
          supply: supply === null ? null : supply.toString(),
          owner: owner || null,
        });
      }
    } catch {
      /* network slow: show what we have */
    }
    if (!lifi && !onchain.isToken)
      return res
        .status(404)
        .json({
          error: onchain.checked
            ? 'No token at this address on this network. Check the network and the address.'
            : 'This token could not be read right now. Try again in a moment.',
        });
    const v = {
      address: lifi ? lifi.address : addr,
      symbol: (lifi && lifi.symbol) || onchain.symbol || '?',
      name: (lifi && lifi.name) || onchain.name || '',
      decimals: lifi ? lifi.decimals : onchain.decimals,
      priceUSD: lifi ? lifi.priceUSD : null,
      routable: !!lifi,
      status,
      verified: status === 'verified',
      flagged: status === 'flagged',
      onchain,
    };
    // an exchange the wallet can call itself: is there a pool for this token, and at what price (a purchase of about $1)
    const ex = id === 501 ? null : nets.exchanges(req.user, chain);
    const isCoin = /^0x0{40}$/.test(addr);
    if (ex && !isCoin && v.decimals !== null && (!usesLifi(id) || !v.priceUSD)) {
      const usd = await coinUsd(chain);
      const amount = usd ? BigInt(Math.max(1, Math.round(1e6 / usd))) * 10n ** 12n : 10n ** 18n;
      try {
        const d = await Dex.quote(chain, ex, {
          fromToken: ZERO,
          toToken: addr,
          amount: String(amount),
          slippage: 0.01,
          me: req.user.address || ZERO,
        });
        v.routable = true;
        const got = Number(d.estimate.toAmount) / 10 ** v.decimals;
        if (usd && got > 0 && !v.priceUSD) v.priceUSD = ((Number(amount) / 1e18) * usd) / got;
      } catch (e) {
        if (!usesLifi(id)) v.routable = !!e.user && e.status === 400; // 400: there is a pool, but too small
        // on some networks the coin only pays the fees and has no pool (Anubis): try the tokens the user follows there
        if (!usesLifi(id) && e.status === 404)
          for (const w of q.watched
            .all(req.user.id, id)
            .filter((x) => x.token !== addr.toLowerCase())
            .slice(0, 5)) {
            try {
              await Dex.quote(chain, ex, {
                fromToken: w.token,
                toToken: addr,
                amount: String(10n ** BigInt(w.decimals)),
                slippage: 0.01,
                me: req.user.address || ZERO,
              });
              v.routable = true;
              v.payWith = { address: w.token, symbol: plain(w.symbol, 20) };
              break;
            } catch (x) {
              if (x.status === 400) {
                v.routable = true;
                break;
              }
            }
          }
        if (!usesLifi(id) && !v.routable) v.noCoinRoute = e.status === 404;
      }
    }
    Object.assign(v, { symbol: plain(v.symbol, 20) || '?', name: plain(v.name, 60) });
    // Robinhood Stock Tokens: Robinhood's registry is the only proof. The official contract is verified, with
    // Robinhood's price; a token that calls itself a Robinhood Stock Token at any other address is a copy.
    if (stocks.enabled && id === stockChain) {
      await stocks.registry().catch(() => null);
      const st = stocks.find(id, addr);
      if (st) {
        const p = await stocks.prices().catch(() => null);
        const sp = p && p.byAddr.get(addr.toLowerCase());
        Object.assign(v, {
          symbol: st.symbol,
          name: st.name,
          decimals: st.decimals,
          verified: true,
          flagged: false,
          status: 'verified',
          priceUSD: sp ? sp.usd : v.priceUSD,
          stock: { company: st.company, issuer: 'Robinhood Assets (Jersey) Limited', halted: sp ? sp.halted : false },
        });
      } else {
        const tickers = new Set(stocks.list().map((t) => t.symbol.toUpperCase()));
        const sym = String(v.symbol).toUpperCase(); // short tickers (F, V, ON...) are common words: only from 3 letters
        if (/robinhood\s*token/i.test(v.name) || (sym.length >= 3 && tickers.has(sym)))
          Object.assign(v, { verified: false, flagged: true, fakeStock: true });
      }
    }
    // our own token, and those that dress up as ours: the same letters at another address, and nobody serious has listed it
    if (Coin.isOurs(id, addr)) Object.assign(v, { verified: true, flagged: false, status: 'verified', ours: true });
    else if (!v.verified && !v.stock && Coin.copies(v)) {
      const c = Coin.live();
      Object.assign(v, { flagged: true, copyOf: { symbol: c.symbol, network: c.network, address: c.address } });
    }
    if (v.routable) tokenInfoCache.set(ck, { at: Date.now(), v }); // "no route" is never kept: the user may be adding an exchange or a token right now
    res.json(v);
  });

  // Quotes are always FROM the user's own wallet TO the user's own wallet (on the destination network).
  /** the dollars of a small token, by its own market now: the route service can be hours late about it, and would show a purchase of 25 dollars as 32. The coins and the dollars of a network keep its figures */
  async function atMarket(q, want) {
    try {
      const e = { ...q.estimate };
      const a = { ...q.action, fromToken: { ...q.action.fromToken }, toToken: { ...q.action.toToken } };
      for (const [id, t, side, amount, k] of [
        [want.fromChain, want.fromToken, a.fromToken, e.fromAmount, 'fromAmountUSD'],
        [want.toChain, want.toToken, a.toToken, e.toAmount, 'toAmountUSD'],
      ]) {
        if (soundToken(id, t) || !Number.isInteger(side.decimals)) continue;
        const p = await Promise.race([
          spot.prices(id, [t]).catch(() => null),
          new Promise((ok) => {
            setTimeout(() => ok(null), 1500).unref();
          }),
        ]);
        const v = p && p.get(spot.norm(id, t));
        if (!(v > 0)) continue;
        side.priceUSD = String(v);
        e[k] = String((Number(amount) / 10 ** side.decimals) * v);
      }
      return { ...q, estimate: e, action: a };
    } catch {
      return q;
    }
  }
  app.get('/api/trade/quote', needUser, async (req, res) => {
    if (!tradeLimit.check(req.user.id)) return fail(res, 429, 'Too many quotes. Wait a minute.');
    tradeLimit.hit(req.user.id);
    const from = Number(req.query.fromChain);
    const to = Number(req.query.toChain);
    if (!canTrade(req.user, from) || !canTrade(req.user, to)) return fail(res, 400, 'Unknown network.');
    const own = (id) => (id === 501 ? req.user.sol_address : req.user.address);
    if (!own(from) || !own(to)) return fail(res, 400, req.user.parent_id ? NOWHERE : 'Activate your Solana wallet first.');
    if (from !== to && [from, to].includes(6714) && bridge6714.enabled())
      return res.status(400).json({ error: 'Anubis Chain has its own bridge, with its own risks.', page: '/app/anubis' });
    if (from !== to && !(usesLifi(from) && usesLifi(to))) {
      const c = chainFor(req.user, usesLifi(from) ? to : from);
      return fail(res, 400, `No bridge covers ${c.name} yet: choose ${c.name} on both sides to swap there.`);
    }
    const amount = String(req.query.fromAmount || '');
    if (!/^[1-9][0-9]{0,40}$/.test(amount)) return fail(res, 400, 'Invalid amount.');
    const slippage = Math.min(Math.max(Number(req.query.slippage) || 0.005, 0.001), 0.2); // up to 20 % for memecoins (buy screen)
    const fromToken = String(req.query.fromToken || '');
    const toToken = String(req.query.toToken || '');
    const tokOk = (id, t) => (id === 501 ? SOL.isAddress(t) : S.validAddress(t));
    if (!tokOk(from, fromToken) || !tokOk(to, toToken)) return fail(res, 400, 'Invalid token.');
    // straight to the network's own exchange: where LI.FI does not go, or has no route
    async function direct() {
      const c = chainFor(req.user, from);
      const ex = from === to && from !== 501 ? nets.exchanges(req.user, c) : null;
      if (!ex) return false;
      // a token launched here, in its first minutes: the exchange refuses what is over the small part of one wallet, even to give a price. The person is told why
      const room = launch && launch.rule(to, toToken) ? await launch.room(to, toToken, req.user.address) : null;
      const less = () =>
        Object.assign(
          new Error(
            `For its first minutes, a wallet that buys cannot hold more than ${Number(room.max / 10n ** 18n).toLocaleString('en-US')} of this token. Choose a smaller amount.`
          ),
          { user: true, status: 409 }
        );
      const d = await Dex.quote(c, ex, { fromToken, toToken, amount, slippage, me: req.user.address }).catch((e) => {
        throw room && e.user ? less() : e;
      });
      if (room && room.has + BigInt(d.estimate.toAmount) > room.max) throw less();
      const usd = await coinUsd(c);
      const e = d.estimate;
      const nat = (a) => /^0x0{40}$/.test(a) || (c.nativeAlias && a.toLowerCase() === c.nativeAlias.toLowerCase());
      if (usd) {
        // dollars: known on the side of the network's coin, worked out from the pool's own price on the other
        const keep =
          e.priceImpact === null ? null : (1 - e.priceImpact) * (1 - Number((e.feeCosts[0] || { percentage: 0.003 }).percentage));
        const v = (raw) => (Number(raw) / 1e18) * usd;
        if (nat(fromToken)) {
          e.fromAmountUSD = String(v(e.fromAmount));
          d.action.fromToken.priceUSD = String(usd);
          if (keep) e.toAmountUSD = String(v(e.fromAmount) * keep);
        } else if (nat(toToken)) {
          e.toAmountUSD = String(v(e.toAmount));
          d.action.toToken.priceUSD = String(usd);
          if (keep) e.fromAmountUSD = String(v(e.toAmount) / keep);
        }
        e.gasCosts[0].amountUSD = String(v(e.gasCosts[0].amount));
      }
      res.json({ quote: d, fortWalletFee: 0 });
      return true;
    }
    const directFail = (e) => fail(res, e.user ? e.status : 502, e.user ? e.message : 'The network did not answer. Try again in a moment.');
    // a token launched here: straight to its pool. The route service hears of it hours later, and would add its fee and ours to the 1% that each exchange already pays
    const early = launch ? launch.rule(to, toToken) : null;
    if (early && early.opens * 1000 > Date.now())
      return fail(res, 409, 'This token is not open yet: nobody can buy it before the moment written on its page.');
    if (from === to && launch && (launch.has(from, fromToken) || launch.has(to, toToken))) {
      try {
        if (await direct()) return;
      } catch (e) {
        if (e.user && e.status !== 404) {
          directFail(e);
          return;
        }
      }
    }
    if (!usesLifi(from)) {
      try {
        if (!(await direct())) fail(res, 400, 'No exchange is known on this network.');
      } catch (e) {
        directFail(e);
      }
      return;
    }
    try {
      const { fee: myFee, holder: myHold } = await feeOf(req.user);
      const params = {
        fromChain: LIFI.toLifi(from),
        toChain: LIFI.toLifi(to),
        fromToken,
        toToken,
        fromAmount: amount,
        fromAddress: own(from),
        toAddress: own(to),
        slippage,
        integrator: lifiCfg.integrator,
        fee: myFee || undefined,
        denyExchanges: lifiCfg.denyExchanges || undefined,
      };
      const want = { fromChain: from, toChain: to, fromToken, toToken, fromAmount: amount, fromAddress: own(from), toAddress: own(to) };
      const netOf = (id) => chainById.get(id) || nets.catalog.get(id) || {};
      const px = await coinUsd(netOf(from)).catch(() => null);
      const readRoute = (x) =>
        (opts.readRoute || LIFI.readRoute)(x, want, { fromAlias: netOf(from).nativeAlias, toAlias: netOf(to).nativeAlias, coinUsd: px });
      // a little of the network's coin on arrival, so that what arrives can be moved: part of the amount, never more than a third of it
      const gasPart = String(req.query.gas || '');
      if (gasPart && from !== to && /^[1-9][0-9]{0,40}$/.test(gasPart) && BigInt(gasPart) * 3n <= BigInt(amount)) {
        const p2 = { ...params, fromAmountForGas: gasPart };
        const g = await lifiGet('/quote', p2, lifiCfg, 25000).catch(() => null);
        const has = g && (g.includedSteps || []).some((s) => /gas|refuel|fuel/i.test(String(s.tool)));
        const seen = has && !LIFI.vetQuote(g, want) ? readRoute(g) : { bad: 'no' };
        if (!seen.bad) {
          rememberRoute(req.user.id, from, g, myFee, fromToken);
          return res.json({
            quote: { ...g, gasIncluded: gasPart, ...(seen.note ? { note: seen.note } : {}) },
            fortWalletFee: myFee,
            holder: myHold,
          });
        }
      } // no such route: the ordinary one, and the page says so
      const ck = JSON.stringify(params);
      const hit = quoteCache.get(ck);
      let q;
      if (hit && Date.now() - hit.at < quoteCacheMs) q = hit.q;
      else {
        q = await lifiGet('/quote', params, lifiCfg, 25000);
        if (quoteCache.size > 500) quoteCache.clear();
        quoteCache.set(ck, { at: Date.now(), q });
      }
      const vet = (x) => {
        const bad = LIFI.vetQuote(x, want);
        return bad ? { bad } : readRoute(x);
      };
      let seen = vet(q);
      if (seen.bad && /^[A-Za-z0-9-]{2,40}$/.test(String(q.tool))) {
        // some honest bridges pay through an intermediate contract we cannot verify, and an exchange sometimes answers for another amount: ask once for another one
        console.warn(`route refused (${q.tool}, ${from} to ${to}): ${seen.bad}`);
        const p3 =
          from === to
            ? { ...params, denyExchanges: [params.denyExchanges, q.tool].filter(Boolean).join(',') }
            : { ...params, denyBridges: q.tool };
        const q3 = await lifiGet('/quote', p3, lifiCfg, 25000).catch(() => null);
        if (q3) {
          const s3 = vet(q3);
          if (!s3.bad) {
            q = q3;
            seen = s3;
            quoteCache.set(ck, { at: Date.now(), q });
          }
        }
      }
      if (seen.bad) return fail(res, 502, seen.bad);
      if (seen.note) q = { ...q, note: seen.note };
      rememberRoute(req.user.id, from, q, myFee, fromToken);
      res.json({ quote: await atMarket(q, want), fortWalletFee: myFee, holder: myHold });
    } catch (e) {
      try {
        if (await direct()) return;
      } catch (x) {
        if (x.status !== 404) {
          directFail(x);
          return;
        }
      }
      lifiFail(res, e);
    }
  });

  const bridge6714 = require('./lib/anubis').mountAnubis(app, {
    db,
    chainById,
    needUser,
    fail,
    limiter: S.limiter,
    log,
    on: () => tradeOn,
    call: opts.anubisCall || RPC.call,
  });

  app.get('/api/trade/status', needUser, async (req, res) => {
    try {
      const j = await lifiGet(
        '/status',
        { txHash: req.query.txHash, fromChain: LIFI.toLifi(Number(req.query.fromChain)), toChain: LIFI.toLifi(Number(req.query.toChain)) },
        lifiCfg
      );
      res.json({
        status: j.status,
        substatus: j.substatusMessage || j.substatus || '',
        receiving: j.receiving ? { txHash: j.receiving.txHash, amount: j.receiving.amount } : null,
      });
    } catch (e) {
      res.json({ status: 'PENDING', substatus: '' });
    }
  });

  app.post('/api/trade/record', needUser, (req, res) => {
    const { chainId, hash, label } = req.body || {};
    if (!canTrade(req.user, Number(chainId)) || typeof hash !== 'string' || !/^(0x[0-9a-fA-F]{64}|[1-9A-HJ-NP-Za-km-z]{64,90})$/.test(hash))
      return fail(res, 400, 'Invalid record.');
    q.recordTrade.run(req.user.id, Number(chainId), hash, String(label || '').slice(0, 120), null, null, Date.now());
    // the token bought, so the wallet shows it even if it is on no token list
    const w = (req.body || {}).watch;
    if (
      w &&
      canTrade(req.user, Number(w.chainId)) &&
      (Number(w.chainId) === 501 ? SOL.isAddress(w.token) : S.validAddress(w.token)) &&
      Number.isInteger(w.decimals) &&
      w.decimals >= 0 &&
      w.decimals <= 36 &&
      typeof w.symbol === 'string'
    ) {
      const native = w.token === '0x0000000000000000000000000000000000000000' || w.token === '11111111111111111111111111111111';
      if (!native)
        q.addWatched.run(
          req.user.id,
          Number(w.chainId),
          Number(w.chainId) === 501 ? w.token : w.token.toLowerCase(),
          w.symbol.slice(0, 20),
          w.decimals
        );
      forgetHoldings(req.user);
    }
    try {
      // the page of gains and losses, and "your bridge has arrived"
      const t = (req.body || {}).trade;
      if (t) pnl.record(req.user, hash, t);
      const to = Number(w && w.chainId);
      if (to && to !== Number(chainId) && typeof w.symbol === 'string' && canTrade(req.user, to))
        alerts.follow(req.user, { hash, kind: 'lifi', from: Number(chainId), to, symbol: w.symbol });
    } catch (e) {
      console.error('record', e.message);
    }
    moves.soon(Number(chainId), req.user);
    res.json({ ok: true });
  });

  // ---- prices, gains and losses, alerts, Discover ----
  const netOf = (user, id) => (id === 501 ? solana : chainFor(user, id));
  const anyNet = (id) => (id === 501 ? solana : chainById.get(id) || nets.catalog.get(id)) || null;
  const validToken = (id, t) => (id === 501 ? SOL.isAddress(t) : S.validAddress(t));
  const spot =
    opts.spot ||
    require('./lib/spot').makeSpot({
      dsChain: require('./lib/logos').DS_CHAIN,
      coinPrice: async (id) => {
        if (id === 6714) return 1;
        const v = await coinUsd(anyNet(id));
        if (v || !usesLifi(id)) return v; // CoinGecko busy: the route service's own price
        const c = anyNet(id);
        const n = (await tokenList(id).catch(() => [])).find(
          (t) => /^(0x0{40}|1{32})$/.test(t.address) || (c && c.nativeAlias && t.address.toLowerCase() === c.nativeAlias.toLowerCase())
        );
        return n && Number(n.priceUSD) > 0 ? Number(n.priceUSD) : null;
      },
      chainById: anyNet,
    });
  const pnl = require('./lib/pnl').mountPnl(app, {
    db,
    needUser,
    fail,
    chainFor: netOf,
    spot,
    validToken,
    balances: async (user, ids) => {
      const m = new Map();
      await Promise.all(
        ids.map(async (id) => {
          const c = netOf(user, id);
          const at = id === 501 ? user.sol_address : user.address;
          if (!c || !at) return;
          const row = await holdingsRow(c, at, user.id, id === 501, false).catch(() => null);
          if (row && !row.error)
            for (const a of row.assets)
              if (a.token && a.balance !== null) m.set(`${id}|${id === 501 ? a.token : a.token.toLowerCase()}`, a.balance);
        })
      );
      return m;
    },
  });
  const alerts = require('./lib/alerts').mountAlerts(app, {
    db,
    needUser: needAccount,
    fail,
    spot,
    validToken,
    langOf: I18N.langOf,
    limiter: S.limiter,
    noTimers: opts.noTimers,
    fetchImpl: opts.alertsFetch,
    telegramToken: opts.telegramToken,
    canUse: (user, id) => !!netOf(user, id),
    chainName: (id) => (id === 6714 ? 'Anubis Chain' : (anyNet(id) || {}).name || 'its network'),
    bridgeStatus: async (c) => {
      const j = await lifiGet(
        '/status',
        { txHash: c.hash, fromChain: LIFI.toLifi(c.from_chain), toChain: LIFI.toLifi(c.to_chain) },
        lifiCfg
      );
      return j.status === 'DONE' ? (j.substatus === 'REFUNDED' ? 'refunded' : 'arrived') : j.status === 'FAILED' ? 'failed' : null;
    },
    arrival: async (c) => {
      const a = await bridge6714.arrival(q.userById.get(c.user_id), c.from_chain, c.to_chain, c.symbol, c.hash);
      return ['arrived', 'claim'].includes(a.state) ? 'arrived' : a.state === 'failed' ? 'failed' : null;
    },
  });
  app.post('/api/anubis/follow', needUser, (req, res) => {
    // a transfer of the Anubis bridge was sent: tell the user when it arrives
    const { from, to, token, hash } = req.body || {};
    if (!bridge6714.enabled() || !/^0x[0-9a-fA-F]{64}$/.test(String(hash)) || !bridge6714.known(Number(from), Number(to), String(token)))
      return fail(res, 400, 'Unknown transfer.');
    alerts.follow(req.user, { hash, kind: 'anubis', from: Number(from), to: Number(to), symbol: String(token) });
    return res.json({ ok: true });
  });
  const discover =
    opts.discover ||
    require('./lib/discover').makeDiscover({
      chainById: anyNet,
      trap,
      coinUsd,
      exchanges: (c) => (c.id === 501 ? null : nets.exchanges({ id: 0 }, c)),
    });
  // for anyone, without an account: how easy a wallet is to hack (lib/score.js), and whether a token looks like a trap (lib/tokencheck.js)
  const place = (req) => ip(req);
  const Score = require('./lib/score');
  const score =
    opts.score ||
    Score.makeScore({
      chains: () => chains.filter((c) => !c.testnet),
      call: RPC.call,
      spot,
      ours: (id, a) => String(xpay.chain.hub.at(id) || '').toLowerCase() === a,
      nameOf: (id, a) =>
        LIFI.contractsFor(id).has(a)
          ? 'LI.FI (Fort Wallet swaps)'
          : String(xpay.chain.at(id) || '').toLowerCase() === a
            ? 'Payments by tweet (Fort Wallet)'
            : null,
    });
  app.locals.score = score;
  Score.mountScore(app, { fail, limiter: S.limiter, score, isSol: (a) => SOL.isAddress(a), place });
  // and whether its public key can already be read on a network (lib/quantum.js)
  const Quantum = require('./lib/quantum');
  const quantum =
    opts.quantum ||
    Quantum.makeQuantum({
      chains: () => chains.filter((c) => !c.testnet || c.id === 31337),
      call: RPC.call,
      btc: () => (btcApi ? { is: (a) => BTC.isAddress(a), type: BTC.addressType, seen: btcApi.seen } : null),
      sol: () => (solana ? { is: (a) => SOL.isAddress(a), key: (a) => SOL.isWallet(a) } : null),
    });
  let signedHere = null; /* made at the first question: some tables come later */
  Quantum.mountQuantum(app, {
    fail,
    limiter: S.limiter,
    quantum,
    place,
    needAccount,
    family: wallets.family,
    view: wallets.view,
    signed: (w, kind) => {
      if (!signedHere) signedHere = Quantum.makeSigned(db, { sol: solana && solana.id, btc: bitcoin && bitcoin.id });
      return signedHere(w, kind);
    },
  });
  const xt = process.env.NODE_ENV === 'production' ? {} : process.env; // the stand-ins of the tests, never on the real site
  const Tokens = require('./lib/tokencheck');
  const tokens =
    opts.tokens ||
    Tokens.makeTokenCheck({
      trap,
      chains: () => chains.filter((c) => !c.testnet),
      solana,
      anyNet,
      call: RPC.call,
      dsChain: require('./lib/logos').DS_CHAIN,
      coinUsd,
      exchanges: (c) => (c.id === 501 ? null : nets.exchanges({ id: 0 }, c)),
    });
  // the full look at a token: market, holders, contract, a mark and its reasons (lib/analysis.js). For the page /check and for the answers on X
  const analysis =
    opts.analysis ||
    require('./lib/analysis').makeAnalysis({
      tokens,
      trap,
      nets: anyNet,
      idOf: require('./lib/logos').DS_CHAIN,
      ours: () => Coin.live(),
      vetted: async (id, a) => {
        const t = (await tokenList(id)).find((x) => (id === 501 ? x.address === a : x.address.toLowerCase() === a.toLowerCase()));
        return !!t && t.verificationStatus === 'verified' && !t.ours;
      },
      stock: async (x) => {
        if (!stocks.enabled) return null;
        await stocks.registry();
        const t = /^0x/i.test(x) ? stocks.find(stockChain, x) : stocks.list().find((y) => y.symbol === x);
        return t ? { address: t.address, name: t.company } : null;
      },
      locked: async (id, a) => (locks && id !== 501 ? locks.summary(id, a) : null),
      born: async (id, a) => (launch && id !== 501 ? launch.known(id, a) : null),
      lockers: (id) => (locks && locks.at(id) ? [locks.at(id)] : []),
    });
  app.locals.analysis = analysis;
  app.locals.tokens = tokens;
  Tokens.mountTokenCheck(app, {
    fail,
    limiter: S.limiter,
    tokens,
    analysis,
    place,
    locked: async (id, a) => (locks && id !== 501 ? locks.summary(id, a) : null),
  });
  app.get('/api/discover', needUser, async (req, res) => {
    const id = Number(req.query.chain);
    if (!canTrade(req.user, id)) return fail(res, 400, 'This network is not available for trading.');
    try {
      return res.json(await discover.read(id));
    } catch {
      return fail(res, 502, 'Could not read the trends right now. Try again in a moment.');
    }
  });

  // ---- devices (sessions) ----
  app.get('/api/sessions', needAccount, (req, res) => {
    res.json({
      sessions: q.userSessions
        .all(req.user.id, Date.now())
        .map((x) => ({
          id: x.token_hash.slice(0, 16),
          current: x.token_hash === req.tokenHash,
          createdAt: x.created_at,
          lastSeen: x.last_seen,
          ua: x.ua,
          ip: x.ip,
          trusted: !!x.device,
        })),
    });
  });
  app.post('/api/sessions/revoke', needAccount, (req, res) => {
    const id = String((req.body || {}).id || '');
    if (!/^[0-9a-f]{16}$/.test(id) || id === req.tokenHash.slice(0, 16)) return fail(res, 400, 'Choose another device.');
    twofa.lose(req.user.id, (q.userSessions.all(req.user.id, Date.now()).find((x) => x.token_hash.startsWith(id)) || {}).device);
    q.deleteUserSession.run(req.user.id, id);
    log(req.user.id, 'device_logged_out', req);
    res.json({ ok: true });
  });
  app.post('/api/sessions/revoke-others', needAccount, (req, res) => {
    twofa.loseOthers(req.user.id, req.tokenHash);
    q.deleteOtherSessions.run(req.user.id, req.tokenHash);
    log(req.user.id, 'other_devices_logged_out', req);
    res.json({ ok: true });
  });

  // token and network logos (local icons, Trust Wallet for verified tokens, plain discs for the rest): lib/logos.js
  const dbPath = opts.dbFile || path.join(__dirname, 'data', 'fortwallet.db');
  const logos = require('./lib/logos').mountLogos(app, {
    ...(opts.logoFetch ? {} : { budgetPerHour: 3000 }),
    chains: [...chains, ...nets.catalog.values()],
    own: (id, a) => (launch ? launch.picture(id, a) : null),
    solana,
    bitcoin,
    tokenList,
    lifiIds: new Set([...LIFI_IDS, ...nets.catalog.keys()]),
    stocks,
    warm: !opts.noTimers,
    publicDir: path.join(__dirname, 'public'),
    cacheDir:
      opts.logoCacheDir ||
      (dbPath === ':memory:'
        ? path.join(require('node:os').tmpdir(), `fw-logo-cache-${process.pid}`)
        : path.join(path.dirname(dbPath), 'logo-cache')),
    fetchImpl: opts.logoFetch || fetch,
  });
  const admin = Admin.mountAdmin(app, {
    db,
    fail,
    chains,
    solana,
    vaultFactories,
    RPC,
    lifiCfg,
    metrics: mx,
    visits,
    dbFile: opts.dbFile || path.join(__dirname, 'data', 'fortwallet.db'),
  });
  // payments by post (X): off until the owner's X keys are in .env
  let talk = null;
  const xpay = require('./lib/xpay').mountX(app, {
    used: doors.used,
    may: doors.may,
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chainById: (id) => chainById.get(id),
    solana,
    bitcoin,
    stocks,
    btcApi,
    coinUsd,
    alerts,
    log,
    isAdmin: admin.isAdmin,
    tokens,
    analysis,
    talk: () => talk,
    place,
    moved: (u, id, t) => {
      if (t.value > 0n) q.insertTx.run(u.id, id, t.hash, xpay.chain.at(id), null, String(t.value), 'contract', Date.now());
      forgetHoldings(u);
    }, // rules sent many at once: only the money set aside goes in the history
    site: opts.site || (canonical ? `https://${canonical}` : process.env.SITE_URL || 'https://www.fortwallet.app'),
    noTimers: opts.noTimers,
    keysFile:
      opts.xKeysFile || process.env.XPAY_KEYS_FILE || (dbPath === ':memory:' ? null : path.join(path.dirname(dbPath), 'xpay-keys.json')),
    ...(xt.XPAY_TEST_NETWORKS
      ? {
          networks: JSON.parse(xt.XPAY_TEST_NETWORKS),
          ...(xt.XPAY_TEST_COIN_USD ? { coinUsd: async () => Number(xt.XPAY_TEST_COIN_USD) } : {}),
        }
      : {}),
    ...(xt.X_TEST_API ? { xApi: xt.X_TEST_API, xSite: xt.X_TEST_SITE || xt.X_TEST_API } : {}),
    ...(opts.xpay || {}),
  });
  app.locals.xpay = xpay;

  // ---- the history: what came in and went out, read on the networks (lib/moves.js), shown with names and dollars (lib/history.js) ----
  const History = require('./lib/history');
  const verified = new WeakMap();
  const facts = async (id, a) => {
    // a token we know: a stock of Robinhood, or one the route service has verified
    if (stocks.enabled && id === stockChain) {
      await stocks.registry();
      const s = stocks.find(id, a);
      if (s) return { symbol: s.symbol, decimals: s.decimals };
    }
    const list = await tokenList(id);
    let by = verified.get(list);
    if (!by) {
      by = new Map(
        list.filter((t) => t.verificationStatus === 'verified').map((t) => [id === 501 ? t.address : t.address.toLowerCase(), t])
      );
      verified.set(list, by);
    }
    const t = by.get(a);
    return t ? { symbol: t.symbol, decimals: t.decimals } : null;
  };
  const priceNow = async (c, token) => {
    if (token === 'native')
      return xt.HISTORY_TEST_COIN_USD
        ? Number(xt.HISTORY_TEST_COIN_USD)
        : (await coinUsd(c)) || (xt.XPAY_TEST_COIN_USD ? null : dollarsOf(c));
    /* when CoinGecko is silent, Coinbase: an operation without a value would not count for the reward of the day */ if (
      stocks.enabled &&
      c.id === stockChain
    ) {
      const p = (await stocks.prices()).byAddr.get(token);
      if (p) return p.usd;
    }
    return (await spot.prices(c.id, [token])).get(spot.norm(c.id, token)) || null;
  };
  const heldOn = (id) => {
    const all = [];
    for (const [k, v] of holdCache)
      if (k.split('|')[1] === String(id))
        all.push((v.row.assets || []).filter((a) => a.token && a.balance && a.balance !== '0').map((a) => String(a.token).toLowerCase()));
    const out = new Set();
    for (let i = 0; out.size < 60 && all.some((l) => l.length > i); i += 1) for (const l of all) if (l[i] && out.size < 60) out.add(l[i]);
    return [...out];
  }; // one of each person, then a second one: a wallet full of odd tokens does not push out those of the others
  const onNet = db.prepare('SELECT user_id FROM user_networks WHERE chain_id = ? AND custom IS NULL');
  const crossing = db.prepare('SELECT 1 FROM crossings WHERE user_id = ? AND to_chain = ? AND at > ?');
  const byTweet = db.prepare(
    'SELECT 1 FROM x_pays WHERE hash = ?1 COLLATE NOCASE UNION SELECT 1 FROM x_deposits WHERE hash = ?1 COLLATE NOCASE'
  );
  const quietOnes = {
    is: db.prepare('SELECT 1 FROM quiet_moves WHERE user_id = ?'),
    on: db.prepare('INSERT OR IGNORE INTO quiet_moves (user_id) VALUES (?)'),
    off: db.prepare('DELETE FROM quiet_moves WHERE user_id = ?'),
    many: db.prepare("SELECT COUNT(*) n FROM notices WHERE user_id = ? AND code IN ('got', 'got_from', 'coming') AND at > ?"),
  };
  const names = Wallets.makeNames(db);
  const tweetPlace = (id, a) =>
    [xpay.chain.at(id), xpay.chain.hub.at(id)].some((x) => x && a && x.toLowerCase() === String(a).toLowerCase());
  const moves = require('./lib/moves').makeMoves({
    db,
    RPC,
    solana,
    bitcoin,
    btcApi,
    facts,
    priceNow,
    held: heldOn,
    dayPrice: History.makeDayPrice({ db, ...(opts.historyFetch ? { fetchImpl: opts.historyFetch } : {}) }),
    ...(opts.moves || {}),
    nets: (users) => [
      ...chains.map((c) => ({ c, users })),
      ...[...nets.catalog.values()]
        .map((c) => {
          const mine = new Set(onNet.all(c.id).map((r) => r.user_id));
          return { c, users: mine.size ? users.filter((u) => mine.has(rootOf(u))) : [], pace: 5 * 60_000 };
        })
        .filter((x) => x.users.length),
    ],
    onIn: async (u, m) => {
      // money has just arrived: tell its owner, unless another message already did (a tweet, a bridge)
      forgetHoldings(u);
      const who = rootOf(u);
      if (m.who && names.own(u.id, m.who)) return;
      /* from another wallet of the same person: they know */ if (
        await asks
          .match(u, { chain_id: m.chainId, token: m.token, raw: String(m.raw), at: m.at, hash: m.hash, who: m.who })
          .catch(() => false)
      )
        return;
      if (
        quietOnes.is.get(who) ||
        tweetPlace(m.chainId, m.who) ||
        byTweet.get(m.hash) ||
        pockets.taken(u.id, m.hash) ||
        agents.known(u.id, m.hash) ||
        crossing.get(u.id, m.chainId, Date.now() - 3 * 3600_000) ||
        quietOnes.many.get(who, Date.now() - DAY).n >= 25
      )
        return;
      const c = [solana, bitcoin].find((x) => x && x.id === m.chainId) || anyNet(m.chainId);
      const name = names.of(u.id, m.who);
      await alerts.tell(
        u.id,
        m.ok === false ? 'coming' : name ? 'got_from' : 'got',
        { amount: `${History.nice(m.raw, m.decimals)} ${m.symbol}`, network: (c || {}).name || '', ...(name ? { name } : {}) },
        '/app/history'
      );
    },
  });
  if (!opts.noTimers) moves.start();
  app.locals.moves = moves;
  // the token of the home page: its locks are read on Robinhood Chain, and the lower fees of the people who hold it follow the file (lib/coin.js)
  if (!opts.noTimers) {
    const c = chainById.get(4663);
    if (c) Coin.watch((m, p) => RPC.call(c, m, p, 9000));
    setInterval(holdNow, 30_000).unref();
  }
  History.mountHistory(app, {
    db,
    needUser,
    fail,
    limiter: S.limiter,
    moves,
    chains,
    solana,
    bitcoin,
    facts,
    settle,
    chainFor: (u, id) => [solana, bitcoin].find((c) => c && c.id === id) || chainFor(u, id) || nets.catalog.get(id) || null,
    tags: (u) => pockets.tags(u.id),
    places: (u) => {
      const out = new Map();
      for (const a of [
        ...pockets
          .on()
          .filter((id) => id !== 501)
          .map((id) => pockets.at(id).toLowerCase()),
        ...pockets.places(u.id),
      ])
        out.set(a.toLowerCase(), 'Shared pocket');
      for (const a of [...pacts.on().map((id) => pacts.at(id).toLowerCase()), ...pacts.places(u.id)]) out.set(a, 'Pact');
      for (const a of agents.places(u.id)) out.set(a, 'Agent');
      for (const c of chains) {
        for (const a of [xpay.chain.at(c.id), xpay.chain.hub.at(c.id)]) if (a) out.set(a.toLowerCase(), 'Payments by tweet');
        for (const a of LIFI.contractsFor(c.id) || []) out.set(String(a).toLowerCase(), 'Exchange (LI.FI)');
      }
      return out;
    },
  });
  // "Where is my money?": the networks this wallet does not show, and one transaction looked up on all of them (lib/find.js)
  require('./lib/find').mountFind(app, {
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chains,
    nets,
    solana,
    bitcoin,
    btcApi,
    coinUsd,
    moves,
    facts,
    ...(opts.find || {}),
    tokensOf: async (ids) => {
      const own = new Map(ids.filter((id) => nets.catalog.get(id).diamond).map((id) => [String(LIFI.toLifi(id)), id]));
      const j = await lifiGet('/tokens', { chains: [...own.keys()].join(',') }, lifiCfg);
      const out = {};
      for (const [k, l] of Object.entries(j.tokens || {}))
        if (own.has(k) && Array.isArray(l))
          out[own.get(k)] = l
            .filter((t) => sanePrice(t.priceUSD) && /^0x[0-9a-fA-F]{40}$/.test(t.address))
            .map((t) => ({
              address: t.address,
              symbol: t.symbol,
              decimals: t.decimals,
              priceUSD: sanePrice(t.priceUSD),
              verificationStatus: t.verificationStatus || 'unverified',
            }));
      return out;
    },
    holdings: (u) =>
      Promise.all([
        ...(u.address ? [...chains, ...nets.added(u)] : []).map((c) => holdingsRow(c, u.address, u.id)),
        ...(solana && u.sol_address ? [holdingsRow(solana, u.sol_address, u.id, true)] : []),
      ]),
    vaults: async (u) =>
      (
        await Promise.all(
          (u.address ? Object.keys(vaultsFor(u)) : [])
            .map(async (id) => {
              const c = chainById.get(Number(id));
              const r = await RPC.call(
                c,
                'eth_call',
                [{ to: vaultFactories[id], data: VF.encodeFunctionData('vaultOf', [u.address]) }, 'latest'],
                8000
              );
              const [at] = VF.decodeFunctionResult('vaultOf', r);
              if (/^0x0{40}$/.test(at)) return null;
              const h = await require('./lib/holdings').evm(c, at, { call: RPC.call });
              const l = h.assets
                .filter((a) => a.balance !== '0')
                .map((a) => ({ symbol: a.symbol, amount: History.plain(a.balance, a.decimals) }));
              return l.length ? { network: c.name, assets: l } : null;
            })
            .map((p) => p.catch(() => null))
        )
      ).filter(Boolean),
  });
  // "Clean up": the SOL that sleeps in token accounts, wrapped coins, small leftovers (lib/cleanup.js). It only reads: the browser writes and signs
  const Cleanup = require('./lib/cleanup');
  const cleanTool = solana
    ? Cleanup.makeCleanup({
        solana,
        call: RPC.call,
        spot,
        listOf: () => tokenList(solana.id),
        coinUsd: () => coinUsd(solana),
        ...(opts.cleanup || {}),
      })
    : null;
  const leftovers = Cleanup.makeLeftovers({
    call: RPC.call,
    rowOf: (c, a, u) => holdingsRow(c, a, u.id, false),
    listOf: tokenList,
    coinUsd,
    sells: () => tradeOn,
    ours: (id, a) => Coin.isOurs(id, a),
    trapOf: async (c, t) =>
      trap.check({ chain: c, exchanges: nets.exchanges({ id: 0 }, c), token: t.toLowerCase(), coinUsd: await coinUsd(c), trusted: false }),
    ...(opts.leftovers || {}),
  });
  app.locals.cleanup = Cleanup.mountCleanup(app, {
    db,
    fail,
    needUser,
    limiter: S.limiter,
    place,
    solana,
    clean: cleanTool,
    leftovers,
    isSol: (a) => SOL.isAddress(a),
    isBtc: (a) => BTC.isAddress(a),
    family: wallets.family,
    view: wallets.view,
    tell: (...a) => alerts.tell(...a),
    noTimers: opts.noTimers,
    chainsOf: (u) => [...chains, ...nets.added(u)].filter((c) => !c.testnet && !c.custom && usesLifi(c.id)),
  });
  // asking for money: a link that anyone can pay (lib/asks.js)
  const handleOfUser = db.prepare('SELECT handle FROM x_links WHERE user_id = ?');
  const adminIds = () => [...Admin.adminLogins()].map((l) => (q.userByEmail.get(l) || {}).id).filter(Boolean);
  const asks = require('./lib/asks').mountAsks(app, {
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chains,
    solana,
    bitcoin,
    btcApi,
    moves,
    coinUsd,
    tell: (...a) => alerts.tell(...a),
    handleOf: (id) => (handleOfUser.get(names.root(id)) || {}).handle || null,
    ip,
    admins: adminIds,
    noTimers: opts.noTimers,
  });
  app.locals.asks = asks;
  // dollars sent without the network's coin: the fee is paid in dollars (lib/gasless.js)
  const gasless = require('./lib/gasless').mountGasless(app, {
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chain: xpay.chain,
    chainById: (id) => chainById.get(Number(id)),
    log,
    ...(xt.GASLESS_TEST_TOKENS ? { tokens: JSON.parse(xt.GASLESS_TEST_TOKENS) } : {}),
    ...(opts.gasless || {}),
    sent: (u, t) => {
      q.insertTx.run(u.id, t.chainId, t.hash, t.to, t.token, t.amount, 'token', Date.now());
      forgetHoldings(u);
    },
  });
  app.locals.gasless = gasless;
  if (!opts.noTimers)
    setInterval(() => {
      gasless.tick().catch(() => {});
    }, 15_000).unref();
  // shared pockets: money in a contract, that several chosen wallets can take, each up to its maximum (lib/pockets.js). For everyone, as a test version. Off until POCKETS is in .env
  // paid in dollars, or for less in our own token at its price of the moment (lib/tokenprice.js)
  const TP = require('./lib/tokenprice');
  const dollar4663 = (require('./lib/moves').CORE[4663] || []).find((t) => t.symbol === 'USDG');
  const brief = async (url) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  };
  const fortNow = xt.POCKETS_TEST_FORT_FILE
    ? async () => {
        try {
          return JSON.parse(require('node:fs').readFileSync(xt.POCKETS_TEST_FORT_FILE, 'utf8'));
        } catch {
          return null;
        }
      }
    : dollar4663
      ? TP.makeTokenPrice({
          live: () => Coin.live(),
          pools: TP.dexscreener('robinhood', brief),
          route: TP.routed(
            (x) => lifiGet('/quote', { ...x, fromChain: LIFI.toLifi(x.fromChain), toChain: LIFI.toLifi(x.toChain) }, lifiCfg, 8000),
            { chainId: 4663, dollar: dollar4663.address, decimals: dollar4663.decimals, me: '0x92541DF9185684221f635C64C17EAACBD515Ac53' }
          ),
        })
      : async () => null;
  const second = require('./lib/market/coins').makeCoins({});
  const dollarsOf = xt.XPAY_TEST_COIN_USD
    ? async () => Number(xt.XPAY_TEST_COIN_USD)
    : async (c, maxAge) =>
        (await coinUsd(c, maxAge)) ||
        (opts.noTimers || !c || !/^(ETH|BNB|POL|SOL|BTC)$/.test(c.symbol)
          ? null
          : await second(c.symbol).then(
              (f) => f(Date.now()) || null,
              () => null
            ));
  /* CoinGecko, then Coinbase when it is silent: a price that is asked cannot wait for one source */ const anycoin =
    require('./lib/anycoin').makeAnycoin({
      locks: { thing: (id, a) => (locks ? locks.thing(id, a) : null) },
      chainById: (id) => chainById.get(Number(id)),
      solana,
      sol: xpay.sol,
      coinUsd: dollarsOf,
      heads: (id, l) => (app.locals.market ? app.locals.market.feeds.heads(id, l) : Promise.resolve(new Map())),
      ...(opts.anycoin || {}),
    });
  const pocketsSol =
    opts.pocketsSol === undefined
      ? require('./lib/pocketsol').makePocketsSol({
          net: solana,
          program: process.env.POCKETS_SOLANA,
          payTo: process.env.POCKETS_PAY_TO_SOLANA,
          sol: xpay.sol,
          coinUsd: dollarsOf,
          anycoin,
        })
      : opts.pocketsSol &&
        require('./lib/pocketsol').makePocketsSol({ net: solana, sol: xpay.sol, coinUsd: dollarsOf, anycoin, ...opts.pocketsSol });
  const pockets = require('./lib/pockets').mountPockets(app, {
    anycoin,
    used: doors.used,
    counter: () => counter,
    solana: pocketsSol,
    fort: fortNow,
    ours: () => Coin.live(),
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chain: xpay.chain,
    chainById: (id) => chainById.get(Number(id)),
    coinUsd: dollarsOf,
    core: require('./lib/moves').CORE,
    tell: (...a) => alerts.tell(...a),
    log,
    isAdmin: (u) => admin.isAdmin(u),
    payee: gasless.payee,
    admins: adminIds,
    ip,
    noTimers: opts.noTimers,
    ...(opts.pockets || {}),
  });
  app.locals.pockets = pockets;
  // pacts: money in a contract that lets it go under conditions (lib/pacts.js). For everyone, as a test version. Off until PACTS is in .env
  const pacts = require('./lib/pacts').mountPacts(app, {
    used: doors.used,
    counter: () => counter,
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chain: xpay.chain,
    chainById: (id) => chainById.get(Number(id)),
    coinUsd: dollarsOf,
    fares: pockets.fares,
    facts,
    ours: () => Coin.live(),
    tell: (...a) => alerts.tell(...a),
    log,
    isAdmin: (u) => admin.isAdmin(u),
    admins: adminIds,
    ip,
    noTimers: opts.noTimers,
    ...(opts.pacts || {}),
  });
  app.locals.pacts = pacts;
  /* the prices of a few tokens */ const pricesOf = async (id, l) => {
    const m = await spot.prices(id, l);
    const o = Coin.live();
    const k = o && o.chainId === id ? o.address.toLowerCase() : null;
    if (k && l.some((x) => String(x).toLowerCase() === k) && !(m.get(k) > 0)) {
      const f = await fortNow().catch(() => null);
      if (f && f.usd > 0) m.set(k, f.usd);
    }
    /* our own token, that the public lists do not know yet */ return m;
  };
  // agents: programs that pay in somebody's name, each one from a pocket of its own (lib/agents). For everyone, as a test version. Off until AGENTS is in .env
  const agents = require('./lib/agents').mountAgents(app, {
    houseKey: xpay.keyFor('house agent v1'),
    counter: () => counter,
    used: doors.used,
    moneyOn: pockets.fares.moneyOn,
    prices: pricesOf,
    payee: gasless.payee,
    names: pockets.base.names,
    ours: () => Coin.live(),
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chain: xpay.chain,
    chainById: (id) => chainById.get(Number(id)),
    coinUsd: dollarsOf,
    tell: (...a) => alerts.tell(...a),
    log,
    isAdmin: (u) => admin.isAdmin(u),
    noTimers: opts.noTimers,
    ...(opts.agents || {}),
  });
  app.locals.agents = agents;
  // token locker: tokens that a contract keeps until a date, with a public page that proves it (lib/locks.js). Off until LOCKS is in .env
  locks = require('./lib/locks').mountLocks(app, {
    used: doors.used,
    counter: () => counter,
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chainById: (id) => chainById.get(Number(id)),
    coinUsd: dollarsOf,
    holder: () => holdNow(),
    facts,
    prices: pricesOf,
    look: (a) => tokens.check(a),
    holdings: (c, a, u) => holdingsRow(c, a, u, false),
    ours: () => Coin.live(),
    tell: (...a) => alerts.tell(...a),
    isAdmin: (u) => admin.isAdmin(u),
    place,
    noTimers: opts.noTimers,
    ...(opts.locks || {}),
  });
  app.locals.locks = locks;
  // our swap fees, shared with those who bring people (lib/rewards.js). Off until REWARDS is in .env
  const rewards = Rewards.mountRewards(app, {
    db,
    needAccount,
    RPC,
    env: rewardsEnv,
    chainById: (id) => chainById.get(Number(id)),
    dollarOf: (id) =>
      id === 31337 && xt.GASLESS_TEST_TOKENS
        ? JSON.parse(xt.GASLESS_TEST_TOKENS)[id]
        : (CORE_TOKENS[id] || []).find((t) => t.symbol === 'USDG') || null,
    referrals,
    confirmed: swapConfirmed,
    tell: (...a) => alerts.tell(...a),
    admins: adminIds,
    noTimers: opts.noTimers,
    holderRule: () => (Coin.live() ? { chainId: Coin.live().chainId, address: Coin.live().address, name: `$${Coin.live().symbol}` } : null),
    makeLevel: (rule) => holderOf(rule, chainById.get(rule.chainId) || nets.catalog.get(rule.chainId)),
    ...(opts.rewards || {}),
  });
  app.locals.rewards = rewards;
  // the operator's own page is not published (lib/operator.js): here, nobody is the operator
  const needAdmin = (req, res, next) => {
    if (!admin.isAdmin(req.account)) return fail(res, 404, 'Not found.');
    req.user = req.account;
    return next();
  };
  // people who follow each other (lib/people.js), and the performance of the wallets they share (lib/perf.js). It reads the networks as the wallet page does; prices come from where the rest of the site takes them
  const Perf = require('./lib/perf');
  const CORE4 = require('./lib/moves').CORE;
  const units = (a) => Number(a.balance) / 10 ** a.decimals;
  const keyOf = (c, a) => (a.token ? (c.id === 501 ? a.token : a.token.toLowerCase()) : 'native');
  const held4 = (c, r, only) => {
    if (!r || r.error || r.partial || r.stale) throw new Error('not read');
    return Object.fromEntries(
      r.assets
        .filter((a) => a.balance !== null && (!a.token || (a.balance !== '0' && (only ? only.has(keyOf(c, a)) : a.known || a.price))))
        .slice(0, 200)
        .map((a) => [keyOf(c, a), [units(a), a.decimals]])
    );
  };
  const pricesFor = async (c, tokens) => {
    const out = new Map();
    const ask = [];
    const core = new Map((CORE4[c.id] || []).map((t) => [t.address.toLowerCase(), t]));
    const own = new Set(
      (c.tokens || []).filter((t) => /^(USDC|USDT|USDG)$/.test(t.symbol)).map((t) => String(t.address || t.mint).toLowerCase())
    );
    const coin = (s) => (s === 'BTC' ? bitcoin : chainById.get({ ETH: 1, BNB: 56, POL: 137 }[s])) || null;
    for (const t of tokens) {
      const k = core.get(t.toLowerCase());
      if (t === 'native') {
        const v = (await spot.prices(c.id, ['native'])).get('native') || (await coinUsd(c));
        if (!(v > 0)) throw new Error('no price for the coin');
        out.set(t, { usd: v, sure: true });
      } else if ((k && k.usd) || own.has(t.toLowerCase())) out.set(t, { usd: 1, sure: true });
      else if (k && k.like && coin(k.like)) {
        const v = await coinUsd(coin(k.like));
        if (!(v > 0)) throw new Error('no price for the coin');
        out.set(t, { usd: v, sure: true });
      } else ask.push(t);
    }
    if (!ask.length) return out;
    if (stocks.enabled && c.id === stockChain) {
      await stocks.registry();
      const px = (await stocks.prices()).byAddr;
      for (const t of [...ask])
        if (stocks.find(c.id, t)) {
          const v = px.get(t);
          if (!v) throw new Error('no price for the stock');
          out.set(t, { usd: v.usd, sure: true });
          ask.splice(ask.indexOf(t), 1);
        }
    }
    if (!ask.length) return out;
    const list = new Map((await tokenList(c.id)).map((t) => [c.id === 501 ? t.address : t.address.toLowerCase(), t]));
    const pools = await spot.pools(c.id, ask);
    for (const t of ask) {
      const l = list.get(t);
      const p = pools.get(t);
      if (l && l.verificationStatus === 'verified' && !l.ours) {
        const v = (p && p.liq >= Perf.DEEP ? p.usd : l.priceUSD) || (p && p.usd);
        if (v > 0) out.set(t, { usd: v, sure: true });
      } else if (p) out.set(t, p);
    }
    return out; // our own token gets no favour: the depth of its pool speaks, as for any other
  };
  // what any wallet gained on the tokens it bought, and its best buys (lib/track.js): off without ALCHEMY_KEY. It only reads
  const track = require('./lib/track').mountTrack(app, {
    fetchImpl: Alchemy.door,
    doors: () => doors,
    db,
    needAccount,
    fail,
    limiter: S.limiter,
    place,
    chainById: (id) => chainById.get(Number(id)) || null,
    solana,
    core: CORE4,
    prices: xt.TRACK_TEST_API
      ? async (c, l) => new Map(Object.entries(await (await fetch(`${xt.TRACK_TEST_API}/prices`)).json()).filter(([k]) => l.includes(k)))
      : pricesFor,
    coinUsd,
    facts,
    isSol: (a) => SOL.isAddress(a),
    ...(xt.TRACK_TEST_API ? { base: xt.TRACK_TEST_API, rpc: (n) => `${xt.TRACK_TEST_API}/rpc/${n}`, hoursBase: xt.TRACK_TEST_API } : {}),
    solCall: (key) => (m, p) =>
      RPC.call({ rpc: xt.TRACK_TEST_API ? `${xt.TRACK_TEST_API}/solana` : `https://solana-mainnet.g.alchemy.com/v2/${key}` }, m, p, 20_000),
    ...(opts.track || {}),
  });
  app.locals.track = track;
  // crypto news, live: the public pages of official Telegram channels, crypto only, 72 hours (lib/news.js). NEWS=0 switches it off
  const news = require('./lib/news').mountNews(app, {
    db,
    fail,
    limiter: S.limiter,
    place,
    noTimers: opts.noTimers,
    prices: async () => {
      await getPrices();
      return [
        ['BTC', bitcoin && bitcoin.priceId],
        ['ETH', 'ethereum'],
        ['SOL', solana && solana.priceId],
        ['BNB', 'binancecoin'],
      ]
        .filter(([, id]) => id && prices.data[id] > 0 && Number.isFinite(prices.change[id]))
        .map(([symbol, id]) => ({ symbol, usd: prices.data[id], change: Math.round(prices.change[id] * 10) / 10 }));
    },
    ...(xt.NEWS_TEST_BASE ? { base: xt.NEWS_TEST_BASE, every: 400 } : {}),
    ...(opts.news || {}),
  });
  app.locals.news = news;
  // the assistant of the public pages (lib/assist.js): it knows what these pages say, and nothing else. Without ANTHROPIC_API_KEY, the FAQ answers. ASSIST=0 switches it off
  const assist =
    process.env.ASSIST === '0'
      ? null
      : require('./lib/assist').mountAssist(app, {
          db,
          fail,
          limiter: S.limiter,
          place,
          langOf: (req) => I18N.langOf(req),
          render: (name, lang) => I18N.page(V.render(name, { lang }), lang),
          facts: V.facts,
          places: V.where,
          ...(xt.ASSIST_TEST_BASE ? { base: xt.ASSIST_TEST_BASE } : {}),
          ...(opts.assist || {}),
        });
  app.locals.assist = assist;
  // open questions to our account on X: Claude sorts them, our program answers (lib/xpay/talk.js)
  talk =
    opts.talk !== undefined
      ? opts.talk
      : process.env.X_TALK === '0'
        ? null
        : require('./lib/xpay/talk').makeTalk({
            key: String(process.env.ANTHROPIC_API_KEY || '').trim(),
            ai: process.env.X_AI_WRITES === '1',
            dayUsd: Number(process.env.X_TALK_DAY_USD) >= 0 && process.env.X_TALK_DAY_USD ? Number(process.env.X_TALK_DAY_USD) : 0.5,
            analysis,
            faq: () => (assist ? assist.faq('en') : []),
            news: () => (news && news.on ? news : null),
            ...(xt.ASSIST_TEST_BASE ? { base: xt.ASSIST_TEST_BASE } : {}),
          });
  app.locals.talk = talk;
  const perf = Perf.makePerf({
    db,
    nets: (u) => [
      ...(u.address ? [...chains.filter((c) => !c.testnet), ...nets.added(u).filter((c) => !c.custom)] : []),
      ...(solana && u.sol_address ? [solana] : []),
      ...(bitcoin && u.btc_address ? [bitcoin] : []),
    ],
    prices: pricesFor,
    full: async (c, u) =>
      held4(
        c,
        c.id === 501
          ? await holdingsRow(c, u.sol_address, u.id, true, true)
          : bitcoin && c.id === bitcoin.id
            ? await btcRow(u.btc_address, true)
            : await holdingsRow(c, u.address, u.id, false, true)
      ),
    light: async (c, u, l) =>
      held4(
        c,
        c.id === 501
          ? await Holdings.sol(c, u.sol_address, { call: RPC.call })
          : bitcoin && c.id === bitcoin.id
            ? await btcRow(u.btc_address, true)
            : await Holdings.evm(c, u.address, { call: RPC.call, extra: l.map((t) => ({ ...t, symbol: '?' })) }),
        new Set(l.map((t) => t.address))
      ),
    ...(opts.perf || {}),
  });
  app.locals.perf = perf;
  const people = require('./lib/people').mountPeople(app, {
    badgeOf: (id) => season.level(id),
    db,
    needUser: needAccount,
    isAdmin: (a) => admin.isAdmin(a),
    fail,
    limiter: S.limiter,
    perf,
    log,
    tell: (...a) => alerts.tell(...a),
    admins: adminIds,
    trade: () => tradeOn,
    noTimers: opts.noTimers,
    chainName: (id) => (anyNet(id) || {}).name || 'its network',
    quality: async (id, t) => {
      const c = [solana, bitcoin].find((x) => x && x.id === id) || anyNet(id);
      return c ? (await (opts.perf && opts.perf.prices ? opts.perf.prices : pricesFor)(c, [t])).get(t) || null : null;
    },
    ...(opts.people || {}),
  });
  app.locals.people = people;
  // the trading pages: charts, lists, the exchanges of the people who show theirs (lib/market)
  let hunt = null;
  let thanks = null; // the chests, and the community sale (below)
  const market =
    process.env.MARKET === '0'
      ? null
      : require('./lib/market').mountMarket(app, {
          fetchImpl: Alchemy.door,
          db,
          needAccount,
          fail,
          limiter: S.limiter,
          place,
          chainById: (id) =>
            Number(id) === 501
              ? solana
              : chainById.get(Number(id)) && !chainById.get(Number(id)).testnet
                ? chainById.get(Number(id))
                : null,
          call: RPC.call,
          perf,
          people,
          stable: (id, a) =>
            !!(require('./lib/moves').CORE[id] || []).find((t) => t.usd && String(t.address).toLowerCase() === String(a).toLowerCase()),
          ours: () => Coin.live(),
          launch: () => launch,
          hint: logos.hint,
          key: String(process.env.GMGN_API_KEY || '').trim(),
          tradeOn: () => tradeOn,
          position: async (user, id, token) => {
            const r = await pnl.report(user);
            return r.rows.find((x) => x.chainId === id && (id === 501 ? x.token === token : x.token.toLowerCase() === token)) || null;
          },
          owners: async (id, a, pairs) => {
            const A = require('./lib/analysis');
            const g = (await trap.goplus(id, [a]))[a];
            const o = { pairs, lockers: locks && locks.at && locks.at(id) ? [locks.at(id)] : [], solana: id === 501 };
            const x = A.holders(g, o);
            return x ? { ...A.people(g, o), list: x.list } : null;
          },
          story: ((k) => ({
            goplus: (id, l) => trap.goplus(id, l),
            lockers: (id) => [locks && locks.at && locks.at(id)].filter(Boolean),
            places: (id) => [hunt, thanks].filter((x) => x && x.chainId === id).flatMap((x) => x.places()),
            coinUsd,
            key: k,
            rpc: (id) => require('./lib/track').nodeOf(id, k),
            solana,
            solTx: RPC.solTx,
            log: (...a) => {
              if (process.env.MARKET_LOG === '1') console.log('story', ...a);
            },
          }))(String(process.env.ALCHEMY_KEY || '').trim()),
          noTimers: opts.noTimers,
          ...(opts.market || {}),
        });
  app.locals.market = market;
  // the token bots: they read the market of Fort Trade, and play with pretend money (lib/tradebots). TOKEN_BOTS=0 switches them off
  // with real money (lib/tradebots/real.js): TOKEN_BOTS_REAL={"8453":"0x...","501":"<program>"} names the contract of each network, and the secret of the small wallets of the bots is in a file beside the database. TOKEN_BOTS_PRICE_USD: the price of one bot
  const botUsd =
    process.env.TOKEN_BOTS_PRICE_USD !== undefined &&
    process.env.TOKEN_BOTS_PRICE_USD !== '' &&
    Number(process.env.TOKEN_BOTS_PRICE_USD) >= 0
      ? Number(process.env.TOKEN_BOTS_PRICE_USD)
      : 4;
  const makeBotsReal = () =>
    require('./lib/tradebots/real').makeReal({
      db,
      call: RPC.call,
      send: RPC.send,
      chainById: (id) => (Number(id) === 501 ? solana : chainById.get(Number(id))) || null,
      coinUsd: dollarsOf,
      feeds: market.feeds,
      keyOf: market.keyOf,
      keyFile: dbPath === ':memory:' ? null : path.join(path.dirname(dbPath), 'bots-key'),
      log: (...a) => {
        if (process.env.MARKET_LOG === '1') console.log('bots', ...a);
      },
      ...(opts.botsReal || {}),
    });
  const tradebots = market
    ? require('./lib/tradebots').mountTradebots(app, {
        db,
        needUser,
        fail,
        limiter: S.limiter,
        place,
        feeds: market.feeds,
        analysis,
        keyOf: market.keyOf,
        pulse: require('./lib/tradebots/pulse').makePulse({
          call: RPC.call,
          chainById: (id) => chainById.get(Number(id)) || null,
          coinUsd: dollarsOf,
          stable: (id, a) => !!(require('./lib/moves').CORE[id] || []).find((t) => t.usd && String(t.address).toLowerCase() === a),
        }),
        log: (...a) => {
          if (process.env.MARKET_LOG === '1') console.log('bots', ...a);
        },
        netUsd: async (id) => {
          if (Number(id) === 501) return 0.02;
          const c = chainById.get(Number(id));
          if (!c) return null;
          const [g, usd] = await Promise.all([RPC.call(c, 'eth_gasPrice', []), dollarsOf(c)]);
          return usd > 0 ? (Number(BigInt(g)) / 1e18) * 190_000 * usd : null;
        },
        noTimers: opts.noTimers,
        past: require('./lib/tradebots/past').makePast(),
        counter: () => counter,
        usdOf: botUsd,
        isAdmin: (u) => admin.isAdmin(u),
        needAdmin,
        note: log,
        real: makeBotsReal,
        tell: (user, code, data, link) => alerts.tell(user, code, data, link),
        ...(opts.tradebots || {}),
      })
    : null;
  app.locals.tradebots = tradebots;
  if (tradebots) {
    V.bots(() => tradebots.about);
    V.botsReal(() => {
      const l = tradebots.realNets();
      return l.length ? l : null;
    });
    V.botsSeen(() => tradebots.sight());
  }
  // the launchpad: a token in one transaction, whose liquidity nobody can take out (lib/launch.js). Off until LAUNCH is in .env
  launch = require('./lib/launch').mountLaunch(app, {
    used: doors.used,
    counter: () => counter,
    db,
    needUser,
    needAdmin,
    fail,
    limiter: S.limiter,
    RPC,
    chainById: (id) => chainById.get(Number(id)),
    coinUsd: dollarsOf,
    holder: () => holdNow(),
    locks,
    market: () => market,
    photoOf: (id) => people.photoOf(id),
    nameOf: (id) => (people.isOpen(id) ? people.nameOf(id) : null),
    ours: () => Coin.live(),
    isAdmin: (u) => admin.isAdmin(u),
    place,
    tell: (...a) => alerts.tell(...a),
    log,
    site: () => opts.site || (canonical ? `https://${canonical}` : process.env.SITE_URL || 'https://www.fortwallet.app'),
    noTimers: opts.noTimers,
    ...(opts.launch || {}),
  });
  app.locals.launch = launch;
  // Fort Sale: an address that gives tokens to whoever sends it coins (lib/sales.js). Off until SALES is in .env
  const sales = require('./lib/sales').mountSales(app, {
    used: doors.used,
    counter: () => counter,
    db,
    needUser,
    needAdmin,
    fail,
    limiter: S.limiter,
    RPC,
    chainById: (id) => chainById.get(Number(id)),
    coinUsd: dollarsOf,
    holder: () => holdNow(),
    locks,
    photoOf: (id) => people.photoOf(id),
    nameOf: (id) => (people.isOpen(id) ? people.nameOf(id) : null),
    isAdmin: (u) => admin.isAdmin(u),
    place,
    tell: (...a) => alerts.tell(...a),
    log,
    noTimers: opts.noTimers,
    ...(opts.sales || {}),
  });
  app.locals.sales = sales;
  // Fort Perps: perpetual contracts on Hyperliquid, by hand (signed in the browser, sent straight to Hyperliquid) or with an automatic bot (lib/perps). PERPS=0 switches it off
  const perps = require('./lib/perps').mountPerps(app, {
    db,
    keyFile: dbPath === ':memory:' ? null : path.join(path.dirname(dbPath), 'perps-key'),
    needUser,
    needAdmin,
    fail,
    limiter: S.limiter,
    place,
    isAdmin: (u) => admin.isAdmin(u),
    admins: adminIds,
    tell: (...a) => alerts.tell(...a),
    log,
    doors: () => doors,
    chainById: (id) => (Number(id) === 501 ? solana : chainById.get(Number(id)) || null),
    coinUsd: dollarsOf,
    payTo: locks.cost().to,
    lifi:
      tradeOn || opts.lifiGet
        ? {
            get: xt.PERPS_TEST_LIFI
              ? async (p, q2) => {
                  const r = await fetch(
                    `${xt.PERPS_TEST_LIFI}${p}?${new URLSearchParams(Object.entries(q2).filter(([, v]) => v !== undefined))}`
                  );
                  const j = await r.json();
                  if (!r.ok) throw Object.assign(new Error(j.message), { status: r.status });
                  return j;
                }
              : lifiGet,
            settings: lifiCfg,
            feeOf: async (u) => (await feeOf(u)).fee,
          }
        : null,
    noTimers: opts.noTimers,
    ...(opts.perps || {}),
  });
  app.locals.perps = perps;
  const claims = require('./lib/claims').mountClaims(app, {
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chainById: (id) => chainById.get(Number(id)),
    pockets,
    solana: pocketsSol,
    anycoin,
    risks: (a) => locks.risks(a),
    tell: (...a) => alerts.tell(...a),
    log,
    place,
    used: doors.used,
    counter: () => counter,
    factories: require('./lib/pockets').factories,
    isAdmin: (u) => admin.isAdmin(u),
    admins: adminIds,
    noTimers: opts.noTimers,
    ...(opts.claims || {}),
  });
  app.locals.claims = claims;
  // Fort Bet: free points on what a blockchain will say, read there (lib/bets.js). Off until BETS=1 is in .env
  counter = require('./lib/counter').mountCounter(app, {
    db,
    needUser,
    fail,
    limiter: S.limiter,
    RPC,
    chainById: (id) => chainById.get(Number(id)) || null,
    coinUsd: dollarsOf,
    fortPrice: () => fortNow(),
    ours: () => Coin.live(),
    payTo: locks.cost().to,
    canBuy: () => tradeOn,
    elsewhere: (root, id, hash) => id === BNET && !!bets.paidBy && bets.paidBy(root, hash) /* not there when Fort Bet is closed */,
    tries: doors.tickets,
    ...(xt.COUNTER_TEST_NET ? { order: [Number(xt.COUNTER_TEST_NET)] } : {}),
    noTimers: opts.noTimers,
    things: async (what, root) => {
      if (what === 'pass')
        return doors.on()
          ? {
              usd: await doors.passUsd(),
              name: `${doors.days} days of open doors`,
              dollars: true /* in our token, one simply holds it */,
              done: (t, consume) => {
                if (consume()) doors.extend(t.user_id);
              },
            }
          : null;
      if (what === 'lock') return locks.on().length ? { usd: locks.cost().usd, name: 'One lock' } : null;
      if (what === 'launch') return launch.on().length ? { usd: locks.cost().usd, name: 'One launch' } : null;
      if (what === 'sale') return sales.on().length ? { usd: locks.cost().usd, name: 'One sale' } : null;
      if (what === 'pocket') return pockets.on().length ? { usd: pockets.fares.usd, name: 'One pocket' } : null;
      if (what === 'bot') return tradebots && tradebots.realOn() ? { usd: botUsd, name: 'One token bot' } : null;
      if (what === 'pact') return pacts.on().length ? { usd: pockets.fares.usd, name: 'One pact' } : null;
      if (what === 'agent') return agents.on().length ? { usd: agents.usd, name: 'One agent' } : null;
      if (what === 'perpkey') return perps.thing(what, root);
      if (what === 'question') return process.env.BETS === '1' ? { usd: bets.price, name: 'One question', burn: true } : null;
      if (city && what.startsWith('city-')) return city.thing(what, root);
      return null;
    },
    ...(opts.counter || {}),
  });
  app.locals.counter = counter;
  // what people do with their wallet, counted once (lib/season.js): the badges, and what opens the reward of the day. The chests of Fort City and that reward are parcels of a contract (lib/hunt.js). Off until HUNT is in .env
  const season = require('./lib/season').makeSeason({
    db,
    skip: () => [...(hunt ? hunt.places() : []), ...(thanks ? thanks.places() : [])],
    onOp: (...a) => (hunt ? hunt.onOp(...a) : undefined),
    onLevel: (root, level) => alerts.tell(root, 'badge_up', { level }, '/app/claim'),
    ...(opts.season || {}),
  });
  app.locals.season = season;
  hunt = require('./lib/hunt').mountHunt(app, {
    db,
    keyFile: dbPath === ':memory:' ? null : path.join(path.dirname(dbPath), 'hunt-key'),
    needUser,
    needAccount,
    needAdmin,
    fail,
    limiter: S.limiter,
    place,
    RPC,
    chainById: (id) => chainById.get(Number(id)) || null,
    ours: () => Coin.live(),
    season,
    price: async () => {
      const p = await fortNow();
      return p && p.usd > 0 ? p.usd : null;
    },
    nameOf: (id) => (people.isOpen(id) ? people.nameOf(id) : null),
    tell: (...a) => alerts.tell(...a),
    log,
    noTimers: opts.noTimers,
    ...(opts.hunt || {}),
  });
  app.locals.hunt = hunt;
  V.chests(() => (hunt.running() ? hunt.tally() : null));
  if (!opts.noTimers)
    setInterval(() => {
      season.look().catch(() => {});
    }, 30_000).unref();
  // the public group on Telegram (lib/herald.js), and the three quests (lib/quests.js)
  const herald = require('./lib/herald').makeHerald({
    db,
    tg: alerts.tg,
    call: (m, p) => {
      const t = Coin.live();
      return RPC.call(chainById.get(t.chainId), m, p, 9000);
    },
    ours: () => Coin.live(),
    explorer: (id) => (chainById.get(id) || {}).explorer || '',
    coinUsd: (id) => coinUsd(chainById.get(id)),
    posts: (since) => (xpay.ownPosts ? xpay.ownPosts(since) : null),
    bots: () => (tradebots && tradebots.on ? tradebots.brief() : null),
    log: (...x) => console.log(...x),
    noTimers: opts.noTimers,
    ...(opts.herald || {}),
  });
  alerts.onGroup(herald.heard);
  const quests = require('./lib/quests').mountQuests(app, {
    db,
    hunt,
    needUser,
    needAccount,
    needAdmin,
    fail,
    limiter: S.limiter,
    place,
    season,
    xOf: (id) => (xpay.linkOf ? xpay.linkOf(id) : null),
    herald,
    tgOf: alerts.telegramOf,
    log,
  });
  app.locals.quests = quests;
  if (!opts.noTimers) setInterval(quests.tidy, 3600_000).unref();
  // the community sale: our token at one fixed price for the people who have an account here (lib/thanks.js, evm/src/FortThanks.sol). Off until THANKS is in .env
  thanks = require('./lib/thanks').mountThanks(app, {
    db,
    keyFile: dbPath === ':memory:' ? null : path.join(path.dirname(dbPath), 'hunt-key'),
    needUser,
    needAccount,
    needAdmin,
    fail,
    limiter: S.limiter,
    place,
    RPC,
    chainById: (id) => chainById.get(Number(id)) || null,
    ours: () => Coin.live(),
    season,
    price: async () => {
      const p = await fortNow();
      return p && p.usd > 0 ? p.usd : null;
    },
    coinUsd: dollarsOf,
    log,
    noTimers: opts.noTimers,
    ...(opts.thanks || {}),
  });
  app.locals.thanks = thanks;
  V.sale(() => thanks.current());
  // the chat of the town, the same room as the page /app/chat (lib/chat.js), the prices of the tokens that people name (lib/mentions.js) and the private messages of those who meet (lib/whispers.js)
  let room = null;
  let whispers = null;
  let city = null;
  const mentions =
    opts.mentions ||
    require('./lib/mentions').makeMentions({
      feeds: () => (market ? market.feeds : null),
      tape: async () => {
        const m = perps && perps.hl ? await perps.hl.markets() : { list: [] };
        return new Map(m.list.map((x) => [x.coin, { usd: x.mid, ch: x.prev > 0 ? Math.round((x.mid / x.prev - 1) * 1000) / 10 : null }]));
      },
      ours: () => Coin.live(),
      keyOf: (id) => (market ? market.keyOf(id) : String(id)),
      nameOf: (id) => (chainById.get(Number(id)) || (Number(id) === 501 ? { name: 'Solana' } : {})).name || '',
    });
  room = require('./lib/chat').mountChat(app, {
    db,
    needUser: needAccount,
    fail,
    limiter: S.limiter,
    place,
    mentions,
    town: () => city,
    badgeOf: (id) => season.level(id),
  });
  app.locals.room = room;
  whispers = require('./lib/whispers').mountWhispers(app, {
    db,
    needUser: needAccount,
    fail,
    limiter: S.limiter,
    chat: () => room,
    town: () => city,
    badgeOf: (id) => season.level(id),
    tell: (...a) => alerts.tell(...a),
  });
  city =
    process.env.WORLD === '0'
      ? null
      : require('./lib/city').mountCity(app, {
          db,
          needAccount,
          fail,
          limiter: S.limiter,
          place,
          counter: () => counter,
          nameOf: (id) => room.nick(id) || (people.isOpen(id) ? people.nameOf(id) : null),
          badgeOf: (id) => season.level(id),
          hunt: () => hunt.said(),
          talk: () => room.at(),
          mail: (id) => whispers.waiting(id),
        });
  app.locals.city = city;
  const world =
    process.env.WORLD === '0'
      ? null
      : require('./lib/world').mountWorld(app, {
          db,
          fail,
          limiter: S.limiter,
          place,
          market,
          costs: () => ({
            hold: doors.on() ? doors.hold : 0,
            doors: doors.list(),
            tries: doors.on() ? doors.free : 0,
            usd: {
              ...(locks.on().length ? { lock: locks.cost().usd } : {}),
              ...(launch.on().length ? { launch: locks.cost().usd } : {}),
              ...(sales.on().length ? { sale: locks.cost().usd } : {}),
              ...(pockets.on().length ? { pocket: pockets.fares.usd } : {}),
              ...(pacts.on().length ? { pact: pockets.fares.usd } : {}),
              ...(process.env.BETS === '1' ? { bet: bets.price } : {}),
            },
          }),
          chainById: (id) => (Number(id) === 501 ? solana : chainById.get(Number(id)) || null),
          ours: () => Coin.live(),
          prices: async () => {
            const px = await getPrices();
            return px && px.ethereum ? { s: 'ETH', usd: px.ethereum, ch: (prices.change || {}).ethereum ?? null } : null;
          },
        });
  void world;
  if (process.env.WORLD !== '0')
    require('./lib/live').mountLive(app, {
      db,
      fail,
      limiter: S.limiter,
      place,
      crowd: () => (market ? market.crowd : null),
      keyOf: (id) => (market ? market.keyOf(id) : String(id)),
      launch: () => (launch.on().length ? launch : null),
      sales: () => (sales.on().length ? sales : null),
      facts,
      riders: () => (city ? city.riders() : 0),
    }); // the map of the town: what happens there now
  const BNET = Number(xt.BETS_TEST_NET) || 4663;
  const bets = require('./lib/bets').mountBets(app, {
    used: doors.used,
    counter: () => counter,
    db,
    needUser,
    needAdmin,
    fail,
    limiter: S.limiter,
    log,
    call: (id, m, p) => RPC.call(chainById.get(id), m, p, 12_000),
    ask: (id, l) => locks.ask(id, l),
    btc: btcApi,
    ours: () => Coin.live(),
    places: () => ({
      ...(launch.on().includes(BNET) ? { launches: { id: BNET, at: launch.at(BNET) } } : {}),
      ...(locks.at(BNET) ? { locks: { id: BNET, at: locks.at(BNET) } } : {}),
    }),
    fortPrice: () => fortNow(BNET),
    coinUsd: () => dollarsOf(chainById.get(BNET)),
    payTo: locks.cost().to,
    usd: 4,
    net: BNET,
    nameOf: people.nameOf,
    photoOf: people.photoOf,
    idOf: people.idOf,
    tell: (...a) => alerts.tell(...a),
    tokenInfo:
      market && chainById.get(BNET)
        ? async (id, a) => {
            const h = await market.feeds.head(id, a);
            return h && h.usd > 0 && market.chain.covers(id) ? { symbol: h.symbol, usd: h.usd, liq: h.liq } : null;
          }
        : async () => null,
    token:
      market && chainById.get(BNET)
        ? async (id, a, t) => {
            const h = await market.feeds.head(id, a);
            if (!h) return null;
            const p = await market.chain.feed(id, a, h, t - 3_600_000, 40);
            return { list: p.list, coin: p.money === 'coin' };
          }
        : null,
    noTimers: opts.noTimers,
    ...(opts.bets || {}),
  });
  app.locals.bets = bets;
  const opps = require('./lib/opps').mountOpps(app, {
    doors: () => doors,
    fail,
    limiter: S.limiter,
    place,
    ...(xt.OPPS_TEST_FILE
      ? (() => {
          const j = () => JSON.parse(require('node:fs').readFileSync(xt.OPPS_TEST_FILE, 'utf8'));
          return {
            spreads: { view: async () => ({ ...j().gaps, at: Date.now() }), state: () => [{ venue: 'HTX', ok: false }] },
            lends: { view: async () => ({ ...j().dollars, at: Date.now() }) },
          };
        })()
      : {}),
    ...(opts.opps || {}),
  });
  app.locals.opps = opps;
  app.get('/api/history/tell', needAccount, (req, res) => res.json({ on: !quietOnes.is.get(req.user.id) }));
  app.post('/api/history/tell', needAccount, (req, res) => {
    quietOnes[(req.body || {}).on === true ? 'off' : 'on'].run(req.user.id);
    res.json({ ok: true });
  });
  // WalletConnect: off until the owner puts his own project id (public, free at https://dashboard.walletconnect.com) in .env. Only this page may
  // speak to WalletConnect's servers and use the camera.
  const wcId = /^[0-9a-f]{32}$/i.test(String(opts.walletConnectId ?? process.env.WALLETCONNECT_PROJECT_ID ?? '').trim())
    ? String(opts.walletConnectId ?? process.env.WALLETCONNECT_PROJECT_ID).trim()
    : null;
  app.get('/api/walletconnect', needUser, (req, res) => res.json({ projectId: wcId }));
  app.use('/api', (req, res) => fail(res, 404, 'Not found.'));

  // ---- pages ----
  /** what a page needs from the wallet in use (views/pages.js): null, or the reason why it cannot work with this one */
  const unfit = (name, w) => {
    const n = V.NEEDS[name];
    return !w || !n
      ? null
      : n === 'main'
        ? w.parent_id
          ? 'main'
          : null
        : n === 'evm'
          ? w.address
            ? null
            : 'evm'
          : w.address || w.sol_address
            ? null
            : 'swap';
  };
  const page =
    (name, more = {}) =>
    (req, res) => {
      if (name !== 'admin' && name !== 'notfound') visits.see(req); // only a number, and nothing about who came (lib/visits.js)
      const lang = I18N.langOf(req);
      if (!res.get('Cache-Control')) res.set({ 'Cache-Control': 'no-cache', Vary: 'Cookie' });
      if (req.query.lang === lang && I18N.chosen(req) !== lang)
        res.append('Set-Cookie', `fw_lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax${dev ? '' : '; Secure'}`);
      // the page says which wallet it shows, and repeats it with each of its requests (public/js/common.js): it never mixes two of them. Only a reference: no name, no address
      const why = unfit(name, req.wallet);
      const html = I18N.page(V.render(name, { user: req.user, lang, why, path: req.path, ...more }), lang);
      const ref = V.ACCOUNT.has(name) ? 'main' : req.wallet && wallets.refOf(req.wallet);
      res
        .set('Content-Language', I18N.HTML_LANG[lang])
        .send(ref && res.get('Cache-Control') === 'no-store' ? html.replace('<html ', `<html data-wallet="${ref}" `) : html); // the pages of the account: the only ones that are never kept
    };
  const own = (name, more) => (req, res) => {
    if (req.user) res.set('Cache-Control', 'no-store');
    return page(name, more)(req, res);
  }; // a page that anyone can open, as its member sees it: with the wallet in use on top
  for (const [route, name] of [
    ['/', 'home'],
    ['/security', 'security'],
    ['/fees', 'fees'],
    ['/faq', 'faq'],
    ['/terms', 'terms'],
    ['/privacy', 'privacy'],
  ])
    app.get(route, page(name));
  app.get(['/demo', '/demo/'], (req, res) => res.redirect(process.env.WORLD !== '0' ? '/world' : '/')); // the first model of the site, older than the wallet itself: the town shows the real one, without an account
  // someone who opens a request and has to log in first comes back to it. Only the number of a request is accepted, never an address
  const askNext = (x) => {
    if (x === 'share' && thanks.running()) return '/app/claim#sale';
    if (x === 'locks' && locks.on().length) return '/app/locks';
    if (x === 'launch' && launch.on().length) return '/app/launch';
    if (x === 'bots' && tradebots && tradebots.on) return '/app/bots';
    if (agents.on().length) {
      if (x === 'agents') return '/app/agents';
      const g = /^agent-([2-9A-HJ-NP-Za-km-z]{16})$/.exec(String(x || ''));
      if (g) return `/app/agents/connect?r=${g[1]}`;
    }
    if (sales.on().length) {
      const s = /^sale(?:-(\d{1,12}))?$/.exec(String(x || ''));
      if (s) return `/app/sale${s[1] ? `?n=${s[1]}` : ''}`;
    }
    if (x === 'bet' && bets.on()) return '/app/bet';
    if (x === 'world' && process.env.WORLD !== '0') return '/app/world';
    if (x === 'perps' && perps.on) return '/app/perps';
    if (x === 'market' && market) return '/app/market';
    const mk = market && /^market-([a-z0-9]{2,20})-([0-9A-Za-z]{32,44})$/.exec(String(x || ''));
    const cl = claims.on().length && /^claim-([2-9A-HJ-NP-Za-km-z]{16})$/.exec(String(x || ''));
    if (cl) return `/claim/${cl[1]}`;
    if (mk) return market.which(mk[1], mk[2]) ? `/app/market/${mk[1]}/${mk[2]}` : null;
    const m = /^(pay|pocket|pact)-([2-9A-HJ-NP-Za-km-z]{16})$/.exec(String(x || ''));
    return m ? (m[1] === 'pay' ? `/app/send?ask=${m[2]}` : `/app/${m[1]}s?p=${m[2]}`) : null;
  };
  /** a link such as /app/send?lang=es, or /wc?lang=es, that leads somewhere else first (to log in, most often): the language goes on */
  app.use((req, res, next) => {
    const l = req.query.lang;
    if (req.method !== 'GET' || !/^(en|es|it|zh)$/.test(typeof l === 'string' ? l : '') || req.path.startsWith('/api/')) return next();
    const go = res.redirect.bind(res);
    res.redirect = (a, b) => {
      const [code, to] = b === undefined ? [302, a] : [a, b];
      if (!/^\/(?!\/)/.test(to) || /[?&]lang=/.test(to)) return go(code, to);
      const [path, hash] = to.split(/#(.*)/s);
      return go(code, `${path}${path.includes('?') ? '&' : '?'}lang=${l}${hash === undefined ? '' : `#${hash}`}`);
    };
    return next();
  });
  const guest = (name) => (req, res) =>
    req.user
      ? res.redirect(
          req.query.next === 'connect' ? '/app/connect' : req.query.next === 'token' ? '/app/token' : askNext(req.query.next) || '/app'
        )
      : page(name)(req, res);
  // the shared link of a mark carries the mark alone, never the address: its title and its picture say it (views/pages.js)
  app.get('/score', (req, res) =>
    page('score', { got: /^(100|[1-9]?\d)$/.test(String(req.query.got || '')) ? Number(req.query.got) : null })(req, res)
  );
  app.get('/check', page('check'));
  app.get('/quantum', page('quantum'));
  app.get('/news', (req, res, next) => (news.on ? page('newspage')(req, res) : next()));
  app.get('/cleanup', (req, res, next) =>
    solana
      ? page('cleanupcheck', {
          got: /^(?!0+(\.0+)?$)\d{1,6}(\.\d{1,4})?$/.test(String(req.query.got || '')) ? String(req.query.got) : null,
        })(req, res)
      : next()
  ); // how much SOL sleeps behind an address, for anyone
  // the token locker: its first page, the form for someone's usual wallet, the page of each lock and its picture, which the social networks ask for (lib/card.js)
  // price gaps and dollar rates (lib/opps.js)
  // Fort City, the wallet as a town in 3D: for anyone, and with one's own treasure for a member (views/world.js, lib/world.js)
  if (process.env.WORLD !== '0') {
    app.get('/world', (req, res) =>
      req.user
        ? res.redirect(`/app/world${/^[a-z]{2,8}$/.test(String(req.query.go || '')) ? `?go=${req.query.go}` : ''}`)
        : page('world')(req, res)
    );
    app.get('/app/world', (req, res) => (req.user ? own('world')(req, res) : res.redirect('/world')));
  }
  app.get('/opportunities', (req, res, next) =>
    opps.on ? (req.user ? res.redirect('/app/opportunities') : page('opps')(req, res)) : next()
  );
  app.get('/app/opportunities', (req, res, next) =>
    opps.on ? (req.user ? own('opps')(req, res) : res.redirect('/opportunities')) : next()
  );
  // Fort Perps: these pages alone speak to Hyperliquid themselves, prices and orders, and show its pictures of the coins
  const perpsPage = (req, res, next) => {
    if (!perps.on) return next('route');
    res.set(
      'Content-Security-Policy',
      CSP.replace("connect-src 'self'", `connect-src 'self' ${perps.url} ${perps.url.replace(/^http/, 'ws')}`).replace(
        "img-src 'self' data:",
        "img-src 'self' data: https://app.hyperliquid.xyz"
      )
    );
    return next();
  };
  app.get('/perps', perpsPage, (req, res) => (req.user ? res.redirect('/app/perps') : page('perps')(req, res)));
  app.get('/app/perps', perpsPage, (req, res) => (req.user ? member('perpsdesk')(req, res) : res.redirect('/perps')));
  app.get('/app/perps/bots', perpsPage, (req, res) => (req.user ? member('perpsbots')(req, res) : res.redirect('/perps')));
  // Fort Bet: for anyone, and with one's points for a member (lib/bets.js)
  app.get('/bet', (req, res, next) => (bets.on() ? (req.user ? res.redirect('/app/bet') : page('bets')(req, res)) : next()));
  app.get('/app/bet', (req, res, next) => (bets.on() ? (req.user ? own('bets')(req, res) : res.redirect('/bet')) : next()));
  app.get(['/bet/:id', '/app/bet/:id'], (req, res, next) => {
    const got = bets.on() && bets.find(req.params.id);
    if (!got) return next();
    const at = `${req.user ? '/app' : ''}/bet/${got.id}`;
    if (req.path !== at) return res.redirect(at);
    return own('bets', { got })(req, res);
  });
  app.get('/launch', (req, res, next) => (launch.on().length ? page('launches')(req, res) : next())); // the tokens launched here, for anyone
  // a token that opens at one price: the page where people put coins in, for anyone and for a member (views/fair.js, lib/fair.js)
  app.get(['/launch/:net/:token', '/app/launch/:net/:token'], (req, res, next) => {
    const got = launch.opening(req.params.net, req.params.token);
    if (!got) return next();
    const at = `${req.user ? '/app' : ''}/launch/${got.net}/${got.address}`;
    if (req.path !== at) return res.redirect(at + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''));
    if (!req.user) res.set('X-Robots-Tag', 'noindex');
    return own('fair', { got })(req, res);
  });
  // the agents (lib/agents): what they are, for anyone; one's own, for a member; and the page where one says yes or no to an agent that asks. Who is not logged in comes back to it afterwards
  const tbotsOn = (req, res, next) => (tradebots && tradebots.on ? next() : next('route'));
  app.get('/bots', tbotsOn, page('tbots'));
  app.get('/app/bots', tbotsOn, (req, res) => (req.user ? member('tbotsmine')(req, res) : res.redirect('/login?next=bots')));
  const agentsOn = (req, res, next) => (agents.on().length ? next() : next('route'));
  app.get('/agents', agentsOn, page('agents'));
  app.get('/agents/refused', agentsOn, (req, res) => {
    res.set('X-Robots-Tag', 'noindex');
    return page('agentsno', { got: { why: String(req.query.why || '') } })(req, res);
  });
  app.get('/app/agents', agentsOn, (req, res) => (req.user ? member('agentsmine')(req, res) : res.redirect('/login?next=agents')));
  app.get('/app/agents/connect', agentsOn, (req, res) => {
    if (req.user) return member('agentslink')(req, res);
    const n = `agent-${req.query.r}`;
    return res.redirect(askNext(n) ? `/login?next=${n}` : '/agents');
  });
  const lockerOn = (req, res, next) => (locks.on().length ? next() : next('route'));
  app.get('/lock', lockerOn, page('lockfind'));
  app.get('/lock/new', lockerOn, page('locknew'));
  app.get(/^\/lock\/(\d{1,12})$/, lockerOn, async (req, res) => {
    const seen = await locks.title(req.params[0]).catch(() => null);
    if (!seen) res.status(404);
    return page('lockpage', { got: seen })(req, res);
  });
  const Card = require('./lib/card');
  const cards = new Map();
  const cardLimit = S.limiter(60, 60_000);
  app.get(/^\/lock\/(\d{1,12})\/card\.png$/, lockerOn, async (req, res) => {
    const n = Number(req.params[0]);
    const h = cards.get(n);
    const send = (b) => res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=600' }).send(b);
    if (h && Date.now() - h.at < 600_000) return send(h.b);
    const who = place(req);
    if (!cardLimit.check(who)) return res.status(429).end();
    cardLimit.hit(who);
    const x = await locks.card(n).catch(() => null);
    if (!x) return res.redirect(302, '/img/lock.png');
    const b = Card.lock(x);
    if (cards.size > 200) cards.clear();
    cards.set(n, { at: Date.now(), b });
    return send(b);
  });
  // Fort Sale: the open sales, and the page of each one with its picture
  const saleOn = (req, res, next) => (sales.on().length ? next() : next('route'));
  app.get('/sale', saleOn, page('sales'));
  app.get(/^\/sale\/(\d{1,12})$/, saleOn, async (req, res) => {
    const seen = await sales.title(req.params[0]).catch(() => null);
    if (!seen) res.status(404);
    return page('sale', { got: seen })(req, res);
  });
  const flyers = new Map();
  app.get(/^\/sale\/(\d{1,12})\/card\.png$/, saleOn, async (req, res) => {
    const n = Number(req.params[0]);
    const h = flyers.get(n);
    const send = (b) => res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300' }).send(b);
    if (h && Date.now() - h.at < 300_000) return send(h.b);
    const who = place(req);
    if (!cardLimit.check(who)) return res.status(429).end();
    cardLimit.hit(who);
    const x = await sales.card(n).catch(() => null);
    if (!x) return res.redirect(302, '/img/sale.png');
    const b = Card.sale(x);
    if (flyers.size > 200) flyers.clear();
    flyers.set(n, { at: Date.now(), b });
    return send(b);
  });
  // the page of one token, whose picture says the whole analysis (lib/analysis.js): the link that people share
  const Words = require('./lib/tokenwords');
  const lookLimit = S.limiter(20, 10 * 60_000);
  const lookAt = async (req) => {
    const [a] = tokens.find(String(req.params.address || '').slice(0, 80));
    if (!a) return null;
    const who = place(req);
    if (!lookLimit.check(who)) return { a };
    lookLimit.hit(who);
    return {
      a,
      v: await Promise.race([
        analysis.analyse(a).catch(() => null),
        new Promise((ok) => {
          setTimeout(() => ok(null), 8000).unref();
        }),
      ]),
    };
  };
  app.get('/check/:address', async (req, res) => {
    const s = await lookAt(req);
    if (!s) {
      res.status(404);
      return page('check')(req, res);
    }
    res.set('X-Robots-Tag', 'noindex');
    const ok = s.v && s.v.found && s.v.level !== 'unknown';
    return page('check', { got: { address: s.a, ...(ok ? { title: Words.title(s.v) } : {}) } })(req, res);
  });
  const drawn = new Map();
  app.get('/check/:address/card.png', async (req, res) => {
    const png = (b) => res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300' }).send(b);
    const old = drawn.get(req.params.address);
    if (old && Date.now() - old.at < 300_000) return png(old.b);
    const s = await lookAt(req);
    if (!s || !s.v || !s.v.found || s.v.level === 'unknown') return res.redirect(302, '/img/check.png');
    const b = Card.token(Words.picture(s.v));
    if (drawn.size > 40) drawn.clear();
    drawn.set(req.params.address, { at: Date.now(), b });
    return png(b);
  });
  // the page of a wallet's gains, for anyone. The link of one wallet carries its address: its title and its picture say the result when it is known in time
  const trackerOn = (req, res, next) => (track.on() ? next() : next('route'));
  app.get('/pnl', trackerOn, page('trackpage'));
  const trackLook = S.limiter(20, 10 * 60_000);
  const spanOf = (req) => ([1, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7);
  const trackSeen = async (req) => {
    const address = track.vet(req.params.address);
    if (!address) return null;
    const days = spanOf(req);
    const who = place(req);
    if (!trackLook.check(who)) return { address, days };
    trackLook.hit(who);
    const r = await Promise.race([
      track.shared(address, days).catch(() => null),
      new Promise((ok) => {
        setTimeout(() => ok(null), 6000).unref();
      }),
    ]);
    return { address, days, r };
  };
  app.get('/pnl/:address', trackerOn, async (req, res) => {
    const s = await trackSeen(req);
    if (!s) {
      res.status(404);
      return page('trackpage')(req, res);
    }
    res.set('X-Robots-Tag', 'noindex');
    return page('trackpage', { got: { address: s.address, days: s.days, ...(s.r && s.r.count ? track.words(s.r) : {}) } })(req, res);
  });
  app.get('/pnl/:address/card.png', trackerOn, async (req, res) => {
    const s = await trackSeen(req);
    if (!s || !s.r || !s.r.count) return res.redirect(302, '/img/pnl.png');
    return res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300' }).send(Card.pnl(track.picture(s.r)));
  });
  app.get('/pact/:id', (req, res, next) => {
    if (!pacts.on().length) return next();
    res.set('X-Robots-Tag', 'noindex');
    return page('pact')(req, res);
  }); // the link of a pact
  app.get('/pocket/:id', (req, res, next) => {
    if (!pockets.on().length) return next();
    res.set('X-Robots-Tag', 'noindex');
    return page('pocket')(req, res);
  }); // the link of a shared pocket
  app.get('/claim/:id', (req, res, next) => {
    if (!claims.on().length) return next();
    res.set('X-Robots-Tag', 'noindex');
    return page('claim', { user: !!req.user })(req, res);
  }); // the page of a pocket to claim from
  app.get('/pay/:id', (req, res) => {
    res.set('X-Robots-Tag', 'noindex');
    return page('pay')(req, res);
  });
  app.get('/signup', guest('signup'));
  app.get('/login', guest('login'));
  app.get('/recover', guest('recover'));
  const member = (name) => (req, res) => {
    if (!req.user)
      return res.redirect(
        name === 'connect'
          ? '/login?next=connect'
          : name === 'gifts' && thanks.current()
            ? '/login?next=share'
            : name === 'send' && askNext(`pay-${req.query.ask}`)
              ? `/login?next=pay-${req.query.ask}`
              : name === 'pacts' && askNext(`pact-${req.query.p}`)
                ? `/login?next=pact-${req.query.p}`
                : name === 'pockets' && askNext(`pocket-${req.query.p}`)
                  ? `/login?next=pocket-${req.query.p}`
                  : '/login'
      );
    res.set('Cache-Control', 'no-store');
    page(name)(req, res);
  };
  app.get('/app', member('app'));
  // the trading pages (lib/market): the list, and one token by its network and its address. A member who opens a public link goes to the page where one can buy
  if (market) {
    const titles = new Map();
    const seenToken = async (req) => {
      const t = market.which(req.params.net, req.params.token);
      if (!t) return null;
      const k = `${t.id}|${t.a}`;
      const h = titles.get(k);
      const c = t.id === 501 ? solana : chainById.get(t.id);
      const got = {
        born: !!launch && launch.has(t.id, t.a),
        net: market.keyOf(t.id),
        chainId: t.id,
        address: t.id === 501 ? t.a : require('ethers').getAddress(t.a),
        netName: c.name,
        title: '',
      };
      if (h && Date.now() - h.at < 30_000) return { ...got, title: h.v };
      const x = await Promise.race([
        market.feeds.head(t.id, t.a).catch(() => null),
        new Promise((ok) => {
          setTimeout(() => ok(null), 1500).unref();
        }),
      ]);
      const v = x ? `${x.symbol} ${require('./lib/tokenwords').price(x.usd)}` : '';
      if (titles.size > 500) titles.clear();
      titles.set(k, { at: Date.now(), v });
      return { ...got, title: v };
    };
    app.get('/market', (req, res) => (req.user ? res.redirect('/app/market') : page('market')(req, res)));
    app.get('/app/market', member('market'));
    app.get(['/market/:net/:token', '/app/market/:net/:token'], (req, res, next) => {
      const got = launch.opening(req.params.net, req.params.token);
      return got && !got.on ? res.redirect(`${req.user ? '/app' : ''}/launch/${got.net}/${got.address}`) : next();
    }); // its market does not exist before it opens
    app.get('/market/:net/:token', async (req, res, next) => {
      const got = await seenToken(req);
      if (!got) return next();
      if (req.user)
        return res.redirect(`/app/market/${got.net}/${got.address}${Number(req.query.t) > 0 ? `?t=${Number(req.query.t)}` : ''}`);
      res.set('X-Robots-Tag', 'noindex');
      return page('markettoken', { got })(req, res);
    });
    app.get('/app/market/:net/:token', async (req, res, next) => {
      const got = await seenToken(req);
      if (!got) return next();
      if (!req.user) return res.redirect(`/market/${got.net}/${got.address}`);
      res.set('Cache-Control', 'no-store');
      return page('markettoken', { got })(req, res);
    });
  }
  app.get('/app/send', member('send'));
  app.get('/app/trade', (req, res, next) => (tradeOn ? member('trade')(req, res) : next()));
  app.get('/app/buy', (req, res, next) => (tradeOn ? member('buy')(req, res) : next()));
  // "Buy it in Fort Wallet" on the home page: our own token, whatever its address. Someone who is not logged in comes back here after
  app.get('/app/token', (req, res) => {
    const c = tradeOn && Coin.live();
    res.set('Cache-Control', 'no-store');
    return res.redirect(!c ? '/' : !req.user ? '/login?next=token' : `/app/buy?chain=${c.chainId}&ca=${encodeURIComponent(c.address)}`);
  });
  app.get('/app/receive', member('receive'));
  app.get('/app/menu', member('menu'));
  app.get('/app/history', member('history'));
  app.get('/app/cleanup', member('cleanup'));
  app.get('/app/locks', (req, res, next) => (locks.on().length ? member('locks')(req, res) : next()));
  app.get('/app/launch', (req, res, next) => (launch.on().length ? member('launch')(req, res) : next()));
  app.get('/app/sale', (req, res, next) => (sales.on().length ? member('sell')(req, res) : next()));
  app.get('/app/tracker', (req, res, next) => (track.on() ? member('tracker')(req, res) : next()));
  app.get('/app/find', member('find'));
  app.get('/app/request', member('request'));
  app.get('/app/pacts', (req, res, next) => (pacts.on().length ? member('pacts')(req, res) : next()));
  app.get('/app/pockets', (req, res, next) => (pockets.on().length || claims.on().length ? member('pockets')(req, res) : next()));
  app.get('/app/protect', member('protect'));
  app.get('/app/alerts', member('alerts'));
  app.get('/app/emergency', member('emergency'));
  app.get('/app/gas', (req, res, next) => (tradeOn ? member('gas')(req, res) : next()));
  // a site that has Fort Wallet in its list of wallets opens this address, as WalletConnect writes it. What is in it is a secret between the site and the wallet: it goes on after a # sign, where no
  // server reads it, through the login page if one is needed, and the page Connect asks before it accepts anything
  app.get('/wc', (req, res) => {
    const u = String(req.query.uri || '');
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    return res.redirect(
      303,
      /^wc:[0-9a-f]{64}@2\?[\w.~%=&+:/-]{1,600}$/i.test(u) ? `/app/connect#wc=${encodeURIComponent(u)}` : '/app/connect'
    );
  });
  app.get(
    '/app/connect',
    (req, res, next) => {
      res.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');
      res.set(
        'Content-Security-Policy',
        CSP.replace("connect-src 'self'", "connect-src 'self' wss://relay.walletconnect.org https://verify.walletconnect.org").replace(
          "img-src 'self' data:",
          "img-src 'self' data: blob:"
        )
      );
      next();
    },
    member('connect')
  );
  app.get('/app/discover', (req, res, next) => (tradeOn ? member('discover')(req, res) : next()));
  app.get('/app/pnl', (req, res, next) => (tradeOn ? member('pnl')(req, res) : next()));
  app.get('/app/networks', member('networks'));
  app.get('/app/news', (req, res, next) => (news.on ? member('news')(req, res) : next()));
  app.get('/app/wallets', member('wallets'));
  app.get('/app/permissions', member('permissions'));
  app.get('/app/quantum', member('quantumapp'));
  app.get('/app/anubis', (req, res, next) => (bridge6714.enabled() ? member('anubis')(req, res, next) : next()));
  app.get('/app/export', member('export'));
  app.get('/app/settings', member('settings'));
  app.get('/app/vault', member('vault'));
  app.get('/app/chat', member('chat'));
  app.get('/app/people', member('people'));
  app.get('/app/rewards', member('rewards'));
  app.get('/app/claim', member('gifts'));
  app.get('/app/x', (req, res, next) => (xpay.ready() ? member('post')(req, res) : next()));
  app.get('/robots.txt', (req, res) =>
    res.type('text/plain').send('User-agent: *\nDisallow: /app\nDisallow: /api/\nSitemap: https://www.fortwallet.app/sitemap.xml\n')
  );
  app.get('/sitemap.xml', (req, res) =>
    res
      .type('application/xml')
      .send(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', ...(process.env.WORLD !== '0' ? ['/world'] : []), '/score', '/check', '/quantum', ...(market ? ['/market'] : []), ...(news.on ? ['/news'] : []), ...(solana ? ['/cleanup'] : []), ...(locks.on().length ? ['/lock'] : []), ...(launch.on().length ? ['/launch'] : []), ...(sales.on().length ? ['/sale'] : []), ...(bets.on() ? ['/bet'] : []), ...(perps.on ? ['/perps'] : []), ...(opps.on ? ['/opportunities'] : []), ...(tradebots && tradebots.on ? ['/bots'] : []), ...(agents.on().length ? ['/agents'] : []), '/security', '/fees', '/faq', '/signup', '/login', '/terms', '/privacy'].map((u) => `<url><loc>https://www.fortwallet.app${u}</loc></url>`).join('')}</urlset>\n`
      )
  );
  app.get('/favicon.ico', (req, res) => res.redirect(301, '/img/favicon.svg'));
  app.get('/health', (req, res) => res.json({ ok: true }));
  app.use((req, res) => {
    res.status(404);
    page('notfound')(req, res);
  });
  // a malformed request is answered in one line, and does not fill the log with error traces
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const code = (err.status >= 400 && err.status < 500) || err.status === 503 ? err.status : 500;
    if (code === 500) console.error(err);
    return req.path.startsWith('/api/')
      ? fail(
          res,
          code,
          code === 413
            ? 'This request is too large.'
            : code >= 500
              ? 'Something went wrong on our side. Try again in a moment.'
              : 'Malformed request.'
        )
      : res
          .status(code)
          .type('text/plain')
          .send(code >= 500 ? 'Something went wrong on our side. Try again in a moment.' : 'Bad request');
  });

  app.locals.db = db;
  return app;
}

// Sites and browser extensions allowed to send POST requests to the API (besides the site's own pages).
// ALLOWED_ORIGINS: full origins.
// EXTENSION_IDS: the store ids of the Fort Wallet extension (32 letters a-p), set in web/.env. The same id is shared
// by every user who installs the extension from that store, so two ids (Chrome and Edge) cover everybody.
function allowedOrigins(env) {
  const list = (v) =>
    String(v || '')
      .split(/[\s,]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  const out = list(env.ALLOWED_ORIGINS);
  for (const id of list(env.EXTENSION_IDS)) {
    const bare = id.replace(/^chrome-extension:\/\//, '').replace(/\/+$/, '');
    if (/^[a-p]{32}$/.test(bare)) out.push(`chrome-extension://${bare}`);
    else console.warn(`EXTENSION_IDS: "${id}" is not an extension id (32 letters a-p); ignored`);
  }
  return [...new Set(out)];
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8080);
  const dev = process.env.NODE_ENV !== 'production';
  process.on('unhandledRejection', (e) => {
    console.error('left alone:', e);
  }); // a forgotten promise is written down, it does not stop everybody's site
  const app = createApp({
    dev,
    dbFile: process.env.DB_FILE,
    canonicalHost: process.env.CANONICAL_HOST || '',
    origins: allowedOrigins(process.env),
  });
  app.listen(port, () => console.log(`Fort Wallet web on :${port} (${dev ? 'dev' : 'production'})`));
}

module.exports = { createApp, allowedOrigins };
