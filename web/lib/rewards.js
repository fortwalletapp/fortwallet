'use strict';
// Our swap fees, shared with the people who bring others. Off until REWARDS is in web/.env: {"4663":"<contract that pays>"}.
//   - 80% of the Fort Wallet fee really earned in a week (Monday to Sunday, UTC) goes into the pot of that week.
//   - Who shares it: whoever invited 5 people or more, each of whom swapped $20 or more (lib/referrals.js). Nobody receives anything for holding a token:
//     holding the platform's token only makes the part of an active person larger (BOOSTS).
//   - Each fee counts for one person only: the active one who invited the payer; if there is none, the payer, when they are active themselves.
//   - Nobody receives more than the fees that were counted for them: swapping with oneself, or in a ring, can never earn money. What is left goes to the next week.
// The dollars come from the routes this server vetted, for transactions that the blockchain confirmed; nothing comes from the browser.
// The server never pays: it has no key. The owner runs the script each week, which sends everything in one transaction (evm/src/FortPayout.sol, a list once).
const crypto = require('node:crypto');
const { Interface, getAddress } = require('ethers');
const Coin = require('./coin');
const { NEED, MIN_USD } = require('./referrals');
const SHARE = 0.8;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const LEAST = 1_000_000; // a dollar, in millionths: smaller amounts wait
const BOOSTS = [
  { min: 100_000, x: 1.25 },
  { min: 1_000_000, x: 1.5 },
  { min: 10_000_000, x: 2 },
  { min: 20_000_000, x: 3 },
]; // steps chosen by the owner on 28 Dec 2026
const PAY = new Interface([
  'function pay(bytes32 id,address token,address[] to,uint256[] amounts) returns (uint256)',
  'function paid(address,bytes32) view returns (uint256)',
  'function transferFrom(address,address,uint256) returns (bool)',
  'function transfer(address,uint256) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
]);
const weekOf = (ms) => {
  const d = Math.floor(ms / DAY);
  return (d - ((d + 3) % 7)) * DAY;
}; // 1 January 1970 was a Thursday
const micro = (usd) => Math.round(usd * 1e6);

/** The sharing itself, in millionths of a dollar. fees: [{ who, fee }]; inviterOf(who); active(who); boost(who). -> { fees, pot, lines: [{ who, credit, boost, amount }], left } */
function share({ fees, inviterOf, active, boost = () => 1, carry = 0 }) {
  const credit = new Map();
  let all = 0;
  for (const f of fees) {
    all += f.fee;
    const up = inviterOf(f.who);
    const to = up && active(up) ? up : active(f.who) ? f.who : null;
    if (to) credit.set(to, (credit.get(to) || 0) + f.fee);
  }
  const pot = Math.floor(all * SHARE) + carry;
  const lines = [...credit].map(([who, c]) => ({ who, credit: c, boost: boost(who), amount: 0 }));
  let left = pot;
  let open = lines.slice();
  while (open.length && left > 0) {
    // whoever reaches their most is set aside, and the rest is shared again between the others
    const sum = open.reduce((n, l) => n + l.credit * l.boost, 0);
    const full = open.filter((l) => (left * l.credit * l.boost) / sum >= l.credit);
    if (!full.length) {
      const now = left;
      for (const l of open) {
        l.amount = Math.floor((now * l.credit * l.boost) / sum);
        left -= l.amount;
      }
      break;
    }
    for (const l of full) {
      l.amount = l.credit;
      left -= l.credit;
    }
    open = open.filter((l) => !full.includes(l));
  }
  return { fees: all, pot, lines: lines.filter((l) => l.amount > 0).sort((a, b) => b.amount - a.amount), left };
}

const TABLES = `
  CREATE TABLE IF NOT EXISTS reward_weeks ( week INTEGER PRIMARY KEY, fees INTEGER NOT NULL, pot INTEGER NOT NULL, carry INTEGER NOT NULL, closed_at INTEGER NOT NULL );
  -- pay_id: the list this amount was put in. No list: it waits for the next one
  CREATE TABLE IF NOT EXISTS reward_lines ( week INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, credit INTEGER NOT NULL, boost REAL NOT NULL, amount INTEGER NOT NULL, pay_id TEXT, PRIMARY KEY (week, user_id) );
  -- people: [[address, amount], ...] as they were when the list was made. state: 'ready' (may have been sent), 'paid' (read on the network)
  CREATE TABLE IF NOT EXISTS reward_pays ( id TEXT PRIMARY KEY, chain_id INTEGER NOT NULL, contract TEXT NOT NULL, token TEXT NOT NULL, payer TEXT NOT NULL, people TEXT NOT NULL, total INTEGER NOT NULL, state TEXT NOT NULL, hash TEXT, at INTEGER NOT NULL, told INTEGER NOT NULL DEFAULT 0 );`;
function settings(env = process.env) {
  try {
    for (const [id, a] of Object.entries(JSON.parse(env.REWARDS || '{}') || {}))
      if (/^0x[0-9a-fA-F]{40}$/.test(a)) return { chainId: Number(id), contract: getAddress(a.toLowerCase()) };
  } catch {
    console.warn('REWARDS in web/.env cannot be read: the fees are not shared.');
  }
  return null;
}

/** The part that the server and the script of the weekly payment have in common. call(chainId, method, params) */
function makePays({ db, call, now = Date.now }) {
  db.exec(TABLES);
  const q = {
    ready: db.prepare("SELECT * FROM reward_pays WHERE state = 'ready' ORDER BY at LIMIT 1"),
    get: db.prepare('SELECT * FROM reward_pays WHERE id = ?'),
    done: db.prepare("UPDATE reward_pays SET state = 'paid', hash = COALESCE(?, hash) WHERE id = ? AND state = 'ready'"),
    drop: db.prepare("DELETE FROM reward_pays WHERE id = ? AND state = 'ready'"),
    free: db.prepare('UPDATE reward_lines SET pay_id = NULL WHERE pay_id = ?'),
    due: db.prepare(
      'SELECT l.user_id, u.address, SUM(l.amount) amount FROM reward_lines l JOIN users u ON u.id = l.user_id WHERE l.pay_id IS NULL GROUP BY l.user_id HAVING SUM(l.amount) >= ? ORDER BY amount DESC, l.user_id LIMIT 150'
    ),
    take: db.prepare('UPDATE reward_lines SET pay_id = ? WHERE user_id = ? AND pay_id IS NULL'),
    add: db.prepare(
      "INSERT INTO reward_pays (id, chain_id, contract, token, payer, people, total, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', ?)"
    ),
  };
  const read = async (chainId, to, fn, args, from) =>
    PAY.decodeFunctionResult(
      fn,
      await call(chainId, 'eth_call', [{ to, data: PAY.encodeFunctionData(fn, args), ...(from ? { from } : {}) }, 'latest'])
    );
  const isPaid = async (p) => {
    const [sum] = await read(p.chain_id, p.contract, 'paid', [p.payer, p.id]);
    return sum !== 0n;
  };
  const due = () => q.due.all(LEAST);
  /** The list to pay now. The one already made comes back as it was, until the network says that it is paid: it cannot be paid twice. */
  async function list({ chainId, contract, token, payer }) {
    const takes = async (a) => {
      try {
        return (await read(chainId, token, 'transfer', [a, 1n], payer))[0];
      } catch (e) {
        if (!/revert|execution/i.test(e.message)) throw e;
        return false;
      }
    }; // false: an address that this money refuses. It must not stop the others
    const old = q.ready.get();
    if (old) {
      if (await isPaid(old)) q.done.run(null, old.id);
      else if (old.payer.toLowerCase() === payer.toLowerCase() && old.contract === contract) {
        const people = JSON.parse(old.people);
        const bad = now() - old.at > HOUR ? (await Promise.all(people.map((p) => takes(p[0])))).some((x) => !x) : false;
        if (!bad) return { ...old, people, refused: [] };
        q.free.run(old.id);
        q.drop.run(old.id); /* one of them refuses this money since: the whole list can never pass. Another one is made without them */
      } else throw new Error('A list made for another wallet or another contract is not paid yet.');
    }
    if ((await read(chainId, token, 'balanceOf', [payer]))[0] === 0n) {
      const l = due();
      return {
        people: l.map((p) => [getAddress(p.address.toLowerCase()), p.amount]),
        total: l.reduce((n, p) => n + p.amount, 0),
        refused: [],
      };
    } // nothing to pay with yet: what it will cost, and no list is made
    const refused = [];
    const ok = new Set();
    for (const p of due())
      if (await takes(p.address)) ok.add(p.user_id);
      else refused.push(p.address);
    if (!ok.size) return { people: [], total: 0, refused };
    const id = `0x${crypto.randomBytes(32).toString('hex')}`;
    let people;
    let total;
    db.exec('BEGIN IMMEDIATE');
    try {
      const l = due().filter((p) => ok.has(p.user_id));
      /* read again: a week may have been closed in the meantime */ total = l.reduce((n, p) => n + p.amount, 0);
      people = l.map((p) => [getAddress(p.address.toLowerCase()), p.amount]);
      q.add.run(id, chainId, contract, token, payer, JSON.stringify(people), total, now());
      for (const p of l) q.take.run(id, p.user_id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { id, chain_id: chainId, contract, token, payer, people, total, refused };
  }
  async function settle(id, hash) {
    const p = id ? q.get.get(id) : q.ready.get();
    if (!p || p.state === 'paid') return !!p;
    if (!(await isPaid(p))) return false;
    let seen = null;
    if (/^0x[0-9a-f]{64}$/i.test(hash || '')) {
      const r = await call(p.chain_id, 'eth_getTransactionReceipt', [hash]).catch(() => null);
      if (r && r.status === '0x1' && String(r.to).toLowerCase() === p.contract.toLowerCase()) seen = hash.toLowerCase();
    }
    q.done.run(seen, p.id);
    return true;
  }
  return {
    list,
    settle,
    due,
    calldata: (p) => PAY.encodeFunctionData('pay', [p.id, p.token, p.people.map((x) => x[0]), p.people.map((x) => BigInt(x[1]))]),
  };
}

function mountRewards(
  app,
  {
    db,
    needAccount,
    RPC,
    chainById,
    dollarOf,
    referrals,
    confirmed,
    holderRule,
    makeLevel,
    tell = async () => {},
    admins = () => [],
    now = Date.now,
    noTimers = false,
    env = process.env,
    wait = 3 * HOUR,
  }
) {
  const set = settings(env);
  const net = set && chainById(set.chainId);
  const token = net && dollarOf(set.chainId);
  const on = !!(set && net && token);
  db.exec(TABLES);
  const pays = makePays({ db, now, call: (id, m, p) => RPC.call(chainById(id), m, p, 8000) });
  const q = {
    open: db.prepare(
      'SELECT t.id, t.user_id, t.chain_id, t.hash, t.status, t.created_at FROM transactions t WHERE t.usd IS NOT NULL AND t.ok IS NULL AND t.created_at < ? ORDER BY t.created_at DESC LIMIT 60'
    ),
    ok: db.prepare('UPDATE transactions SET ok = ? WHERE id = ?'),
    fees: db.prepare(
      'SELECT COALESCE(u.parent_id, u.id) who, SUM(t.fee_usd) fee FROM transactions t JOIN users u ON u.id = t.user_id WHERE t.fee_usd > 0 AND t.ok = 1 AND t.created_at >= ? AND t.created_at < ? GROUP BY who'
    ),
    unsure: db.prepare('SELECT 1 FROM transactions WHERE fee_usd > 0 AND ok IS NULL AND created_at >= ? AND created_at < ? LIMIT 1'),
    inviter: db.prepare('SELECT referrer_id r FROM referrals WHERE friend_id = ? AND same_place = 0'),
    counted: db.prepare('SELECT COUNT(*) n FROM referrals WHERE referrer_id = ? AND counted_at IS NOT NULL AND counted_at < ?'),
    lastWeek: db.prepare('SELECT * FROM reward_weeks ORDER BY week DESC LIMIT 1'),
    firstFee: db.prepare('SELECT MIN(created_at) at FROM transactions WHERE fee_usd > 0'),
    addWeek: db.prepare('INSERT INTO reward_weeks (week, fees, pot, carry, closed_at) VALUES (?, ?, ?, ?, ?)'),
    addLine: db.prepare('INSERT INTO reward_lines (week, user_id, credit, boost, amount) VALUES (?, ?, ?, ?, ?)'),
    mine: db.prepare(
      'SELECT l.week, l.amount, l.boost, p.state, p.hash FROM reward_lines l LEFT JOIN reward_pays p ON p.id = l.pay_id WHERE l.user_id = ? ORDER BY l.week DESC LIMIT 26'
    ),
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    told: db.prepare("SELECT id FROM reward_pays WHERE state = 'paid' AND told = 0"),
    setTold: db.prepare('UPDATE reward_pays SET told = 1 WHERE id = ?'),
    inPay: db.prepare('SELECT user_id, SUM(amount) amount FROM reward_lines WHERE pay_id = ? GROUP BY user_id'),
  };
  const dollars = (m) => (Math.floor(m / 10_000) / 100).toFixed(2);
  const has = (id, before) => q.counted.get(id, before).n >= NEED;
  const inviterOf = (id) => {
    const r = q.inviter.get(id);
    return r ? r.r : null;
  };
  // how much of the platform's token the account holds at this moment, in all its wallets and vaults: one step of BOOSTS. For a finished week: when it is closed
  let level = null;
  let ruleKey = null;
  const levels = () => {
    const r = holderRule();
    const k = r ? `${r.chainId}:${r.address}` : '';
    if (k !== ruleKey) {
      ruleKey = k;
      level = r ? makeLevel({ ...r, tiers: BOOSTS.map((b) => ({ min: b.min, fee: 1 / b.x })) }) : null;
    }
    return level;
  };
  const boostOf = async (id) => {
    const l = levels();
    if (!l) return 1;
    const i = await l.level(q.user.get(id));
    return i < 0 ? 1 : BOOSTS[i].x;
  };
  const compute = async (from, to, carry, strict) => {
    const fees = q.fees.all(from, to).map((f) => ({ who: f.who, fee: micro(f.fee) }));
    const who = new Set();
    for (const f of fees) {
      const up = inviterOf(f.who);
      if (up && has(up, to)) who.add(up);
      else if (has(f.who, to)) who.add(f.who);
    }
    const boosts = new Map();
    for (const id of who) {
      try {
        boosts.set(id, await boostOf(id));
      } catch (e) {
        if (strict) throw e;
        boosts.set(id, 1);
      }
    }
    return share({ fees, inviterOf, active: (id) => has(id, to), boost: (id) => boosts.get(id) || 1, carry });
  };

  let busy = false;
  async function tick() {
    if (!on || busy) return;
    busy = true;
    try {
      levels();
      for (const t of q.open.all(now() - 60_000)) {
        const old = now() - t.created_at > 3 * DAY;
        let ok = null;
        try {
          ok = await confirmed(t);
        } catch {
          /* the network does not answer */
        }
        if (ok) q.ok.run(1, t.id);
        else if (ok === false || old) q.ok.run(0, t.id);
      }
      referrals.count(now());
      const last = q.lastWeek.get();
      const first = q.firstFee.get().at;
      let week = last ? last.week + WEEK : first ? weekOf(first) : null;
      let carry = last ? last.carry : 0;
      while (week !== null && now() >= week + WEEK + wait && !q.unsure.get(week, week + WEEK)) {
        // a week is closed once, when every swap of it is known
        const s = await compute(week, week + WEEK, carry, true);
        db.exec('BEGIN IMMEDIATE');
        try {
          q.addWeek.run(week, s.fees, s.pot, s.left, now());
          for (const l of s.lines) q.addLine.run(week, l.who, l.credit, l.boost, l.amount);
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
        const d = pays.due();
        if (s.lines.length && d.length)
          for (const a of admins())
            await tell(a, 'reward_due', { amount: dollars(d.reduce((n, x) => n + x.amount, 0)), people: d.length }, '/app');
        week += WEEK;
        carry = s.left;
      }
      await pays.settle().catch(() => {});
      for (const p of q.told.all()) {
        q.setTold.run(p.id);
        for (const l of q.inPay.all(p.id)) await tell(l.user_id, 'reward_paid', { amount: dollars(l.amount) }, '/app/rewards');
      }
    } finally {
      busy = false;
    }
  }
  if (on && !noTimers) {
    setInterval(() => {
      tick().catch(() => {});
    }, 10 * 60_000).unref();
    setTimeout(() => {
      tick().catch(() => {});
    }, 20_000).unref();
  }

  let live = null;
  const current = async () => {
    if (live && now() - live.at < 60_000 && live.week === weekOf(now())) return live;
    const week = weekOf(now());
    const last = q.lastWeek.get();
    live = { week, at: now(), s: await compute(week, week + WEEK, last ? last.carry : 0, false) };
    return live;
  };
  app.get('/api/rewards', needAccount, async (req, res) => {
    const id = req.account.id;
    const r = referrals.status(id);
    const base = {
      on,
      code: r.code,
      need: NEED,
      minUsd: MIN_USD,
      counted: r.counted,
      friends: r.friends.map((f) => ({ joinedAt: f.joinedAt, counted: f.counted, samePlace: f.samePlace })),
      share: SHARE * 100,
    };
    if (!on) return res.json(base);
    referrals.count(now());
    const c = await current();
    const mine = c.s.lines.find((l) => l.who === id);
    let have = null;
    try {
      const l = levels();
      have = l ? await l.level(q.user.get(id)) : null;
    } catch {
      have = null;
    }
    const rule = holderRule();
    return res.json({
      ...base,
      counted: referrals.status(id).counted,
      week: {
        from: c.week,
        to: c.week + WEEK,
        pot: c.s.pot,
        people: c.s.lines.length,
        mine: mine ? mine.amount : 0,
        credit: mine ? mine.credit : 0,
      },
      token: rule ? { name: rule.name, steps: BOOSTS, have: have === null || have < 0 ? null : have } : null,
      waits: q.mine
        .all(id)
        .filter((l) => !l.state)
        .reduce((n, l) => n + l.amount, 0),
      past: q.mine.all(id).map((l) => ({ week: l.week, amount: l.amount, boost: l.boost, state: l.state || 'waits', hash: l.hash })),
      dollar: token.symbol,
      network: net.name,
      explorer: net.explorer || '',
    });
  });
  const sums = () => {
    const w = db.prepare('SELECT * FROM reward_weeks ORDER BY week DESC LIMIT 12').all();
    const d = pays.due();
    return {
      on,
      weeks: w,
      due: d.reduce((n, x) => n + x.amount, 0),
      people: d.length,
      ready: !!db.prepare("SELECT 1 FROM reward_pays WHERE state = 'ready'").get(),
      paid: db.prepare("SELECT COALESCE(SUM(total), 0) n FROM reward_pays WHERE state = 'paid'").get().n,
      active: db
        .prepare(
          'SELECT COUNT(*) n FROM (SELECT referrer_id FROM referrals WHERE counted_at IS NOT NULL GROUP BY referrer_id HAVING COUNT(*) >= ?)'
        )
        .get(NEED).n,
    };
  };
  return { on: () => on, tick, sums, pays, compute, current };
}
module.exports = { mountRewards, makePays, share, settings, weekOf, SHARE, BOOSTS, LEAST, WEEK, PAY };
