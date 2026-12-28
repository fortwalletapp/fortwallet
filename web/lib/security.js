'use strict';
const crypto = require('node:crypto');

// The browser never sends the password. It sends a 32-byte "login key" derived from the password
// (PBKDF2-SHA256, 600,000 rounds). The server stores only a slow scrypt hash of that login key.
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

// The slow hash runs beside the site, never in its place: many logins at once do not hold everybody's pages (audit of 26 December 2026).
// Three at a time, and past a hundred waiting the next ones are told to come back.
let running = 0;
const queue = [];
const next = () => {
  running -= 1;
  const go = queue.shift();
  if (go) go();
};
const turn = () =>
  new Promise((ok, no) => {
    const go = () => {
      running += 1;
      ok();
    };
    if (running < 3) go();
    else if (queue.length >= 100) no(Object.assign(new Error('too many logins at once'), { status: 503 }));
    else queue.push(go);
  });
async function hashAuth(authHex, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  await turn();
  try {
    const hash = await new Promise((ok, no) => {
      crypto.scrypt(Buffer.from(authHex, 'hex'), salt, 32, SCRYPT, (e, k) => (e ? no(e) : ok(k)));
    });
    return { salt: salt.toString('hex'), hash: hash.toString('hex') };
  } finally {
    next();
  }
}

async function checkAuth(authHex, saltHex, hashHex) {
  const { hash } = await hashAuth(authHex, saltHex);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(hashHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// A dummy check so that "unknown email" takes as long as "wrong password".
const DUMMY = { salt: crypto.randomBytes(16).toString('hex'), hash: '00'.repeat(32) };
async function dummyCheck(authHex) {
  await checkAuth(authHex, DUMMY.salt, DUMMY.hash);
}

/** Who to count when requests are limited: the IPv4 address, or the /64 of an IPv6 one. A single home or server has all of a /64: counted one by one, no limit would hold. */
function net(ip) {
  const t = String(ip || '')
    .split('%')[0]
    .replace(/^::ffff:(?=\d+\.)/i, '');
  if (!t.includes(':')) return t;
  const [a, b] = t.split('::');
  const left = a ? a.split(':') : [];
  const right = b ? b.split(':') : [];
  const all = b === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${all
    .slice(0, 4)
    .map((x) => (parseInt(x, 16) || 0).toString(16))
    .join(':')}::/64`;
}

const newToken = () => crypto.randomBytes(32).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Small in-memory rate limiter: at most `max` recorded hits per `windowMs` per key.
// check() looks without counting; hit() records one (we record failures, not successes).
function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, 60_000).unref();
  const get = (key) => {
    const now = Date.now();
    let v = hits.get(key);
    if (!v || v.reset < now) {
      v = { n: 0, reset: now + windowMs };
      hits.set(key, v);
    }
    return v;
  };
  return {
    check: (key) => get(key).n < max,
    hit: (key) => {
      get(key).n += 1;
    },
    // for what takes a moment to check: counted before, given back when it was right. A thousand tries sent together do not all pass
    back: (key) => {
      const v = get(key);
      if (v.n > 0) v.n -= 1;
    },
  };
}

// ---- input checks ----
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const HEX32 = /^[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function validEmail(e) {
  return typeof e === 'string' && e.length <= 254 && EMAIL.test(e.trim());
}

// Usernames: an alternative to an email as the login name. 3 to 24 characters, lowercase letters, digits,
// dot, dash, underscore; starts and ends with a letter or digit; never contains "@" (so it can never collide
// with an email). Names that could pass for staff or the company are refused, to stop impersonation.
const USERNAME = /^[a-z0-9](?:[a-z0-9._-]{1,22})[a-z0-9]$/;
const RESERVED =
  /(fort.?wallet|admin|support|security|official|staff|moderator|helpdesk|customer.?service|^root$|^system$|^api$|^help$|^team$|^mod$|^null$|^undefined$|^wallet$)/;
function validUsername(u) {
  if (typeof u !== 'string') return false;
  const v = u.trim().toLowerCase();
  return USERNAME.test(v) && !/[._-]{2}/.test(v) && !RESERVED.test(v);
}
// A login name is either an email or a username. Stored lowercased in the same column.
function validLogin(l) {
  return validEmail(l) || validUsername(l);
}
const loginKind = (l) => (String(l).includes('@') ? 'email' : 'username');
function validAuth(a) {
  return typeof a === 'string' && HEX32.test(a);
}
function validAddress(a) {
  return typeof a === 'string' && ADDRESS.test(a);
}

// The keystore is a standard encrypted Ethereum keystore (JSON, version 3) made in the browser.
// We check its shape and that it belongs to the claimed address. We cannot open it, by design.
function validKeystore(ks, address) {
  if (typeof ks !== 'string' || ks.length > 12_000) return false;
  let j;
  try {
    j = JSON.parse(ks);
  } catch {
    return false;
  }
  const c = j && (j.crypto || j.Crypto); // both spellings exist in the keystore standard
  if (!j || j.version !== 3 || !c || !j.address) return false;
  const kdf = c.kdf;
  const k = c.kdfparams || {};
  // Audit W5: refuse a weak keystore (a database leak must not make passwords quick to try).
  // The browser uses scrypt N = 131,072, r = 8, p = 1. Tests may lower the floor with KEYSTORE_MIN_SCRYPT_N.
  // Audit I-22: a lower floor only counts together with the explicit test flag (never in production by mistake).
  const asked = Number(process.env.KEYSTORE_MIN_SCRYPT_N);
  const minN = asked >= 131072 || (asked > 0 && process.env.FW_TEST_KEYSTORES === '1') ? asked : 131072;
  if (kdf === 'scrypt') {
    if (!(Number(k.n) >= minN && Number(k.r) >= 8 && Number(k.p) >= 1)) return false;
  } else if (kdf === 'pbkdf2') {
    if (!(Number(k.c) >= 600000)) return false;
  } else return false;
  return String(j.address).toLowerCase().replace(/^0x/, '') === address.toLowerCase().slice(2);
}

module.exports = {
  net,
  hashAuth,
  checkAuth,
  dummyCheck,
  newToken,
  sha256,
  limiter,
  validEmail,
  validUsername,
  validLogin,
  loginKind,
  validAuth,
  validAddress,
  validKeystore,
};
