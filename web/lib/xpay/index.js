'use strict';
// Payments by post. Someone links their X account to their wallet, writes "@fortwalletapp send 5 USDC to @alice", and:
//   - by default the post only prepares the payment: its author confirms it in the wallet, with their own key;
//   - if they switched it on themselves, a complete order pays at once, within limits written in the contract (lib/xpay/chain.js).
// Alice has a wallet here: the money goes straight to it. She has none yet: it waits for her X account in the contract.
// This server never holds anyone's key or money. What it does hold, and what that allows, is written in evm/src/FortXPay.sol.
const crypto = require('node:crypto');
const { ZeroAddress, getAddress, keccak256, toUtf8Bytes } = require('ethers');
const { makeX, isId, idAt, timeOf } = require('./api');
const { read, wish, asksToken, cashtags, asksDrop } = require('./read');
const { answer, found } = require('./texts');
const Words = require('../tokenwords');
const Card = require('../card');
const { picture: talkPicture } = require('./talk');
const { makeChain, loadKeys, ABI, NETWORKS } = require('./chain');
const { stockWords } = require('./stocks');
const { makeSolana, isAddress: isSol } = require('./solana');
const { mountAll } = require('./all');
const { mountDrops } = require('./drops');
const { twin } = require('./twins');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SOL = 501;
const BTC = 20000000000001;
const RISK_VERSION = 4; // of the warning shown before payments without confirmation (views/pages.js, P.post). 2: words around a complete order no longer stop it. 3: an app allowed to post for them can order payments too. 4: who audited the contract, and how
const ORDER = [8453, 10, 42161, 4663, 56, 137, SOL, 1, BTC]; // cheapest network fees first
const DOLLARS = ['USDC', 'USDT', 'USDG']; // coins worth one dollar: each network has at least one of them
const STABLE = ['USDC', 'USDG', 'USDT', 'TUSD'];
const LIMITS = { open: 20, auto: 30, answers: 20, answersAll: 300, waiting: 10, checks: 5, talks: 10, sorts: 30 }; // per person and per day, except open: waiting at the same time

/** "0.5" and 6 decimals: 500000n. null when it has more decimals than the coin. */
function toRaw(amount, decimals) {
  const [w, f = ''] = String(amount).split('.');
  if (f.length > decimals) return null;
  return BigInt(w || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
}
function fromRaw(raw, decimals) {
  const s = String(raw).padStart(decimals + 1, '0');
  const f = s.slice(s.length - decimals).replace(/0+$/, '');
  return `${s.slice(0, s.length - decimals)}${decimals && f ? `.${f}` : ''}`;
}

function contractsFrom(text) {
  try {
    const o = JSON.parse(text || '{}');
    return Object.fromEntries(
      Object.entries(o)
        .filter(([k, v]) => /^\d+$/.test(k) && /^0x[0-9a-fA-F]{40}$/.test(v))
        .map(([k, v]) => [Number(k), getAddress(v)])
    );
  } catch {
    return {};
  }
}
const settings = (env = process.env) => ({
  clientId: String(env.X_CLIENT_ID || '').trim(),
  clientSecret: String(env.X_CLIENT_SECRET || '').trim(),
  dayChecks:
    env.XPAY_CHECKS_PER_DAY !== undefined && env.XPAY_CHECKS_PER_DAY !== '' && Number(env.XPAY_CHECKS_PER_DAY) >= 0
      ? Number(env.XPAY_CHECKS_PER_DAY)
      : 100,
  dayTalks:
    env.X_TALKS_PER_DAY !== undefined && env.X_TALKS_PER_DAY !== '' && Number(env.X_TALKS_PER_DAY) >= 0 ? Number(env.X_TALKS_PER_DAY) : 150,
  handle: String(env.X_HANDLE || 'fortwalletapp')
    .trim()
    .replace(/^@/, ''),
  contracts: contractsFrom(env.XPAY_CONTRACTS),
  rules: contractsFrom(env.XPAY_RULES),
  solana: isSol(String(env.XPAY_SOLANA || '').trim()) ? String(env.XPAY_SOLANA).trim() : '',
  dayUsd: Number(env.XPAY_FEES_PER_DAY) > 0 ? Number(env.XPAY_FEES_PER_DAY) : 3,
  dayReads: Number(env.XPAY_READS_PER_DAY) > 0 ? Number(env.XPAY_READS_PER_DAY) : 5000,
});

function mountX(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chainById,
    solana,
    bitcoin,
    stocks = null,
    btcApi,
    coinUsd,
    alerts,
    log,
    isAdmin,
    moved = () => {},
    tokens = null,
    analysis = null,
    talk = () => null,
    place = (req) => req.ip || '',
    site,
    keysFile,
    noTimers,
    conf = settings(),
    fetchImpl = fetch,
    xApi,
    xSite,
    networks,
    used = () => {} /* lib/doors.js: one free try of this section is used */,
    may = async () => true /* lib/doors.js: a key, or a try left */,
    now = () => Date.now(),
    tick,
  }
) {
  const x = makeX({
    clientId: conf.clientId,
    clientSecret: conf.clientSecret,
    fetchImpl,
    now,
    ...(xApi ? { api: xApi } : {}),
    ...(xSite ? { site: xSite } : {}),
  });
  const nets = { ...NETWORKS, ...(networks || {}) };
  const redirect = `${site}/x/callback`;
  const q = {
    link: db.prepare('SELECT * FROM x_links WHERE user_id = ?'),
    byX: db.prepare('SELECT * FROM x_links WHERE x_id = ?'),
    unlink: db.prepare('DELETE FROM x_links WHERE user_id = ?'),
    setLink: db.prepare("INSERT INTO x_links (user_id, x_id, handle, mode, linked_at) VALUES (?, ?, ?, 'confirm', ?)"),
    setHandle: db.prepare('UPDATE x_links SET handle = ? WHERE x_id = ? AND handle != ?'),
    mode: db.prepare('UPDATE x_links SET mode = ? WHERE user_id = ?'),
    moved: db.prepare('INSERT INTO x_moves (x_id, user_id, at) VALUES (?, ?, ?)'),
    movedAt: db.prepare(
      'SELECT MIN(at) at FROM x_moves WHERE x_id = ?1 AND rowid > (SELECT MAX(rowid) FROM x_moves WHERE x_id = ?1 AND user_id != (SELECT user_id FROM x_moves WHERE x_id = ?1 ORDER BY rowid DESC LIMIT 1))'
    ),
    user: db.prepare('SELECT id, email, address, sol_address, btc_address FROM users WHERE id = ?'),
    seen: db.prepare('INSERT OR IGNORE INTO x_posts (post_id, author, at, result) VALUES (?, ?, ?, ?)'),
    result: db.prepare('UPDATE x_posts SET result = ? WHERE post_id = ?'),
    told: db.prepare("SELECT COUNT(*) n FROM x_posts WHERE author = ? AND at > ? AND result LIKE '%+'"),
    add: db.prepare(
      'INSERT INTO x_pays (ref, post_id, from_user, from_x, from_handle, to_x, to_handle, to_user, amount, unit, net, state, why, at, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    pay: db.prepare('SELECT * FROM x_pays WHERE id = ?'),
    byRef: db.prepare('SELECT * FROM x_pays WHERE ref = ? AND from_user = ?'),
    mine: db.prepare('SELECT * FROM x_pays WHERE from_user = ? ORDER BY at DESC, id DESC LIMIT 40'),
    got: db.prepare(
      "SELECT * FROM x_pays WHERE to_user = ? AND from_user != ? AND state IN ('sent', 'paid', 'done') ORDER BY at DESC LIMIT 40"
    ),
    open: db.prepare("SELECT COUNT(*) n FROM x_pays WHERE from_user = ? AND state IN ('ask', 'wait')"),
    autos24: db.prepare('SELECT COUNT(*) n FROM x_pays WHERE from_user = ? AND auto = 1 AND at > ?'),
    autoDay: db.prepare(
      "SELECT raw FROM x_pays WHERE from_user = ? AND chain_id = ? AND token = ? COLLATE NOCASE AND auto = 1 AND id != ? AND at > ? AND state IN ('sent', 'paid', 'held', 'done', 'back')"
    ),
    leave: db.prepare(
      "UPDATE x_pays SET state = 'sent', why = NULL, chain_id = ?, token = ?, symbol = ?, decimals = ?, raw = ?, kind = ?, auto = ?, hash = ?, signed = ?, nonce = ?, to_user = ?, changed_at = ? WHERE id = ? AND state = 'ask'"
    ),
    ask: db.prepare("UPDATE x_pays SET state = 'ask', why = ?, changed_at = ? WHERE id = ? AND state IN ('ask', 'wait', 'sent')"),
    state: db.prepare('UPDATE x_pays SET state = ?, deposit = COALESCE(?, deposit), why = NULL, changed_at = ? WHERE id = ? AND state = ?'),
    end: db.prepare("UPDATE x_pays SET state = ?, why = ?, changed_at = ? WHERE id = ? AND state IN ('ask', 'wait')"),
    flying: db.prepare("SELECT * FROM x_pays WHERE state = 'sent' ORDER BY changed_at LIMIT 60"),
    waiting: db.prepare("SELECT * FROM x_pays WHERE state = 'wait' AND to_x = ?"),
    stale: db.prepare("SELECT * FROM x_pays WHERE (state = 'ask' AND changed_at < ?) OR (state = 'wait' AND at < ?)"),
    answered: db.prepare('UPDATE x_pays SET answer = ? WHERE id = ?'),
    toldLately: db.prepare("SELECT COUNT(*) n FROM x_deposits WHERE x_id = ? AND told LIKE '%w%' AND since > ?"),
    ofDeposit: db.prepare('SELECT * FROM x_pays WHERE chain_id = ? AND deposit = ?'),
    openOf: db.prepare("SELECT id FROM x_pays WHERE from_user = ? AND state IN ('ask', 'wait')"),
    dep: db.prepare(
      "INSERT INTO x_deposits (chain_id, id, sender, x_id, token, raw, since, state, ready_at, claim_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(chain_id, id) DO UPDATE SET sender = excluded.sender, token = excluded.token, raw = excluded.raw, since = excluded.since, told = CASE WHEN x_deposits.x_id = excluded.x_id THEN x_deposits.told ELSE '' END, x_id = excluded.x_id, state = excluded.state, ready_at = excluded.ready_at, claim_to = excluded.claim_to"
    ),
    depOne: db.prepare('SELECT * FROM x_deposits WHERE chain_id = ? AND id = ?'),
    depOpen: db.prepare('SELECT id FROM x_deposits WHERE chain_id = ? AND state IN (1, 2) AND id > ? ORDER BY id LIMIT 400'),
    depFor: db.prepare('SELECT * FROM x_deposits WHERE x_id = ? AND state IN (1, 2) ORDER BY since'),
    depBy: db.prepare('SELECT * FROM x_deposits WHERE sender = ? AND state IN (1, 2) ORDER BY since DESC LIMIT 100'),
    depHash: db.prepare('UPDATE x_deposits SET hash = ?, hash_at = ? WHERE chain_id = ? AND id = ?'),
    depTold: db.prepare('UPDATE x_deposits SET told = told || ? WHERE chain_id = ? AND id = ?'),
    depDue: db.prepare('SELECT * FROM x_deposits WHERE state = 2 AND ready_at < ? AND hash_at < ? LIMIT 20'),
    depOld: db.prepare("SELECT * FROM x_deposits WHERE state = 1 AND since < ? AND told NOT LIKE '%o%' LIMIT 50"),
    autoAdd: db.prepare('INSERT OR REPLACE INTO x_autos (user_id, chain_id, token, at) VALUES (?, ?, ?, ?)'),
    autoAll: db.prepare('SELECT * FROM x_autos WHERE user_id = ?'),
    autoDel: db.prepare('DELETE FROM x_autos WHERE user_id = ? AND chain_id = ? AND token = ?'),
    accept: db.prepare('INSERT INTO risk_acceptances (user_id, kind, version, at) VALUES (?, ?, ?, ?)'),
    accepted: db.prepare('SELECT at FROM risk_acceptances WHERE user_id = ? AND kind = ? AND version = ? ORDER BY at DESC LIMIT 1'),
    spent: db.prepare('SELECT * FROM x_spent WHERE day = ?'),
    spend: db.prepare(
      'INSERT INTO x_spent (day, usd, txs, reads, answers) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET usd = usd + excluded.usd, txs = txs + excluded.txs, reads = reads + excluded.reads, answers = answers + excluded.answers'
    ),
    get: db.prepare('SELECT value FROM x_state WHERE name = ?'),
    put: db.prepare('INSERT INTO x_state (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value'),
    del: db.prepare('DELETE FROM x_state WHERE name = ?'),
    secret: db.prepare("SELECT value FROM app_secrets WHERE name = 'x_account'"),
    keep: db.prepare(
      "INSERT INTO app_secrets (name, value) VALUES ('x_account', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value"
    ),
    drop: db.prepare("DELETE FROM app_secrets WHERE name = 'x_account'"),
    hush: db.prepare('INSERT OR IGNORE INTO x_quiet (x_id, at) VALUES (?, ?)'),
    unhush: db.prepare('DELETE FROM x_quiet WHERE x_id = ?'),
    hushed: db.prepare('SELECT 1 FROM x_quiet WHERE x_id = ?'),
    sign: db.prepare('INSERT OR REPLACE INTO x_signed (mark, at) VALUES (?, ?)'),
    signed: db.prepare('SELECT 1 FROM x_signed WHERE mark = ?'),
    purgeSigned: db.prepare('DELETE FROM x_signed WHERE at < ?'),
    purge: db.prepare('DELETE FROM x_posts WHERE at < ?'),
    purgeMoves: db.prepare(
      'DELETE FROM x_moves WHERE at < ?1 AND (NOT EXISTS (SELECT 1 FROM x_links l WHERE l.x_id = x_moves.x_id) OR EXISTS (SELECT 1 FROM x_moves n WHERE n.x_id = x_moves.x_id AND n.rowid > x_moves.rowid AND n.at < ?1))'
    ), // the last owner stays known as long as the account is linked: that is what shows, one day, that it changed hands
    ownMoves: db.prepare(
      'INSERT INTO x_moves (x_id, user_id, at) SELECT x_id, user_id, linked_at FROM x_links l WHERE NOT EXISTS (SELECT 1 FROM x_moves m WHERE m.x_id = l.x_id)'
    ),
  };
  q.ownMoves.run();
  const get = (k) => {
    const r = q.get.get(k);
    return r ? r.value : null;
  };
  const put = (k, v) => q.put.run(k, String(v));
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const spentNow = () => q.spent.get(day()) || { usd: 0, txs: 0, reads: 0, answers: 0 };
  let keys = null;
  let keyError = null;
  try {
    keys = loadKeys(keysFile);
  } catch (e) {
    keyError = e.message;
    console.error(e.message);
  }
  const chain = makeChain({
    chainById,
    contracts: keys ? conf.contracts : {},
    rules: conf.rules || {},
    keys: keys || loadKeys(null),
    RPC,
    coinUsd,
    networks: nets,
    dayUsd: conf.dayUsd,
    now,
    ...(tick ? { tick } : {}),
    spend: { today: () => spentNow().usd, add: (usd) => q.spend.run(day(), usd, 1, 0, 0) },
  });
  // Solana answers the same questions as the other networks (lib/xpay/solana.js), under the number 501
  const sol = makeSolana({
    db,
    net: solana,
    program: keys ? conf.solana : '',
    keys: keys || loadKeys(null),
    RPC,
    coinUsd,
    dayUsd: conf.dayUsd,
    now,
    ...(conf.solTokens ? { tokens: conf.solTokens } : {}),
    ...(tick ? { tick } : {}),
    spend: { today: () => spentNow().usd, add: (usd) => q.spend.run(day(), usd, 1, 0, 0) },
  });
  const on = (id) => (id === SOL ? sol : chain);
  const everywhere = () => [...chain.ids(), ...sol.ids()];
  const walletOf = (id, u) => (u ? (id === SOL ? u.sol_address : u.address) : null) || null;
  const alike = (id, a, b) => (id === SOL ? String(a) === String(b) : String(a).toLowerCase() === String(b).toLowerCase()); // the letters of a Solana address matter
  const byWallet = {
    evm: db.prepare('SELECT id FROM users WHERE address = ? COLLATE NOCASE AND parent_id IS NULL'),
    sol: db.prepare('SELECT id FROM users WHERE sol_address = ? AND parent_id IS NULL'),
  };
  const ownerOf = (id, address) => (id === SOL ? byWallet.sol : byWallet.evm).get(address);
  const ready = () => x.ready() && !keyError;
  const running = () => ready() && get('switch') !== 'off'; // the admin's switch stops everything at once, except what people do with their own keys
  const lim = limiter(90, MIN);
  const slow = limiter(12, MIN);
  // one X account, one wallet: the main one of the account (lib/wallets.js). Never an imported wallet, whose key may live elsewhere too
  const gate = (req, res, next) => {
    if (!ready()) return fail(res, 404, 'Payments by tweet are not switched on yet.');
    if (req.user.parent_id) return fail(res, 403, 'Payments by tweet use your main wallet. Choose it at the top of the page.');
    if (!lim.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
    lim.hit(req.user.id);
    return next();
  };
  // an unexpected error is answered in one line, and never stops the site
  const safe = (h) => async (req, res, next) => {
    try {
      await h(req, res, next);
    } catch (e) {
      console.error('payments by post', req.path, e.message);
      if (!res.headersSent) fail(res, 500, 'Something went wrong on our side. Try again in a moment.');
    }
  };
  const netName = (id) => (id === SOL ? 'Solana' : id === BTC ? 'Bitcoin' : (nets[id] || chainById(id) || {}).name || 'its network');
  const money = (r) =>
    r.raw && r.symbol
      ? `${fromRaw(r.raw, r.decimals)} ${r.symbol}`
      : `${r.amount} ${r.unit === 'USD' ? 'dollars' : r.unit === 'SATS' ? 'sats' : r.unit}`;
  const tell = (user, code, data, link = '/app/x') => {
    if (user) alerts.tell(user, code, data, link).catch(() => {});
  };
  const tellAdmin = (code, data) => {
    const once = `told-${code}-${data.network || ''}`;
    if (Number(get(once) || 0) > now() - DAY) return;
    put(once, now());
    for (const u of db.prepare('SELECT id, email FROM users').all()) if (isAdmin(u)) tell(u.id, code, data, '/app');
  };

  // ---------------------------------------------------------------- our own account on X
  const bot = () => {
    const r = q.secret.get();
    if (!r) return null;
    try {
      return JSON.parse(r.value);
    } catch {
      return null;
    }
  };
  let refreshing = null;
  /** A valid access to our account. X gives a new "refresh" each time and forgets the old one: it is written down before anything else. */
  async function botToken() {
    const b = bot();
    if (!b) throw new Error('not connected');
    if (b.exp > now() + 2 * MIN) return b.access;
    refreshing =
      refreshing ||
      (async () => {
        try {
          const t = await x.refresh(b.refresh);
          q.keep.run(
            JSON.stringify({ ...b, access: t.access, refresh: t.refresh || b.refresh, exp: t.exp, scope: t.scope || b.scope || '' })
          );
          q.del.run('x-error');
          return t.access;
        } catch (e) {
          if (e.status === 400 || e.status === 401 || e.status === 403) {
            put('x-lost', now());
            put('x-error', `X no longer accepts our access (${e.message}). Connect the account again.`);
            tellAdmin('x_account', {});
          }
          throw e;
        } finally {
          refreshing = null;
        }
      })();
    return refreshing;
  }
  const lost = () => {
    const b = bot();
    return !b || Number(get('x-lost') || 0) > (b.since || 0);
  };
  /** neither to someone who told us to stop, nor to a post that pays one */
  const quiet = (...ids) => ids.some((id) => id && q.hushed.get(String(id)));
  /** Who else a post names, in memory only: our answer must not call them (X calls everyone a post names, unless told not to). */
  const crowd = new Map();
  function names(post, first, b) {
    const l = [...new Set(((post.entities || {}).mentions || []).map((m) => String((m || {}).id || '')))].filter(
      (id) => isId(id) && id !== b.id && id !== String(post.author_id)
    );
    if (l.length) {
      if (crowd.size > 5000) crowd.delete(crowd.keys().next().value);
      crowd.set(first, l.slice(0, 11));
    }
  }
  /** One answer to one post, when nothing forbids it. Never blocks a payment. */
  async function say(postId, author, code, data) {
    try {
      const spare = [...(crowd.get(postId) || []), (data || {}).other].filter(Boolean);
      if (spare.length > 10) return null; // a post that names a crowd gets no answer
      if (
        quiet(author, (data || {}).other) ||
        !running() ||
        lost() ||
        spentNow().answers >= LIMITS.answersAll ||
        q.told.get(author, now() - DAY).n >= LIMITS.answers
      )
        return null;
      const text = answer(code, { ref: String(postId).slice(-5), ...data });
      if (!text) return null;
      q.spend.run(day(), 0, 0, 0, 1);
      const row = db.prepare('SELECT result FROM x_posts WHERE post_id = ?').get(postId);
      if (row && !row.result.endsWith('+')) q.result.run(`${row.result}+`, postId);
      return await x.answer(await botToken(), postId, text, spare);
    } catch (e) {
      put('x-error', `Answer not sent: ${e.message}`);
      return null;
    }
  }

  /** One post with its picture when X lets us send one, else one or two posts. The same rules as any answer. words: () -> { alone, two }; draw: () -> the picture, or null */
  async function send(postId, author, words, draw, other = null) {
    try {
      const spare = [...(crowd.get(postId) || []), other].filter(Boolean);
      if (spare.length > 10) return null;
      const full = () =>
        quiet(author, other) ||
        !running() ||
        lost() ||
        spentNow().answers >= LIMITS.answersAll ||
        q.told.get(author, now() - DAY).n >= LIMITS.answers;
      if (full()) return null;
      const t = await words();
      const said = () => {
        q.spend.run(day(), 0, 0, 0, 1);
        const row = db.prepare('SELECT result FROM x_posts WHERE post_id = ?').get(postId);
        if (row && !row.result.endsWith('+')) q.result.run(`${row.result}+`, postId);
      };
      let media = null;
      if (draw && /\bmedia\.write\b/.test((bot() || {}).scope || '')) {
        try {
          media = await x.upload(await botToken(), draw());
        } catch (e) {
          put('x-error', `Picture not sent: ${e.message}`);
        }
      }
      if (media) {
        said();
        return await x.answer(await botToken(), postId, t.alone, spare, media);
      }
      let id = null;
      for (const text of t.two) {
        if (id && full()) break;
        said();
        id = await x.answer(await botToken(), postId, text, spare);
      }
      return id;
    } catch (e) {
      put('x-error', `Answer not sent: ${e.message}`);
      return null;
    }
  }

  /** The analysis of a token (lib/analysis.js). asked: the question in the words of its author, when Claude may write the answer (lib/xpay/talk.js) */
  const show = (postId, author, a, other = null, asked = null) =>
    send(
      postId,
      author,
      async () => {
        const ref = String(postId).slice(-5);
        const t = Words.posts(a, { ref, now: now() });
        const own = asked && talk() ? await talk().write(asked.post, asked.above, t.two.join('\n'), ref) : null;
        return own ? { alone: own, two: [own] } : t;
      },
      () => Card.token(Words.picture(a, now())),
      other
    );

  // ---------------------------------------------------------------- who is who
  const linked = (xId) => {
    const l = q.byX.get(xId);
    const u = l && q.user.get(l.user_id);
    return u ? { ...l, user: u } : null;
  };
  /** since when an X account belongs to another wallet than before (null: it never changed) */
  const movedAt = (xId) => q.movedAt.get(xId).at || null; // the first link of its present owner after the last one of anybody else, however many times it was undone and done again

  // ---------------------------------------------------------------- stocks: Robinhood's official list, and what the contract accepts of it
  const stockOn = !!(stocks && stocks.enabled && chainById(stocks.chainId));
  const stockList = () => (stockOn ? stocks.list() : []);
  const stockAt = (unit) => stockList().find((t) => t.symbol === unit) || null;
  let known = { list: null, get: null };
  const stockNames = () => {
    const l = stockList();
    if (known.list !== l) known = { list: l, get: stockWords(l) };
    return known.get;
  };
  const loadStocks = async (only) => {
    if (!stockOn) return;
    await stocks.registry();
    await chain.loadCaps(stocks.chainId, only ? [only] : stockList().map((t) => t.address));
  };
  /** dollars for one unit of a coin or a stock, or null. Never a price older than 10 minutes, nor of a stock whose trading is stopped: amounts are worked out of it */
  const FRESH = 10 * MIN;
  async function priceOf(unit) {
    const s = stockAt(unit);
    if (s) {
      const all = await stocks.prices();
      const p = all.byAddr.get(s.address.toLowerCase());
      return p && p.usd > 0 && !p.halted && !(Date.now() - all.good > FRESH) ? p.usd : null;
    }
    const c =
      unit === 'SOL'
        ? solana
        : unit === 'BTC' || unit === 'SATS'
          ? bitcoin
          : ORDER.map((id) => (id === SOL || id === BTC ? null : chainById(id)))
              .concat(Object.keys(nets).map((id) => chainById(Number(id))))
              .find((n) => n && n.symbol === unit);
    const p = c ? await coinUsd(c, FRESH) : null;
    return p > 0 ? (unit === 'SATS' ? p / 1e8 : p) : null;
  }
  /** "10" dollars of something worth `price`: "0.070853", never more than asked, six digits that count */
  function inUnits(dollars, price, unit) {
    const n = Number(dollars) / price;
    if (!(n > 0) || !Number.isFinite(n)) return null;
    const d = unit === 'SATS' ? 0 : Math.min(8, Math.max(0, 5 - Math.floor(Math.log10(n))));
    const v = (Math.floor(n * 10 ** d * (1 + 1e-12)) / 10 ** d).toFixed(d);
    return /[1-9]/.test(v) ? v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : null;
  }

  // ---------------------------------------------------------------- where an amount can be paid
  function assets(unit, net) {
    const out = [];
    const add = (id, t) => {
      if (
        (net === null || net === undefined || net === id) &&
        (unit === 'USD' ? STABLE.includes(t.symbol.toUpperCase()) : unit === 'SATS' ? t.symbol === 'BTC' : t.symbol.toUpperCase() === unit)
      )
        out.push({ id, token: t.address, symbol: t.symbol, decimals: t.decimals });
    };
    for (const [k, n] of Object.entries(nets)) if (chainById(Number(k))) for (const t of n.tokens) add(Number(k), t);
    const s = stockAt(unit);
    if (s && (net === null || net === undefined || net === stocks.chainId))
      out.push({ id: stocks.chainId, token: s.address, symbol: s.symbol, decimals: s.decimals, stock: true });
    if (solana) {
      add(SOL, { symbol: 'SOL', address: 'native', decimals: 9 });
      for (const t of solana.tokens || []) add(SOL, { symbol: t.symbol, address: t.mint, decimals: t.decimals });
    }
    if (bitcoin) add(BTC, { symbol: 'BTC', address: 'native', decimals: 8 });
    const rank = (a) => {
      const i = ORDER.indexOf(a.id);
      return (i < 0 ? 0 : i + 1) * 10 + (STABLE.includes(a.symbol) ? STABLE.indexOf(a.symbol) : 0);
    };
    return out.sort((a, b) => rank(a) - rank(b));
  }
  const rawOf = (row, a) => (row.unit === 'SATS' ? (/^\d+$/.test(row.amount) ? BigInt(row.amount) : null) : toRaw(row.amount, a.decimals));
  /** What this payment is, on this network and with this coin: a transfer to a wallet, or a deposit for an X account. null: not possible. */
  function plan(row, a) {
    const raw = rawOf(row, a);
    if (raw === null || raw <= 0n) return null;
    const to = linked(row.to_x);
    const wallet = to && (a.id === SOL ? to.user.sol_address : a.id === BTC ? to.user.btc_address : to.user.address);
    if (wallet) return { ...a, raw, kind: 'direct', to: wallet, toUser: to.user.id };
    if (a.id === SOL && sol.at(SOL) && !to) {
      const me = walletOf(SOL, q.user.get(row.from_user));
      const c = sol.cap(SOL, a.token);
      return me && (!c || c.on)
        ? { ...a, raw, kind: 'deposit', contract: sol.at(SOL), deposit: sol.addressOf(me, row.post_id), xId: row.to_x, post: row.post_id }
        : null;
    }
    if (a.id === SOL || a.id === BTC || !chain.at(a.id) || to || (a.stock && !(chain.cap(a.id, a.token) || {}).on)) return null;
    return {
      ...a,
      raw,
      kind: 'deposit',
      contract: chain.at(a.id),
      data: ABI.encodeFunctionData('deposit', [row.to_x, a.token, raw, row.post_id]),
      value: a.token === ZeroAddress ? raw : 0n,
    };
  }
  const plans = (row) =>
    assets(row.unit, row.net)
      .map((a) => plan(row, a))
      .filter(Boolean);

  // ---------------------------------------------------------------- reading posts
  const REF = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const newRef = () => Array.from(crypto.randomBytes(7), (b) => REF[b % REF.length]).join('');
  /** One post, once. An edited post keeps the number of its first version: it is not read again. */
  async function take(post) {
    const b = bot();
    if (!b) return 'none';
    const first =
      Array.isArray(post.edit_history_tweet_ids) && isId(String(post.edit_history_tweet_ids[0]))
        ? String(post.edit_history_tweet_ids[0])
        : String(post.id);
    if (!q.seen.run(first, String(post.author_id), now(), 'reading').changes) return 'seen';
    names(post, first, b);
    const note = (r) => {
      q.result.run(r, first);
      return r;
    };
    const w = wish(post, b);
    if (w) {
      if (w === 'stop') q.hush.run(String(post.author_id), now());
      else q.unhush.run(String(post.author_id));
      return note(w);
    }
    const above = (post.referenced_tweets || []).filter((t) => t && t.type === 'replied_to').map((t) => String(t.id));
    if (now() - timeOf(first) <= DAY && above.length && drops.hand(post, above)) return note('hand'); // an answer under an envelope
    const about = asksToken(post, b);
    if (about)
      return now() - timeOf(first) > DAY
        ? note('late')
        : checkToken(post, first, note, { ...about, asked: { post: wholeText(post), above: '' } }).catch(() => note('nocheck-x'));
    const gift = asksDrop(post, b);
    if (gift) {
      if (now() - timeOf(first) > DAY) return note('late');
      const who = linked(String(post.author_id));
      if (!who) {
        note('nolink');
        if (q.told.get(String(post.author_id), now() - DAY).n < 1) say(first, String(post.author_id), 'nolink');
        return 'nolink';
      }
      if (gift.worth) {
        const px = await priceOf(gift.unit).catch(() => null);
        const v = px ? inUnits(gift.amount, px, gift.unit) : null;
        if (!v) {
          note('unclear-price');
          say(first, who.x_id, 'price', { unit: gift.unit });
          return 'unclear-price';
        }
        gift.amount = v;
      }
      return drops.prepare(gift, who, first, note);
    }
    const r = read(post, b, { stocks: stockNames() });
    if (r.kind === 'none') return now() - timeOf(first) > DAY ? note('none') : anything(post, first, note).catch(() => note('talk-lost'));
    const age = now() - timeOf(first);
    if (age > DAY) return note('late');
    // in a conversation, X puts our name in front of every answer: unless its author typed it, only a clear order counts. We do not interrupt people who talk
    if (
      (post.referenced_tweets || []).some((t) => t && t.type === 'replied_to') &&
      !(r.kind === 'pay' && r.strict) &&
      !(await typed(post).catch(() => false))
    )
      return note('chat');
    const from = linked(String(post.author_id));
    if (!from) {
      note('nolink');
      if (r.kind === 'pay' && q.told.get(String(post.author_id), now() - DAY).n < 1) say(first, String(post.author_id), 'nolink');
      return 'nolink';
    }
    if (r.kind === 'unclear') {
      note(`unclear-${r.why}`);
      if (q.told.get(from.x_id, now() - DAY).n < 5) say(first, from.x_id, r.why);
      return `unclear-${r.why}`;
    }
    const to = { id: r.to.id, handle: r.to.handle };
    if (!to.id) {
      try {
        to.id = (await x.byName(await botToken(), to.handle)).id;
      } catch {
        note('unclear-who');
        say(first, from.x_id, 'who');
        return 'unclear-who';
      }
      if (to.id === from.x_id) return note('unclear-self');
      if (to.id === b.id) return note('unclear-bot');
    }
    q.setHandle.run(to.handle, to.id, to.handle); // names change, numbers do not
    if (r.worth) {
      const px = await priceOf(r.unit).catch(() => null);
      const amount = px ? inUnits(r.amount, px, r.unit) : null;
      if (!amount) {
        note('unclear-price');
        say(first, from.x_id, 'price', { unit: r.unit });
        return 'unclear-price';
      }
      r.amount = amount;
    } // "$10 of NVDA", at the price of now
    if (stockAt(r.unit)) await loadStocks(stockAt(r.unit).address).catch(() => {});
    if (q.open.get(from.user_id).n >= LIMITS.open) return note('toomany');
    const row = { from_user: from.user_id, to_x: to.id, unit: r.unit, net: r.net, amount: r.amount, post_id: first };
    const all = assets(r.unit, r.net);
    if (!all.length) {
      note('unclear-net');
      const dollar =
        r.net && DOLLARS.includes(r.unit)
          ? unitsList()
              .filter((u) => u.on.includes(r.net))
              .map((u) => u.symbol)
              .find((s) => DOLLARS.includes(s))
          : null;
      say(first, from.x_id, r.net ? 'net' : 'money', { unit: r.unit === 'USD' ? 'dollars' : r.unit, net: netName(r.net), dollar });
      return 'unclear-net';
    }
    if (all.every((a) => rawOf(row, a) === null)) {
      note('unclear-amount');
      say(first, from.x_id, 'amount');
      return 'unclear-amount';
    }
    const target = linked(to.id);
    const possible = plans(row).length > 0;
    let ref = newRef();
    while (db.prepare('SELECT 1 FROM x_pays WHERE ref = ?').get(ref)) ref = newRef();
    const { lastInsertRowid } = q.add.run(
      ref,
      first,
      from.user_id,
      from.x_id,
      from.handle,
      to.id,
      to.handle,
      target ? target.user_id : null,
      r.amount,
      r.unit,
      r.net,
      possible ? 'ask' : 'wait',
      null,
      now(),
      now()
    );
    const id = Number(lastInsertRowid);
    if (!possible) {
      note('wait');
      const p = q.pay.get(id);
      say(first, from.x_id, 'wait', { other: to.id, ref, amount: money(p), from: from.handle, to: to.handle });
      tell(from.user_id, 'x_wait', { amount: money(p), handle: to.handle });
      if (target) tell(target.user_id, 'x_open', { amount: money(p), handle: from.handle, network: netName(all[0].id) });
      return 'wait';
    }
    note('ask');
    let why = null;
    if (from.mode === 'auto') {
      why = await autoPay(id, post, r, from, age).catch((e) => {
        console.error('payments by post', e.message);
        return 'silent';
      });
      if (!why) {
        note('auto');
        return 'auto';
      }
    }
    if (q.pay.get(id).state === 'ask') {
      q.ask.run(why, now(), id);
      tell(from.user_id, why ? 'x_ask_why' : 'x_ask', { amount: money(q.pay.get(id)), handle: to.handle });
    }
    return 'ask';
  }

  // ---------------------------------------------------------------- "check", "$PEPE?": what is this token worth looking at? For anyone, linked or not
  const checksBy = db.prepare("SELECT COUNT(*) n FROM x_posts WHERE author = ? AND at > ? AND result LIKE 'check%'");
  const checksAll = db.prepare("SELECT COUNT(*) n FROM x_posts WHERE at > ? AND result LIKE 'check%'");
  const wholeText = (p) =>
    `${(p.note_tweet || {}).text || p.text || ''} ${[...((p.entities || {}).urls || []), ...(((p.note_tweet || {}).entities || {}).urls || [])].map((u) => (u && (u.unwound_url || u.expanded_url)) || '').join(' ')}`;
  /** the address is in the post, else in the one it answers or quotes. By its name when there is no address: our own token first, then the largest one of that name. Never "safe". It costs us one to three cents: so many a day, per person and in all */
  async function checkToken(post, first, note, about = { names: [], strict: true }) {
    // our own token, said to us without a question, is a greeting: no answer (about.bare). In a conversation, a question counts only when its author typed our name
    const author = String(post.author_id);
    if (!tokens || !running() || lost() || quiet(author)) return note('nocheck-off');
    if (checksAll.get(now() - DAY).n >= conf.dayChecks || checksBy.get(author, now() - DAY).n >= LIMITS.checks) return note('nocheck-many');
    const b = bot();
    const refs = (post.referenced_tweets || []).filter((t) => t && ['replied_to', 'quoted'].includes(t.type));
    const [own] = tokens.find(wholeText(post));
    let address = own || about.address || null;
    let other = about.other || null;
    let name = about.names[0] || null;
    const inTalk = refs.some((t) => t.type === 'replied_to');
    const mine = analysis && analysis.own ? analysis.own() : null;
    if (
      about.bare &&
      mine &&
      ((name && String(mine.symbol).toUpperCase() === name) || (own && String(mine.address).toLowerCase() === own.toLowerCase()))
    )
      return note('chat');
    if (!about.strict && inTalk && !(await typed(post).catch(() => false))) return note('nocheck-chat');
    for (const t of about.read ? [] : refs) {
      // the post above: is our name there because X added it, and what does it sell?
      if ((address || name) && (t.type === 'quoted' || !about.strict)) continue;
      const p = await x.post(await botToken(), String(t.id));
      if (!p) continue;
      const ours = String(p.author_id) === b.id;
      if (
        t.type === 'replied_to' &&
        !own &&
        (ours ||
          ((p.entities || {}).mentions || []).some(
            (m) => m && (String(m.id) === b.id || String(m.username).toLowerCase() === b.handle.toLowerCase())
          ))
      )
        return note('nocheck-chat');
      if (!ours && !other) other = String(p.author_id);
      if (!address && !name) {
        [address] = tokens.find(wholeText(p));
        const l = address ? [] : cashtags(wholeText(p));
        if (l.length === 1) [name] = l;
      }
    }
    const tell2 = (word, code, data) => {
      note(word);
      say(first, author, code, { ...data, ...(other && other !== author ? { other } : {}) });
      return word;
    };
    let coin = null;
    if (!address && name && analysis) {
      const n = await analysis.named(name).catch(() => null);
      if (!n) return tell2('check-name', 'checkname', { name });
      address = n.address || null;
      coin = n.coin || null;
      if (!address && coin) {
        const c = await analysis.coin(coin, n.own !== false).catch(() => null);
        if (!c) return tell2('check-lost', 'checklost', { token: `$${name}` });
        note('check-coin');
        await show(first, author, c, other !== author ? other : null, about.asked);
        return 'check-coin';
      }
    }
    if (!address) return tell2('check-no', 'checkno');
    const short = `${address.slice(0, 6)}…${address.slice(-4)}`;
    const a = analysis ? await analysis.analyse(address, coin).catch(() => null) : null;
    if (a && a.found && (a.mark || a.stock)) {
      const word = `check-${a.level === 'unknown' ? 'lost' : a.word}`;
      if (a.level !== 'unknown') {
        note(word);
        await show(first, author, a, other !== author ? other : null, about.asked);
        return word;
      }
    }
    const v = await tokens.check(address).catch(() => null);
    if (!v || v.level === 'unknown') return tell2('check-lost', 'checklost', { token: short });
    if (!v.found) return tell2('check-where', 'checkwhere', { token: short });
    return tell2(`check-${v.level}`, 'check', { token: short, net: v.network, level: v.level, notes: found(v.notes) });
  }

  // ---------------------------------------------------------------- any other question: "how is the market?", "worth it?" under a post, "and its liquidity?" under our own answer (lib/xpay/talk.js)
  const talksBy = db.prepare("SELECT COUNT(*) n FROM x_posts WHERE author = ? AND at > ? AND result LIKE 'talk%' AND result LIKE ?");
  const talksAll = db.prepare("SELECT COUNT(*) n FROM x_posts WHERE at > ? AND result LIKE 'talk%+'");
  /** Claude says what its author needs, our program answers. Nothing that costs before we know that somebody speaks to us: in a conversation, our name was typed by its author, or the post answers one of ours */
  async function anything(post, first, note) {
    const author = String(post.author_id);
    const t = talk();
    if (!t || !t.on() || !running() || lost() || quiet(author)) return note('none');
    if (
      talksAll.get(now() - DAY).n >= conf.dayTalks ||
      talksBy.get(author, now() - DAY, 'talk%+').n >= LIMITS.talks ||
      talksBy.get(author, now() - DAY, 'talk%').n >= LIMITS.sorts
    )
      return note('none-many');
    const b = bot();
    const text = wholeText(post);
    if (text.replace(/https?:\/\/\S+|@\w+|[^\p{L}]/gu, '').length < 3) return note('none');
    const refs = (post.referenced_tweets || []).filter((r) => r && ['replied_to', 'quoted'].includes(r.type));
    let above = '';
    let other = null;
    const found2 = tokens ? tokens.find(text) : [];
    let address = found2[0] || null;
    for (const r of refs.slice(0, 2)) {
      const p = await x.post(await botToken(), String(r.id));
      if (!p) {
        if (r.type === 'replied_to') return note('none');
        continue;
      }
      const ours = String(p.author_id) === b.id;
      const calls = ((p.entities || {}).mentions || []).some(
        (m) => m && (String(m.id) === b.id || String(m.username).toLowerCase() === b.handle.toLowerCase())
      );
      if (r.type === 'replied_to' && !ours && calls) return note('chat');
      if (!ours && !other) other = String(p.author_id);
      const said = wholeText(p);
      above = `${above}${above ? '\n' : ''}${said}`;
      if (!address && tokens && !ours) [address = null] = tokens.find(said);
    }
    const w = await t.need(text, above);
    if (!w || w.kind === 'none') return note('talk-none');
    const asked = { post: text, above };
    const away = other && other !== author ? other : null;
    if (w.kind === 'token')
      return checkToken(post, first, note, {
        names: w.names,
        strict: true,
        read: true,
        address: w.names.length && !found2.length && !above.toUpperCase().includes(w.names[0]) ? null : address,
        other,
        asked,
      }); // an address is the one that is written, never one that Claude gives
    const ref = first.slice(-5);
    const r = await t.say(w, text, ref);
    if (!r) return note('talk-lost');
    note(`talk-${w.kind}`);
    await send(
      first,
      author,
      async () => {
        const own = await t.write(text, above, r.facts, ref);
        return { alone: own || r.text, two: [own || r.text] };
      },
      r.market ? () => Card.market(talkPicture(r.market, now())) : null,
      away
    );
    return `talk-${w.kind}`;
  }

  // ---------------------------------------------------------------- who is paid: someone known, a new person, or a name that looks like another one (twins.js)
  const paidTo = db.prepare(
    "SELECT to_x id, to_handle handle, MAX(at) at FROM x_pays WHERE from_user = ?1 AND state IN ('sent', 'paid', 'held', 'done') GROUP BY to_x ORDER BY at DESC LIMIT 500"
  );
  const paidBy = db.prepare(
    "SELECT from_x id, from_handle handle, MAX(at) at FROM x_pays WHERE to_user = ?1 AND from_user != ?1 AND state IN ('paid', 'done') GROUP BY from_x ORDER BY at DESC LIMIT 500"
  );
  /** the X accounts that this person knows: those they paid, those who paid them, their own, ours */
  function circle(userId) {
    const l = paidTo.all(userId).map((p) => ({ ...p, how: 'paid' }));
    const have = new Set(l.map((p) => p.id));
    for (const p of paidBy.all(userId)) if (!have.has(p.id)) l.push({ ...p, how: 'got' });
    const me = q.link.get(userId);
    if (me) l.push({ id: me.x_id, handle: me.handle, how: 'me' });
    const b = bot();
    if (b) l.push({ id: b.id, handle: b.handle, how: 'us' });
    return l;
  }
  const faces = new Map();
  let facesOf = { day: '', n: 0 };
  const FACES = 100; // looked up at X, $0.01 each: so many a day, and kept a day
  async function face(xId) {
    const h = faces.get(xId);
    if (h && now() - h.at < DAY) return h.v;
    if (facesOf.day !== day()) facesOf = { day: day(), n: 0 };
    if (facesOf.n >= FACES || !bot() || lost()) return null;
    facesOf.n += 1;
    const v = await x.about(await botToken(), xId).catch(() => null);
    if (v) {
      q.spend.run(day(), 0, 0, 10, 0);
      if (faces.size > 2000) faces.clear();
      faces.set(xId, { at: now(), v });
    }
    return v;
  }
  async function whoIs(row) {
    const l = circle(row.from_user);
    const t = twin(row.to_handle, row.to_x, l);
    const first = !l.some((p) => p.id === row.to_x && p.how === 'paid');
    const f = first ? await face(row.to_x).catch(() => null) : null;
    return {
      first,
      ...(t ? { twin: { handle: t.handle, how: t.how, at: t.at || null } } : {}),
      ...(f
        ? {
            name: f.name,
            since: f.since,
            followers: f.followers,
            ...(f.handle.toLowerCase() !== row.to_handle.toLowerCase() ? { renamed: f.handle } : {}),
          }
        : {}),
    };
  }

  // ---------------------------------------------------------------- payments without confirmation
  /** Did the author type our name, or did X add it because we already take part in that conversation? (reads the post answered, $0.005) */
  async function typed(post) {
    const parent = (post.referenced_tweets || []).find((r) => r && r.type === 'replied_to');
    if (!parent) return true;
    const b = bot();
    if (String(post.in_reply_to_user_id) === b.id) return false;
    const p = await x.post(await botToken(), String(parent.id));
    if (!p) return false;
    return (
      String(p.author_id) !== b.id &&
      !((p.entities || {}).mentions || []).some((m) => String(m.id) === b.id || String(m.username).toLowerCase() === b.handle.toLowerCase())
    );
  }
  /** Pays at once, or says in one word why its author has to confirm. */
  async function autoPay(id, post, r, from, age) {
    if (!running()) return 'stopped';
    if (!r.whole) return 'words';
    if (age > 10 * MIN) return 'late';
    if (!(await may(q.user.get(from.user_id), 'post').catch(() => true))) return 'door'; // it waits on its author's page, and nothing is lost
    const row = q.pay.get(id);
    const moved = movedAt(row.to_x);
    if (moved && moved > now() - 2 * DAY) return 'moved';
    if (twin(row.to_handle, row.to_x, circle(from.user_id))) return 'twin';
    if (q.autos24.get(from.user_id, now() - DAY).n >= LIMITS.auto) return 'many';
    if (!q.accepted.get(from.user_id, 'x-auto', RISK_VERSION)) return 'place';
    // two ways to leave without asking: the rule inside its author's own address (lib/xpay/all.js), then the permission given to our contract
    const allowed = q.autoAll.all(from.user_id);
    const spots = plans(row)
      .filter((p) => p.id !== BTC && on(p.id).at(p.id))
      .flatMap((p) => [
        ...(all.has(from.user_id, p.id) ? [{ ...p, own: true }] : []),
        ...(allowed.some((a) => a.chain_id === p.id && a.token.toLowerCase() === p.token.toLowerCase()) ? [p] : []),
      ]);
    if (!spots.length) return 'place';
    if (!(await typed(post).catch(() => false))) return 'thread';
    let why = null;
    const no = (w) => {
      if (!why || why === 'silent') why = w;
    };
    /** the permission given to our contract, or the pocket: null when it holds for this payment, else one word */
    const given = async (C, p, who) => {
      const a = await C.auto(p.id, who, p.token).catch(() => null);
      if (!a) return 'silent';
      if (!a.on || a.xId !== from.x_id) return 'place';
      const pocket = p.id === SOL && p.token === 'native';
      if (p.raw > a.each || p.raw > a.today || (p.raw > a.total && !pocket)) return 'limit';
      // the contract counts by days that begin with a first payment: at the turn of one, almost twice the limit could leave in 24 hours. We count the last 24 hours, always
      if (q.autoDay.all(from.user_id, p.id, p.token, id, now() - DAY).reduce((x, r) => x + BigInt(r.raw), p.raw) > a.daily) return 'limit';
      if (p.raw > a.have && !pocket) return 'balance';
      if (p.id === SOL) {
        // there, a tweet must be newer than the last one paid, and opening an account for someone costs a little SOL of the pocket
        if (BigInt(row.post_id) < BigInt(a.lastPost)) return 'late';
        const cost = await sol.opening(p).catch(() => null);
        if (cost === null) return 'silent';
        if (a.pocket < cost + (p.token === 'native' ? p.raw : 0n)) return 'pocket';
      }
      return (await C.budgetLeft(p.id, p.token)
        .then((n) => p.raw > n)
        .catch(() => false))
        ? 'busy'
        : null;
    };
    for (const p of spots) {
      const C = on(p.id);
      const who = walletOf(p.id, from.user);
      const st = await C.status(p.id).catch(() => null);
      if (!st) {
        no('silent');
        continue;
      }
      if (!st.open) {
        no('paused');
        continue;
      }
      if (p.stock) await chain.loadCaps(p.id, [p.token]).catch(() => {});
      const cap = C.cap(p.id, p.token);
      if (!cap || !cap.on || p.raw > cap.each || (p.kind === 'deposit' && p.raw < cap.least)) {
        no('cap');
        continue;
      }
      const rule = p.own ? await all.straight(p, from).catch(() => ({ why: 'silent' })) : { why: await given(C, p, who) };
      if (rule.why) {
        no(rule.why);
        continue;
      }
      const over = await all.check(from.user_id, p, id);
      if (over) {
        no(over);
        continue;
      }
      signing(p.id, `pay|${row.post_id}`);
      const leave = {
        maxUsd: p.id === 1 ? 0.5 : 0.1,
        before: (hash, signed) => {
          if (
            !q.leave.run(p.id, p.token, p.symbol, p.decimals, String(p.raw), p.kind, 1, hash, signed, null, p.toUser || null, now(), id)
              .changes
          )
            throw Object.assign(new Error('already sent'), { why: 'gone' });
        },
      };
      const call =
        p.id === SOL
          ? sol.payIx({
              from: who,
              fromX: from.x_id,
              to: p.kind === 'direct' ? p.to : null,
              toX: row.to_x,
              token: p.token,
              amount: p.raw,
              post: row.post_id,
            })
          : null;
      const order = {
        from: from.user.address,
        fromX: from.x_id,
        to: p.kind === 'direct' ? p.to : ZeroAddress,
        toX: row.to_x,
        token: p.token,
        amount: p.raw,
        post: row.post_id,
      };
      try {
        if (p.id === SOL) await sol.send(call, leave);
        else
          await chain.send(p.id, await (p.own ? chain.hub.payCall(p.id, order, rule.line, rule.proof) : chain.payCall(p.id, order)), leave);
      } catch (e) {
        if (e.why === 'gone') return null;
        if (e.why === 'empty') tellAdmin('x_tank', { network: netName(p.id) });
        if (e.why === 'PostDone' && (p.id !== SOL || (await sol.postDone(SOL, who, row.post_id).catch(() => false)))) {
          q.leave.run(p.id, p.token, p.symbol, p.decimals, String(p.raw), p.kind, 1, null, null, null, p.toUser || null, now(), id);
          q.state.run('paid', null, now(), id, 'sent');
          return null;
        } // the contract already paid this post
        if (q.pay.get(id).hash) {
          q.ask.run('failed', now(), id);
          return 'failed';
        } // signed, then refused by the network: never tried elsewhere, its author decides
        no(
          {
            OverLimit: 'limit',
            AutoOff: 'place',
            RuleOff: 'place',
            NotInRule: 'place',
            NotObeying: 'place',
            Busy: 'busy',
            TransferFailed: 'balance',
            Closed: 'paused',
            PostDone: 'late',
            rent: 'cap',
            silent: 'silent',
          }[e.why] || 'fee'
        );
        continue;
      }
      settle(q.pay.get(id)).catch(() => {});
      return null;
    }
    return why || 'place';
  }

  // ---------------------------------------------------------------- a transaction left: what became of it
  const busy = new Set();
  async function settle(row, ms = 45_000) {
    if (!row || row.state !== 'sent' || busy.has(row.id)) return;
    busy.add(row.id);
    try {
      if (row.chain_id === SOL) {
        const w = row.auto && ms ? await sol.wait(row.hash, row.signed, ms) : null;
        const v = w
          ? w.ok
            ? { confirmationStatus: 'confirmed' }
            : { err: w.err }
          : ((await RPC.call(solana, 'getSignatureStatuses', [[row.hash], { searchTransactionHistory: true }], 8000)).value || [])[0];
        if (v && v.err) {
          q.ask.run('failed', now(), row.id);
          if (row.auto) tell(row.from_user, 'x_ask_why', { amount: money(row), handle: row.to_handle });
          return;
        }
        if (!v && row.auto && row.signed && now() - row.changed_at < 2 * MIN) sol.again(row.signed);
        if (!v && now() - row.changed_at > 5 * MIN) q.ask.run('lost', now(), row.id);
        if (!v || v.confirmationStatus === 'processed') return; // a Solana transaction cannot arrive after a few minutes
        if (row.kind === 'direct') return void finished(row, 'paid');
        const me = walletOf(SOL, q.user.get(row.from_user));
        const d = await sol.depositOf(me, row.post_id);
        if (d) {
          await copy(SOL, [d.id]);
          return void finished(row, 'held', d.id);
        }
        if (now() - row.changed_at > 2 * MIN) {
          const e = await sol.ending(sol.addressOf(me, row.post_id), Math.floor(row.changed_at / 1000) - 120);
          if (e) q.state.run(e.state === 4 ? 'back' : 'done', null, now(), row.id, 'sent');
        }
        return; // it came and it is already gone
      }
      if (row.chain_id === BTC) {
        const s = await btcApi.status(row.hash).catch(() => null);
        if (s && s.confirmed) finished(row, 'paid');
        return;
      }
      const r = row.auto
        ? await chain.wait(row.chain_id, row.hash, ms)
        : await RPC.call(chainById(row.chain_id), 'eth_getTransactionReceipt', [row.hash], 8000);
      if (!r) {
        if (row.auto && row.signed && now() - row.changed_at > MIN) await chain.again(row.chain_id, row.signed);
        else if (!row.auto && row.nonce !== null && now() - row.changed_at > 3 * MIN) {
          const u = q.user.get(row.from_user);
          const n = Number(await RPC.call(chainById(row.chain_id), 'eth_getTransactionCount', [u.address, 'latest'], 8000));
          if (n > row.nonce && !(await RPC.call(chainById(row.chain_id), 'eth_getTransactionReceipt', [row.hash], 8000)))
            q.ask.run('lost', now(), row.id);
        } // another transaction took its place
        // never seen by the network after an hour: it did not leave
        if (
          q.pay.get(row.id).state === 'sent' &&
          now() - row.changed_at > HOUR &&
          !(await RPC.call(chainById(row.chain_id), 'eth_getTransactionByHash', [row.hash], 8000))
        )
          q.ask.run('lost', now(), row.id);
        return;
      }
      if (r.status !== '0x1') {
        q.ask.run('failed', now(), row.id);
        tell(row.from_user, 'x_ask_why', { amount: money(row), handle: row.to_handle });
        return;
      }
      if (row.kind === 'direct') return void finished(row, 'paid');
      const e = chain
        .events(row.chain_id, r)
        .find((l) => l.name === 'Deposited' && String(l.args.xId) === row.to_x && String(l.args.amount) === row.raw);
      if (!e) return void q.ask.run('failed', now(), row.id);
      if (!(await copy(row.chain_id, [Number(e.args.id)])).has(Number(e.args.id))) return;
      finished(row, 'held', Number(e.args.id)); // not there yet for the server that answered: next round
    } finally {
      busy.delete(row.id);
    }
  }
  function finished(row, state, deposit = null) {
    if (!q.state.run(state, deposit, now(), row.id, 'sent').changes) return;
    used(row.from_user, 'post', row.ref);
    const d = { amount: money(row), handle: row.to_handle, network: netName(row.chain_id) };
    if (row.auto) tell(row.from_user, state === 'held' ? 'x_paid_held' : 'x_paid', d);
    if (state === 'paid' && row.to_user) tell(row.to_user, 'x_got', { ...d, handle: row.from_handle }, '/app');
    say(row.post_id, row.from_x, state === 'held' ? 'held' : 'paid', {
      other: row.to_x,
      ref: row.ref,
      amount: money(row),
      from: row.from_handle,
      to: row.to_handle,
      net: netName(row.chain_id),
    }).then((a) => {
      if (a) q.answered.run(a, row.id);
    });
  }

  // ---------------------------------------------------------------- money waiting in the contract
  const tokenOf = (id, address) =>
    on(id)
      .tokens(id)
      .find((t) => t.address.toLowerCase() === String(address).toLowerCase()) ||
    (stockOn && stocks.find(id, address)) ||
    null;
  /** copies deposits from the blockchain, and tells people what changed. Returns the ones that were really there: a server of the network that is late knows nothing of the last ones yet */
  async function copy(id, list) {
    const seen = new Set();
    if (!list.length) return seen;
    for (const d of await on(id).deposits(id, list)) {
      if (d.state === 0) continue;
      seen.add(d.id);
      const old = q.depOne.get(id, d.id);
      if (d.gone) {
        if (!old || old.state > 2) continue;
        Object.assign(d, { sender: old.sender, xId: old.x_id, token: old.token, raw: old.raw, since: old.since, readyAt: old.ready_at });
      }
      if (id === SOL && (d.state === 2 || d.state === 3) && d.claimTo && !ours(id, `claim|${d.xId}|${d.claimTo}`)) {
        const once = `told|${d.address}|${d.state}|${d.claimTo}`;
        if (!ours(id, once)) {
          signing(id, once);
          trip(id, `claim of the money number ${d.id}`);
        }
      } // the alarm (below)
      q.dep.run(
        id,
        d.id,
        id === SOL ? d.sender : d.sender.toLowerCase(),
        d.xId,
        d.token,
        String(d.raw),
        d.since,
        d.state,
        d.readyAt,
        d.claimTo
      );
      const t = tokenOf(id, d.token);
      const amount = t ? `${fromRaw(d.raw, t.decimals)} ${t.symbol}` : '?';
      const p = q.ofDeposit.get(id, d.id);
      const from = ownerOf(id, d.sender);
      const who = p ? p.to_handle : null;
      const network = netName(id);
      if (d.state === 1) {
        const to = linked(d.xId);
        const cur = old || q.depOne.get(id, d.id);
        if (to && t && !String(cur.told).includes('w')) {
          const many = q.toldLately.get(d.xId, now() - DAY).n >= LIMITS.waiting;
          q.depTold.run('w', id, d.id);
          if (!many) tell(to.user_id, p ? 'x_waiting' : 'x_waiting_anon', { amount, handle: p ? p.from_handle : '', network });
        }
      }
      if (old && old.state !== d.state) {
        if (d.state === 2 && from && who) tell(from.id, 'x_big', { amount, handle: who });
        if (d.state === 3) {
          if (p) q.state.run('done', null, now(), p.id, 'held');
          if (from && who) tell(from.id, 'x_claimed', { amount, handle: who });
          if (old.state === 2) {
            const to = linked(d.xId);
            if (to) tell(to.user_id, 'x_arrived', { amount, network }, '/app');
          }
        }
        if (d.state === 4 && p) q.state.run('back', null, now(), p.id, 'held');
      }
    }
    return seen;
  }
  const turn = new Map(); // so many deposits that they are read again 400 at a time: each in its turn, nobody can push the others out
  async function sync(id) {
    if (id === SOL) return syncSolana();
    const n = await chain.count(id);
    const last = Number(get(`scan-${id}`) || 0);
    const fresh = [];
    for (let i = last + 1; i <= n && fresh.length < 200; i += 1) fresh.push(i);
    const seen = await copy(id, fresh);
    let done = last;
    while (seen.has(done + 1)) done += 1;
    if (done > last) put(`scan-${id}`, done); // never past one that was not seen: it is asked again next time
    const open = q.depOpen.all(id, turn.get(id) || 0).map((r) => r.id);
    turn.set(id, open.length === 400 ? open[399] : 0);
    await copy(
      id,
      open.filter((i) => !fresh.includes(i))
    );
    return undefined;
  }
  let scanned = 0;
  /** Solana: everything the contract holds every three minutes, when a server answers that question; in between, what is known */
  async function syncSolana() {
    let seen = null;
    if (now() - scanned > 3 * MIN) {
      seen = await sol.all();
      if (seen) scanned = now();
    }
    const open = q.depOpen.all(SOL, turn.get(SOL) || 0).map((r) => r.id);
    turn.set(SOL, open.length === 400 ? open[399] : 0);
    await copy(SOL, [...new Set([...open, ...(seen ? seen.deposits.map((d) => d.id) : [])])]);
    for (const a of seen ? seen.autos : []) {
      // the alarm: the last tweet that each person paid must be one that this server ordered. A number that ends with 22 zeros is only a moment, written when they switched it on
      const p = a.lastPost;
      if (BigInt(p) % 4194304n === 0n || now() - timeOf(p) > 80 * DAY || ours(SOL, `pay|${p}`)) continue;
      const once = `told|${a.person}|${p}`;
      if (!ours(SOL, once)) {
        signing(SOL, once);
        trip(SOL, `payment of the tweet ${p}`);
      }
    }
    const st = await sol.status(SOL);
    if (st.next && st.next !== sol.attester) tellAdmin('x_key', { network: netName(SOL) });
    if (seen) put(`watched-${SOL}`, now());
  }

  // ---------------------------------------------------------------- the alarm
  // Every claim and every payment without confirmation needs a statement of this server, and each statement leaves a mark here before it is
  // used. One seen on the blockchain without a mark means that the key was stolen: everything is paused at once (the contract lets our second
  // key do that, and only that). Then nothing can leave any more, and every sender can take their money back.
  const mark = (id, what) =>
    crypto
      .createHmac('sha256', keys ? keys.attester : 'none')
      .update(`${id}|${what}`.toLowerCase())
      .digest('hex')
      .slice(0, 40);
  const signing = (id, what) => q.sign.run(mark(id, what), now());
  const ours = (id, what) => !!q.signed.get(mark(id, what));
  const WATCHED = ['Paid', 'Claimed', 'ClaimStarted', 'AttesterProposed', 'AttesterIs'].map((e) => ABI.getEvent(e).topicHash);
  async function watch(id) {
    const c = chainById(id);
    const hex = (n) => `0x${n.toString(16)}`;
    const head = Math.max(0, Number(await RPC.call(c, 'eth_blockNumber', [], 8000)) - 5);
    let last = Number(get(`seen-${id}`) || 0);
    if (!last) {
      last = head;
      put(`seen-${id}`, head);
    }
    const ask = (to) =>
      RPC.call(
        c,
        'eth_getLogs',
        [
          {
            address: chain.hub.at(id) ? [chain.at(id), chain.hub.at(id)] : chain.at(id),
            fromBlock: hex(Math.max(0, last - 60)),
            toBlock: hex(to),
            topics: [WATCHED],
          },
        ],
        9000
      ); // a few blocks twice: one server of the network can be behind another
    for (let i = 0; i < 6 && last < head; i += 1) {
      let to = Math.min(head, last + 1500);
      let logs;
      try {
        logs = await ask(to);
      } catch {
        to = Math.min(head, last + 30);
        logs = await ask(to);
      }
      const began = new Set(); // some servers only answer for 100 blocks at a time
      for (const raw of logs) {
        const [l] = chain.events(id, { logs: [raw] });
        if (!l) continue;
        const once = `told|${raw.transactionHash}|${raw.logIndex}`;
        const a = l.args;
        if (l.name === 'ClaimStarted') began.add(Number(a.id));
        const d = l.name === 'Claimed' ? q.depOne.get(id, Number(a.id)) : null;
        if (
          l.name === 'Paid'
            ? !ours(id, `pay|${a.post}`)
            : l.name === 'ClaimStarted'
              ? !ours(id, `claim|${a.xId}|${a.to}`)
              : l.name === 'Claimed' && !began.has(Number(a.id)) && !(d && d.ready_at) && !ours(id, `claim|${a.xId}|${a.to}`)
        )
          if (!ours(id, once)) {
            signing(id, once);
            trip(id, l.name === 'Paid' ? `payment of the tweet ${a.post}` : `claim of the money number ${a.id}`);
          }
        if (l.name.startsWith('Attester') && a.attester !== ZeroAddress && a.attester !== chain.attester)
          tellAdmin('x_key', { network: netName(id) });
      }
      last = to;
      put(`seen-${id}`, to);
    }
    put(`watched-${id}`, now());
  }
  function trip(id, what) {
    if (get('alarm')) return;
    put('alarm', JSON.stringify({ at: now(), network: netName(id), what, done: [] }));
    put('switch', 'off');
    console.error(`payments by post: ALARM on ${netName(id)}: ${what} was not ordered by this server. Pausing everything.`);
    tellAdmin('x_alarm', { network: netName(id) });
    shut().catch(() => {});
  }
  /** the contract is paused: whoever has money waiting there can take it back now, and is told so once */
  const waitingOn = db.prepare("SELECT * FROM x_deposits WHERE chain_id = ? AND state IN (1, 2) AND told NOT LIKE '%s%'");
  function tellSenders(id) {
    for (const d of waitingOn.all(id)) {
      const u = ownerOf(id, d.sender);
      const v = depView(d);
      q.depTold.run('s', id, d.id);
      if (u && v.amount) tell(u.id, 'x_safe', { amount: `${v.amount} ${v.symbol}`, network: netName(id) });
    }
  }
  /** pauses the contract on every network, again and again until it is done once everywhere */
  const alarm = () => {
    try {
      return JSON.parse(get('alarm'));
    } catch {
      return null;
    }
  };
  let shutting = false;
  async function shut() {
    const a = alarm();
    if (!a || shutting) return;
    shutting = true;
    try {
      await Promise.all(
        everywhere()
          .filter((id) => !a.done.includes(id))
          .map(async (id) => {
            try {
              let st = await on(id).status(id, true);
              if (!st.paused) {
                if (id === SOL) {
                  const r = await sol.send(sol.pauseIx(), { maxUsd: 2, urgent: true });
                  await sol.wait(r.hash, r.raw);
                } else {
                  const r = await chain.send(id, { to: chain.at(id), data: ABI.encodeFunctionData('pause') }, { maxUsd: 2, urgent: true });
                  await chain.wait(id, r.hash);
                }
                st = await on(id).status(id, true);
              }
              if (st.paused) {
                a.done.push(id);
                await sync(id).catch(() => {});
                tellSenders(id);
              }
            } catch (e) {
              put('x-error', `Could not pause on ${netName(id)}: ${e.message}`);
            }
          })
      );
      if (get('alarm')) put('alarm', JSON.stringify(a));
    } finally {
      shutting = false;
    }
  }
  const depView = (d, me) => {
    const t = tokenOf(d.chain_id, d.token);
    const p = q.ofDeposit.get(d.chain_id, d.id);
    return {
      chainId: d.chain_id,
      id: d.id,
      token: d.token,
      symbol: t ? t.symbol : '?',
      decimals: t ? t.decimals : 18,
      raw: d.raw,
      amount: t ? fromRaw(d.raw, t.decimals) : null,
      since: d.since,
      state: d.state,
      readyAt: d.ready_at || null,
      mine: d.state === 2 && !!me && alike(d.chain_id, d.claim_to, walletOf(d.chain_id, me)),
      ...(d.chain_id === SOL ? { address: (sol.row(d.id) || {}).address || null } : {}),
      busy: d.hash_at > now() - 2 * MIN,
      handle: p ? p.from_handle : null,
      toHandle: p ? p.to_handle : null,
      sender: d.sender,
      xId: d.x_id,
    };
  };

  // ---------------------------------------------------------------- what runs by itself
  let polling = false;
  let calmUntil = 0;
  let trouble = 0;
  let mute = 0;
  let tankAt = 0;
  /** once an hour: the coin that pays our fees was there, and is almost gone */
  async function tanks() {
    for (const id of everywhere()) {
      const [have, usd] = await Promise.all(
        id === SOL
          ? [sol.balance(SOL, 'native', sol.relayer), coinUsd(solana)]
          : [chain.balance(id, ZeroAddress, chain.relayer), coinUsd(chainById(id))]
      ).catch(() => [null, null]);
      if (have === null || !usd) continue;
      const v = (Number(have) / (id === SOL ? 1e9 : 1e18)) * usd;
      if (v >= 0.3) put(`tank-${id}`, 'ok');
      else if (v < 0.15 && get(`tank-${id}`)) {
        q.del.run(`tank-${id}`);
        tellAdmin('x_tank', { network: netName(id) });
      }
    }
  }
  async function poll() {
    if (polling || !running() || lost() || now() < calmUntil) return 0;
    // X makes us pay for each tweet we read, and anybody can mention us thousands of times: there is an end to it, each day
    const most = conf.dayReads || 5000;
    if (spentNow().reads >= most) {
      tellAdmin('x_reads', { n: most });
      return 0;
    }
    polling = true;
    let n = 0;
    try {
      const b = bot();
      const token = await botToken();
      if (stockOn) await stocks.registry();
      const from = Math.max(Number(get('read-to')) || now() - 10 * MIN, now() - 6 * HOUR);
      const all = [];
      let page = null;
      for (let i = 0; i < 5 && spentNow().reads + all.length < most; i += 1) {
        const r = await x.mentions(token, b.id, { since: idAt(from - 2 * MIN), page });
        all.push(...r.posts);
        if (!r.next) break;
        page = r.next;
      }
      put('x-read', now());
      q.del.run('x-error');
      trouble = 0;
      mute = 0;
      all.sort((a, c) => (BigInt(a.id) < BigInt(c.id) ? -1 : 1));
      for (const p of all) {
        const r = await take(p).catch((e) => {
          console.error('payments by post', e.message);
          db.prepare("DELETE FROM x_posts WHERE post_id = ? AND result = 'reading'").run(String(p.id));
          return 'error';
        });
        if (r !== 'seen') {
          n += 1;
          q.spend.run(day(), 0, 0, 1, 0);
        }
      }
      if (all.length) put('read-to', Math.max(from, timeOf(String(all[all.length - 1].id))));
    } catch (e) {
      const b = bot();
      if (e.status === 401 && b) q.keep.run(JSON.stringify({ ...b, exp: 0 }));
      /* refused before its time: ask for another one */ trouble += 1;
      calmUntil = e.until || now() + Math.min(5 * MIN, 5000 * 2 ** trouble);
      if (!lost()) {
        put('x-error', e.message);
        mute = mute || now();
        if (now() - mute > 15 * MIN) tellAdmin('x_silent', { why: e.message });
      }
    } finally {
      polling = false;
    }
    return n;
  }
  /** payments that waited for something that is there now: a wallet on that network, or a contract that keeps the money meanwhile */
  const asleep = db.prepare("SELECT * FROM x_pays WHERE state = 'wait' ORDER BY id DESC LIMIT 300");
  function wake() {
    for (const r of asleep.all())
      if (plans(r).length && q.ask.run(null, now(), r.id).changes) tell(r.from_user, 'x_ask', { amount: money(r), handle: r.to_handle });
  }
  let turning = false;
  let slowAt = 0;
  async function round() {
    if (turning || !ready()) return;
    turning = true;
    try {
      await Promise.all(q.flying.all().map((r) => settle(r, 0).catch(() => {})));
      if (now() - slowAt < 45_000) return;
      slowAt = now();
      if (now() - tankAt > HOUR) {
        tankAt = now();
        await tanks().catch(() => {});
      }
      if (get('alarm')) await shut();
      await loadStocks().catch(() => {});
      await Promise.all(
        everywhere().map(async (id) => {
          if (id !== SOL) await watch(id).catch(() => {});
          await sync(id).catch(() => {});
        })
      );
      for (const r of q.stale.all(now() - 3 * DAY, now() - 30 * DAY)) q.end.run('old', null, now(), r.id);
      if (running()) wake();
      if (running())
        for (const d of q.depDue.all(now() - 5000, now() - 10 * MIN)) {
          q.depHash.run(null, now(), d.chain_id, d.id);
          const r = await relay(
            d.chain_id,
            d.chain_id === SOL
              ? sol.finishIx({ address: (sol.row(d.id) || {}).address, claimTo: d.claim_to, sender: d.sender, token: d.token })
              : { to: chain.at(d.chain_id), data: ABI.encodeFunctionData('finish', [d.id]) },
            [d]
          ).catch(() => null);
          if (r) {
            if (d.chain_id === SOL) await sol.wait(r.hash, r.raw);
            else await chain.wait(d.chain_id, r.hash);
            await copy(d.chain_id, [d.id]).catch(() => {});
          }
        }
      for (const d of q.depOld.all(now() - 30 * DAY)) {
        q.depTold.run('o', d.chain_id, d.id);
        const v = depView(d);
        const u = ownerOf(d.chain_id, d.sender);
        if (u && v.toHandle) tell(u.id, 'x_free', { amount: `${v.amount} ${v.symbol}`, handle: v.toHandle });
      }
      await drops.round().catch((e) => console.error('envelopes', e.message));
      q.purge.run(now() - 30 * DAY);
      q.purgeMoves.run(now() - 90 * DAY);
      q.purgeSigned.run(now() - 90 * DAY);
    } finally {
      turning = false;
    }
  }
  /** pays the network fee of a claim when it is small compared with the money claimed */
  async function relay(id, call, list) {
    const c = id === SOL ? solana : chainById(id);
    const coin = await coinUsd(c).catch(() => null);
    let worth = 0;
    for (const d of list) {
      const t = tokenOf(id, d.token);
      if (!t) continue;
      const v = Number(fromRaw(d.raw, t.decimals));
      worth += STABLE.includes(t.symbol.toUpperCase())
        ? v
        : v * ((d.token === ZeroAddress || d.token === 'native' ? coin : await priceOf(t.symbol).catch(() => null)) || 0);
    }
    const most = { maxUsd: Math.max(0.03, Math.min(0.5, worth * 0.03)) };
    try {
      return await (id === SOL ? sol.send(call, most) : chain.send(id, call, most));
    } catch (e) {
      if (e.why === 'empty') tellAdmin('x_tank', { network: netName(id) });
      throw e;
    }
  }

  // ---------------------------------------------------------------- linking an X account
  const doors = new Map(); // state -> { user, session, verifier, bot, at }
  const door = (req, isBot) => {
    for (const [k, v] of doors) if (v.at < now() - 10 * MIN || (v.user === req.user.id && v.bot === isBot)) doors.delete(k);
    if (doors.size > 5000) doors.clear();
    const d = x.door({ redirect, bot: isBot });
    doors.set(d.state, { user: req.user.id, session: req.tokenHash, verifier: d.verifier, bot: isBot, at: now() });
    return d.url;
  };
  function closeOpen(userId, why) {
    for (const { id } of q.openOf.all(userId)) q.end.run('no', why, now(), id);
  }
  function link(userId, who) {
    const old = q.byX.get(who.id);
    const mine = q.link.get(userId);
    if (old && old.user_id === userId) {
      q.setHandle.run(who.handle, who.id, who.handle);
      return;
    }
    db.exec('BEGIN');
    try {
      if (old) q.unlink.run(old.user_id);
      if (mine) q.unlink.run(userId);
      q.setLink.run(userId, who.id, who.handle, now());
      q.moved.run(who.id, userId, now());
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    if (old) {
      closeOpen(old.user_id, 'unlinked');
      tell(old.user_id, 'x_moved', { handle: who.handle });
    }
    if (mine) closeOpen(userId, 'unlinked');
    // payments that waited for this account
    for (const r of q.waiting.all(who.id))
      if (plans(r).length) {
        q.ask.run(null, now(), r.id);
        tell(r.from_user, 'x_linked', { amount: money(r), handle: who.handle });
      }
  }
  app.get(
    '/x/callback',
    safe(async (req, res) => {
      const state = String(req.query.state || '');
      const d = doors.get(state);
      doors.delete(state);
      const to = (r) => res.redirect(`/app/x?x=${r}`);
      res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      if (!ready()) return res.redirect('/app');
      if (req.account) req.user = req.account;
      if (!req.user) return res.redirect('/login'); // opened in another browser: nothing is linked, because we cannot know whose wallet this is
      if (!d || d.at < now() - 10 * MIN || d.user !== req.user.id || d.session !== req.tokenHash) return to('expired');
      if (req.query.error || typeof req.query.code !== 'string' || req.query.code.length > 2000) return to('refused');
      if (d.bot && !isAdmin(req.user)) return to('refused');
      let t;
      let who;
      try {
        t = await x.exchange(req.query.code, d.verifier, redirect);
        who = await x.me(t.access);
      } catch (e) {
        put('x-error', `Linking: ${e.message}`);
        return to('failed');
      }
      if (d.bot) {
        if (who.handle.toLowerCase() !== conf.handle.toLowerCase() || !t.refresh) {
          x.revoke(t.access).catch(() => {});
          return to('wrong');
        }
        q.keep.run(
          JSON.stringify({ id: who.id, handle: who.handle, access: t.access, refresh: t.refresh, exp: t.exp, scope: t.scope, since: now() })
        );
        q.del.run('x-lost');
        q.del.run('x-error');
        if (!get('read-to')) put('read-to', now());
        log(req.user.id, 'admin_action', req);
        return to('connected');
      }
      x.revoke(t.access).catch(() => {}); // we know who it is: we keep no access to anyone's account
      const b = bot();
      if (who.handle.toLowerCase() === conf.handle.toLowerCase() || (b && b.id === who.id)) return to('ours');
      link(req.user.id, who);
      log(req.user.id, 'x_linked', req);
      return to('linked');
    })
  );
  app.post('/api/x/link', needUser, gate, (req, res) => {
    if (!slow.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
    slow.hit(req.user.id);
    if (!running()) return fail(res, 503, 'Payments by tweet are paused. Try again later.');
    return res.json({ url: door(req, false) });
  });
  app.post('/api/x/unlink', needUser, gate, (req, res) => {
    if (q.link.get(req.user.id)) {
      q.unlink.run(req.user.id);
      closeOpen(req.user.id, 'unlinked');
      log(req.user.id, 'x_unlinked', req);
    }
    res.json({ ok: true });
  });

  /** public answers under this person's tweets, on or off (the same as writing "stop" or "start" to our account) */
  app.post('/api/x/answers', needUser, gate, (req, res) => {
    const l = q.link.get(req.user.id);
    if (!l) return fail(res, 400, 'Link your X account first.');
    if ((req.body || {}).on === true) q.unhush.run(l.x_id);
    else q.hush.run(l.x_id, now());
    return res.json({ ok: true });
  });

  // ---------------------------------------------------------------- what the pages ask
  const payView = (r, me) => ({
    ref: r.ref,
    dir: r.from_user === me ? 'out' : 'in',
    amount: r.amount,
    unit: r.unit,
    net: r.net,
    chainId: r.chain_id,
    token: r.token,
    symbol: r.symbol,
    sent: r.raw && r.symbol ? fromRaw(r.raw, r.decimals) : null,
    handle: r.from_user === me ? r.to_handle : r.from_handle,
    xId: r.from_user === me ? r.to_x : r.from_x,
    state: r.state,
    why: r.why,
    auto: !!r.auto,
    quiet: quiet(r.from_x, r.to_x),
    kind: r.kind,
    hash: r.hash,
    deposit: r.deposit,
    post: `https://x.com/i/status/${r.post_id}`,
    at: r.at,
  });
  app.get('/api/x/summary', needUser, (req, res) => {
    if (!ready() || req.user.parent_id) return res.json({ on: false });
    const l = q.link.get(req.user.id);
    const wait = l
      ? q.depFor
          .all(l.x_id)
          .filter((d) => d.state === 1)
          .map((d) => depView(d))
      : [];
    return res.json({
      on: true,
      linked: !!l,
      auto: !!l && l.mode === 'auto',
      own: all.where(req.user).some((w) => w.own),
      ask: db.prepare("SELECT COUNT(*) n FROM x_pays WHERE from_user = ? AND state = 'ask'").get(req.user.id).n,
      waiting: wait.map((d) => ({ amount: d.amount, symbol: d.symbol, chainId: d.chainId, token: d.token })),
    });
  });
  app.get(
    '/api/x/state',
    needUser,
    gate,
    safe(async (req, res) => {
      const l = q.link.get(req.user.id);
      const u = q.user.get(req.user.id);
      const soon = (p) =>
        Promise.race([
          p,
          new Promise((y) => {
            setTimeout(y, 4000, null).unref();
          }),
        ]); // a slow network does not hold the page
      const list = await Promise.all(
        everywhere().map(async (id) => {
          const C = on(id);
          const st = await soon(C.status(id).catch(() => null));
          return {
            id,
            contract: C.at(id),
            open: !!(st && st.open),
            known: !!st,
            tokens: C.tokens(id).map((t) => {
              const c = st && st.caps[t.address.toLowerCase()];
              return {
                symbol: t.symbol,
                address: t.address,
                decimals: t.decimals,
                on: !!(c && c.on),
                least: c ? String(c.least) : null,
                each: c ? String(c.each) : null,
                instant: c ? String(c.instant) : null,
              };
            }),
          };
        })
      );
      res.json({
        handle: conf.handle,
        running: running() && !lost(),
        risk: RISK_VERSION,
        link: l ? { xId: l.x_id, handle: l.handle, mode: l.mode, at: l.linked_at, answers: !quiet(l.x_id) } : null,
        address: u.address,
        nets: list,
        units: unitsList(),
        pays: q.mine
          .all(u.id)
          .map((r) => payView(r, u.id))
          .concat(q.got.all(u.id, u.id).map((r) => payView(r, u.id)))
          .sort((a, b) => b.at - a.at),
        claims: l ? q.depFor.all(l.x_id).map((d) => depView(d, u)) : [],
        mine: [...q.depBy.all(u.address.toLowerCase()), ...(u.sol_address ? q.depBy.all(u.sol_address) : [])]
          .filter((d) => !drops.isSeat(d.x_id))
          .map((d) => depView(d, u)),
      });
    })
  );
  /** the Stock Tokens that a tweet can send, with their price and what the contract accepts */
  app.get(
    '/api/x/stocks',
    needUser,
    gate,
    safe(async (req, res) => {
      if (!stockOn) return res.json({ list: [] });
      await loadStocks().catch(() => {});
      const px = await stocks.prices().catch(() => null);
      const names = stockNames();
      return res.json({
        chainId: stocks.chainId,
        list: stockList().map((t) => {
          const c = chain.cap(stocks.chainId, t.address);
          const p = px && px.byAddr.get(t.address.toLowerCase());
          return {
            symbol: t.symbol,
            word: names(t.symbol) ? t.symbol : `$${t.symbol}`,
            name: t.company,
            address: t.address,
            decimals: t.decimals,
            usd: p ? p.usd : null,
            on: !!(c && c.on),
            least: c ? String(c.least) : null,
            each: c ? String(c.each) : null,
            instant: c ? String(c.instant) : null,
          };
        }),
      });
    })
  );
  const unitsList = () => {
    const s = new Map();
    for (const [k, n] of Object.entries(nets))
      if (chainById(Number(k))) for (const t of n.tokens) s.set(t.symbol, [...(s.get(t.symbol) || []), Number(k)]);
    if (solana) for (const sym of ['SOL', ...(solana.tokens || []).map((t) => t.symbol)]) s.set(sym, [...(s.get(sym) || []), SOL]);
    if (bitcoin) s.set('BTC', [BTC]);
    return [...s].map(([symbol, on]) => ({ symbol, on: on.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)) }));
  };

  // an automatic payment that left and failed: until its statement has expired, someone who saw it could still use it. No second payment before.
  const hot = (r) => {
    const end = r.changed_at + (r.chain_id === SOL ? 2 : 9) * MIN;
    return r.auto && r.hash && end > now() ? end : null;
  }; // on Solana it is dead after half a minute
  /** the ways to pay what a post asks, the best one first: enough money, then the cheapest network */
  app.get(
    '/api/x/pay/:ref',
    needUser,
    gate,
    safe(async (req, res) => {
      const row = q.byRef.get(String(req.params.ref), req.user.id);
      if (!row) return fail(res, 404, 'This payment does not exist.');
      if (row.state !== 'ask') return res.json({ pay: payView(row, req.user.id), ways: [] });
      if (
        row.auto &&
        row.hash &&
        (await (
          row.chain_id === SOL ? sol.postDone(SOL, walletOf(SOL, req.user), row.post_id) : chain.postDone(row.chain_id, row.post_id)
        ).catch(() => true))
      ) {
        q.leave.run(
          row.chain_id,
          row.token,
          row.symbol,
          row.decimals,
          row.raw,
          row.kind,
          1,
          row.hash,
          row.signed,
          null,
          row.to_user,
          now(),
          row.id
        );
        return res.json({ pay: payView(q.pay.get(row.id), req.user.id), ways: [] });
      } // it did leave by itself after all
      if (hot(row)) return res.json({ pay: payView(row, req.user.id), ways: [], until: hot(row) });
      const u = q.user.get(req.user.id);
      const moved = movedAt(row.to_x);
      const who = whoIs(row).catch(() => null);
      const ways = await Promise.all(
        plans(row).map(async (p) => {
          const evm = p.id !== SOL && p.id !== BTC;
          let have = null;
          let coin = null;
          let problem = null;
          try {
            if (evm) {
              [have, coin] = await Promise.all([chain.balance(p.id, p.token, u.address), chain.balance(p.id, ZeroAddress, u.address)]);
            } else if (p.id === SOL && u.sol_address) {
              coin = await sol.balance(SOL, 'native', u.sol_address);
              if (p.token === 'native') have = coin;
            }
          } catch {
            /* unknown: the page says so */
          }
          if (p.kind === 'deposit') {
            const C = on(p.id);
            const st = await C.status(p.id).catch(() => null);
            if (p.stock) await chain.loadCaps(p.id, [p.token]).catch(() => {});
            const c = st && C.cap(p.id, p.token);
            if (!st || !st.open || !c || !c.on) problem = 'paused';
            else if (p.raw > c.each) problem = 'most';
            else if (p.raw < c.least) problem = 'least';
            if (c) p.cap = { least: String(c.least), each: String(c.each) };
          }
          if (evm && have !== null && have < p.raw) problem = problem || 'balance';
          if (evm && have !== null && p.token === ZeroAddress && have <= p.raw) problem = problem || 'balance';
          if (!evm && have !== null && have <= p.raw) problem = problem || 'balance';
          return {
            chainId: p.id,
            token: p.token,
            symbol: p.symbol,
            decimals: p.decimals,
            raw: String(p.raw),
            kind: p.kind,
            to: p.to || null,
            contract: p.contract || null,
            ...(p.deposit ? { deposit: p.deposit, xId: p.xId, post: p.post } : {}),
            data: p.data || null,
            value: String(p.value || (p.kind === 'direct' && p.token === ZeroAddress ? p.raw : 0n)),
            have: have === null ? null : String(have),
            coin: coin === null ? null : String(coin),
            cap: p.cap || null,
            problem,
          };
        })
      );
      const score = (w) =>
        w.problem === 'balance' ? 2 : w.problem ? 3 : w.have === null && w.chainId !== SOL && w.chainId !== BTC ? 1 : 0;
      ways.sort((a, b) => score(a) - score(b));
      return res.json({ pay: payView(row, req.user.id), ways, moved: moved && moved > now() - 7 * DAY ? moved : null, who: await who });
    })
  );
  app.post('/api/x/pay/:ref/no', needUser, gate, (req, res) => {
    const row = q.byRef.get(String(req.params.ref), req.user.id);
    if (!row) return fail(res, 404, 'This payment does not exist.');
    q.end.run('no', null, now(), row.id);
    return res.json({ ok: true });
  });

  /** Called by the relays of server.js before a transaction signed in the browser leaves: it must be exactly the payment confirmed, and it leaves once. */
  function leaving(user, ref, id, tx) {
    if (/^drop-/.test(String(ref))) return drops.leaving(user, ref, id, tx) || { error: 'This payment does not exist.' };
    const row = q.byRef.get(String(ref), user.id);
    if (!row) return { error: 'This payment does not exist.' };
    if (row.state !== 'ask') return { error: 'This payment was already sent, or cancelled. Look at your list.' };
    if (hot(row)) return { error: 'The first try may still arrive. Wait a few minutes, then confirm.' };
    const p = plans(row).find(
      (w) =>
        w.id === id &&
        (w.kind === 'deposit' && id === SOL
          ? !!tx.raw &&
            sol.isDeposit(tx.raw, { sender: walletOf(SOL, q.user.get(user.id)), xId: w.xId, amount: w.raw, post: w.post, token: w.token })
          : w.kind === 'deposit'
            ? String(tx.to).toLowerCase() === w.contract.toLowerCase() && tx.data === w.data && BigInt(tx.value || 0) === w.value
            : (w.token === ZeroAddress || w.token === 'native'
                ? tx.kind === 'native' && (!tx.data || tx.data === '0x')
                : tx.kind === 'token' && String(tx.token).toLowerCase() === w.token.toLowerCase()) &&
              (id === SOL
                ? tx.recipient === w.to && String(tx.token || 'native') === w.token
                : String(tx.recipient).toLowerCase() === w.to.toLowerCase()) &&
              BigInt(tx.amount) === w.raw)
    );
    if (!p) return { error: 'This is not the payment you confirmed. Nothing was sent. Reload the page.' };
    if (
      !q.leave.run(
        id,
        p.token,
        p.symbol,
        p.decimals,
        String(p.raw),
        p.kind,
        0,
        tx.hash,
        null,
        Number.isInteger(tx.nonce) ? tx.nonce : null,
        p.toUser || null,
        now(),
        row.id
      ).changes
    )
      return { error: 'This payment was already sent, or cancelled. Look at your list.' };
    return {
      refused: () => {
        const r = q.pay.get(row.id);
        if (r.state === 'sent' && r.hash === tx.hash) q.ask.run('failed', now(), row.id);
      },
      sent: () => {
        setTimeout(() => settle(q.pay.get(row.id)).catch(() => {}), 1500).unref();
      },
    };
  }

  // ---------------------------------------------------------------- claiming
  const claiming = new Set();
  const STUCK =
    'This money cannot leave right now: the company behind this token stopped its transfers. It stays safe in the contract. Try again later.';
  app.post(
    '/api/x/claim',
    needUser,
    gate,
    safe(async (req, res) => {
      const id = Number((req.body || {}).chainId);
      const l = q.link.get(req.user.id);
      if (!l) return fail(res, 400, 'Link your X account first.');
      const C = on(id);
      if (!C.at(id)) return fail(res, 400, 'Unknown network.');
      if (!running()) return fail(res, 503, 'Payments by tweet are paused. Your money stays safe in the contract. Try again later.');
      const me = walletOf(id, req.user);
      if (!me) return fail(res, 400, 'Your Solana address is not ready yet. Log out, then log in again.');
      const want = Array.isArray((req.body || {}).ids) ? new Set(req.body.ids.map(Number)) : null;
      const key = `${req.user.id}|${id}`;
      if (claiming.has(key)) return fail(res, 409, 'A claim is already on its way.');
      claiming.add(key);
      try {
        await copy(
          id,
          q.depFor
            .all(l.x_id)
            .filter((d) => d.chain_id === id)
            .map((d) => d.id)
        ).catch(() => {}); // as it is now
        let list = q.depFor
          .all(l.x_id)
          .filter(
            (d) =>
              d.chain_id === id &&
              (!want || want.has(d.id)) &&
              (d.state === 1 || (d.state === 2 && !alike(id, d.claim_to, me))) &&
              d.hash_at < now() - 2 * MIN
          )
          .slice(0, 15);
        if (!list.length) return fail(res, 400, 'There is nothing left to claim here.');
        const st = await C.status(id, true).catch(() => null);
        if (!st)
          return fail(res, 502, `${netName(id)} does not answer right now. Your money stays safe in the contract. Try again in a moment.`);
        if (!st.open) return fail(res, 503, 'Payments by tweet are paused. Your money stays safe in the contract. Try again later.');
        signing(id, `claim|${l.x_id}|${me}`);
        if (id === SOL) return await claimSolana(req, res, { l, me, list });
        // one that cannot leave (a stock paused by the company that issues it, money taken back a second ago) must not hold the others: when the whole is refused, each one is asked about on its own
        const make = (some) => chain.claimCall(id, { ids: some.map((d) => d.id), xId: l.x_id, to: me });
        const by = (req.body || {}).self === true ? me : chain.relayer;
        let call = await make(list);
        let stuck = [];
        const word = await chain.tries(id, by, call);
        if (typeof word === 'string') {
          const said = await Promise.all(list.map(async (d) => chain.tries(id, by, await make([d]))));
          stuck = list.filter((d, i) => said[i] === 'TransferFailed');
          list = list.filter((d, i) => said[i] === true);
          if (!list.length)
            return stuck.length
              ? fail(res, 409, STUCK)
              : said.every((w) => w === 'NotWaiting')
                ? fail(res, 502, 'There is nothing left to claim here.')
                : fail(res, 502, `${netName(id)} does not answer right now. Your money stays safe in the contract. Try again in a moment.`);
          call = await make(list);
        }
        let r;
        if ((req.body || {}).self === true) return res.json({ self: { chainId: id, to: call.to, data: call.data } });
        try {
          r = await relay(id, call, list);
        } catch (e) {
          return ['costly', 'spent', 'empty'].includes(e.why)
            ? res.json({ self: { chainId: id, to: call.to, data: call.data }, ...(stuck.length ? { stuck: STUCK } : {}) })
            : fail(
                res,
                502,
                e.why === 'NotWaiting'
                  ? 'There is nothing left to claim here.'
                  : `${netName(id)} does not answer right now. Your money stays safe in the contract. Try again in a moment.`
              );
        }
        for (const d of list) q.depHash.run(r.hash, now(), id, d.id);
        const w = await chain.wait(id, r.hash, 40_000);
        if (w) {
          for (const d of list) q.depHash.run(r.hash, 0, id, d.id);
          await copy(
            id,
            list.map((d) => d.id)
          ).catch(() => {});
          if (w.status !== '0x1')
            return fail(res, 502, 'The network refused this claim. Your money stays safe in the contract. Try again in a moment.');
        }
        const after = list.map((d) => q.depOne.get(id, d.id));
        log(req.user.id, 'x_claimed', req);
        return res.json({
          ok: true,
          hash: r.hash,
          sure: !!w,
          now: after.filter((d) => d.state === 3).map((d) => depView(d, req.user)),
          later: after.filter((d) => d.state === 2).map((d) => depView(d, req.user)),
          ...(stuck.length ? { stuck: STUCK } : {}),
        });
      } finally {
        claiming.delete(key);
      }
    })
  );
  /** Solana: one transaction for each deposit. When we cannot pay the fee, each one is given to the wallet, signed by our key: it adds its own signature and sends it. */
  async function claimSolana(req, res, { l, me, list }) {
    const dep = (d) => ({ address: (sol.row(d.id) || {}).address, sender: d.sender, token: d.token });
    const own = async () =>
      res.json({
        self: { chainId: SOL, txs: await Promise.all(list.slice(0, 6).map((d) => sol.claimFor(dep(d), { to: me, xId: l.x_id }))) },
      });
    if ((req.body || {}).self === true) return own();
    const sent = [];
    let why = null;
    for (const d of list.slice(0, 8)) {
      try {
        const r = await relay(SOL, sol.claimIx(dep(d), { to: me, xId: l.x_id }), [d]);
        q.depHash.run(r.hash, now(), SOL, d.id);
        sent.push({ d, r });
      } catch (e) {
        why = e.why || 'silent';
        if (['costly', 'spent', 'empty', 'silent'].includes(why)) break;
      }
    }
    if (!sent.length)
      return ['costly', 'spent', 'empty'].includes(why)
        ? own()
        : fail(
            res,
            502,
            why === 'NotWaiting' || why === 'BadAccount'
              ? 'There is nothing left to claim here.'
              : 'Solana does not answer right now. Your money stays safe in the contract. Try again in a moment.'
          );
    const done = await Promise.all(
      sent.map(async ({ d, r }) => {
        const w = await sol.wait(r.hash, r.raw);
        if (w) q.depHash.run(r.hash, 0, SOL, d.id);
        return w;
      })
    );
    await copy(
      SOL,
      sent.map((s) => s.d.id)
    ).catch(() => {});
    if (done.every((w) => w && !w.ok))
      return fail(res, 502, 'The network refused this claim. Your money stays safe in the contract. Try again in a moment.');
    const after = sent.map((s) => q.depOne.get(SOL, s.d.id));
    log(req.user.id, 'x_claimed', req);
    return res.json({
      ok: true,
      hash: sent[0].r.hash,
      sure: done.every(Boolean),
      now: after.filter((d) => d.state === 3).map((d) => depView(d, req.user)),
      later: after.filter((d) => d.state === 2).map((d) => depView(d, req.user)),
    });
  }
  /** a page did something with the contract itself (took money back, claimed with its own coin): read it again */
  app.post(
    '/api/x/refresh',
    needUser,
    gate,
    safe(async (req, res) => {
      const id = Number((req.body || {}).chainId);
      const n = Number((req.body || {}).id);
      if (!on(id).at(id) || !Number.isInteger(n) || n < 1) return fail(res, 400, 'Unknown network.');
      try {
        await copy(id, [n]);
      } catch {
        return fail(res, 502, 'The network did not answer. Try again.');
      }
      return res.json({ ok: true });
    })
  );

  // ---------------------------------------------------------------- payments without confirmation: switching on and off
  app.get(
    '/api/x/auto',
    needUser,
    gate,
    safe(async (req, res) => {
      const l = q.link.get(req.user.id);
      const rows = q.autoAll.all(req.user.id);
      if (rows.some((r) => !tokenOf(r.chain_id, r.token))) await loadStocks().catch(() => {});
      const list = await Promise.all(
        [...new Set(rows.map((r) => r.chain_id))].map(async (id) => {
          const who = walletOf(id, req.user);
          if (!who || !on(id).at(id)) return [];
          const mine = rows.filter((r) => r.chain_id === id && tokenOf(id, r.token));
          const got = await on(id)
            .autosOf(
              id,
              who,
              mine.map((r) => r.token)
            )
            .catch(() => []);
          return mine.map((r, i) => {
            const t = tokenOf(id, r.token);
            const a = got[i];
            return {
              chainId: id,
              token: r.token,
              symbol: t.symbol,
              decimals: t.decimals,
              stock: !on(id)
                .tokens(id)
                .some((x) => x.symbol === t.symbol),
              known: !!a,
              ...(a
                ? {
                    on: a.on && !!l && a.xId === l.x_id,
                    each: String(a.each),
                    daily: String(a.daily),
                    today: String(a.today),
                    total: String(a.total),
                    have: String(a.have),
                    until: a.until,
                    ...(a.pocket === undefined ? {} : { pocket: String(a.pocket) }),
                  }
                : {}),
            };
          });
        })
      );
      const plan = all.view(req.user.id);
      res.json({
        mode: l ? l.mode : 'confirm',
        accepted: !!q.accepted.get(req.user.id, 'x-auto', RISK_VERSION) && (!plan || all.accepted(req.user.id)),
        riskAll: all.RISK_ALL,
        all: plan,
        at: Object.fromEntries(everywhere().map((id) => [id, { pay: on(id).at(id), own: id === SOL ? null : chain.hub.at(id) }])),
        own: await all.ours(req.user, l ? l.x_id : null),
        list: list.flat(),
      });
    })
  );
  // the person read the warning, ticked every box and takes the risk: kept with its date and the version of the text, before anything is signed
  app.post('/api/x/auto/accept', needUser, gate, (req, res) => {
    const b = req.body || {};
    if (!q.link.get(req.user.id)) return fail(res, 400, 'Link your X account first.');
    if (Number(b.version) !== RISK_VERSION || !Array.isArray(b.ticked) || b.ticked.length !== 3 || !b.ticked.every((t) => t === true))
      return fail(res, 400, 'The warning changed. Reload the page and read it again.');
    q.accept.run(req.user.id, 'x-auto', RISK_VERSION, now());
    log(req.user.id, 'risk_accepted_x_auto', req);
    return res.json({ ok: true });
  });
  app.post(
    '/api/x/auto/on',
    needUser,
    gate,
    safe(async (req, res) => {
      const l = q.link.get(req.user.id);
      const id = Number((req.body || {}).chainId);
      const t = tokenOf(id, (req.body || {}).token);
      if (!l) return fail(res, 400, 'Link your X account first.');
      const who = walletOf(id, req.user);
      if (!t || !who || !on(id).at(id)) return fail(res, 400, 'Unknown network.');
      if (!q.accepted.get(req.user.id, 'x-auto', RISK_VERSION)) return fail(res, 400, 'Read the warning and tick the boxes first.');
      let a = null;
      for (let i = 0; i < 6 && !(a && a.on); i += 1) {
        a = await on(id)
          .auto(id, who, t.address)
          .catch(() => null);
        if (!(a && a.on))
          await new Promise((y) => {
            setTimeout(y, tick || 1500);
          });
      }
      if (!a) return fail(res, 502, 'The network did not answer. Try again.');
      if (!a.on || a.xId !== l.x_id) return fail(res, 400, 'The contract does not have your limits yet. Wait a moment, then try again.');
      q.autoAdd.run(req.user.id, id, t.address, now());
      q.mode.run('auto', req.user.id);
      log(req.user.id, 'x_auto_on', req);
      return res.json({ ok: true });
    })
  );
  app.post('/api/x/mode', needUser, gate, (req, res) => {
    const m = (req.body || {}).mode;
    if (!q.link.get(req.user.id)) return fail(res, 400, 'Link your X account first.');
    if (
      m === 'auto' &&
      (!q.accepted.get(req.user.id, 'x-auto', RISK_VERSION) ||
        (all.view(req.user.id) && !all.accepted(req.user.id)) ||
        !all.any(req.user.id))
    )
      return fail(res, 400, 'Read the warning and tick the boxes first.');
    if (m !== 'auto' && m !== 'confirm') return fail(res, 400, 'Unknown choice.');
    q.mode.run(m, req.user.id);
    log(req.user.id, m === 'auto' ? 'x_auto_on' : 'x_auto_off', req);
    return res.json({ ok: true });
  });
  app.post('/api/x/auto/off', needUser, gate, (req, res) => {
    const b = req.body || {};
    q.autoDel.run(req.user.id, Number(b.chainId) || 0, String(b.token || ''));
    all.rest(req.user.id);
    log(req.user.id, 'x_auto_off', req);
    res.json({ ok: true });
  });

  /** dollars of a payment, at the price of now. null: nobody knows */
  const dollars = async (p) => {
    const px = STABLE.includes(p.symbol.toUpperCase()) ? 1 : await priceOf(p.symbol);
    return px ? Number(fromRaw(p.raw, p.decimals)) * px : null;
  };
  const all = mountAll(app, {
    db,
    needUser,
    gate,
    safe,
    fail,
    limiter,
    log,
    RPC,
    chain,
    sol,
    SOL,
    on,
    everywhere,
    walletOf,
    tokenOf,
    priceOf,
    stable: (s) => STABLE.includes(String(s).toUpperCase()),
    stocks: { on: stockOn, chainId: stockOn ? stocks.chainId : null, list: stockList },
    loadStocks,
    netOf: chainById,
    q: { ...q, RISK_VERSION },
    dollars,
    moved,
    now,
    tick,
  });

  // ---------------------------------------------------------------- envelopes
  const drops = mountDrops(app, {
    db,
    needUser,
    gate,
    safe,
    fail,
    chain,
    assets,
    toRaw,
    fromRaw,
    ABI,
    SOL,
    BTC,
    netName,
    linked,
    linkOf: (id) => q.link.get(id),
    userOf: (id) => q.user.get(id),
    say,
    tell,
    relay,
    copy,
    signing,
    running,
    place,
    RPC,
    chainById,
    log,
    newRef: () => {
      let r = newRef();
      while (db.prepare('SELECT 1 FROM x_drops WHERE ref = ?').get(r)) r = newRef();
      return r;
    },
    used,
    now,
  });

  if (!noTimers) {
    const loop = async () => {
      await poll().catch(() => {});
      setTimeout(loop, 12_000).unref();
    };
    setTimeout(loop, 3000).unref();
    setInterval(() => {
      round().catch(() => {});
    }, 6000).unref();
  }
  const byHash = db.prepare('SELECT * FROM x_pays WHERE hash = ? AND auto = 0');
  const named = (hash) => {
    const p = byHash.get(hash);
    return p ? { sent: money(p), to: p.to_handle } : null;
  };
  /** another key of this server, for another work: made from the one that it already keeps, so that there is nothing more to save. null while there is none */ const keyFor =
    (name) => (keys ? keccak256(toUtf8Bytes(`fort-wallet ${name}|${keys.attester}`)) : null);
  /** the last posts of our own account, for the public group (lib/herald.js). null while it is not connected */ const ownPosts = async (
    since
  ) => {
    const b = bot();
    if (!b || lost()) return null;
    const l = await x.own(await botToken(), b.id, since && since !== '0' ? since : null);
    if (l.length) q.spend.run(day(), 0, 0, l.length * 5, 0);
    return l.map((p) => ({ ...p, handle: b.handle }));
  };
  /** the X account that somebody linked to their wallet, for the quests: its number, never shown. null: none */ const linkOf = (
    userId
  ) => {
    const l = q.link.get(userId);
    return l ? { id: String(l.x_id), handle: l.handle } : null;
  };
  return {
    keyFor,
    ready,
    running,
    ownPosts,
    linkOf,
    named,
    take,
    drops,
    poll,
    round,
    settle,
    leaving,
    sync,
    watch,
    link,
    chain,
    sol,
    all,
    plans,
    movedAt,
    bot,
    setBot: (b) => q.keep.run(JSON.stringify(b)),
    RISK_VERSION,
  };
}
module.exports = { mountX, settings, toRaw, fromRaw, RISK_VERSION };
