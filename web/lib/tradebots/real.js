'use strict';
// Token bots with real money. The decisions are the same as with pretend money (index.js); this file opens their pockets, does what was decided, and says what really happened.
//   - A pocket is a contract of its own for each bot and each network (evm/src/FortTrader.sol; on Solana two accounts of one program, solana/trader), with the coin that its owner put in it and nothing else of theirs. The program can buy and sell there, within
//     the limits that the owner signed, and cannot send anything anywhere else. The owner stops it or takes everything back at any moment, without us.
//   - The program has a small wallet of its own (hands.js), made from a secret of this server that is in a file beside the database, never in it: a copy of the database trades nothing.
//   - What counts is what the network says. Each trade is written here, signed, before it leaves, then read in its receipt; after a restart, those that were on their way are looked for. One that left is
//     only forgotten when the network itself says that it can no longer happen: a network that is silent says nothing, and then nobody decides.
//   - A token that cannot be sold any more stays in the pocket, and its owner is told. Nobody can promise that a token will be worth something in an hour.
//   - On Solana only the tokens of pump.fun are bought (solhands.js). Accounts cost a deposit there, which comes back: it is neither a gain nor a loss. An owner who takes everything back closes the pocket.
// Setting: TOKEN_BOTS_REAL={"8453":"0x...","501":"<program>"}, the contract FortTraders of each network, and the program of Solana. Without it, the bots play with pretend money only.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Interface, getAddress, getCreate2Address, getCreateAddress, keccak256, AbiCoder, concat } = require('ethers');
const P = require('../../public/js/tradepocket');
const L = require('../../public/js/tradebotlib');
const { makeWays } = require('./ways');
const { makeHands } = require('./hands');
const { makeSolHands } = require('./solhands');
const T = require('../../shared/solana-trader');
const X = require('../../shared/solana-xpay');
const { SOL } = P;
const I = new Interface(P.ABI);
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const low = (a) => String(a || '').toLowerCase();
const Z = `0x${'0'.repeat(40)}`;
const RISK = 1; /* a new text of the risks must be signed again */
/** the name of a transaction: a signature on Solana, whose letters are never made small */ const okHash = (id, h) =>
  (Number(id) === SOL ? /^[1-9A-HJ-NP-Za-km-z]{80,90}$/ : /^0x[0-9a-fA-F]{64}$/).test(String(h || ''));
const norm = (id, a) => (Number(id) === SOL ? String(a || '') : low(a));
const okSol = (a) => {
  try {
    return typeof a === 'string' && X.raw(a).length === 32 && a !== X.SYSTEM;
  } catch {
    return false;
  }
};
const min = (a, b) => (a < b ? a : b);
/** the address of the pocket of this owner with this number */ const placeOf = (shop, owner, number, id = 0) =>
  Number(id) === SOL
    ? T.placeOf(shop, owner, number)
    : getCreate2Address(
        shop,
        keccak256(AbiCoder.defaultAbiCoder().encode(['address', 'uint256'], [owner, number])),
        keccak256(
          concat([
            '0x3d602d80600a3d3981f3363d3d373d3d3d363d73',
            getCreateAddress({ from: shop, nonce: 1 }),
            '0x5af43d82803e903d91602b57fd5bf3',
          ])
        )
      );
const shopsOf = (text) => {
  try {
    const j = JSON.parse(text || '{}') || {};
    return Object.fromEntries(
      Object.entries(j)
        .filter(([k, v]) => P.COST[k] && (Number(k) === SOL ? okSol(v) : /^0x[0-9a-fA-F]{40}$/.test(v)))
        .map(([k, v]) => [k, Number(k) === SOL ? v : getAddress(low(v))])
    );
  } catch {
    console.warn('TOKEN_BOTS_REAL in web/.env cannot be read: the bots play with pretend money only.');
    return {};
  }
};
/** the secret of the wallets of the bots: in TOKEN_BOTS_KEY, or made once in a file of its own. null: none, and no real money */
function seedOf(env, file) {
  const s = String(env.TOKEN_BOTS_KEY || '').trim();
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(s)) return s.replace(/^0x/, '');
  if (!file) return null;
  try {
    const t = fs.readFileSync(file, 'utf8').trim();
    return /^[0-9a-f]{64}$/.test(t) ? t : null;
  } catch (e) {
    if (e.code !== 'ENOENT') return null;
  }
  try {
    const t = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${t}\n`, { mode: 0o600, flag: 'wx' });
    return t;
  } catch {
    return null;
  }
}

function makeReal({
  db,
  call,
  send,
  chainById,
  coinUsd,
  feeds,
  env = process.env,
  keyFile = null,
  now = () => Date.now(),
  log = () => {},
  tell = async () => {},
  keyOf = (id) => String(id),
  hands: givenHands = null,
  solHands: givenSol = null,
  ways: givenWays = null,
  seed = null,
  noTimers = false,
}) {
  const shops = shopsOf(env.TOKEN_BOTS_REAL);
  const key = seed || (Object.keys(shops).length ? seedOf(env, keyFile) : null);
  db.exec(`CREATE TABLE IF NOT EXISTS tbot_pockets ( bot_id TEXT NOT NULL REFERENCES tbots(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, owner TEXT NOT NULL, number TEXT NOT NULL, address TEXT NOT NULL, key_no INTEGER NOT NULL DEFAULT 1, hash TEXT, state TEXT NOT NULL DEFAULT 'draft', coin TEXT, at INTEGER NOT NULL, PRIMARY KEY (bot_id, chain_id) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS tbot_sent ( id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES tbots(id) ON DELETE CASCADE, deal_id INTEGER, chain_id INTEGER NOT NULL, kind TEXT NOT NULL, part REAL, why TEXT, hash TEXT NOT NULL UNIQUE, raw TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'sent', px REAL, more TEXT, at INTEGER NOT NULL, done_at INTEGER ); CREATE INDEX IF NOT EXISTS tbot_sent_state ON tbot_sent(state); CREATE INDEX IF NOT EXISTS tbot_sent_deal ON tbot_sent(deal_id);
    CREATE TABLE IF NOT EXISTS tbot_risks ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, version INTEGER NOT NULL, at INTEGER NOT NULL );`);
  const q = {
    add: db.prepare('INSERT INTO tbot_pockets (bot_id, chain_id, owner, number, address, at) VALUES (?, ?, ?, ?, ?, ?)'),
    all: db.prepare("SELECT p.* FROM tbot_pockets p JOIN tbots b ON b.id = p.bot_id WHERE b.state != 'gone'"),
    sent: db.prepare("UPDATE tbot_pockets SET hash = ? WHERE bot_id = ? AND chain_id = ? AND state != 'open'"),
    open: db.prepare("UPDATE tbot_pockets SET state = 'open' WHERE bot_id = ? AND chain_id = ?"),
    coin: db.prepare('UPDATE tbot_pockets SET coin = ? WHERE bot_id = ? AND chain_id = ?'),
    no: db.prepare('UPDATE tbot_pockets SET key_no = ? WHERE bot_id = ? AND chain_id = ?'),
    shut: db.prepare("UPDATE tbot_pockets SET state = 'closed', hash = NULL, coin = '0' WHERE bot_id = ? AND chain_id = ?"),
    drop: db.prepare("DELETE FROM tbot_pockets WHERE bot_id = ? AND chain_id = ? AND state = 'draft'"),
    note: db.prepare(
      'INSERT INTO tbot_sent (bot_id, deal_id, chain_id, kind, part, why, hash, raw, px, more, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    end: db.prepare("UPDATE tbot_sent SET state = ?, done_at = ? WHERE id = ? AND state = 'sent'"),
    flying: db.prepare("SELECT * FROM tbot_sent WHERE state = 'sent' ORDER BY id"),
    last: db.prepare('SELECT * FROM tbot_sent WHERE bot_id = ? ORDER BY id DESC LIMIT ?'),
    aloft: db.prepare("SELECT 1 FROM tbot_sent WHERE state = 'sent' AND bot_id = ? AND chain_id = ? LIMIT 1"),
    ofDeal: db.prepare("SELECT kind, hash, state, chain_id FROM tbot_sent WHERE deal_id = ? AND state = 'done' ORDER BY id"),
    risk: db.prepare('SELECT version FROM tbot_risks WHERE user_id = ?'),
    sign: db.prepare(
      'INSERT INTO tbot_risks (user_id, version, at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET version = excluded.version, at = excluded.at'
    ),
  };
  const on = () => (key ? P.NETS.filter((id) => shops[id] && chainById(id)) : []);
  const hands = givenHands || (key ? makeHands({ call, send, chainById, seed: key, now, log }) : null);
  const sol =
    givenSol ||
    (key && shops[SOL] ? makeSolHands({ call, send, chain: () => chainById(SOL), program: shops[SOL], seed: key, now, log }) : null);
  const H = (id) => (Number(id) === SOL ? sol : hands);
  const ways = givenWays || makeWays({ call, chainById, feeds, now, log });
  const px = (id) => Promise.resolve(coinUsd(chainById(id))).catch(() => null);
  const usd = (raw, p, id) => P.coin(raw, id) * (p || 0);

  // ---------------- the pockets, in memory: what the network said last ----------------
  const pockets = new Map();
  /* bot -> Map(network -> pocket) */ const of = (bot) => [...(pockets.get(bot) || new Map()).values()];
  const at = (bot, id) => (pockets.get(bot) || new Map()).get(Number(id)) || null;
  const keep = (r) => {
    const p = {
      bot: r.bot_id,
      c: r.chain_id,
      owner: r.owner,
      number: r.number,
      address: r.address,
      no: r.key_no,
      hash: r.hash,
      state: r.state,
      coin: BigInt(r.coin || 0),
      known: r.coin !== null,
      hold: 0n,
      fuel: 0n,
      spent: 0n,
      limits: null,
      stopped: false,
      px: 0,
      at: 0,
      slot: 0,
      asked: r.at,
    };
    if (!pockets.has(r.bot_id)) pockets.set(r.bot_id, new Map());
    pockets.get(r.bot_id).set(r.chain_id, p);
    return p;
  };
  if (key) for (const r of q.all.all()) keep(r);
  const wallet = (p) => H(p.c).keyOf(p.bot, p.no);
  const knows = (p) => !!p.limits && norm(p.c, p.limits.bot) === norm(p.c, wallet(p).address);
  const ready = (p) => p.state === 'open' && p.limits && !p.stopped && knows(p) && !(p.limits.until && p.limits.until * SEC < now());
  let moved = () => {};
  /* (pocket, coin that came or left without a trade, its worth): told to the engine */ let tellOwner = tell;
  /** a trade is being made there, or one that left has not been seen again: what its coin does says nothing of its owner */ const away = (
    p
  ) => !!p.busy || !!q.aloft.get(p.bot, p.c);
  /** reads a pocket again. held: what it has of these tokens. Coin that came or left without a trade is money that the owner moved */
  async function refresh(p, tokens = [], quiet = false) {
    const turn = p.turn || 0;
    const [s, fuel, v] = await Promise.all([H(p.c).look(p.c, p.address, tokens), H(p.c).balance(p.c, wallet(p).address), px(p.c)]);
    const was = p.coin;
    const had = p.known;
    if (s.slot < p.slot) return null;
    /* this node is late on the last trade that we saw */ if (s.gone && p.state !== 'open') return s;
    /* no trade before, during or after this question: only then is this the coin to remember */ const calm =
      !had || (!away(p) && turn === (p.turn || 0));
    Object.assign(p, {
      stopped: s.stopped,
      limits: { bot: s.bot, until: s.until, each: s.each, day: s.day, fee: s.fee },
      ...(calm ? { coin: s.coin, fuel, spent: s.spent, at: now(), known: true } : {}),
      ...(v > 0 ? { px: v } : {}),
    });
    if (calm && (was !== s.coin || !had)) q.coin.run(String(s.coin), p.bot, p.c);
    if (s.until && s.until * SEC - now() < 3 * DAY && s.until * SEC > now()) warn(p, 'end');
    if (calm && !quiet && p.px > 0) {
      const d = s.coin - (had ? was : 0n);
      if (d !== 0n && usd(d < 0n ? -d : d, p.px, p.c) >= 0.01) moved(p, d, usd(d, p.px, p.c));
    }
    if (s.gone) {
      /* Solana: its owner closed it, and has everything back. They can open it again */ p.state = 'closed';
      p.hash = null;
      q.shut.run(p.bot, p.c);
    }
    return s;
  }
  /** what a purchase can take there now, in dollars */
  function room(bot, id) {
    const p = at(bot, id);
    if (!p || !ready(p) || !(p.px > 0)) return 0;
    const out = p.spent + p.hold;
    /* what is being bought at this moment counts too: the network would refuse the second one */ const left =
      p.limits.day > out ? p.limits.day - out : 0n;
    const free = p.coin > p.hold ? p.coin - p.hold : 0n;
    const keepFee = p.limits.fee / 4n + (p.c === SOL ? P.KEEP : 0n);
    return Math.max(
      0,
      usd(min(min(free > keepFee ? free - keepFee : 0n, p.limits.each), left > keepFee ? left - keepFee : 0n), p.px, p.c) * 0.995
    );
  }
  /** all the coin of a bot, in dollars, with what its small wallets hold for the network */ const cash = (bot) =>
    of(bot).reduce((n, p) => n + (p.state === 'open' ? usd(p.coin + p.fuel, p.px, p.c) : 0), 0);

  // ---------------- a trade ----------------
  const digits = new Map();
  async function decimals(id, token) {
    const k = `${id}|${low(token)}`;
    if (digits.has(k)) return digits.get(k);
    const r = await call(chainById(id), 'eth_call', [{ to: token, data: '0x313ce567' }, 'latest'], 6000).catch((e) => {
      throw Object.assign(e, { why: e.rpc && !e.transport ? 'way' : 'silent' });
    });
    const n = r && r.length >= 66 ? Number(BigInt(r.slice(0, 66))) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > 36) throw Object.assign(new Error('decimals'), { why: 'way' });
    digits.set(k, n);
    return n;
  }
  const full = (p) => (p.limits ? min(p.limits.fee * 2n, P.wei(P.COST[p.c].fuel, p.px || 1, p.c)) : 0n);
  const tip = (o) => [0, 1, 2][o.tip] ?? 1;
  /** how far under the answer of the network a sale accepts to go: a hurry pays more */ const slackOf = (o, why, tries) =>
    Math.min(0.6, Math.max(0.01, (o.slip / 100) * (['stop', 'drop', 'trail', 'safe', 'hand'].includes(why) ? 1.5 : 1) * (1 + tries)));
  const told = new Map();
  /** the owner hears about the same trouble once in six hours */ function warn(p, code, more = {}) {
    const k = `${p.bot}|${p.c}|${code}`;
    if (now() - (told.get(k) || 0) < 6 * HOUR) return;
    if (told.size > 5000) told.clear();
    told.set(k, now());
    tellOwner(p, code, more);
  }
  /** buys. d: the deal that the engine wrote; line: what it saw. -> { n, usd: all that it cost, px, raw, dec, back, hash } or throws { why } */
  async function buy(o, d, line, bot) {
    const p = at(bot, d.c);
    if (!p || !ready(p)) throw Object.assign(new Error('pocket'), { why: 'pocket' });
    if (!(p.px > 0)) throw Object.assign(new Error('price'), { why: 'price' });
    const amount = P.wei(d.usd, p.px, p.c);
    p.hold += amount;
    p.busy = (p.busy || 0) + 1;
    let id = null;
    try {
      const [l, dec] =
        p.c === SOL ? await sol.find(d.a).then((x) => [x, x.dec]) : await Promise.all([ways.find(d.c, d.a, line.pool), decimals(d.c, d.a)]);
      if (!l.length) throw Object.assign(new Error('way'), { why: 'way' });
      const slip = o.slip / 100;
      const best = (d.usd * (1 - L.FEE)) / line.usd;
      const floor = (BigInt(Math.floor(best * (1 - slip) * 1e6)) * 10n ** BigInt(dec)) / 1_000_000n;
      const lose = Math.min(0.5, 2 * (o.tax / 100 + 0.02) + (4 * o.share) / 100 + 0.02);
      const s = await H(d.c).buy({
        id: d.c,
        pocket: p.address,
        w: wallet(p),
        ways: l,
        token: d.a,
        amount,
        floor,
        slack: Math.max(0.01, slip / 2),
        lose,
        tip: tip(o),
        feeMost: p.limits.fee,
        full: full(p),
        before: (hash, raw, more = {}) => {
          id = Number(
            q.note.run(bot, d.id, d.c, 'buy', null, null, hash, raw, p.px, JSON.stringify({ dec, ...more }), now()).lastInsertRowid
          );
        },
      });
      let r = await H(d.c).wait(d.c, s.hash);
      if (!r && s.hidden) {
        await hands.again(d.c, s.raw);
        r = await hands.wait(d.c, s.hash, 30);
      }
      if (!r) throw Object.assign(new Error('late'), { why: 'late', sent: id });
      return bought(p, r, { id, dec, back: s.back, px: p.px, hash: s.hash });
    } catch (e) {
      if (e.why === 'fuel') warn(p, 'fuel');
      /* signed, and given to several doors at once: one of them said no, another may have let it pass. settle() says how it ended */ if (
        id &&
        !['failed', 'late'].includes(e.why)
      )
        throw Object.assign(new Error('late'), { why: 'late', sent: id, detail: e.message });
      throw e;
    } finally {
      p.hold -= amount;
      p.busy -= 1;
      p.turn = (p.turn || 0) + 1;
    }
  }
  /** the coin of a pocket after a trade: what we knew of it, and what this trade alone changed (Solana writes it beside the trade, elsewhere we work it out). In any order the sum is the same. What its owner moved meanwhile is the rest: refresh() sees it, and says it */
  const now2 = (p, y, change) => {
    const c = p.coin + (y.shift ?? change);
    p.coin = c > 0n ? c : 0n;
    if (y.slot > p.slot) p.slot = y.slot;
    q.coin.run(String(p.coin), p.bot, p.c);
  };
  function bought(p, r, x) {
    const y = H(p.c).result(r, p.address);
    q.end.run(y.ok ? 'done' : 'failed', now(), x.id);
    p.fuel = p.fuel > y.gas ? p.fuel - y.gas + (y.ok ? y.fee : 0n) : 0n;
    if (!y.ok) throw Object.assign(new Error('failed'), { why: 'failed' });
    const paid = y.paid + y.fee;
    const left = y.left ?? paid;
    now2(p, y, -left);
    p.spent += left;
    const n = Number(y.got) / 10 ** x.dec;
    const cost = usd(paid, x.px, p.c);
    return { n, usd: cost, px: cost / n, raw: y.got, dec: x.dec, back: x.back, hash: x.hash };
  }
  /** sells a part of a deal. raw: what the pocket holds of it, back: the pools. -> { usd: what came back, raw: what left, hash } or throws { why } */
  async function sell(o, d, part, why, bot) {
    const p = at(bot, d.c);
    if (!p || !ready(p)) throw Object.assign(new Error('pocket'), { why: 'pocket' });
    let id = null;
    p.busy = (p.busy || 0) + 1;
    const amount = part >= 1 ? null : (BigInt(d.raw) * BigInt(Math.round(part * 1e6))) / 1_000_000n;
    try {
      const s = await H(d.c).sell({
        id: d.c,
        pocket: p.address,
        w: wallet(p),
        back: d.back,
        token: d.a,
        amount,
        slack: slackOf(o, why, d.tries || 0),
        tip: Math.max(tip(o), ['stop', 'drop'].includes(why) ? 2 : 0),
        feeMost: p.limits.fee,
        full: full(p),
        before: (hash, raw, more = null) => {
          id = Number(q.note.run(bot, d.id, d.c, 'sell', part, why, hash, raw, p.px, more && JSON.stringify(more), now()).lastInsertRowid);
        },
      });
      let r = await H(d.c).wait(d.c, s.hash);
      if (!r && s.hidden) {
        await hands.again(d.c, s.raw);
        r = await hands.wait(d.c, s.hash, 30);
      }
      if (!r) throw Object.assign(new Error('late'), { why: 'late', sent: id });
      return sold(p, r, { id, px: p.px, hash: s.hash });
    } catch (e) {
      if (e.why === 'fuel') warn(p, 'fuel');
      throw e;
    } finally {
      p.busy -= 1;
      p.turn = (p.turn || 0) + 1;
    }
  }
  function sold(p, r, x) {
    const y = H(p.c).result(r, p.address);
    q.end.run(y.ok ? 'done' : 'failed', now(), x.id);
    p.fuel = p.fuel > y.gas ? p.fuel - y.gas + (y.ok ? y.fee : 0n) : 0n;
    if (!y.ok) throw Object.assign(new Error('failed'), { why: 'failed' });
    const came = y.got - y.got / 200n - y.fee + (y.box || 0n);
    /* an account that this sale opened: its deposit comes back later */ now2(p, y, came);
    return { usd: usd(came, x.px, p.c), raw: y.amount, hash: x.hash };
  }
  /** a trade whose end nobody saw: done, failed, or gone. d: its deal, as the engine holds it. -> { kind, deal, ... } or null while nobody knows. Throws when the network is silent: nobody knows either */
  async function settle(s, d = null) {
    const p = at(s.bot_id, s.chain_id);
    if (!p) {
      q.end.run('gone', now(), s.id);
      return null;
    }
    const r = await H(s.chain_id).wait(s.chain_id, s.hash, 0);
    const more = s.more ? JSON.parse(s.more) : {};
    const x = { id: s.id, px: s.px || p.px, hash: s.hash, dec: more.dec, back: more.back };
    if (!r) {
      if (now() - s.at < 50 * SEC || (!(await H(p.c).over(p.c, s.hash, { at: s.at, last: more.last })) && now() - s.at < 20 * MIN))
        return null;
      /* it can still happen, or it did, and its receipt will come */ const y = d ? await witness(p, s, d, x) : null;
      p.turn = (p.turn || 0) + 1;
      q.end.run(y ? 'done' : 'gone', now(), s.id);
      return { kind: s.kind, deal: s.deal_id, ...(y ? { part: s.part, by: s.why, ...y } : { why: 'late' }) };
    }
    try {
      return { kind: s.kind, deal: s.deal_id, part: s.part, by: s.why, ...(s.kind === 'buy' ? bought(p, r, x) : sold(p, r, x)) };
    } catch (e) {
      return { kind: s.kind, deal: s.deal_id, why: e.why || 'failed' };
    }
  }

  /** Nobody has the receipt of this trade (nodes forget after a few days). What the pocket holds says whether it happened, and how much moved: a purchase that nobody remembers would never be sold again. null: it did not */
  async function witness(p, s, d, x) {
    const k = await H(p.c).look(p.c, p.address, [d.a]);
    const has = k.held[0];
    const change =
      k.coin -
      p.coin; /* about: what this trade should have changed, in dollars. Near it, all the change is its own; else its owner moved money too, and refresh() says the rest */
    const done = (about, y) => {
      const real = usd(change, x.px, p.c);
      const own = Math.abs(real - about) < 1 + Math.abs(about) * 0.3 ? change : P.wei(Math.abs(about), x.px, p.c) * (about < 0 ? -1n : 1n);
      now2(p, k, own);
      return { ...y(own), hash: s.hash };
    };
    if (s.kind === 'sell') {
      const had = BigInt(d.raw || 0);
      const out = had - has;
      if (out <= 0n) return null;
      const v = L.sell({ n: (d.left * Number(out)) / Number(had), px: d.last ?? d.px, liq: d.liq || 1000, tax: d.tax }).usd;
      return done(v, (own) => ({ usd: usd(own, x.px, p.c), raw: out }));
    }
    const dec = x.dec ?? (p.c === SOL ? ((await sol.coinOf(d.a)) || {}).dec : await decimals(p.c, d.a));
    const n = Number(has) / 10 ** dec;
    return n > (d.usd / d.px) * 0.25 /* not the dust that a stranger sent */
      ? done(-d.usd, () => ({ n, usd: d.usd, px: d.usd / n, raw: has, dec, back: x.back }))
      : null;
  }

  // ---------------- opening one ----------------
  const risk = (root) => {
    const r = q.risk.get(root);
    return !!r && r.version === RISK;
  };
  const sign = (root) => q.sign.run(root, RISK, now());
  /** the pockets that a bot will have: their addresses are known before they exist, and so is the wallet of the program */ /* owners: { evm, sol }, the two addresses of their wallet */ function draft(
    bot,
    owners,
    ids
  ) {
    const h = crypto.createHash('sha256').update(`pocket|${bot}`).digest('hex');
    for (const id of ids) {
      const number = BigInt(`0x${h.slice(0, id === SOL ? 16 : 24)}`).toString();
      /* sixty-four bits on Solana */ const owner = id === SOL ? owners.sol : low(owners.evm);
      const address = placeOf(shops[id], id === SOL ? owner : getAddress(owner), number, id);
      q.add.run(bot, id, owner, number, address, now());
      keep({ bot_id: bot, chain_id: id, owner, number, address, key_no: 1, hash: null, state: 'draft', coin: null, at: now() });
    }
    return of(bot);
  }
  /** the page says that the transaction left. What counts is the event that our contract wrote, and the wallet of the program in its rules */
  async function arrive(p, hash = null) {
    if (p.state === 'open') return true;
    if (hash && okHash(p.c, hash)) {
      q.sent.run(norm(p.c, hash), p.bot, p.c);
      p.hash = norm(p.c, hash);
      p.asked = now();
    }
    if (!p.hash) return false;
    const r = await H(p.c).wait(p.c, p.hash, hash ? 25 : 0);
    if (!r) return false;
    if (p.c === SOL) {
      /* its address is made from its owner and its number: what is written there can only be theirs */ const s =
        r.status === '0x1' ? await sol.look(SOL, p.address) : { gone: true };
      if (s.gone || s.owner !== p.owner || String(s.number) !== p.number) return false;
      q.open.run(p.bot, p.c);
      p.state = 'open';
      p.known = false;
      await refresh(p);
      return true;
    }
    const made =
      r.status === '0x1' &&
      (r.logs || []).some((l) => {
        if (low(l.address) !== low(shops[p.c])) return false;
        try {
          const e = I.parseLog(l);
          return !!e && e.name === 'Opened' && low(e.args.pocket) === low(p.address) && low(e.args.owner) === p.owner;
        } catch {
          return false;
        }
      });
    if (!made) return false;
    q.open.run(p.bot, p.c);
    p.state = 'open';
    await refresh(p);
    return true;
  }
  const forget = (bot) => pockets.delete(bot);
  /** what the page needs to make its owner sign */
  const line = (p) => {
    const c = chainById(p.c);
    return {
      chainId: p.c,
      net: keyOf(p.c),
      name: c.name,
      symbol: c.symbol,
      explorer: c.explorer || '',
      shop: shops[p.c],
      number: p.number,
      address: p.address,
      ...(p.c === SOL ? { money: T.moneyOf(shops[SOL], p.address) } : {}),
      owner: p.c === SOL ? p.owner : getAddress(p.owner),
      state: p.state,
      hash: p.hash,
      program: wallet(p).address,
      keyNo: p.no,
      px: p.px,
      ...(p.state === 'open' && p.limits
        ? {
            coin: String(p.coin),
            usd: usd(p.coin, p.px, p.c),
            fuel: String(p.fuel),
            fuelUsd: usd(p.fuel, p.px, p.c),
            spent: String(p.spent),
            stopped: p.stopped,
            until: p.limits.until,
            each: String(p.limits.each),
            day: String(p.limits.day),
            fee: String(p.limits.fee),
            known: knows(p),
            at: p.at,
          }
        : {}),
    };
  };
  async function nets() {
    return Promise.all(
      on().map(async (id) => {
        const c = chainById(id);
        return {
          chainId: id,
          net: keyOf(id),
          name: c.name,
          symbol: c.symbol,
          explorer: c.explorer || '',
          shop: shops[id],
          px: await px(id),
          ...P.COST[id],
        };
      })
    );
  }
  return {
    on,
    shops,
    pockets,
    of,
    at,
    ready,
    room,
    cash,
    refresh,
    away,
    buy,
    sell,
    settle,
    flying: () => q.flying.all(),
    draft,
    arrive,
    forget,
    line,
    nets,
    risk,
    sign,
    wallet,
    warn,
    hands,
    sol,
    ways,
    usd: (raw, p) => usd(raw, p.px, p.c),
    wait: (id, hash, secs) => H(id).wait(id, hash, secs),
    okHash,
    prices: async (mints) => (sol ? sol.prices(mints, await px(SOL)) : new Map()),
    RISK,
    deals: (id) => q.ofDeal.all(id),
    nextKey: (p) => {
      p.no += 1;
      q.no.run(p.no, p.bot, p.c);
      return wallet(p).address;
    },
    onMove: (f) => {
      moved = f;
    },
    onTell: (f) => {
      tellOwner = f;
    },
    sweep: (p) => H(p.c).sweep(p.c, wallet(p), p.c === SOL ? p.owner : getAddress(p.owner)),
  };
}
module.exports = { makeReal, placeOf, shopsOf, seedOf, okHash, RISK };
