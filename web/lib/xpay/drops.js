'use strict';
// Envelopes: "@fortwalletapp drop 20 USDC for 10 people". The first ones who answer the post and open Fort Wallet share the money.
//   1. The post only prepares the envelope. Its author chooses the network in the wallet and signs with their own key: one deposit for each part, in the
//      contract of the payments by post (evm/src/FortXPay.sol). Nothing new was deployed for this.
//   2. Each part is locked for a "seat": a number that no X account has (they are far below 2^62). Nobody can claim it by linking an account.
//   3. Someone who answered the post, and whose X account is linked to a wallet here, takes a seat that is still free. The server then states, like for any
//      payment by post, that this seat belongs to this wallet, and the contract pays it. The parts nobody took go back to the author: during the first hour,
//      or after 30 days (rules of the contract, not of this server).
// Against programs that answer first: an X account linked by its real owner, older than a month, one part per person and per wallet, two per connection,
// five a day. Someone with many old accounts can still take several parts, and the page says so.
const crypto = require('node:crypto');
const { ZeroAddress } = require('ethers');
const { timeOf } = require('./api');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const FEWEST = 2;
const MOST = 20;
const OLD = 30 * DAY;
const PER_PLACE = 2;
const PER_DAY = 5;
const OPEN = 5; // envelopes of one person at the same time
const low = (a) => String(a || '').toLowerCase();

/** the number of a seat: from 2^62 to 2^63, always the same for the same post, author and place in the list */
const seatId = (post, from, n) =>
  String(
    (BigInt(
      `0x${crypto
        .createHash('sha256')
        .update(`fort-drop|${post}|${low(from)}|${n}`)
        .digest('hex')
        .slice(0, 16)}`
    ) >>
      2n) |
      (1n << 62n)
  );
/** an X account made after 2014 carries its day of birth in its number; an older one has a short number */
const bornAt = (xId) => (BigInt(xId) < 10n ** 15n ? 0 : timeOf(xId));
/** total in `people` parts. Equal ones, or by chance: nobody below a fifth of the average, and the sum never above the total */
function shares(total, people, lucky, least, most, rand = (max) => BigInt(`0x${crypto.randomBytes(16).toString('hex')}`) % max) {
  const n = BigInt(people);
  const each = total / n;
  if (each < least || each > most || each <= 0n) return null;
  if (!lucky) return Array(people).fill(each);
  const floor = each / 5n > least ? each / 5n : least;
  const parts = [];
  let left = total;
  for (let i = people; i > 1; i -= 1) {
    const rest = BigInt(i - 1) * floor;
    let top = (left / BigInt(i)) * 2n;
    if (top > left - rest) top = left - rest;
    if (top > most) top = most;
    const low2 = left - BigInt(i - 1) * most;
    const from = low2 > floor ? low2 : floor;
    const x = top > from ? from + rand(top - from + 1n) : from;
    parts.push(x);
    left -= x;
  }
  parts.push(left);
  return parts.every((x) => x >= least && x <= most) ? parts : Array(people).fill(each);
}

function mountDrops(
  app,
  {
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
    linkOf,
    userOf,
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
    newRef,
    used = () => {},
    now,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS x_drops ( id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, post_id TEXT NOT NULL UNIQUE, from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, from_x TEXT NOT NULL, from_handle TEXT NOT NULL,
      amount TEXT NOT NULL, unit TEXT NOT NULL, net INTEGER, people INTEGER NOT NULL, lucky INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, chain_id INTEGER, token TEXT, symbol TEXT, decimals INTEGER, answer TEXT, at INTEGER NOT NULL, opened_at INTEGER, changed_at INTEGER NOT NULL );
    CREATE INDEX IF NOT EXISTS x_drops_from ON x_drops(from_user, at); CREATE INDEX IF NOT EXISTS x_drops_state ON x_drops(state, changed_at);
    -- the parts of an envelope. seat: its number in the contract. place: a mark of the connection that took it, made with a secret of the server
    CREATE TABLE IF NOT EXISTS x_seats ( drop_id INTEGER NOT NULL REFERENCES x_drops(id) ON DELETE CASCADE, n INTEGER NOT NULL, seat TEXT NOT NULL UNIQUE, raw TEXT NOT NULL, hash TEXT, hash_at INTEGER, deposit INTEGER, user_id INTEGER, x_id TEXT, handle TEXT, place TEXT, taken_at INTEGER, PRIMARY KEY (drop_id, n) );
    CREATE INDEX IF NOT EXISTS x_seats_user ON x_seats(user_id, taken_at);
    -- who answered the post of an envelope: number and name of the X account, never the text
    CREATE TABLE IF NOT EXISTS x_hands ( drop_id INTEGER NOT NULL REFERENCES x_drops(id) ON DELETE CASCADE, x_id TEXT NOT NULL, handle TEXT, at INTEGER NOT NULL, PRIMARY KEY (drop_id, x_id) ); CREATE INDEX IF NOT EXISTS x_hands_x ON x_hands(x_id);`);
  const q = {
    add: db.prepare(
      "INSERT INTO x_drops (ref, post_id, from_user, from_x, from_handle, amount, unit, net, people, lucky, state, at, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ask', ?, ?)"
    ),
    open: db.prepare("SELECT COUNT(*) n FROM x_drops WHERE from_user = ? AND state IN ('ask', 'fund', 'open')"),
    byRef: db.prepare('SELECT * FROM x_drops WHERE ref = ?'),
    one: db.prepare('SELECT * FROM x_drops WHERE id = ?'),
    byPost: db.prepare("SELECT * FROM x_drops WHERE (post_id = ?1 OR answer = ?1) AND state IN ('ask', 'fund', 'open')"),
    mine: db.prepare('SELECT * FROM x_drops WHERE from_user = ? ORDER BY at DESC LIMIT 20'),
    fix: db.prepare(
      "UPDATE x_drops SET state = 'fund', chain_id = ?, token = ?, symbol = ?, decimals = ?, changed_at = ? WHERE id = ? AND state = 'ask'"
    ),
    state: db.prepare(
      "UPDATE x_drops SET state = ?1, opened_at = CASE WHEN ?1 = 'open' THEN ?2 ELSE opened_at END, changed_at = ?2 WHERE id = ?3 AND state = ?4"
    ),
    answer: db.prepare('UPDATE x_drops SET answer = ? WHERE id = ?'),
    funding: db.prepare("SELECT * FROM x_drops WHERE state = 'fund' LIMIT 60"),
    stale: db.prepare("SELECT * FROM x_drops WHERE state = 'ask' AND at < ?"),
    seats: db.prepare('SELECT * FROM x_seats WHERE drop_id = ? ORDER BY n'),
    seat: db.prepare('INSERT INTO x_seats (drop_id, n, seat, raw) VALUES (?, ?, ?, ?)'),
    bySeat: db.prepare('SELECT * FROM x_seats WHERE seat = ?'),
    flew: db.prepare('UPDATE x_seats SET hash = ?, hash_at = ? WHERE seat = ? AND hash IS NULL AND deposit IS NULL'),
    fell: db.prepare('UPDATE x_seats SET hash = NULL, hash_at = NULL WHERE seat = ? AND hash = ? AND deposit IS NULL'),
    landed: db.prepare('UPDATE x_seats SET deposit = ? WHERE seat = ? AND deposit IS NULL'),
    dep: db.prepare(
      'SELECT * FROM x_deposits WHERE chain_id = ? AND x_id = ? AND sender = ? COLLATE NOCASE AND token = ? COLLATE NOCASE AND raw = ? ORDER BY id LIMIT 1'
    ),
    depOne: db.prepare('SELECT * FROM x_deposits WHERE chain_id = ? AND id = ?'),
    hand: db.prepare('INSERT OR IGNORE INTO x_hands (drop_id, x_id, handle, at) VALUES (?, ?, ?, ?)'),
    raised: db.prepare('SELECT * FROM x_hands WHERE drop_id = ? AND x_id = ?'),
    hands: db.prepare('SELECT COUNT(*) n FROM x_hands WHERE drop_id = ?'),
    forMe: db.prepare(
      "SELECT d.* FROM x_hands h JOIN x_drops d ON d.id = h.drop_id WHERE h.x_id = ? AND d.state IN ('fund', 'open', 'over') AND d.from_user != ? ORDER BY d.at DESC LIMIT 20"
    ),
    myPart: db.prepare('SELECT * FROM x_seats WHERE drop_id = ? AND (user_id = ? OR x_id = ?)'),
    here: db.prepare('SELECT COUNT(*) n FROM x_seats WHERE drop_id = ? AND place = ?'),
    today: db.prepare('SELECT COUNT(*) n FROM x_seats WHERE (user_id = ?1 OR x_id = ?2) AND taken_at > ?3'),
    take: db.prepare('UPDATE x_seats SET user_id = ?, x_id = ?, handle = ?, place = ?, taken_at = ? WHERE seat = ? AND user_id IS NULL'),
    leave: db.prepare(
      'UPDATE x_seats SET user_id = NULL, x_id = NULL, handle = NULL, place = NULL, taken_at = NULL WHERE seat = ? AND user_id = ?'
    ),
    paid: db.prepare('UPDATE x_deposits SET hash = ?, hash_at = ? WHERE chain_id = ? AND id = ?'),
    old: db.prepare(
      "DELETE FROM x_drops WHERE (state IN ('no', 'old') AND at < ?1) OR (state IN ('over', 'fund', 'open') AND changed_at < ?2 AND NOT EXISTS (SELECT 1 FROM x_seats s JOIN x_deposits p ON p.chain_id = x_drops.chain_id AND p.id = s.deposit WHERE s.drop_id = x_drops.id AND p.state IN (1, 2)))"
    ),
    forget: db.prepare('UPDATE x_seats SET place = NULL WHERE taken_at < ?'),
    count: db.prepare('SELECT state, COUNT(*) n FROM x_drops GROUP BY state'),
  };
  const capOf = (a) => chain.cap(a.id, a.token);
  const spots = (d) => assets(d.unit, d.net).filter((a) => a.id !== SOL && a.id !== BTC && a.id !== 1 && !a.stock && chain.at(a.id)); // Ethereum: ten network fees would cost more than the gift
  const total = (d, a) => toRaw(d.amount, a.decimals);
  const word = (d) => `${d.amount} ${d.symbol || (d.unit === 'USD' ? 'dollars' : d.unit)}`;

  /** a post that asks for an envelope. Returns the word kept about this post, as lib/xpay/index.js does for payments */
  function prepare(r, from, post, note) {
    const no = (why, data) => {
      note(`unclear-${why}`);
      say(post, from.x_id, why, data);
      return `unclear-${why}`;
    };
    if (r.why) return no(r.why);
    if (r.people < FEWEST || r.people > MOST) return no('droppeople');
    const d = { amount: r.amount, unit: r.unit, net: r.net };
    const l = spots(d);
    if (!l.length) return no('dropcoin');
    if (l.every((a) => total(d, a) === null)) return no('amount');
    if (q.open.get(from.user_id).n >= OPEN) return note('toomany');
    const ref = newRef();
    const { lastInsertRowid } = q.add.run(
      ref,
      post,
      from.user_id,
      from.x_id,
      from.handle,
      r.amount,
      r.unit,
      r.net,
      r.people,
      r.lucky ? 1 : 0,
      now(),
      now()
    );
    note('drop');
    tell(from.user_id, 'x_drop_ask', { amount: word(q.one.get(Number(lastInsertRowid))), n: r.people }, '/app/x#drops');
    return 'drop';
  }
  /** an answer under an envelope: its author raised a hand. true when it was one */
  function hand(post, parents) {
    const d = parents.map((p) => q.byPost.get(p)).find(Boolean);
    if (!d) return false;
    const x = String(post.author_id);
    if (x === d.from_x) return true;
    if (q.hands.get(d.id).n >= 5000) return true;
    const l = linked(x);
    if (q.hand.run(d.id, x, l ? l.handle : null, now()).changes && l && d.state === 'open' && l.user_id !== d.from_user && free(d).length)
      tell(l.user_id, 'x_drop_in', { handle: d.from_handle }, '/app/x#drops');
    return true;
  }

  // ---- filling it ----
  const seatsOf = (d) => q.seats.all(d.id).map((s) => ({ ...s, dep: s.deposit ? q.depOne.get(d.chain_id, s.deposit) : null }));
  const free = (d) => seatsOf(d).filter((s) => s.dep && s.dep.state === 1 && !s.user_id);
  const callOf = (d, s) => ({
    to: chain.at(d.chain_id),
    data: ABI.encodeFunctionData('deposit', [s.seat, d.token, BigInt(s.raw), d.post_id]),
    value: d.token === ZeroAddress ? BigInt(s.raw) : 0n,
  });
  /** the network accepted some parts: find them. When none is missing any more, the envelope opens, once */
  async function look(d) {
    if (!d || d.state !== 'fund') return;
    const u = userOf(d.from_user);
    if (!u) return;
    const list = q.seats.all(d.id);
    for (const s of list) {
      if (s.deposit) continue;
      const known = q.dep.get(d.chain_id, s.seat, u.address, d.token, s.raw);
      if (known) {
        q.landed.run(known.id, s.seat);
        continue;
      }
      if (!s.hash) continue;
      const r = await RPC.call(chainById(d.chain_id), 'eth_getTransactionReceipt', [s.hash], 8000).catch(() => undefined);
      if (r === undefined) continue;
      if (!r) {
        if (
          now() - s.hash_at > 20 * MIN &&
          !(await RPC.call(chainById(d.chain_id), 'eth_getTransactionByHash', [s.hash], 8000).catch(() => true))
        )
          q.fell.run(s.seat, s.hash);
        continue;
      }
      if (r.status !== '0x1') {
        q.fell.run(s.seat, s.hash);
        continue;
      }
      const e = chain
        .events(d.chain_id, r)
        .find(
          (l) =>
            l.name === 'Deposited' &&
            String(l.args.xId) === s.seat &&
            String(l.args.amount) === s.raw &&
            low(l.args.sender) === low(u.address)
        );
      if (!e) continue;
      const id = Number(e.args.id);
      if ((await copy(d.chain_id, [id]).catch(() => new Set())).has(id)) q.landed.run(id, s.seat);
    }
    const after = q.seats.all(d.id);
    if (after.length && after.every((s) => s.deposit)) open(d);
  }
  function open(d) {
    if (!q.state.run('open', now(), d.id, 'fund').changes) return;
    used(d.from_user, 'post', `d:${d.ref}`);
    const n = seatsOf(d).filter((s) => s.dep).length;
    const cur = q.one.get(d.id);
    tell(d.from_user, 'x_drop_open', { amount: word(cur), n }, '/app/x#drops');
    for (const h of db.prepare('SELECT x_id FROM x_hands WHERE drop_id = ? ORDER BY at LIMIT 200').all(d.id)) {
      const l = linked(h.x_id);
      if (l && l.user_id !== d.from_user) tell(l.user_id, 'x_drop_in', { handle: d.from_handle }, '/app/x#drops');
    }
    say(d.post_id, d.from_x, d.lucky ? 'droplucky' : 'drop', {
      ref: d.ref,
      from: d.from_handle,
      amount: word(cur),
      n,
      net: netName(d.chain_id),
    }).then((a) => {
      if (a) q.answer.run(a, d.id);
    });
  }
  const busy = new Set();
  const check = async (d) => {
    if (busy.has(d.id)) return;
    busy.add(d.id);
    try {
      await look(d);
    } finally {
      busy.delete(d.id);
    }
  };
  async function round() {
    for (const d of q.funding.all()) await check(d).catch(() => {});
    for (const d of q.stale.all(now() - 3 * DAY)) q.state.run('old', now(), d.id, 'ask');
    for (const d of db.prepare("SELECT * FROM x_drops WHERE state = 'open'").all())
      if (!seatsOf(d).some((s) => s.dep && [1, 2].includes(s.dep.state))) {
        q.state.run('over', now(), d.id, 'open');
        if (seatsOf(d).some((s) => s.dep && s.dep.state === 3)) tell(d.from_user, 'x_drop_over', { amount: word(d) }, '/app/x#drops');
      }
    q.forget.run(now() - 31 * DAY);
    q.old.run(now() - 30 * DAY, now() - 40 * DAY);
  }
  /** called by the relay of server.js before a transaction signed in the browser leaves (index.js, leaving): it must be exactly one part, and it leaves once */
  function leaving(user, ref, id, tx) {
    const [, r, n] = /^drop-([A-Z0-9]{7})-(\d{1,2})$/.exec(String(ref)) || [];
    if (!r) return null;
    const d = q.byRef.get(r);
    if (!d || d.from_user !== user.id || d.state !== 'fund' || d.chain_id !== id)
      return { error: 'This envelope is not waiting for this payment. Reload the page.' };
    const s = q.seats.all(d.id).find((x) => x.n === Number(n));
    if (!s) return { error: 'This envelope is not waiting for this payment. Reload the page.' };
    const c = callOf(d, s);
    if (low(tx.to) !== low(c.to) || tx.data !== c.data || BigInt(tx.value || 0) !== c.value)
      return { error: 'This is not the payment you confirmed. Nothing was sent. Reload the page.' };
    if (!q.flew.run(tx.hash, now(), s.seat).changes) return { error: 'This part was already sent. Reload the page.' };
    return {
      refused: () => q.fell.run(s.seat, tx.hash),
      sent: () => {
        setTimeout(() => check(q.one.get(d.id)).catch(() => {}), 1500).unref();
      },
    };
  }

  // ---- what the pages ask ----
  const view = (d, me) => {
    const l = seatsOf(d);
    const mine = d.from_user === me;
    const s = l.find((x) => x.user_id === me);
    const amt = (raw) => `${fromRaw(raw, d.decimals)} ${d.symbol}`;
    const back = l.filter((x) => x.dep && x.dep.state === 1 && !x.user_id);
    const paid = l.filter((x) => x.dep && x.dep.state === 3);
    return {
      ref: d.ref,
      mine,
      from: d.from_handle,
      amount: word(d),
      people: d.people,
      lucky: !!d.lucky,
      state: d.state,
      chainId: d.chain_id,
      network: d.chain_id ? netName(d.chain_id) : null,
      symbol: d.symbol,
      post: `https://x.com/i/status/${d.post_id}`,
      at: d.at,
      openedAt: d.opened_at,
      seats: l.length,
      funded: l.filter((x) => x.dep).length,
      flying: l.filter((x) => x.hash && !x.dep).length,
      left: back.length,
      taken: l.filter((x) => x.user_id).length,
      each: !d.lucky && l[0] ? amt(l[0].raw) : null,
      ...(mine
        ? {
            hands: q.hands.get(d.id).n,
            back: back.map((x) => ({ id: x.dep.id, since: x.dep.since })),
            who: paid.filter((x) => x.handle).map((x) => ({ handle: x.handle, amount: amt(x.raw) })),
          }
        : {}),
      ...(s ? { part: { amount: amt(s.raw), state: s.dep ? s.dep.state : 0, busy: !!(s.dep && s.dep.hash_at > now() - 2 * MIN) } } : {}),
    };
  };
  app.get('/api/x/drops', needUser, gate, (req, res) => {
    const me = req.user.id;
    const l = linkOf(me);
    const mine = q.mine
      .all(me)
      .filter((d) => !['no', 'old'].includes(d.state))
      .map((d) => view(d, me));
    const others = l
      ? q.forMe
          .all(l.x_id, me)
          .map((d) => view(d, me))
          .filter((d) => d.part || (d.state === 'open' && d.left))
      : [];
    return res.json({ mine, others, most: MOST, fewest: FEWEST });
  });
  const own = (req, res, ...states) => {
    const d = q.byRef.get(String(req.params.ref));
    if (!d || d.from_user !== req.user.id) {
      fail(res, 404, 'This envelope does not exist.');
      return null;
    }
    if (!states.includes(d.state)) {
      fail(res, 409, 'This envelope has changed. Reload the page.');
      return null;
    }
    return d;
  };
  /** where its author can pay it from */
  app.get(
    '/api/x/drops/:ref/ways',
    needUser,
    gate,
    safe(async (req, res) => {
      const d = own(req, res, 'ask');
      if (!d) return undefined;
      const u = userOf(req.user.id);
      const ways = await Promise.all(
        spots(d).map(async (a) => {
          const st = await chain.status(a.id).catch(() => null);
          const cap = st && capOf(a);
          const raw = total(d, a);
          let problem = null;
          let have = null;
          if (raw === null) return null;
          const parts = cap ? shares(raw, d.people, false, cap.least, cap.instant) : null;
          if (!st || !st.open || !cap || !cap.on) problem = 'paused';
          else if (!parts) problem = raw / BigInt(d.people) > cap.instant ? 'most' : 'least';
          const sum = parts ? parts.reduce((x, y) => x + y, 0n) : raw;
          try {
            have = await chain.balance(a.id, a.token, u.address);
            if (!problem && (a.token === ZeroAddress ? have <= sum : have < sum)) problem = 'balance';
          } catch {
            /* unknown: the page says so when it signs */
          }
          return {
            chainId: a.id,
            token: a.token,
            symbol: a.symbol,
            decimals: a.decimals,
            total: String(sum),
            each: parts ? String(parts[0]) : null,
            have: have === null ? null : String(have),
            problem,
            least: cap ? String(cap.least) : null,
            most: cap ? String(cap.instant) : null,
          };
        })
      );
      const rank = (w) => (w.problem === 'balance' ? 1 : w.problem ? 2 : 0);
      return res.json({ drop: view(d, req.user.id), ways: ways.filter(Boolean).sort((a, b) => rank(a) - rank(b)) });
    })
  );
  /** the parts still to sign, one transaction each. The first call fixes the network, the coin and the size of each part */
  app.post(
    '/api/x/drops/:ref/fund',
    needUser,
    gate,
    safe(async (req, res) => {
      let d = own(req, res, 'ask', 'fund');
      if (!d) return undefined;
      if (!running()) return fail(res, 503, 'Payments by tweet are paused. Try again later.');
      if (d.state === 'ask') {
        const b = req.body || {};
        const a = spots(d).find((x) => x.id === Number(b.chainId) && low(x.token) === low(b.token));
        if (!a) return fail(res, 400, 'Unknown network.');
        const st = await chain.status(a.id).catch(() => null);
        const cap = st && st.open ? capOf(a) : null;
        const raw = total(d, a);
        const parts = cap && cap.on && raw !== null ? shares(raw, d.people, !!d.lucky, cap.least, cap.instant) : null;
        if (!parts) return fail(res, 400, 'This envelope cannot leave from this network right now.');
        const u = userOf(req.user.id);
        db.exec('BEGIN');
        try {
          if (!q.fix.run(a.id, a.token, a.symbol, a.decimals, now(), d.id).changes) throw new Error('changed');
          parts.forEach((x, i) => q.seat.run(d.id, i + 1, seatId(d.post_id, u.address, i + 1), String(x)));
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          if (e.message === 'changed') return fail(res, 409, 'This envelope has changed. Reload the page.');
          throw e;
        }
        d = q.one.get(d.id);
      } else await check(d).catch(() => {});
      d = q.one.get(d.id);
      const todo = d.state === 'fund' ? q.seats.all(d.id).filter((s) => !s.deposit && !s.hash) : [];
      return res.json({
        drop: view(d, req.user.id),
        chainId: d.chain_id,
        contract: chain.at(d.chain_id),
        token: d.token,
        symbol: d.symbol,
        decimals: d.decimals,
        sum: String(todo.reduce((x, s) => x + BigInt(s.raw), 0n)),
        parts: todo.map((s) => {
          const c = callOf(d, s);
          return { n: s.n, raw: s.raw, data: c.data, value: String(c.value) };
        }),
      });
    })
  );
  /** some parts never left: open it with the ones that are there */
  app.post(
    '/api/x/drops/:ref/open',
    needUser,
    gate,
    safe(async (req, res) => {
      let d = own(req, res, 'fund');
      if (!d) return undefined;
      await check(d).catch(() => {});
      d = q.one.get(d.id);
      if (d.state === 'open') return res.json({ ok: true });
      const l = seatsOf(d);
      if (l.some((s) => s.hash && !s.dep)) return fail(res, 409, 'Some parts are still on their way. Wait a moment.');
      if (l.filter((s) => s.dep && s.dep.state === 1).length < FEWEST) return fail(res, 400, 'Two parts at least must be in the envelope.');
      open(d);
      return res.json({ ok: true });
    })
  );
  app.post('/api/x/drops/:ref/no', needUser, gate, (req, res) => {
    const d = own(req, res, 'ask');
    if (!d) return undefined;
    q.state.run('no', now(), d.id, 'ask');
    return res.json({ ok: true });
  });

  // ---- taking a part ----
  const secret =
    db.prepare("SELECT value FROM app_secrets WHERE name = 'x_places'").get() ||
    (() => {
      const value = crypto.randomBytes(32).toString('hex');
      db.prepare("INSERT INTO app_secrets (name, value) VALUES ('x_places', ?)").run(value);
      return { value };
    })();
  const markOf = (d, req) =>
    crypto
      .createHmac('sha256', secret.value)
      .update(`${d.id}|${place(req)}`)
      .digest('hex')
      .slice(0, 24);
  const taking = new Set();
  app.post(
    '/api/x/drops/:ref/take',
    needUser,
    gate,
    safe(async (req, res) => {
      const me = req.user.id;
      const l = linkOf(me);
      if (!l) return fail(res, 400, 'Link your X account first.');
      if (!running()) return fail(res, 503, 'Payments by tweet are paused. Your money stays safe in the contract. Try again later.');
      const d = q.byRef.get(String(req.params.ref));
      if (!d || !q.raised.get(d.id, l.x_id))
        return fail(res, 404, 'Answer the tweet of this envelope first, with the X account linked here.');
      if (d.from_user === me || d.from_x === l.x_id) return fail(res, 400, 'This is your own envelope.');
      if (taking.has(me)) return fail(res, 409, 'One moment: your part is on its way.');
      taking.add(me);
      try {
        let s = q.myPart.get(d.id, me, l.x_id);
        if (s && s.user_id !== me) return fail(res, 400, 'This X account already took its part.');
        const first = !s;
        if (!s) {
          if (d.state !== 'open') return fail(res, 409, 'This envelope is not open.');
          if (bornAt(l.x_id) > now() - OLD)
            return fail(res, 403, 'Your X account is less than 30 days old. Envelopes are for older accounts, to keep programs away.');
          if (q.today.get(me, l.x_id, now() - DAY).n >= PER_DAY)
            return fail(res, 429, 'You opened five envelopes today. Come back tomorrow.');
          const mark = markOf(d, req);
          if (q.here.get(d.id, mark).n >= PER_PLACE)
            return fail(res, 403, 'Two people already took a part from this internet connection. That is the most for one envelope.');
          const known = free(d);
          await copy(
            d.chain_id,
            known.map((x) => x.deposit)
          ).catch(() => {});
          const l2 = free(d);
          while (l2.length && !s) {
            const [x] = l2.splice(crypto.randomInt(l2.length), 1);
            if (q.take.run(me, l.x_id, l.handle, mark, now(), x.seat).changes) s = q.bySeat.get(x.seat);
          }
          if (!s) return fail(res, 409, 'Too late: every part is gone.');
        }
        const dep = q.depOne.get(d.chain_id, s.deposit);
        if (dep.state === 3) return res.json({ ok: true, sure: true, amount: `${fromRaw(s.raw, d.decimals)} ${d.symbol}` });
        if (dep.state === 2) return res.json({ ok: true, later: true, amount: `${fromRaw(s.raw, d.decimals)} ${d.symbol}` });
        if (dep.state === 4) return fail(res, 409, 'Its author took this part back.');
        if (dep.hash_at > now() - 2 * MIN) return fail(res, 409, 'One moment: your part is on its way.');
        const to = req.user.address;
        signing(d.chain_id, `claim|${s.seat}|${to}`);
        const call = await chain.claimCall(d.chain_id, { ids: [s.deposit], xId: s.seat, to });
        const word2 = await chain.tries(d.chain_id, chain.relayer, call);
        const amount = `${fromRaw(s.raw, d.decimals)} ${d.symbol}`;
        if (typeof word2 === 'string') {
          await copy(d.chain_id, [s.deposit]).catch(() => {});
          if (first) q.leave.run(s.seat, me);
          return fail(
            res,
            502,
            word2 === 'NotWaiting'
              ? 'This part has just gone. Try again.'
              : 'The contract does not answer right now. Try again in a moment.'
          );
        }
        let r;
        try {
          r = await relay(d.chain_id, call, [dep]);
        } catch (e) {
          return ['costly', 'spent', 'empty'].includes(e.why)
            ? res.json({ self: { chainId: d.chain_id, to: call.to, data: call.data }, amount })
            : fail(res, 502, 'The contract does not answer right now. Try again in a moment.');
        }
        q.paid.run(r.hash, now(), d.chain_id, s.deposit);
        const w = await chain.wait(d.chain_id, r.hash, 40_000);
        if (w) {
          q.paid.run(r.hash, 0, d.chain_id, s.deposit);
          await copy(d.chain_id, [s.deposit]).catch(() => {});
          if (w.status !== '0x1')
            return fail(res, 502, 'The network refused this claim. Your money stays safe in the contract. Try again in a moment.');
        }
        log(me, 'x_claimed', req);
        return res.json({ ok: true, hash: r.hash, sure: !!w, later: (q.depOne.get(d.chain_id, s.deposit) || {}).state === 2, amount }); // the contract had already released a lot that day: it then keeps the money 24 hours, and finishes by itself
      } finally {
        taking.delete(me);
      }
    })
  );
  const ours = db.prepare('SELECT 1 FROM x_seats WHERE seat = ?');
  return {
    prepare,
    hand,
    round,
    leaving,
    look: check,
    isSeat: (x) => !!ours.get(String(x)),
    counts: () => Object.fromEntries(q.count.all().map((r) => [r.state, r.n])),
  };
}
module.exports = { mountDrops, shares, seatId, bornAt, MOST, FEWEST };
