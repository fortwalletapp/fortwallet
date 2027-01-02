'use strict';
// The treasures (evm/src/FortHunt.sol): the chests of our token that are hidden in Fort City, and the reward of the day.
//   - The tokens wait in a contract of the network. The owner of the site puts them there, with their own wallet, and can take back what nobody found. This server cannot
//     move them: it holds one key, the "guide", that only says who found which parcel. The contract checks each pass, never opens a parcel twice, never gives more than what is in it, nor more in
//     a day than what was written when the treasure was filled; and the owner can stop that key at any time.
//   - Where the chests are is known here only (hunt-spots.json, which is not in the public copy of this code): a rider is told how warm it is, and the place itself once they are near.
//     Where somebody rides stays in memory for a few seconds, as for the riders that the others see (lib/city.js), and is never written down.
//   - Whoever finds a chest has two days to take it to their wallet, and pays the network fee; then it hides again, somewhere else. One chest and one reward a day, for each person and for each
//     internet connection. A reward of the day needs an operation of ten dollars or more, read on the networks (lib/season.js), and one operation opens one reward only.
// Off until HUNT={"4663":"0x..."} is in web/.env. HUNT_OFF=1 stops the hunt and the rewards; what was already found can still be taken.
const crypto = require('node:crypto');
const { Interface, Wallet, getAddress } = require('ethers');
const H = require('../public/js/huntlib');
const { rootOf } = require('./wallets');
const { factories } = require('./pockets');
const { dayOf } = require('./season');
const ABI = new Interface(H.ABI);
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
]);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const low = (a) => String(a || '').toLowerCase();
const same = (a, b) => low(a) === low(b);
const FAST = 70;
const SEEN = 34;
const REACH = 11;
const KEPT = 2 * DAY;
const GIFT_USD = 10;
const LATE = 10 * MIN; // metres a second that nobody goes past; how near one sees a chest, and opens it; how long what was found waits; dollars of the operation that opens the reward; time left to the network after the end of a pass

/** the key that signs the passes: made once by this server, in a file of its own beside the database, never in the backups. HUNT_KEY in .env says another one */
function guideOf(file, env = process.env) {
  const ok = (k) => /^(0x)?[0-9a-f]{64}$/i.test(String(k || '').trim());
  const of = (k) => new Wallet(`0x${String(k).trim().replace(/^0x/i, '')}`);
  if (ok(env.HUNT_KEY)) return of(env.HUNT_KEY);
  if (!file) return null;
  const fs = require('node:fs');
  try {
    try {
      fs.writeFileSync(file, `${crypto.randomBytes(32).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const k = fs.readFileSync(file, 'utf8');
    return ok(k) ? of(k) : null;
  } catch (e) {
    console.log('hunt', `the key of the guide cannot be read: ${e.code || e.message}`);
    return null;
  }
}

function mountHunt(
  app,
  {
    db,
    keyFile = null,
    needUser,
    needAccount,
    fail,
    limiter,
    place,
    RPC,
    chainById,
    ours = () => null,
    season,
    price = async () => null,
    nameOf = () => null,
    tell = async () => {},
    log = () => {},
    env = process.env,
    now = () => Date.now(),
    noTimers = false,
    multi = MULTI,
    spots = null,
    dice = (n) => crypto.randomInt(n),
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS hunts ( id INTEGER PRIMARY KEY AUTOINCREMENT, chain_id INTEGER NOT NULL, contract TEXT NOT NULL, hash TEXT NOT NULL, kind TEXT NOT NULL, treasure INTEGER, owner TEXT, token TEXT, symbol TEXT, decimals INTEGER, sizes TEXT, count INTEGER, opened INTEGER NOT NULL DEFAULT 0, held TEXT, per_day TEXT, today TEXT, day INTEGER, back_from INTEGER, guide TEXT, state TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, UNIQUE (chain_id, hash) );
    CREATE TABLE IF NOT EXISTS hunt_chests ( hunt INTEGER NOT NULL REFERENCES hunts(id) ON DELETE CASCADE, parcel INTEGER NOT NULL, key TEXT NOT NULL UNIQUE, spot INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (hunt, parcel) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS hunt_passes ( id INTEGER PRIMARY KEY AUTOINCREMENT, hunt INTEGER NOT NULL REFERENCES hunts(id) ON DELETE CASCADE, parcel INTEGER NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, kind TEXT NOT NULL, raw TEXT NOT NULL, wallet TEXT NOT NULL, until INTEGER NOT NULL, day INTEGER NOT NULL, place TEXT, op TEXT, state TEXT NOT NULL, hash TEXT, at INTEGER NOT NULL, done_at INTEGER );
    CREATE UNIQUE INDEX IF NOT EXISTS hunt_one ON hunt_passes(hunt, parcel) WHERE state != 'lost'; CREATE UNIQUE INDEX IF NOT EXISTS hunt_op ON hunt_passes(op) WHERE op IS NOT NULL; CREATE UNIQUE INDEX IF NOT EXISTS hunt_daily ON hunt_passes(user_id, kind, day);`); // hunts.state: 'sent', 'on', 'over'. hunt_passes.state: 'held' (signed), 'sent' (on its way), 'done', 'lost' (nobody took it in time). until: seconds. place: the internet connection, erased after two days
  // hunts.need: from how many tokens a chest of this pack is kept for the people who already use their wallet. 0: open to everybody, as all the packs that were hidden before this rule
  if (
    !db
      .prepare('PRAGMA table_info(hunts)')
      .all()
      .some((c) => c.name === 'need')
  )
    db.exec('ALTER TABLE hunts ADD COLUMN need INTEGER NOT NULL DEFAULT 0');
  const q = {
    add: db.prepare(
      "INSERT INTO hunts (chain_id, contract, hash, kind, state, need, at) VALUES (?, ?, ?, ?, 'sent', ?, ?) ON CONFLICT(chain_id, hash) DO NOTHING"
    ),
    need: db.prepare('UPDATE hunts SET need = ? WHERE id = ?'),
    hunt: db.prepare('SELECT * FROM hunts WHERE id = ?'),
    byHash: db.prepare('SELECT * FROM hunts WHERE chain_id = ? AND hash = ?'),
    all: db.prepare('SELECT * FROM hunts ORDER BY id DESC LIMIT 60'),
    waiting: db.prepare("SELECT * FROM hunts WHERE state = 'sent'"),
    drop: db.prepare('DELETE FROM hunts WHERE id = ?'),
    born: db.prepare(
      "UPDATE hunts SET treasure = ?, owner = ?, token = ?, symbol = ?, decimals = ?, sizes = ?, count = ?, per_day = ?, back_from = ?, state = 'on' WHERE id = ?"
    ),
    known: db.prepare('SELECT 1 FROM hunts WHERE chain_id = ? AND contract = ? AND treasure = ? AND id != ?'),
    now: db.prepare('UPDATE hunts SET opened = ?, held = ?, today = ?, day = ?, guide = ?, state = ? WHERE id = ?'),
    pause: db.prepare('UPDATE hunts SET paused = ? WHERE id = ?'),
    on: db.prepare("SELECT * FROM hunts WHERE state = 'on' AND contract = ? ORDER BY id"),
    chests: db.prepare('SELECT * FROM hunt_chests'),
    hide: db.prepare('INSERT OR REPLACE INTO hunt_chests (hunt, parcel, key, spot, at) VALUES (?, ?, ?, ?, ?)'),
    show: db.prepare('DELETE FROM hunt_chests WHERE hunt = ? AND parcel = ?'),
    none: db.prepare('DELETE FROM hunt_chests WHERE hunt = ?'),
    give: db.prepare(
      "INSERT INTO hunt_passes (hunt, parcel, user_id, kind, raw, wallet, until, day, place, op, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'held', ?)"
    ),
    pass: db.prepare('SELECT * FROM hunt_passes WHERE id = ?'),
    live: db.prepare("SELECT * FROM hunt_passes WHERE hunt = ? AND state IN ('held', 'sent')"),
    taken: db.prepare("SELECT parcel FROM hunt_passes WHERE hunt = ? AND state != 'lost'"),
    set: db.prepare('UPDATE hunt_passes SET state = ?, hash = COALESCE(?, hash), done_at = ? WHERE id = ?'),
    mine: db.prepare(
      "SELECT p.*, h.chain_id, h.contract, h.treasure, h.symbol, h.decimals FROM hunt_passes p JOIN hunts h ON h.id = p.hunt WHERE p.user_id = ? AND p.state != 'lost' ORDER BY p.at DESC LIMIT 60"
    ),
    dayOf: db.prepare('SELECT * FROM hunt_passes WHERE user_id = ? AND kind = ? AND day = ?'),
    near: db.prepare('SELECT 1 FROM hunt_passes WHERE place = ? AND kind = ? AND day = ? AND user_id IS NOT ?'),
    op: db.prepare('SELECT 1 FROM hunt_passes WHERE op = ?'),
    forget: db.prepare('UPDATE hunt_passes SET place = NULL WHERE place IS NOT NULL AND day < ?'),
    sums: db.prepare('SELECT kind, state, COUNT(*) n, COUNT(DISTINCT user_id) people FROM hunt_passes GROUP BY kind, state'),
    doneOn: db.prepare("SELECT raw FROM hunt_passes WHERE hunt = ? AND state = 'done' AND done_at >= ?"),
  };
  const shops = factories(env.HUNT);
  const chainId =
    Object.keys(shops)
      .map(Number)
      .find((id) => chainById(id)) || null;
  const contract = chainId ? shops[chainId] : null;
  const guide = contract ? guideOf(keyFile, env) : null;
  const on = () => !!(contract && guide);
  const running = () => on() && env.HUNT_OFF !== '1';
  const secs = () => Math.floor(now() / 1000);
  const today = () => dayOf(now());
  let SPOTS = spots;
  if (!SPOTS)
    try {
      SPOTS = require('./hunt-spots.json');
    } catch {
      SPOTS = []; /* the public copy of this code does not say where the chests are */
    }
  const rpc = (m, p, ms = 9000) => RPC.call(chainById(chainId), m, p, ms);
  const net = (id = chainId, at = contract) => {
    const c = chainById(id) || {};
    return { chainId: id, network: c.name || '', coin: c.symbol || '', explorer: c.explorer || '', contract: at };
  };

  // ---------------- what the network says ----------------
  const bits = new Map(); // hunt -> which parcels have left, 256 in each word
  const left = (h, parcel) => {
    const w = bits.get(h.id);
    return !!w && ((w[parcel >> 8] || 0n) >> BigInt(parcel & 255)) & 1n ? true : false;
  };
  const sizes = (h) => JSON.parse(h.sizes);
  /** what is in a parcel, our part included */ const rawOf = (h, parcel) => {
    let k = parcel;
    for (const [n, raw] of sizes(h)) {
      if (k < n) return BigInt(raw);
      k -= n;
    }
    return 0n;
  };
  const whole = (h, raw) => Number(BigInt(raw) / 10n ** BigInt(h.decimals));
  async function look(h) {
    const words = Math.ceil(h.count / 256);
    const ask = [
      ABI.encodeFunctionData('treasure', [h.treasure]),
      ...Array.from({ length: words }, (_, i) => ABI.encodeFunctionData('gone', [h.treasure, i])),
    ];
    const r = MC.decodeFunctionResult(
      'aggregate3',
      await rpc('eth_call', [
        {
          to: multi,
          data: MC.encodeFunctionData('aggregate3', [ask.map((callData) => ({ target: h.contract, allowFailure: false, callData }))]),
        },
        'latest',
      ])
    )[0].map((x) => x.returnData);
    const { t } = ABI.decodeFunctionResult('treasure', r[0]);
    bits.set(
      h.id,
      r.slice(1).map((x) => ABI.decodeFunctionResult('gone', x)[0])
    );
    q.now.run(Number(t.opened), String(t.left), String(t.today), today(), getAddress(t.guide), t.left === 0n ? 'over' : 'on', h.id);
    if (t.left === 0n) q.none.run(h.id);
    for (const p of q.live.all(h.id)) {
      if (left(h, p.parcel)) finish(p, null);
      else if (secs() > p.until + LATE / 1000) q.set.run('lost', null, null, p.id);
    }
    const g = q.hunt.get(h.id);
    if (g.kind === 'chests' && g.state === 'on') hideAll(g);
    return g;
  }
  function finish(p, hash) {
    if (p.state === 'done') return;
    q.set.run('done', hash, now(), p.id);
    q.show.run(p.hunt, p.parcel);
  }
  /** a treasure that was just filled: what counts is what the contract wrote. null: this transaction filled nothing of ours */
  async function arrive(h) {
    const r = await rpc('eth_getTransactionReceipt', [h.hash]).catch(() => undefined);
    if (r === undefined) return h;
    if (!r) {
      if (now() - h.at > HOUR) {
        q.drop.run(h.id);
        return null;
      }
      return h;
    }
    const e =
      r.status === '0x0'
        ? null
        : (r.logs || [])
            .filter((l) => same(l.address, h.contract))
            .map((l) => {
              try {
                return ABI.parseLog(l);
              } catch {
                return null;
              }
            })
            .find((x) => x && x.name === 'Filled');
    const coin = ours();
    if (e && !coin) return h;
    /* the token of the site is not known yet: a moment later */ if (
      !e ||
      coin.chainId !== h.chain_id ||
      !same(e.args.token, coin.address) ||
      q.known.get(h.chain_id, h.contract, Number(e.args.treasure), h.id)
    ) {
      q.drop.run(h.id);
      return null;
    }
    const x = ABI.decodeFunctionResult(
      'treasure',
      await rpc('eth_call', [{ to: h.contract, data: ABI.encodeFunctionData('treasure', [e.args.treasure]) }, 'latest'])
    );
    q.born.run(
      Number(e.args.treasure),
      getAddress(e.args.owner),
      getAddress(e.args.token),
      coin.symbol,
      coin.decimals,
      JSON.stringify(x.sizes.map((s) => [Number(s.count), String(s.amount)])),
      Number(x.t.count),
      String(x.t.perDay),
      Number(x.t.backFrom),
      h.id
    );
    return look(q.hunt.get(h.id));
  }

  // ---------------- where the chests are ----------------
  let hidden = null;
  /** every chest that waits for somebody: { hunt, parcel, key, spot, x, z, a, look } */ const chests = () => {
    if (!hidden)
      hidden = q.chests
        .all()
        .map((c) => {
          const h = q.hunt.get(c.hunt);
          const s = SPOTS[c.spot];
          return h && s ? { ...c, x: s[0], z: s[1], a: s[2], y: s[3] || 0, look: H.lookOf(whole(h, rawOf(h, c.parcel))), h } : null;
        })
        .filter(Boolean);
    return hidden;
  };
  /** a place that nobody uses, away from the other chests, and not under the eyes of somebody who rides */
  function spotFor() {
    const used = chests();
    const busy = new Set(used.map((c) => c.spot));
    const riders = [...trail.values()].filter((r) => now() - r.t < 20_000);
    const free = SPOTS.map((s, i) => i).filter((i) => !busy.has(i));
    for (const gap of [26, 14, 0]) {
      const l = free.filter(
        (i) =>
          used.every((c) => Math.hypot(c.x - SPOTS[i][0], c.z - SPOTS[i][1]) >= gap) &&
          (!gap || riders.every((r) => Math.hypot(r.x - SPOTS[i][0], r.z - SPOTS[i][1]) > 60))
      );
      if (l.length) return l[dice(l.length)];
    }
    return -1;
  }
  function hideAll(h) {
    const have = new Set(
      chests()
        .filter((c) => c.hunt === h.id)
        .map((c) => c.parcel)
    );
    const kept = new Set(q.live.all(h.id).map((p) => p.parcel));
    for (let i = 0; i < h.count; i += 1) {
      const out = left(h, i) || kept.has(i);
      if (out && have.has(i)) {
        q.show.run(h.id, i);
        hidden = null;
      } else if (!out && !have.has(i)) {
        const s = spotFor();
        if (s < 0) return;
        q.hide.run(h.id, i, crypto.randomBytes(9).toString('base64url'), s, now());
        hidden = null;
      }
    }
  }
  const open = (kind) => (running() ? q.on.all(contract).filter((h) => h.kind === kind && !h.paused && same(h.guide, guide.address)) : []);
  const waitingChests = () => {
    const ids = new Set(open('chests').map((h) => h.id));
    return chests().filter((c) => ids.has(c.hunt));
  };
  /** who already uses their wallet: one operation of a dollar or more, seen on a network (lib/season.js), the rule of the community sale. It keeps away whoever opens accounts only to empty the town */ const known =
    (root) => season.view(root).points > 0;
  const asks = (h, parcel) => h.need > 0 && whole(h, rawOf(h, parcel)) >= h.need;
  let peek = 0;
  /** how many are left, how many there were, the same for each look, and how many of them ask for an operation first */ const tally =
    () => {
      const by = { legend: 0, epic: 0, rare: 0, common: 0 };
      const all = { ...by };
      const l = waitingChests();
      for (const c of l) by[c.look] += 1;
      const need = l.filter((c) => asks(c.h, c.parcel)).length;
      for (const h of open('chests')) for (const [k, raw] of sizes(h)) all[H.lookOf(whole(h, raw))] += k;
      return { n: l.length, of: Object.values(all).reduce((x, y) => x + y, 0), by, all, ...(need ? { need } : {}) };
    };

  // ---------------- who is where, for a few seconds ----------------
  const trail = new Map();
  function step(root, x, z, up) {
    const t = now();
    const r = trail.get(root);
    const dt = r ? (t - r.t) / 1000 : 99;
    const jump = !r || dt > 20 || Math.hypot(x - r.x, z - r.z) > FAST * Math.max(dt, 0.4) + 25;
    if (trail.size > 5000) for (const [k, v] of trail) if (t - v.t > MIN) trail.delete(k);
    const n = { x, z, up, t, since: jump ? t : r.since };
    trail.set(root, n);
    return n;
  }
  /** a chest that somebody saw and left moves elsewhere: one person who looks around cannot send ten other accounts to it. It waits longer for those who have to do their first operation */
  const seen = new Map();
  const watch = (c, need) => {
    const o = seen.get(c.key);
    const t = now();
    seen.set(c.key, { at: t, wait: Math.max((need ? 30 : 3) * MIN, o && t - o.at < o.wait ? o.wait : 0) });
  };
  function wander() {
    for (const [key, o] of seen) {
      const c = chests().find((x) => x.key === key);
      if (!c) {
        seen.delete(key);
        continue;
      }
      if (now() - o.at < o.wait || [...trail.values()].some((r) => now() - r.t < 20_000 && Math.hypot(r.x - c.x, r.z - c.z) < 60)) continue;
      const s = spotFor();
      if (s < 0) continue;
      seen.delete(key);
      q.hide.run(c.hunt, c.parcel, crypto.randomBytes(9).toString('base64url'), s, now());
      hidden = null;
    }
  }
  let shout = { n: 0, by: null, look: null, raw: null, at: 0 }; // the last chest that somebody found: everyone in the town hears of it

  // ---------------- the passes ----------------
  const sign = async (h, p) =>
    guide.signTypedData(H.domain(h.chain_id, h.contract), H.TYPES, {
      treasure: h.treasure,
      parcel: p.parcel,
      wallet: p.wallet,
      until: p.until,
    });
  const passView = async (p) => {
    const h = q.hunt.get(p.hunt);
    const live = p.state === 'held' || p.state === 'sent';
    return {
      id: p.id,
      kind: p.kind,
      state: p.state,
      raw: p.raw,
      net: String(H.netOf(p.raw)),
      symbol: h.symbol,
      decimals: h.decimals,
      look: H.lookOf(whole(h, p.raw)),
      wallet: p.wallet,
      until: p.until,
      at: p.at,
      hash: p.hash || null,
      doneAt: p.done_at || null,
      ...net(h.chain_id, h.contract),
      ...(live && guide && same(h.contract, contract) ? { treasure: h.treasure, parcel: p.parcel, pass: await sign(h, p) } : {}),
    };
  };
  /** what can still leave today from a treasure that has a maximum: what left, and the passes that are still good, are counted */
  const room = (h) => {
    const most = BigInt(h.per_day || 0);
    if (!most) return true;
    const start = today() * DAY;
    const seen = h.day === today() ? BigInt(h.today || 0) : 0n;
    const told = q.doneOn.all(h.id, start).reduce((n, p) => n + BigInt(p.raw), 0n);
    const kept = q.live.all(h.id).reduce((n, p) => n + BigInt(p.raw), 0n);
    return (seen > told ? seen : told) + kept;
  };
  const fits = (h, raw) => {
    const r = room(h);
    return r === true || r + raw <= BigInt(h.per_day);
  };
  const free = (h) => {
    const t = new Set(q.taken.all(h.id).map((p) => p.parcel));
    for (let i = 0; i < h.count; i += 1) if (!t.has(i) && !left(h, i)) return i;
    return -1;
  };
  const walletOf = (req) => req.user.address || req.account.address || null;
  const usd = async () => price().catch(() => null);
  /** the reward of the day, for one person: 'off', 'none' (nothing done yet), 'ready', 'held', 'done', 'place', 'full' */
  function gift(root, where) {
    const had = q.dayOf.get(root, 'day', today());
    const l = open('day').filter((h) => bits.has(h.id));
    const h = l.find((x) => free(x) >= 0 && fits(x, rawOf(x, free(x)))) || null;
    const shown = h || l[0] || null;
    const base = {
      usd: GIFT_USD,
      ends: (today() + 1) * DAY,
      ...(shown
        ? { raw: String(rawOf(shown, 0)), net: String(H.netOf(rawOf(shown, 0))), symbol: shown.symbol, decimals: shown.decimals }
        : {}),
    };
    if (had)
      return {
        ...base,
        raw: had.raw,
        net: String(H.netOf(had.raw)),
        state: had.state === 'done' ? 'done' : had.state === 'lost' ? 'lost' : 'held',
        pass: had.id,
      };
    if (!shown) return { ...base, state: 'off' };
    if (!h) return { ...base, state: 'full' };
    if (where && q.near.get(where, 'day', today(), root)) return { ...base, state: 'place' };
    const op = season.worth(root, GIFT_USD).find((o) => !q.op.get(`${o.chain_id}:${o.hash}`));
    return op
      ? {
          ...base,
          state: 'ready',
          op: { kind: op.kind, chainId: op.chain_id, usd: Math.round(op.usd * 100) / 100, at: op.at },
          h,
          key: `${op.chain_id}:${op.hash}`,
        }
      : { ...base, state: 'none' };
  }
  const bare = ({ h, key, ...g }) => {
    void h;
    void key;
    return g;
  };

  // ---------------- the gifts of the quests (lib/quests.js) ----------------
  const QUEST = 14 * DAY;
  /** the parcels of this size that nobody has, in the treasures of the quests: [{ h, parcel }] */ const shelf = (
    tokens,
    most = Infinity
  ) => {
    const out = [];
    for (const h of open('quest').filter((x) => bits.has(x.id))) {
      const had = new Set(q.taken.all(h.id).map((p) => p.parcel));
      let k = 0;
      for (const [n, raw] of sizes(h)) {
        if (whole(h, raw) === tokens)
          for (let i = k; i < k + n && out.length < most; i += 1)
            if (!had.has(i) && !left(h, i) && fits(h, BigInt(raw))) out.push({ h, parcel: i });
        k += n;
      }
    }
    return out;
  };
  const questOf = (root, kind) =>
    q.dayOf.get(
      root,
      kind,
      0
    ); /** a pass for somebody who did a quest: once for each person and each quest, whatever the day (day 0). What nobody took in two weeks can be asked again. null: none is left */
  function award(root, kind, tokens, wallet) {
    const had = questOf(root, kind);
    if (had && had.state !== 'lost') return had;
    const [s] = shelf(tokens, 1);
    if (!s) return null;
    if (had) db.prepare('DELETE FROM hunt_passes WHERE id = ?').run(had.id);
    const id = q.give.run(
      s.h.id,
      s.parcel,
      root,
      kind,
      String(rawOf(s.h, s.parcel)),
      getAddress(wallet),
      secs() + QUEST / 1000,
      0,
      null,
      null,
      now()
    ).lastInsertRowid;
    return q.pass.get(Number(id));
  }

  // ---------------- the pages ----------------
  const lim = { at: limiter(140, MIN), read: limiter(90, MIN), act: limiter(20, MIN) };
  const pass = (k, who, res) => {
    if (!lim[k].check(who)) {
      fail(res, 429, 'Too many requests. Wait a minute.');
      return false;
    }
    lim[k].hit(who);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  const num = (v, most) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= most ? v : null);
  /** for anybody: how many chests are still hidden, of how many, and which ones */
  app.get('/api/hunt/left', (req, res) =>
    pass('read', place(req), res) ? res.json({ on: open('chests').length > 0, ...tally() }) : undefined
  );
  app.get('/api/hunt', needAccount, async (req, res) => {
    const root = rootOf(req.account);
    if (!pass('read', `u${root}`, res)) return undefined;
    await season.look().catch(() => {});
    const g = gift(root, place(req));
    const l = q.mine.all(root);
    const list = await Promise.all(l.map(passView));
    const p = await usd();
    return res.json({
      on: on(),
      running: running(),
      ...(on() ? net() : {}),
      usd: p,
      badge: season.view(root),
      gift: bare(g),
      chests: { on: open('chests').length > 0, ...tally(), today: !!q.dayOf.get(root, 'chests', today()) },
      waiting: list.filter((x) => x.state === 'held' || x.state === 'sent'),
      past: list.filter((x) => x.state === 'done'),
      now: now(),
    });
  });
  /** the short answer, for the pages that only want to know whether something waits */
  app.get('/api/hunt/short', needAccount, async (req, res) => {
    const root = rootOf(req.account);
    if (!pass('read', `u${root}`, res)) return undefined;
    await season.look().catch(() => {});
    const g = gift(root, place(req));
    const n = q.mine.all(root).filter((p) => p.state === 'held').length;
    return res.json({
      on: running(),
      level: season.level(root),
      gift: g.state,
      raw: g.raw || null,
      symbol: g.symbol || null,
      decimals: g.decimals || null,
      waiting: n,
    });
  });
  /** a rider says where they are. The answer: how warm it is, and the chests that they can see from there */
  app.post('/api/hunt/at', needAccount, (req, res) => {
    const root = rootOf(req.account);
    if (!pass('at', `u${root}`, res)) return undefined;
    const b = req.body || {};
    const x = num(b.x, 340);
    const z = num(b.z, 340);
    const up = b.h === undefined ? 0 : num(b.h, 300);
    if (x === null || z === null || up === null) return fail(res, 400, 'Not a place of the town.');
    const r = step(root, x, z, up);
    const l = waitingChests();
    let d = null;
    const near = [];
    for (const c of l) {
      const k = Math.hypot(c.x - x, c.z - z);
      if (d === null || k < d) d = k;
      if (k > SEEN || now() - r.since < 2500) continue;
      const need = asks(c.h, c.parcel) && !known(root);
      watch(c, need);
      near.push({ k: c.key, x: c.x, z: c.z, a: c.a, y: c.y, look: c.look, ...(need ? { need } : {}) });
    }
    if (near.some((c) => c.need) && now() - peek > 8000) {
      peek = now();
      season.look().catch(() => {}); /* they may have just done it: the chest opens by itself a moment later */
    }
    const can = !l.length
      ? 'off'
      : q.dayOf.get(root, 'chests', today())
        ? 'today'
        : q.near.get(place(req), 'chests', today(), root)
          ? 'place'
          : 'yes';
    return res.json({
      ...tally(),
      warm: H.heatOf(d),
      near,
      can,
      shout: {
        n: shout.n,
        ...(now() - shout.at < MIN ? { by: shout.by, look: shout.look, amount: shout.amount, symbol: shout.symbol } : {}),
      },
    });
  });
  app.post('/api/hunt/open', needUser, async (req, res) => {
    const root = rootOf(req.account);
    if (!pass('act', `u${root}`, res)) return undefined;
    const c = waitingChests().find((x) => x.key === String((req.body || {}).k));
    const r = trail.get(root);
    if (!c) return fail(res, 409, 'Somebody was faster: this chest is not here any more.');
    if (!r || now() - r.t > 9000 || now() - r.since < 2500 || Math.hypot(c.x - r.x, c.z - r.z) > REACH || r.up > 7)
      return fail(res, 409, 'Come closer to open it.');
    const wallet = walletOf(req);
    if (!wallet) return fail(res, 409, 'Choose a wallet that has an address on this network.');
    if (q.dayOf.get(root, 'chests', today())) return fail(res, 409, 'You opened a chest today. Come back tomorrow for another one.');
    if (q.near.get(place(req), 'chests', today(), root))
      return fail(res, 409, 'A chest was already opened today from this internet connection.');
    const h = q.hunt.get(c.hunt);
    const raw = rawOf(h, c.parcel);
    if (asks(h, c.parcel) && !known(root)) {
      await season.look().catch(() => {});
      if (!known(root))
        return fail(
          res,
          409,
          'This chest is kept for people who already use their wallet. Swap, send or receive $1 or more first: it is seen here about a minute later.'
        );
    }
    if (!fits(h, raw)) return fail(res, 409, 'Everything that can leave today has left. Come back tomorrow.');
    let id;
    try {
      id = Number(
        q.give.run(h.id, c.parcel, root, 'chests', String(raw), getAddress(wallet), secs() + KEPT / 1000, today(), place(req), null, now())
          .lastInsertRowid
      );
    } catch {
      return fail(res, 409, 'Somebody was faster: this chest is not here any more.');
    } // the table refuses the same parcel twice, and two chests in a day for the same person, whatever arrives at the same moment
    q.show.run(h.id, c.parcel);
    hidden = null;
    shout = {
      n: shout.n + 1,
      by: String(nameOf(root) || '').slice(0, 24) || null,
      look: c.look,
      amount: whole(h, raw),
      symbol: h.symbol,
      at: now(),
    };
    log(req.user.id, 'chest_found', req);
    return res.json(await passView(q.pass.get(id)));
  });
  /** the reward of the day: its pass, once the operation was seen on a network */
  app.post('/api/hunt/day', needUser, async (req, res) => {
    const root = rootOf(req.account);
    if (!pass('act', `u${root}`, res)) return undefined;
    await season.look().catch(() => {});
    const g = gift(root, place(req));
    if (g.state === 'held') return res.json(await passView(q.pass.get(g.pass)));
    const NO = {
      off: 'There is no reward for now.',
      none: `Do an operation of $${GIFT_USD} or more first: it is seen here a minute after the network confirms it.`,
      done: 'You took your reward of today. Come back tomorrow.',
      lost: 'You took your reward of today. Come back tomorrow.',
      place: 'A reward was already taken today from this internet connection.',
      full: 'All the rewards of today are gone. Come back tomorrow.',
    };
    if (g.state !== 'ready') return fail(res, 409, NO[g.state] || NO.off);
    const wallet = walletOf(req);
    if (!wallet) return fail(res, 409, 'Choose a wallet that has an address on this network.');
    const parcel = free(g.h);
    let id;
    try {
      id = Number(
        q.give.run(
          g.h.id,
          parcel,
          root,
          'day',
          String(rawOf(g.h, parcel)),
          getAddress(wallet),
          Math.floor(((today() + 2) * DAY) / 1000),
          today(),
          place(req),
          g.key,
          now()
        ).lastInsertRowid
      );
    } catch {
      return fail(res, 409, 'It could not be opened. Reload the page and try again.');
    }
    log(req.user.id, 'reward_opened', req);
    return res.json(await passView(q.pass.get(id)));
  });
  /** the transaction that takes a parcel has left: it is looked at until the network answers */
  app.post('/api/hunt/sent', needAccount, async (req, res) => {
    const root = rootOf(req.account);
    if (!pass('act', `u${root}`, res)) return undefined;
    const b = req.body || {};
    const p = Number.isInteger(b.id) ? q.pass.get(b.id) : null;
    if (!p || p.user_id !== root || !/^0x[0-9a-f]{64}$/i.test(String(b.hash))) return fail(res, 404, 'Not found.');
    if (p.state !== 'done') {
      q.set.run('sent', low(b.hash), null, p.id);
      await settle(q.pass.get(p.id)).catch(() => {});
    }
    return res.json(await passView(q.pass.get(p.id)));
  });
  async function settle(p) {
    if (!p.hash) return;
    const h = q.hunt.get(p.hunt);
    const r = await rpc('eth_getTransactionReceipt', [p.hash]);
    if (!r) return;
    const e =
      r.status === '0x0'
        ? null
        : (r.logs || [])
            .filter((l) => same(l.address, h.contract))
            .map((l) => {
              try {
                return ABI.parseLog(l);
              } catch {
                return null;
              }
            })
            .find((x) => x && x.name === 'Opened' && Number(x.args.treasure) === h.treasure && Number(x.args.parcel) === p.parcel);
    if (e) finish(p, p.hash);
    else q.set.run('held', null, null, p.id); /* refused by the network: the pass is still good */
  }

  let busy = false;
  async function tick() {
    if (busy || !on()) return;
    busy = true;
    try {
      for (const h of q.waiting.all()) await arrive(h).catch(() => {});
      for (const h of q.on.all(contract)) {
        await look(h).catch(() => {});
        for (const p of q.live.all(h.id)) if (p.state === 'sent') await settle(p).catch(() => {});
      }
      q.forget.run(today() - 1);
      hidden = null;
      wander();
      for (const [k, v] of trail) if (now() - v.t > MIN) trail.delete(k);
    } finally {
      busy = false;
    }
  }
  /** an operation was counted (lib/season.js): if it is the one that opens the reward of the day, its owner is told, once */
  async function onOp(root, op) {
    if (!running() || op.was >= GIFT_USD || op.usd < GIFT_USD || dayOf(op.at) !== today() || season.worth(root, GIFT_USD).length !== 1)
      return;
    const g = gift(root, null);
    if (g.state === 'ready')
      await tell(root, 'gift_ready', { amount: `${whole(g.h, g.net).toLocaleString('en-US')} $${g.symbol}` }, '/app/claim');
  }
  if (!noTimers && on()) {
    setInterval(() => {
      tick().catch(() => {});
    }, 20_000).unref();
    setTimeout(() => {
      tick().catch(() => {});
    }, 2500).unref();
  }
  /** for whoever looks at the town: how many are left of each look, and the last one that was found */ const said = () => {
    if (!running()) return null;
    const t = tally();
    const fresh = now() - shout.at < MIN;
    return t.of || fresh
      ? { ...t, shout: { n: shout.n, ...(fresh ? { by: shout.by, look: shout.look, amount: shout.amount, symbol: shout.symbol } : {}) } }
      : null;
  };
  return {
    award,
    questOf,
    shelf,
    walletOf,
    known,
    mark: (text) => (guide ? crypto.createHmac('sha256', guide.privateKey).update(text).digest('base64url').slice(0, 27) : null),
    on,
    running,
    tick,
    onOp,
    tally,
    said,
    gift: (root) => bare(gift(root, null)),
    contract,
    chainId,
    guide: () => (guide ? guide.address : null),
    /** what is not an operation: the tokens that come from here */ places: () => (contract ? [contract] : []),
    chests,
    spots: () => SPOTS.length,
    last: () => shout,
    /** how many people the server remembers where they ride */ riders: () => trail.size,
  };
}
module.exports = { mountHunt, guideOf, FAST, SEEN, REACH, GIFT_USD };
