'use strict';
// The few calls Fort Wallet makes to X (documentation: docs.x.com, read on 25 Dec 2026). OAuth 2.0 only: OAuth 1.0a is closed to new apps.
//   - linking someone's account: read only (users.read, tweet.read). Their number and name are read once, then the permission is
//     given back to X at once: Fort Wallet keeps no access to anybody's account.
//   - our own account (@fortwalletapp): reads the posts that mention it, and answers them.
// Prices of that day: a mention $0.001 (the app must belong to the same account), an answer to somebody who calls us $0.010, a user looked up $0.010, another post $0.005. The price of a picture is not written anywhere (29 Dec 2026).
const crypto = require('node:crypto');
const LINK_SCOPES = 'users.read tweet.read';
const BOT_SCOPES = 'users.read tweet.read tweet.write media.write offline.access'; // media.write: the picture that goes with the analysis of a token. An account connected before it keeps working, without pictures
const FIELDS = 'author_id,created_at,entities,edit_history_tweet_ids,in_reply_to_user_id,referenced_tweets,note_tweet,lang';
/** X refuses a post written by a program that holds more than one cashtag ("$PEPE"), even twice the same one: the first keeps its sign, the others lose it. Amounts ("$25") are not cashtags */
const oneTag = (t) => {
  let n = 0;
  return String(t).replace(/\$(?=[A-Za-z])/g, (m) => {
    n += 1;
    return n > 1 ? '' : m;
  });
};
const isId = (s) => typeof s === 'string' && /^[1-9]\d{0,18}$/.test(s) && BigInt(s) < 1n << 63n;
const isHandle = (s) => typeof s === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(s);

function makeX({
  clientId = '',
  clientSecret = '',
  api = 'https://api.x.com',
  site = 'https://x.com',
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  const ready = () => clientId.length > 5 && clientSecret.length > 5;
  const basic = () => `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64')}`;
  async function call(method, path, { token, form, json, query, ms = 12_000 } = {}) {
    const u = new URL(api + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v);
    let r;
    let text = '';
    try {
      r = await fetchImpl(u.href, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(ms),
        headers: {
          Accept: 'application/json',
          Authorization: token ? `Bearer ${token}` : basic(),
          ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : json ? { 'Content-Type': 'application/json' } : {}),
        },
        body: form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : undefined,
      });
      text = await r.text();
    } catch {
      throw Object.assign(new Error('X did not answer.'), { lost: true });
    }
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    if (r.ok) return j || {};
    const e = new Error(
      String((j && (j.detail || j.error_description || j.title || j.error)) || `X answered ${r.status}`)
        .replace(/[\u0000-\u001f<>]/g, ' ')
        .slice(0, 200)
    );
    e.status = r.status;
    e.kind = String((j && (j.error || j.type)) || '').slice(0, 80);
    if (r.status === 429) e.until = Number(r.headers.get('x-rate-limit-reset')) * 1000 || now() + 60_000;
    throw e;
  }
  const tokens = (j) => {
    if (!j || typeof j.access_token !== 'string') throw new Error('X gave no access.');
    return {
      access: j.access_token,
      refresh: typeof j.refresh_token === 'string' ? j.refresh_token : null,
      exp: now() + (Number(j.expires_in) || 7200) * 1000,
      scope: String(j.scope || ''),
    };
  };
  const user = (d) => {
    if (!d || !isId(String(d.id)) || !isHandle(d.username)) throw new Error('X gave an unexpected answer.');
    return { id: String(d.id), handle: d.username };
  };
  return {
    ready,
    /** The address to send someone to, and the secret (verifier) to keep until they come back. */
    door({ redirect, bot = false }) {
      const state = crypto.randomBytes(32).toString('base64url');
      const verifier = crypto.randomBytes(48).toString('base64url');
      const u = new URL(`${site}/i/oauth2/authorize`);
      for (const [k, v] of Object.entries({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirect,
        scope: bot ? BOT_SCOPES : LINK_SCOPES,
        state,
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }))
        u.searchParams.set(k, v);
      return { url: u.href.replace(/\+/g, '%20'), state, verifier };
    },
    exchange: async (code, verifier, redirect) =>
      tokens(
        await call('POST', '/2/oauth2/token', {
          form: { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier },
        })
      ),
    refresh: async (refresh) =>
      tokens(await call('POST', '/2/oauth2/token', { form: { grant_type: 'refresh_token', refresh_token: refresh } })),
    revoke: async (token) => call('POST', '/2/oauth2/revoke', { form: { token, token_type_hint: 'access_token' } }),
    me: async (token) => user((await call('GET', '/2/users/me', { token })).data),
    /** What X shows of an account ($0.010): the name it chose, since when it exists, how many people follow it */
    about: async (token, id) => {
      if (!isId(id)) return null;
      const d = (
        await call('GET', `/2/users/${id}`, { token, ms: 5000, query: { 'user.fields': 'created_at,name,public_metrics,verified_type' } })
      ).data;
      const n = Number(((d || {}).public_metrics || {}).followers_count);
      return d && isHandle(d.username)
        ? {
            handle: d.username,
            name: String(d.name || '')
              .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff<>]/g, '')
              .trim()
              .slice(0, 50),
            since: Date.parse(d.created_at) || null,
            followers: Number.isInteger(n) && n >= 0 ? n : null,
          }
        : null;
    },
    byName: async (token, handle) =>
      isHandle(handle)
        ? user((await call('GET', `/2/users/by/username/${handle}`, { token })).data)
        : Promise.reject(new Error('Not a handle.')),
    /** Posts that mention our account, newest first; `next` when there are more. */
    async mentions(token, id, { since, start, page } = {}) {
      const j = await call('GET', `/2/users/${id}/mentions`, {
        token,
        query: { max_results: 100, 'tweet.fields': FIELDS, since_id: since, start_time: since ? undefined : start, pagination_token: page },
      });
      return {
        posts: (Array.isArray(j.data) ? j.data : []).filter(
          (p) => p && isId(String(p.id)) && isId(String(p.author_id)) && typeof p.text === 'string'
        ),
        next: (j.meta || {}).next_token || null,
      };
    },
    /** One post ($0.005): only read to know whether a mention was typed or added by X, before a payment without confirmation. */
    post: async (token, id) =>
      isId(id)
        ? (await call('GET', `/2/tweets/${id}`, { token, query: { 'tweet.fields': 'author_id,entities,note_tweet' } })).data || null
        : null,
    /** What our own account wrote by itself, newest first ($0.005 for each new one): neither its answers, nor what it repeats */
    async own(token, id, since) {
      const j = await call('GET', `/2/users/${id}/tweets`, {
        token,
        query: { max_results: 5, exclude: 'replies,retweets', 'tweet.fields': 'created_at,note_tweet', since_id: since || undefined },
      });
      return (Array.isArray(j.data) ? j.data : [])
        .filter((p) => p && isId(String(p.id)) && typeof p.text === 'string')
        .map((p) => ({ id: String(p.id), text: String((p.note_tweet || {}).text || p.text) }));
    },
    /** A picture (PNG) for our next post -> its number */
    async upload(token, png) {
      const d = (
        await call('POST', '/2/media/upload', { token, ms: 30_000, json: { media: png.toString('base64'), media_category: 'tweet_image' } })
      ).data; // nothing else: X refuses the fields that it does not know
      if (!d || !isId(String(d.id))) throw new Error('X gave no number for the picture.');
      return String(d.id);
    },
    /** Answers a post. X calls everyone named in it unless told not to: `spare` are the numbers of those who did not ask us anything. */
    async answer(token, to, text, spare = [], media = null) {
      const send = async (out) => {
        const d = (
          await call('POST', '/2/tweets', {
            token,
            json: {
              text: oneTag(text),
              ...(media ? { media: { media_ids: [media] } } : {}),
              reply: { in_reply_to_tweet_id: to, ...(out.length ? { exclude_reply_user_ids: out } : {}) },
            },
          })
        ).data;
        return d && isId(String(d.id)) ? String(d.id) : null;
      };
      const out = [...new Set(spare.map(String))].filter(isId);
      try {
        return await send(out);
      } catch (e) {
        if (!out.length || e.status !== 400) throw e;
        return send([]);
      } // refused because of the list: nothing was posted. The text itself calls nobody
    },
  };
}
// post numbers contain their time: used to look a little further back than the last post read (X can deliver them out of order)
const EPOCH = 1288834974657n;
const idAt = (ms) => String((BigInt(Math.max(Math.floor(ms), Number(EPOCH))) - EPOCH) << 22n);
const timeOf = (id) => Number((BigInt(id) >> 22n) + EPOCH);
module.exports = { makeX, isId, isHandle, idAt, timeOf, oneTag, LINK_SCOPES, BOT_SCOPES };
