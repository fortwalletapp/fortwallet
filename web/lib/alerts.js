'use strict';
// Alerts: "tell me when this token reaches a price" and "tell me when my bridge has arrived". Every minute the server looks at
// the prices and at the transfers under way, then writes a message in the user's list, wakes up their browsers (lib/webpush.js)
// and, if they linked it, writes to them on Telegram. Alerts only inform: nothing is ever bought or sold by itself.
const PUSH = require('./webpush');
const T = require('./i18n');
const { nameOf } = require('./wallets');
const H = require('../public/js/huntlib');
const DAY = 86_400_000;
const MAX_ALERTS = 30;
const usd = (n) =>
  n >= 1
    ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
    : `$${n.toFixed(Math.min(24, 3 - Math.floor(Math.log10(n)))).replace(/\.?0+$/, '')}`;
const LINES = {
  // written in the reader's language (lib/i18n.js)
  above: '{symbol} went up to {price}. Your alert was set at {target}.',
  below: '{symbol} went down to {price}. Your alert was set at {target}.',
  arrived: 'Your bridge has arrived: {symbol} is on {network}.',
  refunded: 'Your bridge could not finish: the funds were sent back to your wallet on {network}.',
  failed: 'Your bridge of {symbol} to {network} did not go through. Open it to see what happened.',
  test: 'It works: this is what an alert from Fort Wallet looks like.',
  // money that arrived (lib/moves.js)
  got: 'You received {amount} on {network}.',
  got_from: '{name} sent you {amount} on {network}.',
  coming: '{amount} is on its way to you on {network}. It arrives with its first confirmation, in 10 to 30 minutes.',
  // requests for money (lib/asks.js)
  ask_paid: '{name} paid your request of {amount}.',
  ask_paid_anon: 'Your request of {amount} was paid.',
  ask_all: 'Everyone has paid your request: {n} times {amount}.',
  pocket_for: '{name} opened a shared pocket for you (test version). You can take up to {amount}, without any network fee.',
  pocket_for_own: '{name} opened a shared pocket for you (test version). You can take up to {amount}. Your wallet pays the network fee.',
  pocket_took: '{name} took {amount} from your shared pocket.',
  claim_empty: 'Your pocket of {symbol} is empty: {n} wallets came.', // a pocket to claim from (lib/claims.js)
  pocket_reported: 'Admin: the shared pocket of "{name}" was reported by three people. Look at it.',
  // pacts (lib/pacts.js). title: the words of the person who opened it, or the type
  pact_named: '{name} named you in a pact: {title}. Open it to read what it says.',
  pact_alive: 'Are you here? In {days} days without a sign of life, the people you named can take what is in: {title}.',
  pact_open: 'It is open: you can take your part of what {name} left you.',
  pact_done: 'The seller says that it is done: {title}. You can object until {date}.',
  pact_objection: 'The buyer does not agree: {title}. Open the pact.',
  pact_closed: 'It is finished: {title}. The money was paid.',
  pact_goal: 'The goal is reached: {title}.',
  pact_back: 'You can take your money back: {title}.',
  pact_end: 'It is over: {title}. Take what is yours.',
  pact_kept: 'The promise was kept until the end: {title}. You can take your money back.',
  pact_broken: 'The promise is broken: {title}. Those who hold the token can take their share.',
  pact_pay: 'Turn {n}: it is time to pay. {title}',
  pact_turn: 'It was your turn: {amount} wait for you. {title}',
  pact_reported: 'Admin: the pact of "{name}" was reported by three people. Look at it.',
  // agents (lib/agents). agent: the name that its owner gave it
  agent_paid: '{agent} paid {amount} to {name}.',
  agent_ask: '{agent} asks you: may it pay {amount} to {name}? Open Fort Wallet to answer.',
  agent_linked: '{name} can now pay from the pocket of {agent}, within your limits. If it was not you, cut it at once.',
  agent_empty: '{agent} could not pay {amount} to {name}: there is not enough in its pocket.',
  // token bots with real money (lib/tradebots). bot: the name that its owner gave it
  tbot_bought: '{bot} bought {symbol} for {amount}, with real money.',
  tbot_sold: '{bot} sold {symbol}: {amount} ({pct}), with real money.',
  tbot_fuel: '{bot} has too little coin for the network fees on {network}: it cannot trade there any more. Open its page to add some.',
  tbot_stuck: '{symbol} refuses to be sold by {bot} on {network}. You can take it back from its pocket. It may be worth nothing.',
  tbot_end: 'The time that you gave to {bot} on {network} ends in three days. Sign again if it should go on.',
  // our fees shared with the people who bring others (lib/rewards.js)
  reward_paid: 'You received ${amount}: your part of our fees. Thank you for the people you brought.',
  reward_due: 'Admin: a week is over. ${amount} to pay to {people} people: run the script on the server.',
  // the deposits of token accounts on Solana (lib/cleanup.js)
  cleanup_more: 'Solana asks for smaller deposits again: {amount} can come back to your wallet, without touching your tokens.',
  lock_free: '{amount} that were locked can leave now.',
  launch_on: '{name} is launched. Its page is open.',
  launch_open: '{name} opens in five minutes: from then on, everybody can buy it. This is not advice.',
  fair_last: 'The last minutes of {name} begin soon: after that, nobody can take coins back before it opens.',
  fair_ready: 'The time of {name} has come. Its market opens with the first person who takes their tokens: yours are ready.',
  fair_off: '{name} did not open: too little was put in, or nobody opened it in a week. Take your coins back.',
  // Fort Sale (lib/sales.js)
  sale_on: 'Your sale of {symbol} is open. Its page is ready to be shared.',
  sale_first: 'Somebody bought {symbol} from your sale. You received {amount} so far.',
  sale_half: 'Half of your {symbol} is sold. You received {amount} so far.',
  sale_out: 'All your {symbol} are sold. You received {amount}.',
  sale_over: 'Your sale of {symbol} is over. Close it to take back what was not sold.',
  bet_won: 'You were right: {n} points more on Fort Bet.',
  bet_lost: 'Fort Bet: the blockchain said the opposite. You lost {n} points.',
  bet_back: 'Fort Bet: a bet was cancelled. Your {n} points came back.',
  bet_on: 'Your question is open on Fort Bet.',
  // the automatic bots of Fort Perps (lib/perps): their own sentence, in the language of the reader
  perp_open: '{name}: {text}',
  perp_close: '{name}: {text}',
  perp_off: '{name}: {text}',
  perp_note: '{name}: {text}',
  perp_asked: 'Admin: someone asks for something that is missing in the automatic bots.',
  perp_answer: 'The team answered your message about the automatic bots: {text}',
  // the reward of the day and the badges (lib/hunt.js, lib/season.js)
  gift_ready: 'Your chest of the day is here: {amount} are inside. Open it before midnight, UTC.',
  badge_up: 'Your badge is now: {badge}. The higher it is, the more chances you have to receive a reward from the team.',
  // people one follows (lib/people.js)
  follow_buy: '{name}, whom you follow, bought {symbol} on {network}. This is not advice.',
  follow_buy_small:
    '{name}, whom you follow, bought {symbol} on {network}. Careful: hardly any money is behind this token. Its price is easy to manipulate.',
  people_reported: 'Admin: the profile of "{name}" was reported by three people. Its photo is hidden.',
  ask_reported: 'Admin: a request for money made by "{name}" was reported by three people. Look at it.',
  // the login code (lib/twofactor.js)
  code_on: 'The login code is on: a new device needs your authenticator app to log in.',
  code_off: 'The login code of your account was switched off. If this was not you, open the Emergency page now.',
  code_wrong: 'Someone typed your password, then wrong login codes. If this was not you, change your password now.',
  code_left: 'Your password was typed on a new device, and the login code did not follow. If this was not you, change your password now.',
  code_lost: 'Your account was recovered with its 12 words. The login code was switched off: you can set it up again.',
  // payments by tweet (lib/xpay)
  x_ask: 'Your tweet is ready: confirm the payment of {amount} to @{handle}.',
  x_ask_why: 'Your tweet did not pay by itself: confirm {amount} to @{handle}, or refuse it.',
  x_wait: 'Your payment of {amount} waits until @{handle} can receive it.',
  x_open: '@{handle} wants to send you {amount}. Activate {network} on your wallet page to receive it.',
  x_linked: '@{handle} can receive your {amount} now. Confirm the payment.',
  x_paid: 'Your tweet paid {amount} to @{handle}, on {network}.',
  x_paid_held: 'Your tweet paid {amount} for @{handle}. It waits for them for 30 days.',
  x_got: '@{handle} sent you {amount}, on {network}.',
  x_waiting: '{amount} from @{handle} is waiting for you. Claim it.',
  x_waiting_anon: '{amount} is waiting for your X account. Claim it.',
  x_claimed: '@{handle} received your {amount}.',
  x_big: '@{handle} is claiming your {amount}. It arrives in 24 hours. If something looks wrong, take it back before.',
  x_arrived: 'Your {amount} arrived, on {network}.',
  x_free: '@{handle} did not claim your {amount} in 30 days. You can take it back.',
  x_drop_ask: 'Your envelope of {amount} for {n} people is ready. Choose the network and fill it.',
  x_drop_open: 'Your envelope of {amount} is open: {n} people can take a part.',
  x_drop_in: 'The envelope of @{handle} is open. Take your part.',
  x_drop_over: 'Every part of your envelope of {amount} is gone.',
  x_moved:
    'Your X account @{handle} was linked to another Fort Wallet account. If this was not you, your X account may be hacked: change its password now.',
  x_tank: 'Admin: almost no coin left on {network} to pay the fees of the payments by tweet.',
  whisper: '{name} wrote to you in Fort City. It is another user: Fort Wallet never writes to anybody there.',
  x_account: 'Admin: the connection to X was lost. Connect our account again.',
  x_safe: 'Payments by tweet are paused on {network}. You can take your {amount} back now.',
  x_silent: 'Admin: tweets have not been read for 15 minutes. X says: {why} Look at the credit and the limits of the app at console.x.com.',
  x_reads:
    'Admin: {n} tweets were read today, the most allowed for one day. Reading starts again tomorrow. To allow more, set XPAY_READS_PER_DAY in web/.env.',
  x_alarm: 'Admin: ALARM. Someone used the payments by tweet on {network} without our server. Everything was paused.',
  x_key: 'Admin: someone proposed another server key in the contract on {network}. If this was not you, the deployer wallet is stolen.',
};
// wallet: which one of their wallets it is about, when it is not the main one. Its name as typed, or its number
const textOf = (lang, code, d) => {
  if (code === 'badge_up') d = { ...d, badge: T.said(lang, H.NAMES[(H.LEVELS[d.level] || H.LEVELS[0]).k]) };
  if (/^perp_(open|close|off|note)$/.test(code)) d = { ...d, text: T.said(lang, String(d.text || '')) };
  const t = T.t(lang, LINES[code] || '', { ...d, price: d.price && usd(d.price), target: d.target && usd(d.target) });
  return d.wallet
    ? T.t(lang, '{wallet}: {text}', { wallet: d.wallet.label || T.t(lang, 'Imported wallet {0}', { 0: d.wallet.no }), text: t })
    : t;
};

function mountAlerts(
  app,
  {
    db,
    needUser,
    fail,
    spot,
    canUse,
    validToken,
    chainName,
    langOf,
    bridgeStatus,
    arrival,
    site = 'https://www.fortwallet.app',
    limiter,
    noTimers,
    now = () => Date.now(),
    fetchImpl = fetch,
    telegramToken = process.env.TELEGRAM_BOT_TOKEN || '',
  }
) {
  const q = {
    mine: db.prepare('SELECT * FROM alerts WHERE user_id = ? ORDER BY active DESC, id DESC'),
    count: db.prepare('SELECT COUNT(*) n FROM alerts WHERE user_id = ?'),
    add: db.prepare(
      'INSERT INTO alerts (user_id, chain_id, token, symbol, side, target, start, pct, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    del: db.prepare('DELETE FROM alerts WHERE id = ? AND user_id = ?'),
    again: db.prepare('UPDATE alerts SET active = 1, fired_at = NULL WHERE id = ? AND user_id = ?'),
    active: db.prepare('SELECT * FROM alerts WHERE active = 1'),
    fire: db.prepare('UPDATE alerts SET active = 0, fired_at = ? WHERE id = ? AND active = 1'),
    note: db.prepare('INSERT INTO notices (user_id, code, data, link, at) VALUES (?, ?, ?, ?, ?)'),
    notes: db.prepare('SELECT * FROM notices WHERE user_id = ? ORDER BY at DESC, id DESC LIMIT 30'),
    unread: db.prepare('SELECT COUNT(*) n FROM notices WHERE user_id = ? AND read = 0'),
    seen: db.prepare('UPDATE notices SET read = 1 WHERE user_id = ?'),
    old: db.prepare('DELETE FROM notices WHERE at < ?'),
    subs: db.prepare('SELECT endpoint FROM push_subs WHERE user_id = ?'),
    sub: db.prepare(
      'INSERT INTO push_subs (endpoint, user_id, at) VALUES (?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, at = excluded.at'
    ),
    unsub: db.prepare('DELETE FROM push_subs WHERE endpoint = ?'),
    unsubMine: db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?'),
    trim: db.prepare(
      'DELETE FROM push_subs WHERE user_id = ? AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE user_id = ? ORDER BY at DESC LIMIT 10)'
    ),
    tg: db.prepare('SELECT * FROM telegram_links WHERE user_id = ?'),
    tgSet: db.prepare(
      'INSERT INTO telegram_links (user_id, chat_id, lang, at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET chat_id = excluded.chat_id, lang = excluded.lang, at = excluded.at'
    ),
    tgDel: db.prepare('DELETE FROM telegram_links WHERE user_id = ?'),
    tgStop: db.prepare('DELETE FROM telegram_links WHERE chat_id = ?'),
    cross: db.prepare(
      'INSERT OR IGNORE INTO crossings (hash, user_id, kind, from_chain, to_chain, symbol, at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ),
    crossings: db.prepare('SELECT * FROM crossings WHERE checked_at < ? ORDER BY checked_at LIMIT 20'),
    crossSeen: db.prepare('UPDATE crossings SET checked_at = ? WHERE hash = ?'),
    crossDone: db.prepare('DELETE FROM crossings WHERE hash = ?'),
  };
  const vapid = PUSH.keys(db);
  const limit = limiter(20, 60_000);
  const subject = site;

  // ---- Telegram: only with a bot of the site's own, whose token the owner puts in .env himself ----
  let group = null;
  let botName = null;
  let offset = 0;
  const codes = new Map(); // one-time code -> { user, lang, exp }
  const tg = async (method, body, ms = 10_000) => {
    const r = await fetchImpl(`https://api.telegram.org/bot${telegramToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(ms),
    });
    const j = await r.json();
    if (!j.ok) {
      const e = new Error('telegram');
      e.code = j.error_code;
      throw e;
    }
    return j.result;
  };
  async function telegram(updates) {
    for (const u of updates) {
      offset = Math.max(offset, u.update_id + 1);
      const m = u.message || u.edited_message;
      if (m && m.chat && m.chat.type !== 'private') {
        if (group) await Promise.resolve(group(m)).catch(() => {});
        continue;
      }
      /* the public group: lib/herald.js */ if (!u.message || !m || !m.chat || typeof m.text !== 'string') continue;
      const chat = String(m.chat.id);
      const [, code] = m.text.match(/^\/start ([A-Za-z0-9_-]{20,40})$/) || [];
      const c = code && codes.get(code);
      if (code) codes.delete(code);
      let say = null;
      if (c && c.exp > now()) {
        q.tgSet.run(c.user, chat, c.lang, now());
        say = T.t(
          c.lang,
          'Linked. Your Fort Wallet alerts will arrive here. Send /stop to end them. Fort Wallet never asks for your password or your 12 words, here or anywhere else.'
        );
      } else if (/^\/stop\b/.test(m.text)) {
        q.tgStop.run(chat);
        say = 'Stopped. You will not receive alerts here any more.';
      } else say = `To receive your alerts here, open ${site}/app/alerts and press "Link Telegram".`;
      await tg('sendMessage', { chat_id: chat, text: say }).catch(() => {});
    }
  }
  async function listen() {
    // long questions to Telegram: no open door on our side
    let wait = 1000;
    for (;;) {
      try {
        if (!botName) botName = (await tg('getMe')).username;
        await telegram(await tg('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'edited_message'] }, 35_000));
        wait = 1000;
      } catch {
        await new Promise((r) => {
          setTimeout(r, wait).unref();
        });
        wait = Math.min(wait * 2, 60_000);
      }
    }
  }

  const walletOf = db.prepare('SELECT parent_id, label, wallet_no FROM users WHERE id = ?');
  /** a message to someone. What concerns one of their imported wallets goes to the same person, and says which wallet */
  async function tell(userId, code, data, link) {
    const w = walletOf.get(userId);
    if (w && w.parent_id) {
      userId = w.parent_id;
      data = { ...data, wallet: { label: w.label, no: w.wallet_no } };
    }
    q.note.run(userId, code, JSON.stringify(data), link || null, now());
    await Promise.all(
      q.subs.all(userId).map(async ({ endpoint }) => {
        if ((await PUSH.send(vapid, endpoint, { subject, fetchImpl })) === false) q.unsub.run(endpoint);
      })
    );
    const l = telegramToken && q.tg.get(userId);
    if (l)
      await tg('sendMessage', {
        chat_id: l.chat_id,
        text: `${textOf(l.lang, code, data)}\n${site}${link || '/app/alerts'}`,
        disable_web_page_preview: true,
      }).catch((e) => {
        if (e.code === 403) q.tgDel.run(userId);
      }); // blocked by the user
  }
  let busy = false;
  async function round() {
    if (busy) return;
    busy = true;
    try {
      const by = new Map();
      for (const a of q.active.all()) by.set(a.chain_id, [...(by.get(a.chain_id) || []), a]);
      for (const [id, list] of by) {
        const px = await spot
          .prices(
            id,
            list.map((a) => a.token)
          )
          .catch(() => new Map());
        for (const a of list) {
          const p = px.get(a.token);
          if (!(p > 0) || !(a.side === 'above' ? p >= a.target : p <= a.target)) continue;
          if (q.fire.run(now(), a.id).changes)
            await tell(a.user_id, a.side, { symbol: a.symbol, price: p, target: a.target }, `/app/buy?chain=${id}&ca=${a.token}`);
        }
      }
      for (const c of q.crossings.all(now() - 50_000)) {
        q.crossSeen.run(now(), c.hash);
        const d = { symbol: c.symbol, network: chainName(c.to_chain) };
        let s = null;
        try {
          s = c.kind === 'anubis' ? await arrival(c) : await bridgeStatus(c);
        } catch {
          /* next time */
        }
        if (s === 'arrived') {
          q.crossDone.run(c.hash);
          await tell(c.user_id, 'arrived', d, '/app');
        } else if (s === 'refunded') {
          q.crossDone.run(c.hash);
          await tell(c.user_id, 'refunded', { ...d, network: chainName(c.from_chain) }, '/app');
        } else if (s === 'failed') {
          q.crossDone.run(c.hash);
          await tell(c.user_id, 'failed', d, '/app');
        } else if (now() - c.at > 3 * DAY) q.crossDone.run(c.hash);
      }
      q.old.run(now() - 60 * DAY);
      for (const [k, v] of codes) if (v.exp < now()) codes.delete(k);
    } finally {
      busy = false;
    }
  }
  /** a transfer between networks was sent: follow it until it arrives */
  const follow = (user, { hash, kind, from, to, symbol }) => {
    q.cross.run(
      hash,
      user.id,
      kind,
      from,
      to,
      String(symbol)
        .replace(/[\u0000-\u001f<>]/g, '')
        .slice(0, 20),
      now()
    );
  };

  const view = (a) => ({
    id: a.id,
    chainId: a.chain_id,
    token: a.token,
    symbol: a.symbol,
    side: a.side,
    target: a.target,
    start: a.start,
    pct: a.pct,
    active: !!a.active,
    firedAt: a.fired_at,
  });
  app.get('/api/alerts', needUser, (req, res) =>
    res.json({
      alerts: q.mine.all(req.user.id).map(view),
      max: MAX_ALERTS,
      push: vapid.pub,
      telegram: { on: !!(telegramToken && botName), linked: !!q.tg.get(req.user.id) },
    })
  );
  app.post('/api/alerts', needUser, async (req, res) => {
    const b = req.body || {};
    const id = Number(b.chainId);
    const token = String(b.token || '').trim();
    if (!canUse(req.user, id) || !validToken(id, token)) return fail(res, 400, 'Choose a token first.');
    const pct = b.pct === undefined || b.pct === null ? null : Number(b.pct);
    const target = Number(b.target);
    if (pct !== null ? !(pct >= -99 && pct <= 100_000 && pct !== 0) : !(target > 0 && target < 1e12))
      return fail(res, 400, 'Enter a price, or a change in %.');
    if (q.count.get(req.user.id).n >= MAX_ALERTS) return fail(res, 400, 'You have 30 alerts already. Delete one first.');
    if (!limit.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
    limit.hit(req.user.id);
    const key = spot.norm(id, token);
    const p = (await spot.prices(id, [token]).catch(() => new Map())).get(key);
    if (!(p > 0)) return fail(res, 400, 'No reliable price for this token right now, so an alert could not work.');
    const goal = pct !== null ? p * (1 + pct / 100) : target;
    if (goal === p) return fail(res, 400, 'It is already at this price.');
    q.add.run(
      req.user.id,
      id,
      key,
      String(b.symbol || '?')
        .replace(/[\u0000-\u001f<>]/g, '')
        .slice(0, 20),
      goal > p ? 'above' : 'below',
      goal,
      p,
      pct,
      now()
    );
    return res.json({ ok: true, price: p, target: goal });
  });
  app.post('/api/alerts/delete', needUser, (req, res) => {
    q.del.run(Number((req.body || {}).id) || 0, req.user.id);
    res.json({ ok: true });
  });
  app.post('/api/alerts/again', needUser, (req, res) => {
    q.again.run(Number((req.body || {}).id) || 0, req.user.id);
    res.json({ ok: true });
  });
  app.get('/api/notices', needUser, (req, res) => {
    const lang = langOf(req);
    res.json({
      unread: q.unread.get(req.user.id).n,
      ...(req.query.count
        ? {}
        : {
            notices: q.notes
              .all(req.user.id)
              .map((n) => ({ text: textOf(lang, n.code, JSON.parse(n.data)), link: n.link, at: n.at, read: !!n.read })),
          }),
    });
  });
  app.post('/api/notices/read', needUser, (req, res) => {
    q.seen.run(req.user.id);
    res.json({ ok: true });
  });
  app.post('/api/push', needUser, (req, res) => {
    const e = String((req.body || {}).endpoint || '');
    if (!PUSH.allowed(e)) return fail(res, 400, "This browser's notification service is not supported.");
    q.sub.run(e, req.user.id, now());
    q.trim.run(req.user.id, req.user.id);
    return res.json({ ok: true });
  });
  app.post('/api/push/off', needUser, (req, res) => {
    q.unsubMine.run(String((req.body || {}).endpoint || ''), req.user.id);
    res.json({ ok: true });
  });
  app.post('/api/alerts/test', needUser, async (req, res) => {
    if (!limit.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
    limit.hit(req.user.id);
    await tell(req.user.id, 'test', {}, '/app/alerts');
    return res.json({ ok: true });
  });
  app.post('/api/telegram/link', needUser, (req, res) => {
    if (!telegramToken || !botName) return fail(res, 400, 'Telegram alerts are not available yet.');
    const code = require('node:crypto').randomBytes(18).toString('base64url');
    codes.set(code, { user: req.user.id, lang: langOf(req), exp: now() + 15 * 60_000 });
    return res.json({ url: `https://t.me/${botName}?start=${code}` });
  });
  app.post('/api/telegram/unlink', needUser, (req, res) => {
    q.tgDel.run(req.user.id);
    res.json({ ok: true });
  });
  if (!noTimers) {
    setInterval(() => {
      round().catch(() => {});
    }, 60_000).unref();
    if (telegramToken) listen();
  }
  return {
    round,
    follow,
    telegram,
    tell,
    setBot: (n) => {
      botName = n;
    },
    codes,
    /** what the public group needs of the bot: to ask Telegram, to hear what is written there, and who linked their account (the number of a private chat is the one of the person) */ tg: telegramToken
      ? tg
      : null,
    onGroup: (f) => {
      group = f;
    },
    telegramOf: (userId) => {
      const l = q.tg.get(userId);
      return l ? l.chat_id : null;
    },
  };
}
module.exports = { mountAlerts, textOf, LINES };
