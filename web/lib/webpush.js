'use strict';
// Web push without any library: an empty, signed message that wakes the browser up. The text is never sent through Google,
// Mozilla, Microsoft or Apple: our service worker (public/sw.js) then reads it from this site, with the user's own session.
const crypto = require('node:crypto');
const b64 = (b) => Buffer.from(b).toString('base64url');
// only the browsers' real push services: an endpoint can never make this server call another address
const HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^[a-z0-9.-]+\.notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
];
const allowed = (e) => {
  try {
    const u = new URL(e);
    return e.length < 1000 && u.protocol === 'https:' && !u.port && !u.username && HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
};
/** The site's own key pair for push, created once and kept in the database (it only signs these wake-up calls). */
function keys(db) {
  const row = db.prepare("SELECT value FROM app_secrets WHERE name = 'vapid'").get();
  if (row) return JSON.parse(row.value);
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  const k = { jwk, pub: b64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])) };
  db.prepare("INSERT OR IGNORE INTO app_secrets (name, value) VALUES ('vapid', ?)").run(JSON.stringify(k));
  return JSON.parse(db.prepare("SELECT value FROM app_secrets WHERE name = 'vapid'").get().value);
}
function token(k, endpoint, subject, now = Date.now()) {
  const head = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }))}`;
  return `${head}.${b64(crypto.sign('sha256', Buffer.from(head), { key: crypto.createPrivateKey({ key: k.jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }))}`;
}
/** true = delivered to the push service, false = this browser no longer wants it, null = try again later */
async function send(k, endpoint, { subject, fetchImpl = fetch }) {
  if (!allowed(endpoint)) return false;
  try {
    const r = await fetchImpl(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: {
        TTL: '86400',
        Urgency: 'high',
        'Content-Length': '0',
        Authorization: `vapid t=${token(k, endpoint, subject)}, k=${k.pub}`,
      },
    });
    return r.status === 404 || r.status === 410 ? false : r.ok ? true : null;
  } catch {
    return null;
  }
}
module.exports = { allowed, keys, token, send };
