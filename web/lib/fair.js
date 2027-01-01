'use strict';
// Tokens that open at one price (evm/src/FortFair.sol, public/js/fairlib.js): what happens between the announcement and the opening. lib/launch.js keeps the token itself: its name, its picture, its
// links, its news. This file reads the network: who put coins in and who took them back, what it would make now, who is served, and which of these wallets look like one person while everybody can
// still leave (lib/market/bundle.js). What counts is always what the contract wrote. Nothing here can move a coin.
const { getAddress, Interface } = require('ethers');
const F = require('../public/js/fairlib');
const I = new Interface(F.ABI);
const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 1440 * MIN;
const WIDE = 40_000;
const SHOWN = 60;
const low = (a) => String(a || '').toLowerCase();
const hex = (n) => `0x${Number(n).toString(16)}`;
const NAMES = ['Put', 'Left', 'Opened', 'NotOpened', 'Given'];
const TOPICS = NAMES.map((n) => I.getEvent(n).topicHash);

function makeFair(
  app,
  {
    db,
    ask,
    rpc,
    chainById,
    coinUsd,
    slow,
    fail,
    rows,
    get,
    byToken,
    shopOf,
    optsOf,
    tied = async () => null,
    tell = async () => {},
    waiters = () => [],
    served = () => {},
    onOpen = () => {},
    onGiven = async () => {},
    now = () => Date.now(),
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS fairs ( launch TEXT PRIMARY KEY REFERENCES launches(id) ON DELETE CASCADE, state INTEGER NOT NULL DEFAULT 1, block INTEGER NOT NULL, sum TEXT NOT NULL DEFAULT '0', buying TEXT NOT NULL DEFAULT '0', people INTEGER NOT NULL DEFAULT 0, used TEXT, cut INTEGER, part TEXT, sold TEXT, opened INTEGER, told TEXT NOT NULL DEFAULT '' ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS fair_moves ( launch TEXT NOT NULL REFERENCES launches(id) ON DELETE CASCADE, block INTEGER NOT NULL, pos INTEGER NOT NULL, kind TEXT NOT NULL, who TEXT NOT NULL, coins TEXT NOT NULL, theirs TEXT NOT NULL, level INTEGER, total TEXT, at INTEGER NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (launch, block, pos) ) WITHOUT ROWID;`); // fairs.state is the one of the contract: 1 coins come, 2 the market is open, 3 it did not open. block: read until there
  const q = {
    born: db.prepare('INSERT OR IGNORE INTO fairs (launch, block) VALUES (?, ?)'),
    get: db.prepare('SELECT * FROM fairs WHERE launch = ?'),
    block: db.prepare('UPDATE fairs SET block = ? WHERE launch = ?'),
    now: db.prepare('UPDATE fairs SET state = ?, sum = ?, buying = ?, used = ?, cut = ?, part = ?, sold = ? WHERE launch = ?'),
    opened: db.prepare('UPDATE fairs SET opened = ? WHERE launch = ? AND opened IS NULL'),
    told: db.prepare('UPDATE fairs SET told = ? WHERE launch = ?'),
    people: db.prepare('UPDATE fairs SET people = ? WHERE launch = ?'),
    add: db.prepare(
      'INSERT OR IGNORE INTO fair_moves (launch, block, pos, kind, who, coins, theirs, level, total, at, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    moves: db.prepare('SELECT * FROM fair_moves WHERE launch = ? ORDER BY block, pos'),
    owner: db.prepare('SELECT id, parent_id FROM users WHERE address = ? COLLATE NOCASE LIMIT 1'),
  };
  const born = (id, block) => {
    q.born.run(id, block - 1);
  };
  const fairOf = (d) => (optsOf(d) || {}).fair || null;
  const isOpen = (d) => {
    const f = q.get.get(d.id);
    return !!f && f.state === 2;
  };
  const asideOf = (d) => ((optsOf(d) || {}).asides || []).reduce((n, x) => n + Number(x.part || 0), 0);
  /** where it is: 'soon' (nobody can put coins in yet), 'in', 'last' (coins can only come), 'ready' (the first who asks opens it), 'on', 'off' (everybody takes their coins back) */
  const phase = (o, state, t = now() / SEC) =>
    state === 2
      ? 'on'
      : state === 3
        ? 'off'
        : t < o.from
          ? 'soon'
          : t < F.lastCall(o.from, o.until)
            ? 'in'
            : t < o.until
              ? 'last'
              : 'ready';
  /** for the lists: from what is written here, without asking the network */
  const short = (d) => {
    const o = fairOf(d);
    const f = o && q.get.get(d.id);
    if (!f) return null;
    return {
      state: f.state,
      phase: phase(o, f.state),
      from: o.from,
      until: o.until,
      last: F.lastCall(o.from, o.until),
      sum: f.sum,
      people: f.people,
      cap: F.capOf(BigInt(f.state === 2 && f.used ? f.used : f.buying), asideOf(d)),
      least: F.capOf(F.level(o.least), asideOf(d)),
    };
  };

  // ---------------- what the network says ----------------
  const mem = new Map();
  /* launch -> { at, levels, busy, tied, tiedAt, tiedK, looked } */ const M = (d) => {
    let m = mem.get(d.id);
    if (!m) {
      if (mem.size > 500) mem.clear();
      m = { at: 0, levels: null, busy: null, tied: null, tiedAt: 0, tiedK: '', looked: 0 };
      mem.set(d.id, m);
    }
    return m;
  };
  /** what the contract counts at this moment */
  async function see(d) {
    const shop = shopOf(d);
    const [p, l] = await ask(d.chain_id, [
      [shop, I, 'places', [d.token]],
      [shop, I, 'levels', [d.token]],
    ]);
    if (!p || !l) return null;
    const m = M(d);
    m.levels = [...l].map(BigInt);
    const state = Number(p.state);
    const c = state === 2 ? { coins: p.used, cut: Number(p.cut), part: p.cutIn } : F.clear(m.levels);
    const was = q.get.get(d.id);
    q.now.run(state, String(p.sum), String(c.coins), state === 2 ? String(p.used) : null, c.cut, String(c.part), String(p.sold), d.id);
    if (state > 1 && was && was.state === 1) {
      q.opened.run(now(), d.id);
      if (state === 2) {
        const me = stakes(d).find((x) => x.who === d.creator);
        const mine = me
          ? F.mine(me, { coins: p.used, cut: Number(p.cut), part: p.cutIn }, m.levels[Number(p.cut)] || 0n, p.sold)
          : { tokens: 0n, back: 0n };
        onOpen(d, { spent: me ? me.coins - mine.back : 0n, bought: mine.tokens });
      }
    }
    m.at = now();
    return state;
  }
  /** who put coins in, who took them back, who was served: the events of the contract, since the last time */
  async function scan(d) {
    const f = q.get.get(d.id);
    if (!f) return;
    const shop = shopOf(d);
    const head = Number(await rpc(d.chain_id, 'eth_blockNumber', []));
    let from = f.block + 1;
    let many = 0;
    while (from <= head && many < 12) {
      const to = Math.min(head, from + WIDE - 1);
      const logs = await rpc(d.chain_id, 'eth_getLogs', [
        { fromBlock: hex(from), toBlock: hex(to), address: shop, topics: [TOPICS, `0x${low(d.token).slice(2).padStart(64, '0')}`] },
      ]);
      many += 1;
      if (logs.length) {
        const [a, b] = await Promise.all([from, to].map((n) => rpc(d.chain_id, 'eth_getBlockByNumber', [hex(n), false]).catch(() => null)));
        const t0 = a ? Number(a.timestamp) * SEC : now();
        const t1 = b ? Number(b.timestamp) * SEC : now();
        for (const x of logs) {
          let e;
          try {
            e = I.parseLog(x);
          } catch {
            continue;
          }
          if (!e) continue;
          const n = Number(x.blockNumber);
          const at = Math.round(t0 + ((t1 - t0) * (n - from)) / Math.max(1, to - from));
          const v = e.args;
          q.add.run(
            d.id,
            n,
            Number(x.logIndex),
            e.name,
            low(v.who || ''),
            String(v.coins || 0n),
            String(v.theirs === undefined ? v.tokens || 0n : v.theirs),
            e.name === 'Put' ? Number(v.level) : null,
            v.sum === undefined ? null : String(v.sum),
            at,
            low(x.transactionHash)
          );
          if (e.name === 'Given' && low(v.who) === d.creator && (fairOf(d) || {}).keep)
            await onGiven(d, low(x.transactionHash)).catch(() => {});
        }
      }
      q.block.run(to, d.id);
      from = to + 1;
    }
    q.people.run(stakes(d).filter((s) => s.coins > 0n).length, d.id);
  }
  /** what each wallet has in, the largest first */
  function stakes(d) {
    const by = new Map();
    for (const m of q.moves.all(d.id)) {
      if (m.kind === 'Put') by.set(m.who, { who: m.who, coins: BigInt(m.theirs), level: m.level, at: (by.get(m.who) || m).at });
      else if (m.kind === 'Left') {
        const s = by.get(m.who);
        if (s) s.coins = BigInt(m.theirs);
      } else if (m.kind === 'Given') {
        const s = by.get(m.who);
        if (s) s.done = true;
      }
    }
    return [...by.values()].sort((a, b) => (b.coins > a.coins ? 1 : b.coins < a.coins ? -1 : a.at - b.at));
  }
  /** read again, when it was not a moment ago. One reading at a time for each token */
  async function fresh(d, age = 2500) {
    const m = M(d);
    if (now() - m.at < age && m.levels) return;
    if (!m.busy)
      m.busy = (async () => {
        try {
          await scan(d);
          await see(d);
        } finally {
          m.busy = null;
        }
      })();
    await m.busy;
  }
  /** the wallets that look like one person: asked again once a minute, and only when the largest wallets are not the same. The page never waits for it */
  function together(d, list, whole) {
    const m = M(d);
    const top = list.slice(0, SHOWN);
    const key = top
      .map((s) => s.who)
      .sort()
      .join();
    if (m.asking || now() - m.tiedAt < MIN || m.tiedK === key || whole <= 0n || list.length < 2) return m.tied;
    m.asking = true;
    tied(
      d.chain_id,
      top.map((s) => ({ w: s.who, n: Number((s.coins * 1_000_000n) / whole) / 1e6 })),
      d.creator
    )
      .then(
        (r) => {
          m.tied = r;
          m.tiedK = key;
        },
        () => {}
      )
      .finally(() => {
        m.asking = false;
        m.tiedAt = now();
      });
    return m.tied;
  }

  // ---------------- the page ----------------
  /** all that the page of an opening shows. who: the wallet of the person who looks, to say which part is theirs. Everything here is public on the network */
  async function sheet(d, who = null) {
    const o = fairOf(d);
    await fresh(d).catch(() => {});
    const m = M(d);
    const f = q.get.get(d.id);
    const c = chainById(d.chain_id);
    if (!o || !f) return null;
    const levels =
      m.levels ||
      stakes(d).reduce(
        (l, s) => {
          l[s.level] += s.coins;
          return l;
        },
        Array(F.LEVELS + 1).fill(0n)
      );
    /* the network does not answer: what it said before */ const aside = asideOf(d);
    const sold = f.sold ? BigInt(f.sold) : F.soldOf(aside);
    const cl = { coins: BigInt(f.state === 2 ? f.used || 0 : f.buying), cut: f.cut || 0, part: BigInt(f.part || 0) };
    const all = stakes(d).filter((s) => s.coins > 0n);
    const here = levels[cl.cut] || 0n;
    const get_ = (s) => (f.state === 3 ? { tokens: 0n, back: s.coins } : F.mine(s, cl, here, sold));
    const pct = (t) => (sold > 0n ? Number((t * 1_000_000n) / sold) / 1e4 : 0);
    const sum = BigInt(f.sum);
    const ties = f.state === 1 || f.state === 2 ? together(d, all, sum) : null;
    const has = new Map(all.map((s) => [s.who, s.coins]));
    /* their part is counted at this moment: some of them may have left */ const g = (ties ? ties.g : [])
      .map((x) => ({ ...x, w: x.w.filter((w) => has.has(w)) }))
      .filter((x) => x.w.length >= 3 || (x.w.length && x.why.includes('maker')))
      .map((x) => ({ ...x, share: sum > 0n ? Number((x.w.reduce((n, w) => n + has.get(w), 0n) * 1_000_000n) / sum) / 1e6 : 0 }))
      .sort((a, b) => b.share - a.share);
    const of = new Map(g.flatMap((x, i) => x.w.map((w) => [w, i])));
    const usd = await coinUsd(c).catch(() => null);
    const series = q.moves
      .all(d.id)
      .filter((x) => x.total !== null)
      .map((x) => [x.at, Number(x.total) / 1e18]);
    const step = Math.ceil(series.length / 240);
    const me = who ? all.find((s) => s.who === low(who)) || null : null;
    const mine = me ? get_(me) : null;
    return {
      ...short(d),
      now: now(),
      symbol: c.symbol,
      contract: shopOf(d),
      usd,
      sold: String(sold),
      buying: String(cl.coins),
      cut: cl.cut,
      leastAt: o.least,
      aside,
      keep: o.keep,
      paid: !!ties,
      whole: ties ? ties.whole : false,
      maker: d.creator ? getAddress(d.creator) : null,
      count: all.length,
      levels: levels.map(String),
      old: now() - m.at > MIN,
      ends: f.state === 1 ? (o.until + F.LATE) * SEC : null,
      opened: f.opened,
      series: series.filter((_, i) => i % step === 0 || i === series.length - 1),
      list: all.slice(0, SHOWN).map((s) => {
        const v = get_(s);
        return {
          who: getAddress(s.who),
          coins: String(s.coins),
          level: s.level,
          of: sum > 0n ? Number((s.coins * 1_000_000n) / sum) / 1e4 : 0,
          gets: pct(v.tokens),
          back: String(v.back),
          ...(s.who === low(d.creator) ? { maker: true } : {}),
          ...(s.done ? { done: true } : {}),
          ...(of.has(s.who) ? { g: of.get(s.who) } : {}),
        };
      }),
      g: g.slice(0, 4).map((x) => ({ n: x.w.length, of: Math.round(x.share * 1e4) / 100, why: x.why, by: x.by ? getAddress(x.by) : null })),
      me: me
        ? {
            coins: String(me.coins),
            level: me.level,
            tokens: String(mine.tokens),
            back: String(mine.back),
            gets: pct(mine.tokens),
            done: !!me.done,
            maker: me.who === low(d.creator),
          }
        : null,
    };
  }
  app.get('/api/fair/of/:chain/:token', slow, async (req, res) => {
    const d = byToken(Number(req.params.chain), low(req.params.token));
    if (!d || !fairOf(d)) return fail(res, 404, 'This token does not open at one price.');
    M(d).looked = now();
    const s = await sheet(d, req.user ? req.user.address || null : null);
    return s ? res.json(s) : fail(res, 503, 'The network does not answer right now. Try again in a moment.');
  });
  /** somebody just sent something: the network is read at once, and not in a moment */
  app.post('/api/fair/look', slow, async (req, res) => {
    const d = get(String((req.body || {}).id || ''));
    if (!d || !fairOf(d)) return fail(res, 404, 'Not found.');
    M(d).at = 0;
    await fresh(d, 0).catch(() => {});
    return res.json({ ok: true });
  });

  // ---------------- what people are told ----------------
  const rootOf = (w) => {
    const u = q.owner.get(w);
    return u ? u.parent_id || u.id : null;
  };
  async function tick() {
    for (const d of rows()) {
      const o = fairOf(d);
      const f = q.get.get(d.id);
      if (!o || !f) continue;
      const last = F.lastCall(o.from, o.until);
      const soon = last - Math.min(600, Math.floor((last - o.from) / 3));
      /* a word before nobody can leave any more */ const t = now();
      if (f.state !== 1 && t - (f.opened || t) > DAY) continue;
      const m = M(d);
      const watched = t - m.looked < MIN;
      if (!watched && t - m.at < (t / SEC > o.until - 600 ? 15 * SEC : MIN)) continue;
      await fresh(d, 2000).catch(() => {});
      const g = q.get.get(d.id);
      const key =
        g.state === 3 ? 'off' : g.state !== 1 ? '' : t / SEC >= o.until ? 'ready' : t / SEC >= soon && t / SEC < last ? 'last' : '';
      if (!key || g.told.split(' ').includes(key)) continue;
      q.told.run(`${g.told} ${key}`.trim(), d.id);
      if (d.hidden || (t / SEC > o.until + F.LATE / 2 && key === 'ready')) continue;
      const c = chainById(d.chain_id);
      const people = new Set(
        [
          ...stakes(d)
            .filter((s) => s.coins > 0n && !s.done)
            .map((s) => rootOf(s.who)),
          rootOf(d.creator),
          ...(key === 'last' ? waiters(d.id) : []),
        ].filter(Boolean)
      );
      if (key === 'last') served(d.id);
      for (const u of people)
        await tell(u, `fair_${key}`, { name: d.symbol }, `/launch/${c ? c.key : d.chain_id}/${d.token}`).catch(() => {});
    }
  }
  const openedAt = (d) => (q.get.get(d.id) || {}).opened || null;
  /** the openings where somebody of this account has coins, or has something to take */ const ofWallets = (own) =>
    rows()
      .map((d) => ({ d, f: q.get.get(d.id), mine: stakes(d).filter((s) => own.has(s.who) && s.coins > 0n && !s.done) }))
      .filter((x) => x.f && x.mine.length)
      .map((x) => ({ id: x.d.id, ...short(x.d), coins: String(x.mine.reduce((n, s) => n + s.coins, 0n)) }));
  return { born, isOpen, openedAt, ofWallets, short, sheet, see, scan, fresh, stakes, tick, phase };
}
module.exports = { makeFair };
