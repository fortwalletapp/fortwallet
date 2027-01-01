'use strict';
// What runs the automatic bots of Fort Perps, with paper money or with real money on Hyperliquid. The decisions are those of public/js/botlib.js, the same as in the test on the past.
// It comes from the owner's own trading bot. Its rules of safety, never to be taken away (test/perps-engine.test.js tries each of them):
//   1. A stop is placed on Hyperliquid right after each opening. When it cannot be placed, the position is closed at once.
//   2. The wish to open is written down BEFORE the order leaves: after a cut, the bot finds a position that it opened without knowing it.
//   3. No order is sent again by itself when its answer was lost: the account is read first.
//   4. The bot never touches a position that somebody opened by hand, nor one of another bot.
//   5. One thing at a time for each account: the watch and what the page asks for wait for each other.
// The key of a bot can open and close positions, and nothing else: Hyperliquid refuses it any withdrawal. It is made here, locked with PERPS_KEY of web/.env, and open only while it signs.
const crypto = require('node:crypto');
const { Wallet } = require('ethers');
const B = require('../../public/js/botlib');
const P = require('../../public/js/perplib');
const { low } = P;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SLIP = 0.0003;
const LATE = { '15m': 20_000, '1h': 25_000, '4h': 30_000, '1d': 4 * MIN };
/* after a candle ends, before it is read */ const usd = (n) => `$${Math.abs(n).toFixed(2)}`;

/** the box where the keys of the bots are kept. The owner's address is part of the lock: a key moved to another account does not open */
function makeBox(secret) {
  if (!/^[0-9a-f]{64}$/i.test(String(secret || ''))) return null;
  const key = Buffer.from(secret, 'hex');
  return {
    seal(text, owner) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      c.setAAD(Buffer.from(low(owner)));
      const d = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), d.toString('base64url')].join('.');
    },
    open(sealed, owner) {
      const [v, iv, tag, d] = String(sealed).split('.');
      if (v !== 'v1') throw new Error('The key of this bot cannot be read.');
      const c = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
      c.setAAD(Buffer.from(low(owner)));
      c.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([c.update(Buffer.from(d, 'base64url')), c.final()]).toString('utf8');
    },
  };
}
const newBook = () => ({
  held: {},
  pending: {},
  cool: {},
  wait: {},
  real: 0,
  peak: 0,
  day: 0,
  start: 0,
  rest: 0,
  count: 0,
  row: 0,
  budget: 0,
  curve: [],
  slot: 0,
});

/**
 * hl: lib/perps/hl.js. store: { active() -> ids, bot(id), book(id, mode), save(bot, book), trade(bot, x), note(bot, text), agent(address), others(bot) -> the other bots of this address }.
 * box: makeBox. may(bot) -> null, or a sentence when this bot may not open anything with real money any more. builder(address) -> { b, f } or null. tell(bot, kind, text): something that its owner should hear
 */
function makeEngine({
  hl,
  store,
  box,
  may = () => null,
  builder = async () => null,
  tell = () => {},
  now = () => Date.now(),
  sleep = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    }),
  log = () => {},
  syncMs = MIN,
}) {
  const locks = new Map();
  const synced = new Map();
  /* bot -> the last time its account was read */ const hurry = new Map();
  /* account -> it must be read again at once */ const wants = new Map();
  let busy = false;
  /** runs f alone on this account (real money) or on this bot (paper), then writes what changed */
  async function alone(key, f) {
    const prev = locks.get(key) || Promise.resolve();
    const run = prev.catch(() => {}).then(f);
    locks.set(key, run);
    try {
      return await run;
    } finally {
      if (locks.get(key) === run) locks.delete(key);
    }
  }
  const withBot = (id, f) => {
    const b0 = store.bot(id);
    if (!b0) return Promise.reject(new Error('This bot does not exist.'));
    return alone(low(b0.address), async () => {
      const bot = store.bot(id);
      if (!bot) throw new Error('This bot does not exist.');
      const book = store.book(id, bot.mode);
      try {
        return await f(bot, book);
      } finally {
        store.save(bot, book);
      }
    });
  };
  const say = (bot, text, kind = null) => {
    store.note(bot, bot.mode === 'paper' ? `Paper: ${text}` : text);
    if (kind) tell(bot, kind, text);
  };
  const soon = (address) => {
    if (hurry.size > 5000) hurry.clear();
    hurry.set(low(address), now());
  };
  const off = (bot, why) => {
    bot.on = 0;
    bot.why = why;
    say(bot, why, 'off');
  };
  const feeNow = (b) => P.FEE + (b ? b.f / 1e5 : 0);

  // ---- what the candles say ----
  const step = (b) => (b.kind === 'fort' ? DAY : B.TF[b.tf]);
  const tfOf = (b) => (b.kind === 'fort' ? '1d' : b.tf);
  const slotOf = (b) => Math.floor(now() / step(b)) * step(b);
  /** the decision of this candle, for each coin of the bot. Read once for each candle. null: the numbers are not there yet */
  async function decide(bot) {
    const b = bot.conf;
    const slot = slotOf(b);
    const h = wants.get(bot.id);
    if (h && h.slot === slot && h.changed === bot.changed && h.whole) return h;
    if (now() - slot < LATE[tfOf(b)] || (h && h.slot === slot && h.changed === bot.changed && now() - h.at < 20_000))
      return h && h.slot === slot && h.changed === bot.changed && Object.keys(h.want).length ? h : null;
    const st = step(b);
    const want = {};
    let missing = 0;
    let btc = null;
    const m = hl.look();
    if (b.kind === 'own' && b.filters.some((f) => f.k === 'btc'))
      btc = await hl.candles('BTC', b.tf, st, slot, B.depth(b)).catch(() => null);
    for (const c of b.coins) {
      let k;
      try {
        k = await hl.candles(c, tfOf(b), st, slot, B.depth(b));
      } catch (e) {
        log(`${c} ${tfOf(b)}: ${e.message}`);
        k = null;
      }
      if (!k) {
        missing += 1;
        continue;
      }
      if (b.kind === 'fort') {
        const s = B.fortSignal(k, B.day(now()), b.speed);
        if (!s) {
          missing += 1;
          continue;
        }
        const dir = b.side === 'long' && s.dir < 0 ? 0 : s.dir;
        want[c] = { raw: s.dir, dir, open: dir !== 0, sigma: s.sigma, stop: B.stopPart(s.sigma, b.stopK), k: k[k.length - 1] };
        continue;
      }
      const q = m.byCoin.get(c);
      const R = B.read(b, k, { btc, funding: q ? q.funding * 24 * 100 : null });
      const g = B.look(b, R, k.length - 1);
      if (b.size.how === 'calm') {
        const per = DAY / st;
        const cl = k.slice(-400).map((x) => x.c);
        g.sigma = B.daySigma(cl, Math.max(10, 20 * per > 400 ? 200 : 20 * per)) * Math.sqrt(per);
      }
      want[c] = { ...g, k: k[k.length - 1] };
    }
    if (missing && (b.kind === 'fort' || !Object.keys(want).length || now() - slot < 3 * MIN)) {
      wants.set(bot.id, { slot, changed: bot.changed, at: now(), want: {}, whole: false });
      return null;
    } /* our model decides on its three coins together; a bot of one's own does not wait for a coin for ever */
    const r = { slot, changed: bot.changed, at: now(), want, whole: !missing };
    if (wants.size > 5000) wants.clear();
    wants.set(bot.id, r);
    return r;
  }

  // ---- the sums that paper money and real money share ----
  const open = (k) => Object.values(k.held).reduce((a, h) => a + h.pnl + h.size * h.side * (h.last - h.entry), 0);
  const usedOf = (k) => Object.values(k.held).reduce((a, h) => a + (h.size * h.last) / h.lev, 0);
  const fund = (h, q) => {
    const t = now();
    const hours = Math.max(0, (t - h.fundAt) / HOUR);
    h.pnl -= h.size * q.mark * q.funding * hours * h.side;
    h.fundAt = t;
    h.last = q.mid;
  };
  function newDay(k, budget) {
    const pnl = k.real + open(k);
    const d = B.day(now());
    if (k.day !== d) {
      k.day = d;
      k.start = pnl;
      k.count = 0;
      if (k.full) {
        k.row = 0;
        k.full = 0;
      }
    }
    k.budget = budget;
    k.peak = Math.max(k.peak, pnl);
    const l = k.curve[k.curve.length - 1];
    if (!l || now() - l[0] >= 6 * HOUR) {
      k.curve.push([now(), Math.round(pnl * 100) / 100]);
      if (k.curve.length > 1500) k.curve.shift();
    }
    return pnl;
  }
  /** '' : all is well. 'day': enough for today. 'drop': enough for good */
  function over(bot, k, pnl, budget) {
    const lost = k.start - pnl;
    const drop = k.peak - pnl;
    if (drop > 0 && drop / Math.max(1, budget + drop) >= bot.conf.drop / 100) return 'drop';
    if (lost > 0 && lost / Math.max(1, budget + lost) >= bot.conf.day / 100) return 'day';
    return '';
  }
  const budgetOf = (bot, money) =>
    Math.max(0, bot.conf.budget.how === 'part' ? (money * bot.conf.budget.v) / 100 : Math.min(money, bot.conf.budget.v));
  function plan(bot, k, c, g, budget, free) {
    const q = hl.look().byCoin.get(c);
    if (!q || !(q.mid > 0)) return null;
    const z = B.size(bot.conf, { budget, used: usedOf(k), free, stop: g.stop, maxLev: q.maxLev, sigma: g.sigma });
    const size = Math.floor((z.value / q.mid) * 10 ** q.szDec) / 10 ** q.szDec;
    return { q, lev: z.lev, size, value: size * q.mid, stop: g.stop, take: bot.conf.kind === 'fort' ? null : B.takeOf(bot.conf, g.stop) };
  }
  const WHY = {
    stop: 'its stop',
    trail: 'its stop, which had followed the price',
    take: 'its target',
    flip: 'the signals turned',
    end: 'the signals are gone',
    time: 'its time is over',
    day: 'the most lost in a day',
    drop: 'the most lost from the top',
    you: 'you asked',
    off: 'the bot was switched off',
    liq: 'too close to a forced closing',
    guard: 'its stop could not be placed',
    hand: 'it was closed by hand',
  };
  /** a position is over: it is counted, and written down */
  function record(bot, k, h, exit, why, fee) {
    const pnl = h.pnl + h.size * h.side * (exit - h.entry) - h.size * exit * fee;
    k.real += pnl;
    delete k.held[h.coin];
    k.row = pnl < 0 ? k.row + 1 : 0;
    if (bot.conf.row > 0 && k.row >= bot.conf.row) k.full = 1;
    const st = step(bot.conf);
    if (why === 'stop' || why === 'trail')
      k.cool[h.coin] = bot.conf.kind === 'fort' ? (B.day(now()) + 2) * DAY : slotOf(bot.conf) + st * (1 + (bot.conf.cool || 0));
    else if (why !== 'flip' && why !== 'end' && why !== 'time')
      k.cool[h.coin] = Math.max(
        k.cool[h.coin] || 0,
        bot.conf.kind === 'fort' && (why === 'you' || why === 'hand') ? (B.day(now()) + 2) * DAY : slotOf(bot.conf) + st
      ); /* closed by hand, or on its target: not opened again in the same candle */
    store.trade(bot, {
      coin: h.coin,
      side: h.side,
      size: h.size,
      value: h.n0,
      entry: h.entry,
      exit,
      lev: h.lev,
      pnl,
      pct: h.n0 > 0 ? (pnl / h.n0) * 100 : 0,
      why,
      opened: h.at,
      closed: now(),
    });
    say(bot, `${h.coin} is closed (${WHY[why] || why}): ${pnl >= 0 ? '+' : '−'}${usd(pnl)}.`, 'close');
  }
  /** may this bot open something now, whatever it is? */
  const ready = (bot, k) => k.rest !== B.day(now()) && !k.full;
  const room = (bot, k) =>
    bot.conf.kind === 'fort' ||
    (Object.keys(k.held).length + Object.keys(k.pending).length < bot.conf.most && !(bot.conf.trades > 0 && k.count >= bot.conf.trades));
  /** the stops that follow, once for each finished candle. -> the positions whose stop moved */
  function follow(bot, k, d) {
    const moved = [];
    if (bot.conf.kind === 'fort') return moved;
    for (const h of Object.values(k.held)) {
      const g = d.want[h.coin];
      if (!g || h.seen >= d.slot || g.k.t < h.slot) continue;
      h.seen = d.slot;
      const n = B.follow(bot.conf, h, g.k);
      h.top = n.top;
      if (n.stop !== h.stop) {
        h.stop = n.stop;
        h.moved = 1;
        moved.push(h);
      }
    }
    return moved;
  }
  /** the positions that the decision wants closed: [position, why] */
  function leaving(bot, k, d) {
    const out = [];
    for (const h of Object.values(k.held)) {
      const g = d.want[h.coin];
      if (!g) continue;
      if (bot.conf.kind === 'fort') {
        if (g.dir !== h.side) out.push([h, g.dir ? 'flip' : 'end']);
      } else if (d.slot > h.slot && B.leaves(bot.conf, h.side, g.raw)) out.push([h, g.raw === -h.side ? 'flip' : 'end']);
      else if (bot.conf.bars > 0 && (d.slot - h.slot) / step(bot.conf) >= bot.conf.bars) out.push([h, 'time']);
    }
    return out;
  }
  const wanted = (k, d) =>
    Object.entries(d.want).filter(
      ([c, g]) => g.open && !k.held[c] && !k.pending[c] && (k.cool[c] || 0) <= d.slot && (k.wait[c] || 0) <= now()
    );

  // ---- paper ----
  async function paper(bot, k) {
    const m = hl.look();
    const fee = feeNow(null);
    const px = (h) => h.last * (1 - h.side * SLIP);
    for (const h of Object.values(k.held)) {
      const q = m.byCoin.get(h.coin);
      if (!q) continue;
      fund(h, q);
      if (h.side > 0 ? q.mid <= h.stop : q.mid >= h.stop) record(bot, k, h, q.mid * (1 - h.side * SLIP), h.moved ? 'trail' : 'stop', fee);
      else if (h.take && (h.side > 0 ? q.mid >= h.take : q.mid <= h.take)) record(bot, k, h, q.mid * (1 - h.side * SLIP), 'take', fee);
    }
    const budget = budgetOf(bot, B.PAPER + k.real + open(k));
    const pnl = newDay(k, budget);
    const hit = over(bot, k, pnl, budget);
    const all = (why) => {
      for (const h of Object.values(k.held)) record(bot, k, h, px(h), why, fee);
    };
    if (hit === 'drop') {
      all('drop');
      off(bot, `This bot lost ${bot.conf.drop}% from its top: it is switched off.`);
      return;
    }
    if (hit === 'day' && k.rest !== B.day(now())) {
      all('day');
      k.rest = B.day(now());
      say(bot, 'This is the most it may lose in a day: it starts again tomorrow.');
    }
    if (!bot.on) return;
    const d = await decide(bot);
    if (!d) return;
    follow(bot, k, d);
    for (const [h, why] of leaving(bot, k, d)) record(bot, k, h, px(h), why, fee);
    if (!ready(bot, k)) return;
    for (const [c, g] of wanted(k, d)) {
      if (!room(bot, k)) break;
      const p = plan(bot, k, c, g, budget, budget);
      if (!p || p.value < B.LEAST) continue;
      const e = p.q.mid * (1 + g.dir * SLIP);
      const t = now();
      k.held[c] = {
        coin: c,
        side: g.dir,
        size: p.size,
        entry: e,
        stop: e * (1 - g.dir * p.stop),
        stopOid: 0,
        take: p.take ? e * (1 + g.dir * p.take) : null,
        takeOid: 0,
        lev: p.lev,
        at: t,
        slot: d.slot,
        seen: d.slot,
        top: e,
        n0: p.size * e,
        pnl: -p.size * e * fee,
        last: p.q.mid,
        fundAt: t,
      };
      k.count += 1;
      say(bot, `${g.dir > 0 ? 'Bought' : 'Sold'} ${c} for $${(p.size * e).toFixed(0)}, stop at ${(p.stop * 100).toFixed(1)}%.`, 'open');
    }
  }

  // ---- real money ----
  function key(bot) {
    const a = store.agent(bot.address);
    if (!a || !a.ok) throw new Error('the bot is not allowed to trade for this wallet any more');
    if (a.until <= now()) throw new Error('the permission of the bot has ended');
    if (!box) throw new Error('the bots with real money are closed on this site');
    return new Wallet(box.open(a.sealed, bot.address));
  }
  async function live(bot, k) {
    let w;
    try {
      w = key(bot);
    } catch (e) {
      if (bot.on) off(bot, `This bot is switched off: ${e.message}. The stops that are on Hyperliquid stay there.`);
      return;
    }
    const a = store.agent(bot.address);
    const today = B.day(now());
    if (a.until - now() < 7 * DAY && k.wait.renew !== today) {
      k.wait.renew = today;
      say(bot, 'The permission of your bots ends in less than 7 days: renew it on their page.', 'renew');
    }
    const no = may(bot);
    if (bot.on && no && k.wait.no !== today) {
      k.wait.no = today;
      say(bot, `${no} It opens nothing any more, and it goes on watching what is open.`, 'renew');
    }
    const acct = await hl.account(bot.address);
    const orders = await hl.orders(bot.address);
    reconcile(bot, k, acct);
    for (const h of Object.values(k.held)) await guard(bot, k, w, h, acct, orders);
    const budget = budgetOf(bot, acct.equity);
    const pnl = newDay(k, budget);
    const hit = over(bot, k, pnl, budget);
    for (const h of Object.values(k.held)) if (h.closing) await shut(bot, k, w, h, h.closing);
    if (hit === 'drop') {
      await shutAll(bot, k, w, 'drop');
      if (bot.on) off(bot, `This bot lost ${bot.conf.drop}% from its top: it is switched off.`);
      return;
    }
    if (hit === 'day' && k.rest !== today) {
      k.rest = today;
      await shutAll(bot, k, w, 'day');
      say(bot, 'This is the most it may lose in a day: it starts again tomorrow.');
    }
    if (!bot.on) return;
    const d = await decide(bot);
    if (!d) return;
    for (const h of follow(bot, k, d)) {
      const q = hl.look().byCoin.get(h.coin);
      if (q) {
        const old = h.stopOid;
        if ((await protect(bot, k, w, h, q)) && old && old !== h.stopOid) await hl.cancel(w, q, old).catch(() => {});
      }
    }
    let moved = false;
    for (const [h, why] of leaving(bot, k, d)) {
      await shut(bot, k, w, h, why);
      moved = true;
    }
    if (!ready(bot, k) || no) return;
    const now2 = moved ? await hl.account(bot.address) : acct; /* what was closed a moment ago is not a position of somebody else */
    for (const [c, g] of wanted(k, d)) {
      if (!room(bot, k)) break;
      await enter(bot, k, w, c, g, now2, budget, d.slot);
    }
  }
  /** an opening whose answer was lost: the account says whether it was done */
  function reconcile(bot, k, acct) {
    for (const [c, p] of Object.entries(k.pending)) {
      const x = acct.positions.find((y) => y.coin === c && y.side === p.side);
      if (x) {
        delete k.pending[c];
        hold(k, c, p.side, Math.min(x.size, p.size), x.entry, p, p.slot, null);
        k.count += 1;
        say(bot, `${c}: the position was found again after a cut.`);
      } else if (now() - p.at > MIN) delete k.pending[c];
    }
  }
  function hold(k, c, side, size, entry, p, slot, bd) {
    const t = now();
    return (k.held[c] = {
      coin: c,
      side,
      size,
      entry,
      stop: entry * (1 - side * p.stop),
      stopOid: 0,
      take: p.take ? entry * (1 + side * p.take) : null,
      takeOid: 0,
      lev: p.lev,
      at: t,
      slot,
      seen: slot,
      top: entry,
      n0: size * entry,
      pnl: -size * entry * feeNow(bd),
      last: entry,
      fundAt: t,
    });
  }
  /** is the position still there, and its stop, and is a forced closing far enough? */
  async function guard(bot, k, w, h, acct, orders) {
    const x = acct.positions.find((y) => y.coin === h.coin && y.side === h.side);
    const q = hl.look().byCoin.get(h.coin);
    if (q) fund(h, q);
    if (!x) {
      h.missing = (h.missing || 0) + 1;
      if (h.missing < 2) {
        soon(bot.address);
        return;
      }
      /* read twice before it is believed */ let exit = h.stop;
      let why = h.moved ? 'trail' : 'stop';
      try {
        const f = (await hl.fills(bot.address, h.at)).filter((y) => y.coin === h.coin && /close|liquidat|>/i.test(y.dir));
        const n = f.reduce((s, y) => s + y.size, 0);
        if (n > 0) {
          exit = f.reduce((s, y) => s + y.size * y.px, 0) / n;
          const at = h.side > 0 ? exit <= h.stop * 1.01 : exit >= h.stop * 0.99;
          const won = h.take && (h.side > 0 ? exit >= h.take * 0.99 : exit <= h.take * 1.01);
          why = won ? 'take' : at ? why : 'hand';
        }
      } catch {
        /* the price of the stop, then */
      }
      record(bot, k, h, exit, why, feeNow(null));
      if (q)
        for (const o of orders) if (o.oid && (o.oid === h.stopOid || o.oid === h.takeOid)) await hl.cancel(w, q, o.oid).catch(() => {});
      return;
    }
    h.missing = 0;
    if (!q) return;
    if (x.size < h.size * 0.999) {
      h.size = x.size;
      const old = orders.filter((o) => (o.oid === h.stopOid || o.oid === h.takeOid) && o.size > x.size * 1.001);
      if (old.length) {
        h.takeOid = 0;
        await protect(bot, k, w, h, q);
        for (const o of old) await hl.cancel(w, q, o.oid).catch(() => {});
        return;
      }
    } /* a part was closed by hand: the stop follows */
    const s = orders.find(
      (o) =>
        o.stop &&
        o.only &&
        o.coin === h.coin &&
        o.buy === h.side < 0 &&
        (o.oid === h.stopOid || Math.abs(o.trigger / h.stop - 1) < 0.002) &&
        o.size >= h.size * 0.999
    );
    if (s) h.stopOid = s.oid;
    else await protect(bot, k, w, h, q);
    if (k.held[h.coin] === h && h.take) {
      const t = orders.find(
        (o) => o.take && o.only && o.coin === h.coin && (o.oid === h.takeOid || Math.abs(o.trigger / h.take - 1) < 0.002)
      );
      if (t) h.takeOid = t.oid;
      else await aim(w, h, q);
    }
    if (k.held[h.coin] === h && x.liq && x.liq > 0 && (h.side > 0 ? x.liq >= h.stop : x.liq <= h.stop)) await shut(bot, k, w, h, 'liq');
  }
  /** places the stop. After three failures, the position is closed */
  async function protect(bot, k, w, h, q) {
    if (h.side > 0 ? q.mid <= h.stop : q.mid >= h.stop) {
      await shut(bot, k, w, h, h.moved ? 'trail' : 'stop');
      return false;
    }
    for (let i = 0; i < 3; i += 1) {
      try {
        h.stopOid = await hl.trigger(w, q, h.side < 0, h.size, h.stop, 'sl');
        if (h.take && !h.takeOid) await aim(w, h, q);
        return true;
      } catch (e) {
        log(`${h.coin}: stop refused (${e.message})`);
        if (e.unsure) {
          const f = (await hl.orders(bot.address).catch(() => [])).find(
            (o) => o.stop && o.coin === h.coin && Math.abs(o.trigger / h.stop - 1) < 0.002
          );
          if (f) {
            h.stopOid = f.oid;
            return true;
          }
        }
        await sleep(500 * (i + 1));
      }
    }
    say(bot, `${h.coin}: its stop could not be placed, so the position is being closed.`);
    await shut(bot, k, w, h, 'guard');
    return false;
  }
  /** the target waits on Hyperliquid too. Without it the position is still safe: the next round tries again */ const aim = async (
    w,
    h,
    q
  ) => {
    try {
      h.takeOid = await hl.trigger(w, q, h.side < 0, h.size, h.take, 'tp');
    } catch (e) {
      log(`${h.coin}: target refused (${e.message})`);
    }
  };
  async function enter(bot, k, w, c, g, acct, budget, slot) {
    const later = (min, why) => {
      k.wait[c] = now() + min * MIN;
      if (why) say(bot, why);
    };
    if (acct.positions.some((x) => x.coin === c)) return later(60);
    /* opened by hand, or by another bot */ const p = plan(bot, k, c, g, budget, acct.free);
    if (!p) return undefined;
    if (p.value < B.LEAST)
      return later(
        720,
        `${c}: this position would be under the $${P.LEAST} of Hyperliquid. With these settings, the bot needs about $${B.least(bot.conf)}.`
      );
    const bd = await builder(bot.address).catch(() => null);
    const cloid = `0x${crypto.randomBytes(16).toString('hex')}`;
    k.pending[c] = { side: g.dir, at: now(), stop: p.stop, take: p.take, lev: p.lev, size: p.size, slot, cloid };
    let f;
    const slip = Math.min(
      (bot.conf.slip || 0.5) / 100,
      Math.max(0.001, p.stop * 0.3)
    ); /* a close stop: never a large part of the way to it at the opening */
    try {
      await hl.leverage(w, p.q, p.lev);
      store.save(bot, k);
      f = await hl.market(w, p.q, g.dir > 0, p.size, p.q.mid * (1 + g.dir * slip), false, cloid, bd);
    } catch (e) {
      if (e.unsure) {
        soon(bot.address);
        say(bot, `${c}: the answer was lost, the account is being read.`);
        return undefined;
      }
      delete k.pending[c];
      return later(30, `${c}: ${e.message}`);
    }
    delete k.pending[c];
    if (!(f.size > 0)) return later(10);
    acct.free -= (f.size * f.px) / p.lev;
    const h = hold(k, c, g.dir, f.size, f.px, p, slot, bd);
    k.count += 1;
    store.save(bot, k);
    if (await protect(bot, k, w, h, p.q))
      say(
        bot,
        `${g.dir > 0 ? 'Bought' : 'Sold'} ${c} for $${h.n0.toFixed(0)}, leverage ${p.lev}, stop at ${(p.stop * 100).toFixed(1)}%.`,
        'open'
      );
    return undefined;
  }
  /** closes at the market, then takes the stop away. When it fails, the position stays watched, with its stop, and the next round tries again */
  async function shut(bot, k, w, h, why) {
    h.closing = why;
    let q = hl.look().byCoin.get(h.coin);
    if (!q) return;
    let left = h.size;
    let value = 0;
    const dec = (x) => Number(x.toFixed(q.szDec));
    const bd = await builder(bot.address).catch(() => null);
    for (const slip of [0.005, 0.01, 0.03]) {
      q = ((await hl.markets(3000).catch(() => null)) || hl.look()).byCoin.get(h.coin) || q;
      try {
        const f = await hl.market(w, q, h.side < 0, left, q.mid * (1 - h.side * slip), true, undefined, bd);
        left = dec(left - f.size);
        value += f.size * f.px;
      } catch (e) {
        log(`${h.coin}: closing refused (${e.message})`);
        if (e.unsure || /already closed/.test(e.message)) {
          soon(bot.address);
          break;
        }
      }
      if (left <= 10 ** -q.szDec / 2) break;
    }
    const done = dec(h.size - left);
    if (!(done > 0)) {
      h.tries = (h.tries || 0) + 1;
      soon(bot.address);
      if (h.tries === 3)
        say(bot, `${h.coin}: this position cannot be closed at this moment. Its stop is still there. You can close it by hand.`, 'stuck');
      return;
    }
    if (left > 10 ** -q.szDec / 2) {
      const part = done / h.size;
      const x = { ...h, size: done, n0: h.n0 * part, pnl: h.pnl * part };
      h.size = left;
      h.n0 *= 1 - part;
      h.pnl *= 1 - part;
      record(bot, k, x, value / done, why, feeNow(bd));
      k.held[h.coin] = h;
      soon(bot.address);
      return;
    }
    record(bot, k, h, value / done, why, feeNow(bd));
    for (const oid of [h.stopOid, h.takeOid]) if (oid) await hl.cancel(w, q, oid).catch(() => {});
  }
  const shutAll = async (bot, k, w, why) => {
    for (const h of Object.values(k.held)) await shut(bot, k, w, h, why);
  };

  // ---- the round ----
  const alive = (bot, k) => bot.on || Object.keys(k.held).length + Object.keys(k.pending).length > 0;
  async function round() {
    if (busy) return;
    busy = true;
    try {
      const ids = store.active();
      if (!ids.length) return;
      await hl.markets(20_000);
      const real = new Set(
        ids
          .map((id) => store.bot(id))
          .filter((b) => b && b.mode === 'live')
          .map((b) => low(b.address))
      ).size;
      const every = Math.max(
        syncMs,
        (real * 24 * MIN) / (hl.pool.perMin * 0.5)
      ); /* 24 points for each account, and at most half of our share */
      for (const id of ids) {
        const b0 = store.bot(id);
        if (!b0) continue;
        const last = synced.get(id) || 0;
        const due = now() - last >= every || (hurry.get(low(b0.address)) || 0) >= last;
        try {
          if (b0.mode === 'paper')
            await withBot(id, async (bot, k) => {
              if (alive(bot, k)) await paper(bot, k);
            });
          else if (due)
            await withBot(id, async (bot, k) => {
              synced.set(id, now());
              if (alive(bot, k)) await live(bot, k);
            });
        } catch (e) {
          log(`bot ${id}: ${e.message}`);
        }
      }
    } finally {
      busy = false;
    }
  }

  // ---- what the page asks for ----
  const no = (m) => {
    throw Object.assign(new Error(m), { plain: true });
  };
  const start = (id) =>
    withBot(id, async (bot, k) => {
      if (bot.on) return;
      if (bot.mode === 'live') {
        const why = may(bot);
        if (why) no(why);
        try {
          key(bot);
        } catch (e) {
          no(`Allow the bot first: ${e.message}.`);
        }
        const clash = store
          .others(bot)
          .filter((x) => x.mode === 'live' && (x.on || Object.keys(store.book(x.id, 'live').held).length))
          .find((x) => x.conf.coins.some((c) => bot.conf.coins.includes(c)));
        if (clash)
          no(
            `Your bot "${clash.name}" already trades ${clash.conf.coins.filter((c) => bot.conf.coins.includes(c)).join(', ')} with this wallet. Hyperliquid keeps one position for each crypto: two bots cannot share one.`
          );
        const a = await hl.account(bot.address, true);
        const have = budgetOf(bot, a.equity);
        const need = B.least(bot.conf);
        if (have < need)
          no(
            a.beside >= 1
              ? `$${a.beside.toFixed(0)} wait on the spot side of your Hyperliquid account: move them to the trading side first.`
              : `This bot has $${have.toFixed(0)} to work with, and needs at least $${need} with these settings. Make a deposit, or change its size.`
          );
      }
      k.peak = k.real + open(k);
      k.day = 0;
      k.rest = 0;
      k.row = 0;
      k.full = 0;
      k.wait = {};
      bot.on = 1;
      bot.why = '';
      soon(bot.address);
      wants.delete(bot.id);
      say(bot, bot.mode === 'live' ? 'The bot is on, with real money.' : 'The bot is on, with paper money.');
    });
  /** close: its positions are closed. Otherwise they stay with their owner, with the stop that is on Hyperliquid */
  const stop = (id, close) =>
    withBot(id, async (bot, k) => {
      bot.on = 0;
      bot.why = 'You switched it off.';
      const l = Object.keys(k.held);
      if (bot.mode === 'paper') {
        for (const h of Object.values(k.held)) record(bot, k, h, h.last * (1 - h.side * SLIP), 'off', feeNow(null));
      } else if (close) {
        if (l.length) await shutAll(bot, k, key(bot), 'off');
      } else {
        k.held = {};
        if (l.length) say(bot, `It does not follow ${l.join(', ')} any more. The stop stays on Hyperliquid, and the position is yours.`);
      }
      say(bot, 'The bot is off.');
      return { open: Object.keys(k.held) };
    });
  const closeOne = (id, coin) =>
    withBot(id, async (bot, k) => {
      const h = k.held[coin];
      if (!h) no('This bot has no position on this crypto.');
      if (bot.mode === 'paper') record(bot, k, h, h.last * (1 - h.side * SLIP), 'you', feeNow(null));
      else await shut(bot, k, key(bot), h, 'you');
      return { closed: !k.held[coin] };
    });
  return {
    round,
    start,
    stop,
    closeOne,
    withBot,
    decide,
    open,
    soon,
    slotOf,
    newBook,
    WHY,
    forget: (id) => wants.delete(id),
    busy: () => busy,
  };
}
module.exports = { makeEngine, makeBox, newBook };
