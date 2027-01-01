'use strict';
// How somebody lets their agent use its pocket: the sign-in that agents already know (OAuth 2.1, as MCP asks for it, versions 2025-03-26 to 2026-07-28).
//   1. The agent sends its owner to /oauth/authorize. We look at who it says it is, and above all where it wants its answer. The request waits a quarter of an hour under a number.
//   2. The owner, logged in, reads who asks, chooses one of their agents and types their password. Their browser makes the key of that agent again, draws the code and shuts the key with it
//      (public/js/agentlib.js). We receive the shut key and a mark of the code, never the code: it goes back to the agent with the browser.
//   3. The agent brings the code to /oauth/token. The key is opened with it, shut again with two new secrets (one for an hour, one that renews it), and the code is worth nothing any more.
// What is kept here opens nothing. A connection is cut by its owner in one press, or by a new key. Nothing of this page uses a cookie, but the one where the owner says yes.
const crypto = require('node:crypto');
const A = require('../../public/js/agentlib');
const B = require('../../public/js/agentbrands');
const PAGE = require('./page');
const { tidy } = require('../asks');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WAIT = 15 * MIN;
const CODE = 2 * MIN;
const ACCESS = HOUR;
const REFRESH = 90 * DAY;
const HAND = 365 * DAY;
const SCOPE = 'pay';
const sha = (x) => crypto.createHash('sha256').update(String(x)).digest('base64url');
const eq = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
/** where an agent may receive its answer: its own site, a program on the computer of the person, or an application that the computer knows by its name */
function goodPlace(text) {
  let u;
  try {
    u = new URL(String(text));
  } catch {
    return false;
  }
  if (String(text).length > 500 || u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') return /^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname);
  return (
    /^[a-z][a-z0-9+.-]{2,40}:$/.test(u.protocol) &&
    !/^(javascript|data|vbscript|file|blob|about|ws|wss|ftp|mailto|tel|sms|intent|view-source|chrome|edge):$/.test(u.protocol) &&
    String(text).startsWith(`${u.protocol}//`)
  );
}
/** the same place? On a computer, the port changes each time (RFC 8252) */ function samePlace(a, b) {
  if (a === b) return true;
  let x;
  let y;
  try {
    x = new URL(a);
    y = new URL(b);
  } catch {
    return false;
  }
  const local = (u) => u.protocol === 'http:' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname);
  return local(x) && local(y) && x.hostname === y.hostname && x.pathname === y.pathname && x.search === y.search;
}

function mountOauth(app, S) {
  const { q, db, now, fail, needUser, pass, find, note, newId, on, may, site, limiter, log, same, tell } = S;
  db.exec(
    'CREATE TABLE IF NOT EXISTS agent_clients ( id TEXT PRIMARY KEY, name TEXT NOT NULL, places TEXT NOT NULL, secret TEXT, at INTEGER NOT NULL ) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS agent_requests ( id TEXT PRIMARY KEY, client TEXT NOT NULL, name TEXT NOT NULL, place TEXT NOT NULL, state TEXT, proof TEXT NOT NULL, until INTEGER NOT NULL ) WITHOUT ROWID'
  );
  const c = {
    client: db.prepare('SELECT * FROM agent_clients WHERE id = ?'),
    addClient: db.prepare('INSERT INTO agent_clients (id, name, places, secret, at) VALUES (?, ?, ?, ?, ?)'),
    old: db.prepare('DELETE FROM agent_clients WHERE at < ? AND id NOT IN (SELECT client FROM agent_links)'),
    ask: db.prepare('INSERT INTO agent_requests (id, client, name, place, state, proof, until) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    asked: db.prepare('SELECT * FROM agent_requests WHERE id = ? AND until > ?'),
    done: db.prepare('DELETE FROM agent_requests WHERE id = ?'),
    late: db.prepare('DELETE FROM agent_requests WHERE until < ?'),
    link: db.prepare('INSERT INTO agent_links (id, agent_id, client, name, host, brand, key, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    put: db.prepare('INSERT INTO agent_secrets (mark, link_id, kind, shut, until, more) VALUES (?, ?, ?, ?, ?, ?)'),
    secret: db.prepare('SELECT * FROM agent_secrets WHERE mark = ?'),
    spend: db.prepare("UPDATE agent_secrets SET kind = 'spent', shut = '', until = ?, more = ? WHERE mark = ?"),
    soon: db.prepare('UPDATE agent_secrets SET until = MIN(until, ?) WHERE mark = ?'),
    dead: db.prepare('DELETE FROM agent_secrets WHERE until < ?'),
    drop: db.prepare('DELETE FROM agent_links WHERE id = ?'),
    lost: db.prepare(
      "DELETE FROM agent_links WHERE at < ? AND client != 'key' AND id NOT IN (SELECT link_id FROM agent_secrets WHERE kind IN ('access', 'refresh', 'code'))"
    ),
  };
  let swept = 0;
  const sweep = () => {
    const t = now();
    if (t - swept < HOUR) return;
    swept = t;
    c.late.run(t);
    c.dead.run(t);
    c.lost.run(t - DAY);
    c.old.run(t - 120 * DAY);
  };
  /** our own address, as the agent reached it: the real one, or the one of a test on this machine */ const here = (req) =>
    /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.get('host') || '') ? `http://${req.get('host')}` : site;
  const open = (res) =>
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers':
        'Authorization, Content-Type, MCP-Protocol-Version, Mcp-Session-Id, Mcp-Method, Mcp-Name, Last-Event-ID',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Expose-Headers': 'WWW-Authenticate, MCP-Protocol-Version',
      'Access-Control-Max-Age': '86400',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    }); // agents that live in a page of their own ask from there. No cookie is read on these addresses
  const lim = { reg: limiter(30, HOUR), token: limiter(120, 10 * MIN), ask: limiter(60, 10 * MIN) };
  const busy = (k, req, res) => {
    const p = req.ip || '';
    if (!lim[k].check(p)) {
      res.status(429).json({ error: 'slow_down', error_description: 'Too many requests. Wait a few minutes.' });
      return true;
    }
    lim[k].hit(p);
    return false;
  };
  const gate = (req, res, next) => (on().length ? next() : next('route'));

  // ---------------- what an agent reads first ----------------
  const resource = (req) => ({
    resource: `${here(req)}/mcp`,
    authorization_servers: [here(req)],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Fort Wallet',
    resource_documentation: `${here(req)}/agents`,
    resource_policy_uri: `${here(req)}/privacy`,
    resource_tos_uri: `${here(req)}/terms`,
  });
  const server = (req) => ({
    issuer: here(req),
    authorization_endpoint: `${here(req)}/oauth/authorize`,
    token_endpoint: `${here(req)}/oauth/token`,
    registration_endpoint: `${here(req)}/oauth/register`,
    revocation_endpoint: `${here(req)}/oauth/revoke`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${here(req)}/agents`,
    ui_locales_supported: ['en', 'es', 'it', 'zh'],
  });
  app.options(/^\/(mcp|oauth\/(token|register|revoke)|\.well-known\/oauth-.*)$/, gate, (req, res) => open(res).status(204).end());
  app.get(/^\/\.well-known\/oauth-protected-resource(\/mcp)?$/, gate, (req, res) =>
    open(res).set('Cache-Control', 'public, max-age=300').json(resource(req))
  );
  app.get(/^\/\.well-known\/(oauth-authorization-server|openid-configuration)(\/mcp)?$/, gate, (req, res) =>
    open(res).set('Cache-Control', 'public, max-age=300').json(server(req))
  );
  app.get(/^\/mcp\/\.well-known\/(oauth-authorization-server|openid-configuration)$/, gate, (req, res) => open(res).json(server(req)));

  // ---------------- who the agent is ----------------
  /** an agent that we have never seen gives its name and its place (RFC 7591). Anybody can: it opens nothing, it only makes the question of the owner possible */
  app.post('/oauth/register', gate, (req, res) => {
    open(res).set('Cache-Control', 'no-store');
    if (busy('reg', req, res)) return undefined;
    sweep();
    const b = req.body || {};
    const places = Array.isArray(b.redirect_uris) ? [...new Set(b.redirect_uris.map(String))].slice(0, 20) : [];
    if (!places.length || !places.every(goodPlace))
      return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'redirect_uris: https, or http on this computer.' });
    const how = ['client_secret_post', 'client_secret_basic'].includes(b.token_endpoint_auth_method)
      ? b.token_endpoint_auth_method
      : 'none';
    const id = `fort-${newId(24)}`;
    const secret = how === 'none' ? null : crypto.randomBytes(32).toString('base64url');
    const name = tidy(b.client_name || '').slice(0, 60) || 'An agent';
    c.addClient.run(id, name, JSON.stringify(places), secret ? sha(secret) : null, now());
    return res
      .status(201)
      .json({
        client_id: id,
        client_id_issued_at: Math.floor(now() / 1000),
        ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
        client_name: name,
        redirect_uris: places,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: how,
        scope: SCOPE,
        ...(typeof b.application_type === 'string' ? { application_type: b.application_type.slice(0, 20) } : {}),
      });
  });
  /** an agent whose card is a page of its own site (Client ID Metadata Document). Kept for an hour */
  const cards = new Map();
  async function card(id) {
    const h = cards.get(id);
    if (h && now() - h.at < HOUR) return h.v;
    let u;
    try {
      u = PAGE.vet(id);
    } catch {
      return null;
    }
    if (u.pathname === '/' || u.hash || u.href !== id) return null;
    let v = null;
    try {
      const r = await PAGE.once(id, { most: 64_000, ms: 8000, headers: { Accept: 'application/json' } });
      const j = r.status === 200 && !r.cut ? JSON.parse(r.body) : null;
      if (j && j.client_id === id && Array.isArray(j.redirect_uris)) {
        const places = j.redirect_uris.map(String).filter(goodPlace).slice(0, 40);
        if (places.length)
          v = { id, name: tidy(j.client_name || '').slice(0, 60) || u.hostname, places: JSON.stringify(places), secret: null };
      }
    } catch {
      /* it does not answer */
    }
    if (v) {
      if (cards.size > 500) cards.clear();
      cards.set(id, { at: now(), v });
    }
    return v;
  }
  const clientOf = async (id) =>
    (/^https:\/\//.test(String(id || '')) || (/^http:\/\/127\.0\.0\.1/.test(String(id || '')) && process.env.FW_TEST_LOCAL_RPC === '1')
      ? card(String(id))
      : c.client.get(String(id || ''))) || null;

  // ---------------- the question to the owner ----------------
  app.get('/oauth/authorize', gate, async (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    const b = req.query;
    const bad = (why) => res.redirect(303, `/agents/refused?why=${why}`);
    if (!lim.ask.check(req.ip || '')) return bad('slow');
    lim.ask.hit(req.ip || '');
    sweep();
    const client = await clientOf(b.client_id);
    if (!client) return bad('client');
    const place =
      b.redirect_uri === undefined && JSON.parse(client.places).length === 1 ? JSON.parse(client.places)[0] : String(b.redirect_uri || '');
    if (!goodPlace(place) || !JSON.parse(client.places).some((p) => samePlace(p, place))) return bad('place'); // nothing is ever sent to a place that the agent did not announce
    const back = (error, say) => {
      const u = new URL(place);
      u.searchParams.set('error', error);
      u.searchParams.set('error_description', say);
      if (b.state) u.searchParams.set('state', String(b.state));
      u.searchParams.set('iss', here(req));
      return res.redirect(302, u.href);
    };
    if (b.response_type !== 'code') return back('unsupported_response_type', 'Only "code".');
    if (!/^[\w-]{43,128}$/.test(String(b.code_challenge || '')) || b.code_challenge_method !== 'S256')
      return back('invalid_request', 'PKCE with S256 is needed.');
    if (b.resource !== undefined && ![`${here(req)}/mcp`, `${here(req)}/mcp/`, here(req), `${here(req)}/`].includes(String(b.resource)))
      return back('invalid_target', 'This is not our address.');
    if (b.state !== undefined && String(b.state).length > 4000) return back('invalid_request', 'state is too long.');
    const id = newId();
    c.ask.run(
      id,
      String(b.client_id),
      client.name,
      place,
      b.state === undefined ? null : String(b.state),
      String(b.code_challenge),
      now() + WAIT
    );
    return res.redirect(303, `/app/agents/connect?r=${id}`);
  });
  const waiting = (id) => (/^[2-9A-HJ-NP-Za-km-z]{16}$/.test(String(id || '')) ? c.asked.get(String(id), now()) || null : null);
  const hostOf = (place) => {
    const u = new URL(place);
    return u.protocol === 'https:' ? u.hostname : u.protocol === 'http:' ? 'this computer' : `the application ${u.protocol}//`;
  };
  app.get('/api/agents/request/:r', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const r = waiting(req.params.r);
    if (!r) return fail(res, 404, 'This request is too old. Start again from your agent.');
    const brand = B.of(r.place, r.name);
    return res.json({
      name: r.name,
      host: hostOf(r.place),
      local: !r.place.startsWith('https:'),
      brand: brand ? brand.key : null,
      until: r.until,
      may: may(req.account),
    });
  });
  const answer = (req, r, more) => {
    const u = new URL(r.place);
    for (const [k, v] of Object.entries(more)) u.searchParams.set(k, v);
    if (r.state !== null) u.searchParams.set('state', r.state);
    u.searchParams.set('iss', here(req));
    return u.href;
  };
  app.post('/api/agents/request/:r/no', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const r = waiting(req.params.r);
    if (!r) return fail(res, 404, 'This request is too old. Start again from your agent.');
    c.done.run(r.id);
    return res.json({ to: answer(req, r, { error: 'access_denied', error_description: 'The owner said no.' }) });
  });
  /** yes: the browser gives the key of the agent, shut with a code that it keeps for itself */
  app.post('/api/agents/:id/link', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const b = req.body || {};
    const r = waiting(b.r);
    if (!r) return fail(res, 404, 'This request is too old. Start again from your agent.');
    if (a.state !== 'on' || a.kind !== 'ai') return fail(res, 409, 'This agent is not ready yet.');
    if (!/^[\w-]{43}$/.test(String(b.mark || '')) || !A.isShut(b.shut) || !same(b.key, a.key))
      return fail(res, 400, 'This page is too old. Reload it and try again.');
    if (q.links.all(a.id).length >= 10) return fail(res, 400, 'This agent already has ten connections. Cut one first.');
    const brand = B.of(r.place, r.name);
    const id = newId();
    c.done.run(r.id);
    c.link.run(id, a.id, r.client, brand ? brand.name : r.name, hostOf(r.place), brand ? brand.key : 'other', a.key, now());
    c.put.run(b.mark, id, 'code', b.shut, now() + CODE, JSON.stringify({ client: r.client, place: r.place, proof: r.proof }));
    note(a, { kind: 'linked', state: 'done', whomName: brand ? brand.name : r.name, link: id });
    log(req.user.id, 'agent_linked', req);
    tell(a.user_id, 'agent_linked', { agent: a.name, name: brand ? brand.name : r.name }, `/app/agents?a=${a.id}`).catch(() => {});
    return res.json({ to: answer(req, r, {}) });
  });
  /** a key that a person copies by hand, for a program of theirs */
  app.post('/api/agents/:id/hand', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const b = req.body || {};
    const name = tidy(b.name).slice(0, 40);
    if (a.state !== 'on' || a.kind !== 'ai') return fail(res, 409, 'This agent is not ready yet.');
    if (!name || !/^[\w-]{43}$/.test(String(b.mark || '')) || !A.isShut(b.shut) || !same(b.key, a.key))
      return fail(res, 400, 'This page is too old. Reload it and try again.');
    if (q.links.all(a.id).length >= 10) return fail(res, 400, 'This agent already has ten connections. Cut one first.');
    const id = newId();
    c.link.run(id, a.id, 'key', name, 'a key', 'other', a.key, now());
    c.put.run(b.mark, id, 'key', b.shut, now() + HAND, null);
    note(a, { kind: 'linked', state: 'done', whomName: name, link: id });
    log(req.user.id, 'agent_linked', req);
    return res.json({ ok: true, until: now() + HAND });
  });

  // ---------------- the secrets ----------------
  const wrong = (res, code, error, say) => res.status(code).json({ error, error_description: say });
  /** the one who brings a code or a secret: is it the one that received it? */
  async function client(req, b, want) {
    let id = b.client_id;
    let secret = b.client_secret;
    const h = /^Basic ([\w+/=]+)$/.exec(req.get('authorization') || '');
    if (h) {
      const t = Buffer.from(h[1], 'base64').toString();
      const i = t.indexOf(':');
      try {
        id = decodeURIComponent(t.slice(0, i));
        secret = decodeURIComponent(t.slice(i + 1));
      } catch {
        return false;
      }
    }
    if (String(id || '') !== want) return false;
    const x = c.client.get(want);
    return !x || !x.secret || (secret && eq(sha(secret), x.secret));
  }
  async function pair(link, a, key, res) {
    const access = A.secretOf('access');
    const refresh = A.secretOf('refresh');
    c.put.run(await A.markOf(access), link.id, 'access', await A.shut(access, key, a.id), now() + ACCESS, null);
    c.put.run(await A.markOf(refresh), link.id, 'refresh', await A.shut(refresh, key, a.id), now() + REFRESH, null);
    return res.json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS / 1000, refresh_token: refresh, scope: SCOPE });
  }
  app.post('/oauth/token', gate, require('express').urlencoded({ extended: false, limit: '8kb' }), async (req, res) => {
    open(res).set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
    if (busy('token', req, res)) return undefined;
    sweep();
    const b = req.body || {};
    const kind = b.grant_type === 'authorization_code' ? 'code' : b.grant_type === 'refresh_token' ? 'refresh' : null;
    if (!kind) return wrong(res, 400, 'unsupported_grant_type', 'authorization_code or refresh_token.');
    const said = kind === 'code' ? b.code : b.refresh_token;
    if (!A.isSecret(said, kind)) return wrong(res, 400, 'invalid_grant', 'It is not one of ours.');
    const mark = await A.markOf(said);
    const s = c.secret.get(mark);
    if (s && s.kind === 'spent') {
      if (now() > Number(s.more)) c.drop.run(s.link_id);
      return wrong(res, 400, 'invalid_grant', 'It was already used.');
    }
    /* a code that comes again later was read by somebody on the way: the connection is cut. Within half a minute, it is the same agent that did not hear the answer */ if (
      !s ||
      s.kind !== kind ||
      s.until < now()
    )
      return wrong(res, 400, 'invalid_grant', 'It is too old, or its owner cut it.');
    const link = q.link.get(s.link_id);
    const a = link && q.get.get(link.agent_id);
    if (!a || a.state !== 'on' || !same(link.key, a.key)) return wrong(res, 400, 'invalid_grant', 'Its owner cut it.');
    if (!(await client(req, b, link.client))) return wrong(res, 401, 'invalid_client', 'It was given to somebody else.');
    if (kind === 'code') {
      const m = JSON.parse(s.more);
      if (b.redirect_uri !== undefined && b.redirect_uri !== m.place)
        return wrong(res, 400, 'invalid_grant', 'redirect_uri is not the one of the question.');
      if (!/^[\w.~-]{43,128}$/.test(String(b.code_verifier || '')) || !eq(sha(b.code_verifier), m.proof))
        return wrong(res, 400, 'invalid_grant', 'code_verifier does not match.');
    }
    if (c.secret.get(mark).kind !== kind) return wrong(res, 400, 'invalid_grant', 'It was already used.');
    if (kind === 'code') c.spend.run(now() + 10 * MIN, String(now() + 30_000), mark);
    /* before anything slow: two at the same moment do not both pass */ const key = await A.opened(said, s.shut, a.id);
    if (!key) return wrong(res, 400, 'invalid_grant', 'It is not one of ours.');
    if (kind === 'refresh') c.soon.run(now() + MIN, mark);
    /* the old one still works for a minute: an answer is sometimes lost on the way */ return pair(link, a, key, res);
  });
  app.post('/oauth/revoke', gate, require('express').urlencoded({ extended: false, limit: '8kb' }), async (req, res) => {
    open(res).set('Cache-Control', 'no-store');
    if (busy('token', req, res)) return undefined;
    const t = String((req.body || {}).token || '');
    const s = A.isSecret(t, 'access') || A.isSecret(t, 'refresh') ? c.secret.get(await A.markOf(t)) : null;
    if (s) {
      const l = q.link.get(s.link_id);
      const a = l && q.get.get(l.agent_id);
      c.drop.run(s.link_id);
      if (a) note(a, { kind: 'unlinked', state: 'done', whomName: l.name });
    }
    return res.json({});
  });

  /** who asks? -> { a: the agent, link, key(): its key, opened for this question } or null */
  S.who = async (req) => {
    const t = (/^Bearer\s+([\w-]{20,200})$/i.exec(req.get('authorization') || '') || [])[1];
    const kind = A.isSecret(t, 'access') ? 'access' : A.isSecret(t, 'key') ? 'key' : null;
    if (!kind) return null;
    const s = c.secret.get(await A.markOf(t));
    if (!s || s.kind !== kind || s.until < now()) return null;
    const link = q.link.get(s.link_id);
    const a = link && q.get.get(link.agent_id);
    if (!a || a.state !== 'on' || !same(link.key, a.key)) return null;
    q.seen.run(now(), link.id);
    return { a, link, key: () => A.opened(t, s.shut, a.id) };
  };
  S.here = here;
  S.open = open;
  S.scope = SCOPE;
  return { clientOf, waiting };
}
module.exports = { mountOauth, goodPlace, samePlace };
