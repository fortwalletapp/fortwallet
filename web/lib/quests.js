'use strict';
// The quests: three things that one does once, each with a gift in our token.
//   - git: look at where our contracts live, in the public code, and give back a few characters of an address. Nobody is asked for an account there, for a star or for anything else on GitHub: its
//     rules forbid to pay for that, and a star that was paid for says nothing. What we want is that people know where to check us.
//   - tg: be in our public group on Telegram. Our bot asks Telegram who is in, and nothing else.
//   - x: link one's X account to the wallet, as the payments by tweet do (lib/xpay). Following us is a button beside it, which is neither asked nor checked: X shuts out the sites that pay for it, and
//     the payments by tweet live on its permission.
//   The gifts wait in a treasure of the same contract as the chests (lib/hunt.js, kind 'quest'), which the owner of the site fills with their own wallet. How many people can win is how many parcels are in
//   it: everybody can read it on the network, and the quests end by themselves when it is empty.
//   Each quest counts once for a person, and asks first for an operation of a dollar or more, seen on a network (lib/season.js). It also counts once for an account of X, an account of Telegram and an
//   internet connection: what is kept of these three is a mark made with a secret, which cannot be read back, and nothing of it says whose it is.
// Settings: QUESTS=0 stops them. They need HUNT, SOURCE_URL (git), TELEGRAM_BOT_TOKEN and TELEGRAM_GROUP (tg), X_CLIENT_ID (x); without one of these, that quest does not show.
const crypto = require('node:crypto');
const { getAddress, isAddress } = require('ethers');
const { rootOf } = require('./wallets');
const GIFTS = { git: 30_000, tg: 30_000, x: 50_000 };
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const TRIES = 6; // what each one gives; how many answers a day

/** the contracts that this site uses, by the name that they have in docs/CONTRACTS.md: the question of the first quest is about one of them */
function houses(env = process.env) {
  const of = (v) => {
    try {
      const j = JSON.parse(v || '{}');
      return j['4663'] || Object.values(j)[0] || null;
    } catch {
      return null;
    }
  };
  const l = [
    ['FortWalletVaultFactory', env.VAULT_FACTORIES],
    ['FortXPay', env.XPAY_CONTRACTS],
    ['FortPockets', env.POCKETS],
    ['FortClaims', env.CLAIMS],
    ['FortPacts', env.PACTS],
    ['FortLock', env.LOCKS],
    ['FortSales', env.SALES],
    ['FortLaunch', env.LAUNCH],
    ['FortFair', env.LAUNCH_FAIR],
    ['FortHunt', env.HUNT],
    ['FortThanks', env.THANKS],
    ['FortAgents', env.AGENTS],
  ];
  return l
    .map(([name, v]) => [name, of(v)])
    .filter(([, a]) => a && isAddress(a))
    .map(([name, a]) => ({ name, address: getAddress(a) }));
}

function mountQuests(
  app,
  {
    db,
    hunt,
    needUser,
    needAccount,
    needAdmin,
    fail,
    limiter,
    place,
    season,
    xOf = () => null /* user -> { id } */,
    herald = null,
    tgOf = () => null /* user -> their number on Telegram */,
    source = process.env.SOURCE_URL || '',
    env = process.env,
    log = () => {},
    now = () => Date.now(),
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS quest_marks ( kind TEXT NOT NULL, mark TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, mark) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS quest_tries ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (user_id, day) ) WITHOUT ROWID;`);
  const q = {
    has: db.prepare('SELECT 1 FROM quest_marks WHERE kind = ? AND mark = ?'),
    put: db.prepare('INSERT OR IGNORE INTO quest_marks (kind, mark, at) VALUES (?, ?, ?)'),
    tried: db.prepare('SELECT n FROM quest_tries WHERE user_id = ? AND day = ?'),
    tryIt: db.prepare('INSERT INTO quest_tries (user_id, day, n) VALUES (?, ?, 1) ON CONFLICT(user_id, day) DO UPDATE SET n = n + 1'),
    old: db.prepare('DELETE FROM quest_tries WHERE day < ?'),
    sums: db.prepare("SELECT kind, state, COUNT(*) n FROM hunt_passes WHERE kind LIKE 'q-%' GROUP BY kind, state"),
  };
  const shops = houses(env);
  const open = () => !!hunt && hunt.running() && env.QUESTS !== '0';
  const today = () => Math.floor(now() / DAY);
  const can = {
    git: () => !!source && shops.length > 2,
    tg: () => !!(herald && herald.on && herald.link),
    x: () => !!env.X_CLIENT_ID && env.X_CLIENT_ID !== 'x',
  };
  const KINDS = Object.keys(GIFTS);
  /** which contract this person is asked about: always the same one for them, not the one of their neighbour */ const houseOf = (root) =>
    shops[
      parseInt(
        crypto
          .createHash('sha256')
          .update(hunt.mark(`quest-${root}`))
          .digest('hex')
          .slice(0, 8),
        16
      ) % shops.length
    ];
  const markOf = (kind, what) => hunt.mark(`quest|${kind}|${what}`);
  /** where somebody is with one quest. 'off', 'gone' (no gift left), 'op' (an operation first), 'place' (done from this connection), 'who' (this account of X or of Telegram did it), 'todo', 'held', 'done' */
  function stateOf(root, kind, where, who) {
    const had = hunt.questOf(root, `q-${kind}`);
    if (had && had.state === 'done') return 'done';
    if (had && had.state !== 'lost') return 'held';
    if (!open() || !can[kind]()) return 'off';
    if (!hunt.shelf(GIFTS[kind], 1).length) return 'gone';
    if (had) return 'todo'; /* they did it, and left the gift there: it waits again */
    if (!hunt.known(root)) return 'op';
    if (who && q.has.get(kind, markOf(kind, `who|${who}`))) return 'who';
    if (where && q.has.get(kind, markOf(kind, `net|${where}`))) return 'place';
    return 'todo';
  }
  const whoOf = (req, kind) => {
    const id = req.account.id;
    const v = kind === 'x' ? (xOf(id) || {}).id : kind === 'tg' ? tgOf(id) : null;
    return v ? String(v) : null;
  };
  const view = (req) => {
    const root = rootOf(req.account);
    return {
      on: open(),
      list: KINDS.filter((k) => can[k]()).map((k) => {
        const who = whoOf(req, k);
        return {
          k,
          gives: GIFTS[k],
          left: open() ? hunt.shelf(GIFTS[k]).length : 0,
          state: stateOf(root, k, place(req), who),
          ...(k === 'git'
            ? { name: houseOf(root).name, page: `${source.replace(/\/+$/, '')}/blob/main/docs/CONTRACTS.md` }
            : k === 'tg'
              ? { linked: !!who, group: herald.link }
              : { linked: !!who, handle: (xOf(req.account.id) || {}).handle || null }),
        };
      }),
    };
  };
  const lim = { read: limiter(60, MIN), act: limiter(12, MIN) };
  const pass = (k, who, res) => {
    if (!lim[k].check(who)) {
      fail(res, 429, 'Too many requests. Wait a minute.');
      return false;
    }
    lim[k].hit(who);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  const NO = {
    off: 'This quest is not open.',
    gone: 'Every gift of this quest was given. Thank you to everybody.',
    op: 'Swap, send or receive $1 or more first: it is seen here about a minute later.',
    place: 'This quest was already done from this internet connection.',
    who: 'This account already did this quest, for another wallet.',
    held: 'Your gift waits for you: take it to your wallet.',
    done: 'You did this quest. It counts once.',
  };

  app.get('/api/quests', needAccount, async (req, res) => {
    if (!pass('read', `u${rootOf(req.account)}`, res)) return undefined;
    await season.look().catch(() => {});
    return res.json(view(req));
  });
  /** for anybody: what there is to win, and how many gifts are left */ app.get('/api/quests/open', (req, res) =>
    pass('read', place(req), res)
      ? res.json({
          on: open(),
          list: KINDS.filter((k) => can[k]()).map((k) => ({ k, gives: GIFTS[k], left: open() ? hunt.shelf(GIFTS[k]).length : 0 })),
        })
      : undefined
  );
  app.post('/api/quests/:k', needUser, async (req, res) => {
    const root = rootOf(req.account);
    const k = String(req.params.k);
    if (!Object.hasOwn(GIFTS, k)) return fail(res, 404, 'Not found.');
    if (!pass('act', `u${root}`, res)) return undefined;
    await season.look().catch(() => {});
    const who = whoOf(req, k);
    const where = place(req);
    const s = stateOf(root, k, where, who);
    if (s !== 'todo') return fail(res, 409, NO[s]);
    const wallet = hunt.walletOf(req);
    if (!wallet) return fail(res, 409, 'Choose a wallet that has an address on this network.');
    if (k === 'git') {
      if (((q.tried.get(root, today()) || {}).n || 0) >= TRIES)
        return fail(res, 429, 'That was the last try of today. Come back tomorrow.');
      const said = String((req.body || {}).answer || '')
        .trim()
        .toLowerCase()
        .replace(/^…|^\.+/, '');
      if (said !== houseOf(root).address.slice(-4).toLowerCase()) {
        q.tryIt.run(root, today());
        return fail(res, 409, 'These are not its last four characters. Open the page, and look for the line with this name.');
      }
    }
    if (k === 'tg') {
      if (!who) return fail(res, 409, 'Link your Telegram account first.');
      const inside = await herald.inside(who);
      if (inside === null) return fail(res, 502, 'Telegram does not answer. Try again in a moment.');
      if (!inside) return fail(res, 409, 'You are not in the group yet. Join it, then press again.');
    }
    if (k === 'x' && !who) return fail(res, 409, 'Link your X account first.');
    const p = hunt.award(root, `q-${k}`, GIFTS[k], wallet);
    if (!p) return fail(res, 409, NO.gone);
    if (who) q.put.run(k, markOf(k, `who|${who}`), now());
    q.put.run(k, markOf(k, `net|${where}`), now());
    log(req.user.id, 'quest_done', req);
    return res.json({ ok: true, ...view(req) });
  });
  const tidy = () => q.old.run(today() - 2);
  return { open, view, stateOf, houseOf, tidy, sums: () => q.sums.all(), GIFTS };
}
module.exports = { mountQuests, houses, GIFTS };
