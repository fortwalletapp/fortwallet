'use strict';
// Fort Agent, the small agent of the platform (test version). It talks to nobody and decides nothing: it executes the orders that its owner wrote, one payment each, to one person, when a date comes or
// when a number crosses a line. What can go wrong is small by construction: the person, the amount, the number of times and the shortest wait between two are in the contract (FortAgent.order), signed
// by the owner. This server only says "now", with a key that can do nothing else. It can be late, or be wrong about the moment. It can never pay somebody else, or more, or more often.
//   - time: once, every day, every week, every month, at an hour of the clock of the owner.
//   - price: when a coin is under or above so many dollars. Read twice, a minute apart: a price that jumps for a second pays nobody.
//   - low: when what an address holds falls under so much. To fill again the wallet of somebody, or the pocket of another agent.
// An order that cannot be paid (an empty pocket, a network that is too expensive) is tried again, and its owner hears of it once.
const { Wallet, getAddress, Interface } = require('ethers');
const A = require('../../public/js/agentlib');
const { tidy } = require('../asks');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const E20 = new Interface(['function balanceOf(address) view returns (uint256)']);
// ---------------- the clock of a person ----------------
const partsOf = (t, tz) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(t))
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, Number(p.value)])
  );
const goodZone = (tz) => {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
/** the moment when the clock of this place shows this date and this hour. An hour that does not exist (the night when it goes forward) gives the one just after */
function atClock(y, mo, d, h, mi, tz) {
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let t = want;
  let late = 0;
  for (let i = 0; i < 4; i += 1) {
    const p = partsOf(t, tz);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (shown === want) return t;
    if (shown > want) late = t;
    t += want - shown;
  }
  return late || t;
}
/** the first time after `after` for this rhythm. w: { rhythm, at (the first one), tz } */
function nextAt(w, after) {
  if (w.rhythm === 'once') return w.at > after ? w.at : null;
  const f = partsOf(w.at, w.tz);
  if (w.at > after) return w.at;
  const p = partsOf(after, w.tz);
  const step = (k) => {
    if (w.rhythm === 'month') {
      const m = p.year * 12 + p.month - 1 + k;
      const y = Math.floor(m / 12);
      const mo = (m % 12) + 1;
      const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      return atClock(y, mo, Math.min(f.day, last), f.hour, f.minute, w.tz);
    }
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day + k));
    return atClock(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), f.hour, f.minute, w.tz);
  };
  if (w.rhythm === 'month') {
    for (let k = 0; k < 3; k += 1) {
      const t = step(k);
      if (t > after) return t;
    }
    return null;
  }
  const dow = new Date(Date.UTC(f.year, f.month - 1, f.day)).getUTCDay();
  for (let k = 0; k < 9; k += 1) {
    const t = step(k);
    if (t > after && (w.rhythm === 'day' || new Date(Date.UTC(p.year, p.month - 1, p.day + k)).getUTCDay() === dow)) return t;
  }
  return null;
}
/** what the page says of an order, cleaned. null: it is not one */
function whenOf(x, now) {
  if (!x || typeof x !== 'object') return null;
  if (x.k === 'time') {
    const at = Number(x.at);
    if (
      !['once', 'day', 'week', 'month'].includes(x.rhythm) ||
      !Number.isSafeInteger(at) ||
      at < now - DAY ||
      at > now + 3 * 366 * DAY ||
      typeof x.tz !== 'string' ||
      x.tz.length > 60 ||
      !goodZone(x.tz)
    )
      return null;
    return { k: 'time', rhythm: x.rhythm, at, tz: x.tz };
  }
  if (x.k === 'price') {
    const usd = Number(x.usd);
    if (!['<', '>'].includes(x.op) || !(usd > 0) || usd > 1e9 || !/^0x[0-9a-fA-F]{40}$/.test(String(x.token))) return null;
    return { k: 'price', op: x.op, usd, token: getAddress(String(x.token).toLowerCase()), symbol: tidy(x.symbol).slice(0, 16) };
  }
  if (x.k === 'low') {
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(x.who)) || !/^[1-9]\d{0,30}$/.test(String(x.below))) return null;
    return { k: 'low', who: getAddress(String(x.who).toLowerCase()), name: tidy(x.name).slice(0, 40), below: String(x.below) };
  }
  return null;
}

function mountOrders(app, S) {
  const {
    db,
    q,
    I,
    on,
    moneyAt,
    usdOf,
    run,
    rpc,
    wait,
    now,
    same,
    tell,
    short,
    fail,
    needUser,
    pass,
    find,
    newId,
    note,
    prices,
    houseKey,
  } = S;
  const house = houseKey ? new Wallet(houseKey) : null;
  db.exec(
    "CREATE TABLE IF NOT EXISTS agent_orders ( id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, no INTEGER NOT NULL, token TEXT NOT NULL, whom TEXT NOT NULL, whom_name TEXT, raw TEXT NOT NULL, every INTEGER NOT NULL, until INTEGER NOT NULL, times INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, when_ TEXT NOT NULL, why TEXT, state TEXT NOT NULL DEFAULT 'on', next_at INTEGER, last_at INTEGER, seen INTEGER NOT NULL DEFAULT 0, trouble TEXT, told INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, UNIQUE (agent_id, chain_id, no) ); CREATE INDEX IF NOT EXISTS agent_orders_on ON agent_orders(state, next_at)"
  );
  const o = {
    add: db.prepare(
      'INSERT OR IGNORE INTO agent_orders (id, agent_id, chain_id, no, token, whom, whom_name, raw, every, until, times, when_, why, next_at, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    of: db.prepare('SELECT * FROM agent_orders WHERE agent_id = ? ORDER BY at DESC LIMIT 100'),
    get: db.prepare('SELECT * FROM agent_orders WHERE id = ? AND agent_id = ?'),
    due: db.prepare("SELECT * FROM agent_orders WHERE state = 'on' AND next_at <= ? ORDER BY next_at LIMIT 40"),
    paid: db.prepare(
      'UPDATE agent_orders SET done = ?, last_at = ?, next_at = ?, state = ?, seen = 0, trouble = NULL, told = 0 WHERE id = ?'
    ),
    later: db.prepare('UPDATE agent_orders SET next_at = ?, trouble = ?, told = ? WHERE id = ?'),
    look: db.prepare('UPDATE agent_orders SET next_at = ?, seen = ?, trouble = NULL WHERE id = ?'),
    state: db.prepare('UPDATE agent_orders SET state = ?, next_at = NULL WHERE id = ?'),
    count: db.prepare("SELECT COUNT(*) n FROM agent_orders WHERE state = 'on'"),
  };
  const LOOK = { price: MIN, low: 2 * MIN };
  const line = (x) => ({
    id: x.id,
    chainId: x.chain_id,
    no: x.no,
    token: x.token,
    whom: getAddress(x.whom),
    whomName: x.whom_name,
    raw: x.raw,
    every: x.every,
    until: x.until,
    times: x.times,
    done: x.done,
    when: JSON.parse(x.when_),
    why: x.why,
    state: x.state,
    nextAt: x.next_at,
    lastAt: x.last_at,
    trouble: x.trouble,
    at: x.at,
  });
  S.ordersOf = (a) => (a.kind === 'house' ? o.of.all(a.id).map(line) : []);
  S.house = house ? house.address : null;
  /** is it the moment? true, false, or null when nobody knows */
  async function ready(x, w) {
    if (w.k === 'time') return true;
    if (w.k === 'price') {
      const m = moneyAt(x.chain_id, w.token);
      const p = m
        ? await usdOf(x.chain_id, m)
        : await prices(x.chain_id, [w.token]).then(
            (r) => r.get(w.token.toLowerCase()) || null,
            () => null
          );
      return p > 0 ? (w.op === '<' ? p < w.usd : p > w.usd) : null;
    }
    try {
      const have =
        x.token === A.COIN
          ? BigInt(await rpc(x.chain_id, 'eth_getBalance', [w.who, 'latest']))
          : E20.decodeFunctionResult(
              'balanceOf',
              await rpc(x.chain_id, 'eth_call', [{ to: x.token, data: E20.encodeFunctionData('balanceOf', [w.who]) }, 'latest'])
            )[0];
      return have < BigInt(w.below);
    } catch {
      return null;
    }
  }
  async function one(x) {
    const a = q.get.get(x.agent_id);
    const w = JSON.parse(x.when_);
    const t = now();
    if (!a || a.state !== 'on' || !house) {
      o.later.run(t + HOUR, x.trouble, x.told, x.id);
      return;
    }
    if (x.done >= x.times || (x.until && t / 1000 > x.until)) {
      o.state.run('over', x.id);
      return;
    }
    const gap = w.k === 'time' ? 0 : LOOK[w.k];
    if (w.k !== 'time') {
      if (x.last_at && t < x.last_at + x.every * 1000) {
        o.look.run(x.last_at + x.every * 1000 + 30_000, 0, x.id);
        return;
      }
      const yes = await ready(x, w);
      if (yes === null) {
        o.later.run(t + 5 * MIN, x.trouble, x.told, x.id);
        return;
      }
      if (!yes) {
        o.look.run(t + gap, 0, x.id);
        return;
      }
      if (!x.seen) {
        o.look.run(t + MIN, 1, x.id);
        return;
      }
    }
    const m = moneyAt(x.chain_id, x.token);
    if (!m) {
      o.later.run(t + HOUR, 'This money is not known here any more.', x.told, x.id);
      return;
    }
    const from = (r) => {
      const next = w.k === 'time' ? nextAt(w, Math.max(r, w.at)) : r + x.every * 1000 + 30_000;
      const done = x.done + 1;
      const over = done >= x.times || next === null || (x.until && next / 1000 > x.until);
      o.paid.run(done, r, over ? null : next, over ? 'over' : 'on', x.id);
    };
    try {
      const r = await run(a, houseKey, {
        id: x.chain_id,
        no: x.no,
        m,
        raw: BigInt(x.raw),
        to: getAddress(x.whom),
        whomName: x.whom_name,
        why: x.why,
      });
      if (r.state === 'failed') throw S.no('TransferFailed');
      from(t); /* the next date counts from when it was due, not from when the network answered */
    } catch (e) {
      if (e.why === 'TooLate') {
        o.state.run('over', x.id);
        return;
      }
      if (e.why === 'BadOrder') {
        o.state.run('off', x.id);
        return;
      }
      if (e.why === 'TooEarly') {
        o.later.run(t + 10 * MIN, x.trouble, x.told, x.id);
        return;
      }
      const empty = e.why === 'TransferFailed';
      const say =
        e.why === 'IsStopped'
          ? 'This agent is stopped.'
          : empty
            ? 'There is not enough money in its pocket, or the address refuses it.'
            : e.why === 'costly'
              ? 'The network is very expensive right now.'
              : e.why === 'BadSignature'
                ? 'This agent has another key now.'
                : 'The network does not answer right now.';
      o.later.run(t + (empty || e.why === 'IsStopped' ? HOUR : 5 * MIN), say, empty ? 1 : x.told, x.id);
      if (empty && !x.told)
        await tell(
          a.user_id,
          'agent_empty',
          { agent: a.name, amount: S.words(x.raw, m), name: x.whom_name || short(getAddress(x.whom)) },
          `/app/agents?a=${a.id}`
        ).catch(() => {});
    }
  }
  /** the owner signed new orders: what the contract wrote is read, and kept with the moment that a contract cannot know */
  app.post('/api/agents/:id/orders', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    if (a.kind !== 'house' || !house) return fail(res, 400, 'This agent takes no orders.');
    const b = req.body || {};
    const id = Number(b.chainId);
    const list = Array.isArray(b.list) ? b.list.slice(0, 20) : [];
    if (!on().includes(id) || !/^0x[0-9a-fA-F]{64}$/.test(String(b.hash || '')) || !list.length)
      return fail(res, 400, 'Not a transaction.');
    const whens = list.map((x) => whenOf(x && x.when, now()));
    if (whens.some((w) => !w)) return fail(res, 400, 'This order is not complete.');
    const r = await wait(id, String(b.hash).toLowerCase(), 40_000);
    if (!r) return fail(res, 504, 'The network has not answered yet. Reload the page in a minute.');
    if (r.status === '0x0') return fail(res, 409, 'The network refused this transaction.');
    const made = [];
    for (const l of r.logs || []) {
      if (!same(l.address, a.address)) continue;
      try {
        const e = I.parseLog(l);
        if (e && e.name === 'Ordered') made.push({ no: Number(e.args.id), ...e.args.order.toObject() });
      } catch {
        /* another event */
      }
    }
    if (made.length !== list.length) return fail(res, 409, 'These orders are not the ones of this transaction.');
    made.forEach((x, i) => {
      const w = whens[i];
      const t = now();
      const next = w.k === 'time' ? (w.at > t ? w.at : t) : t;
      o.add.run(
        newId(),
        a.id,
        id,
        x.no,
        x.token === A.COIN ? A.COIN : getAddress(x.token),
        x.to.toLowerCase(),
        tidy(list[i].name).slice(0, 40) || null,
        String(x.amount),
        Number(x.every),
        Number(x.until),
        Number(x.times),
        JSON.stringify(w),
        tidy(list[i].why).slice(0, 200) || null,
        next,
        t
      );
      note(a, {
        kind: 'ordered',
        state: 'done',
        chain: id,
        m: moneyAt(id, x.token),
        raw: x.amount,
        whom: x.to,
        whomName: tidy(list[i].name).slice(0, 40) || null,
        hash: String(b.hash).toLowerCase(),
      });
    });
    return res.json({ ok: true, orders: S.ordersOf(a) });
  });
  app.post('/api/agents/:id/orders/:o/off', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const x = o.get.get(String(req.params.o), a.id);
    if (!x) return fail(res, 404, 'This order does not exist.');
    const h = String((req.body || {}).hash || '');
    if (/^0x[0-9a-fA-F]{64}$/.test(h)) await wait(x.chain_id, h.toLowerCase(), 25_000);
    const [l] =
      I.decodeFunctionResult(
        'ordersFrom',
        await rpc(x.chain_id, 'eth_call', [{ to: a.address, data: I.encodeFunctionData('ordersFrom', [x.no, 1]) }, 'latest']).catch(
          () => '0x'
        )
      ) || [];
    if (!l || !l[0] || l[0].order.times !== 0n) return fail(res, 409, 'This order is still in the contract. Try again in a moment.');
    o.state.run('off', x.id);
    return res.json({ ok: true });
  });
  async function tick() {
    for (const x of o.due.all(now()))
      await one(x).catch((e) => {
        console.error('agents', e.message);
        o.later.run(now() + 5 * MIN, x.trouble, x.told, x.id);
      });
  }
  return { tick, address: house ? house.address : null, count: () => o.count.get().n };
}
module.exports = { mountOrders, nextAt, atClock, whenOf };
