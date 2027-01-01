'use strict';
// The community sale (evm/src/FortThanks.sol): our token at one fixed price, for the people who use Fort Wallet, each up to the same maximum.
//   - The tokens wait in a contract of the network. The owner of the site puts them there, with their own wallet, and writes the price and the maximum: nobody can change them
//     afterwards. What the buyers pay goes straight to the owner; what nobody bought can be taken back at any time. This server cannot move anything: it holds the key of the "guide" (the one of
//     the chests, lib/hunt.js), that only says which wallet belongs to which person. The contract counts what each person has.
//   - One account is one person, whatever its wallets. On the network a person is a number made from a secret of this server: nobody can tell from it who has an account here, nor link two sales.
//     Somebody who bought with one wallet goes on with the same one: two wallets of a person are never shown together.
//   - To buy, one needs an account that did something: one operation of a dollar or more, read on the networks (lib/season.js). Receiving money counts. And two people a day at most for each
//     internet connection.
// Off until THANKS={"4663":"0x..."} is in web/.env. THANKS_OFF=1 stops the purchases on the site.
const crypto = require('node:crypto');
const { Interface, getAddress } = require('ethers');
const T = require('../public/js/thankslib');
const { rootOf } = require('./wallets');
const { factories } = require('./pockets');
const { guideOf } = require('./hunt');
const { dayOf } = require('./season');
const ABI = new Interface(T.ABI);
const MIN = 60_000;
const HOUR = 60 * MIN;
const low = (a) => String(a || '').toLowerCase();
const same = (a, b) => low(a) === low(b);
const AROUND = 2;
const GOOD = 15 * 60; // people a day for one internet connection; how long a pass is good, in seconds

function mountThanks(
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
    coinUsd = async () => null,
    log = () => {},
    env = process.env,
    now = () => Date.now(),
    noTimers = false,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS thanks_sales ( id INTEGER PRIMARY KEY AUTOINCREMENT, chain_id INTEGER NOT NULL, contract TEXT NOT NULL, hash TEXT NOT NULL, sale INTEGER, owner TEXT, token TEXT, symbol TEXT, decimals INTEGER, amount TEXT, price TEXT, each TEXT, left TEXT, sold TEXT, people INTEGER NOT NULL DEFAULT 0, guide TEXT, supply REAL, state TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0, day_max INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, UNIQUE (chain_id, hash) );
    CREATE TABLE IF NOT EXISTS thanks_people ( sale INTEGER NOT NULL REFERENCES thanks_sales(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, person TEXT NOT NULL, wallet TEXT, bought TEXT NOT NULL DEFAULT '0', place TEXT, day INTEGER, at INTEGER NOT NULL, PRIMARY KEY (sale, user_id) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS thanks_buys ( id INTEGER PRIMARY KEY AUTOINCREMENT, sale INTEGER NOT NULL REFERENCES thanks_sales(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, wallet TEXT NOT NULL, amount TEXT NOT NULL, cost TEXT, hash TEXT NOT NULL UNIQUE, state TEXT NOT NULL, at INTEGER NOT NULL );`); // thanks_sales.state: 'sent', 'on', 'over'. thanks_people.place and day: the internet connection of the last pass, erased after two days. thanks_buys.state: 'sent', 'done', 'no'
  const q = {
    add: db.prepare(
      "INSERT INTO thanks_sales (chain_id, contract, hash, state, at) VALUES (?, ?, ?, 'sent', ?) ON CONFLICT(chain_id, hash) DO NOTHING"
    ),
    sale: db.prepare('SELECT * FROM thanks_sales WHERE id = ?'),
    byHash: db.prepare('SELECT * FROM thanks_sales WHERE chain_id = ? AND hash = ?'),
    all: db.prepare('SELECT * FROM thanks_sales ORDER BY id DESC LIMIT 40'),
    waiting: db.prepare("SELECT * FROM thanks_sales WHERE state = 'sent'"),
    drop: db.prepare('DELETE FROM thanks_sales WHERE id = ?'),
    born: db.prepare(
      "UPDATE thanks_sales SET sale = ?, owner = ?, token = ?, symbol = ?, decimals = ?, amount = ?, price = ?, each = ?, supply = ?, state = 'on' WHERE id = ?"
    ),
    known: db.prepare('SELECT 1 FROM thanks_sales WHERE chain_id = ? AND contract = ? AND sale = ? AND id != ?'),
    now: db.prepare('UPDATE thanks_sales SET left = ?, sold = ?, people = ?, guide = ?, state = ? WHERE id = ?'),
    on: db.prepare("SELECT * FROM thanks_sales WHERE state = 'on' AND contract = ? ORDER BY id DESC"),
    pause: db.prepare('UPDATE thanks_sales SET paused = ? WHERE id = ?'),
    most: db.prepare('UPDATE thanks_sales SET day_max = ? WHERE id = ?'),
    person: db.prepare('SELECT * FROM thanks_people WHERE sale = ? AND user_id = ?'),
    meet: db.prepare('INSERT INTO thanks_people (sale, user_id, person, at) VALUES (?, ?, ?, ?) ON CONFLICT(sale, user_id) DO NOTHING'),
    pass: db.prepare('UPDATE thanks_people SET wallet = ?, place = ?, day = ? WHERE sale = ? AND user_id = ?'),
    has: db.prepare('UPDATE thanks_people SET bought = ? WHERE sale = ? AND user_id = ?'),
    around: db.prepare('SELECT COUNT(*) n FROM thanks_people WHERE sale = ? AND place = ? AND day = ? AND user_id != ?'),
    dayN: db.prepare('SELECT COUNT(*) n FROM thanks_people WHERE sale = ? AND day = ? AND user_id != ?'),
    forget: db.prepare('UPDATE thanks_people SET place = NULL WHERE place IS NOT NULL AND day < ?'),
    byPerson: db.prepare('SELECT * FROM thanks_people WHERE sale = ? AND person = ?'),
    buy: db.prepare(
      "INSERT INTO thanks_buys (sale, user_id, wallet, amount, hash, state, at) VALUES (?, ?, ?, ?, ?, 'sent', ?) ON CONFLICT(hash) DO NOTHING"
    ),
    buyOf: db.prepare('SELECT * FROM thanks_buys WHERE hash = ?'),
    sent: db.prepare("SELECT * FROM thanks_buys WHERE state = 'sent' ORDER BY id LIMIT 40"),
    sentN: db.prepare("SELECT COUNT(*) n FROM thanks_buys WHERE user_id = ? AND state = 'sent'"),
    done: db.prepare('UPDATE thanks_buys SET state = ?, amount = COALESCE(?, amount), cost = COALESCE(?, cost) WHERE id = ?'),
    mine: db.prepare(
      "SELECT b.*, s.symbol, s.decimals, s.chain_id FROM thanks_buys b JOIN thanks_sales s ON s.id = b.sale WHERE b.user_id = ? AND b.state != 'no' ORDER BY b.id DESC LIMIT 30"
    ),
  };
  const shops = factories(env.THANKS);
  const chainId =
    Object.keys(shops)
      .map(Number)
      .find((id) => chainById(id)) || null;
  const contract = chainId ? shops[chainId] : null;
  const guide = contract ? guideOf(keyFile, env) : null;
  const on = () => !!(contract && guide);
  const running = () => on() && env.THANKS_OFF !== '1';
  const secs = () => Math.floor(now() / 1000);
  const today = () => dayOf(now());
  const rpc = (m, p, ms = 9000) => RPC.call(chainById(chainId), m, p, ms);
  const net = () => {
    const c = chainById(chainId) || {};
    return { chainId, network: c.name || '', coin: c.symbol || '', explorer: c.explorer || '', contract };
  };
  const read = async (to, name, args) =>
    ABI.decodeFunctionResult(name, await rpc('eth_call', [{ to, data: ABI.encodeFunctionData(name, args) }, 'latest']));

  // ---------------- what the network says ----------------
  async function look(s) {
    const [x] = await read(s.contract, 'sale', [s.sale]);
    q.now.run(String(x.left), String(x.sold), Number(x.people), getAddress(x.guide), x.left === 0n ? 'over' : 'on', s.id);
    return q.sale.get(s.id);
  }
  /** a sale that was just opened: what counts is what the contract wrote. null: this transaction opened nothing of ours */
  async function arrive(s) {
    const r = await rpc('eth_getTransactionReceipt', [s.hash]).catch(() => undefined);
    if (r === undefined) return s;
    if (!r) {
      if (now() - s.at > HOUR) {
        q.drop.run(s.id);
        return null;
      }
      return s;
    }
    const e =
      r.status === '0x0'
        ? null
        : (r.logs || [])
            .filter((l) => same(l.address, s.contract))
            .map((l) => {
              try {
                return ABI.parseLog(l);
              } catch {
                return null;
              }
            })
            .find((x) => x && x.name === 'Opened');
    const coin = ours();
    if (e && !coin) return s;
    /* the token of the site is not known yet: a moment later */ if (
      !e ||
      coin.chainId !== s.chain_id ||
      !same(e.args.token, coin.address) ||
      q.known.get(s.chain_id, s.contract, Number(e.args.sale), s.id)
    ) {
      q.drop.run(s.id);
      return null;
    }
    const [all] = await read(coin.address, 'totalSupply', []);
    q.born.run(
      Number(e.args.sale),
      getAddress(e.args.owner),
      getAddress(e.args.token),
      coin.symbol,
      coin.decimals,
      String(e.args.amount),
      String(e.args.price),
      String(e.args.each),
      Number(all / 10n ** BigInt(coin.decimals)),
      s.id
    );
    return look(q.sale.get(s.id));
  }
  /** the sale that people see: the last one that is open, with our guide, and not set aside */
  const current = () => (running() ? q.on.all(contract).find((s) => !s.paused && same(s.guide, guide.address)) || null : null);
  const numberOf = (s, root) =>
    `0x${crypto
      .createHmac('sha256', guide.privateKey)
      .update(`person ${s.chain_id} ${low(s.contract)} ${s.sale} ${root}`)
      .digest('hex')}`;
  const personOf = (s, root) => {
    q.meet.run(s.id, root, numberOf(s, root), now());
    return q.person.get(s.id, root);
  };
  const fresh = new Map(); /** what this person has already, as the contract counts it */
  async function boughtBy(s, root, force) {
    const p = personOf(s, root);
    const k = `${s.id}:${root}`;
    const c = fresh.get(k);
    if (!force && c && now() - c < 15_000) return BigInt(p.bought);
    if (fresh.size > 5000) fresh.clear();
    const [n] = await read(s.contract, 'bought', [s.sale, p.person]);
    fresh.set(k, now());
    if (String(n) !== p.bought) q.has.run(String(n), s.id, root);
    return n;
  }
  async function settle(b) {
    const r = await rpc('eth_getTransactionReceipt', [b.hash]);
    if (!r) {
      if (now() - b.at > HOUR) q.done.run('no', null, null, b.id);
      return;
    }
    const s = q.sale.get(b.sale);
    const e =
      r.status === '0x0'
        ? null
        : (r.logs || [])
            .filter((l) => same(l.address, s.contract))
            .map((l) => {
              try {
                return ABI.parseLog(l);
              } catch {
                return null;
              }
            })
            .find((x) => x && x.name === 'Bought' && Number(x.args.sale) === s.sale);
    const p = e && q.byPerson.get(s.id, e.args.person);
    if (!e || !p || p.user_id !== b.user_id) {
      q.done.run('no', null, null, b.id);
      return;
    }
    q.done.run('done', String(e.args.amount), String(e.args.cost), b.id);
    await boughtBy(s, b.user_id, true).catch(() => {});
    await look(s).catch(() => {});
  }

  // ---------------- what somebody can buy ----------------
  const walletOf = (req) => req.user.address || req.account.address || null;
  const dollars = async () => coinUsd(chainById(chainId)).catch(() => null);
  const saleView = async (s) => {
    const [coin, market] = await Promise.all([dollars(), price().catch(() => null)]);
    return {
      id: s.id,
      sale: s.sale,
      token: s.token,
      symbol: s.symbol,
      decimals: s.decimals,
      amount: s.amount,
      price: s.price,
      each: s.each,
      left: s.left,
      sold: s.sold,
      people: s.people,
      cap: coin && s.supply ? Math.round(T.capOf(s.price, s.supply, coin, s.decimals)) : null,
      coinUsd: coin || null,
      market: market || null,
      ...net(),
    };
  };
  /** 'off', 'empty', 'done', 'op' (nothing done here yet), 'place', 'full' (enough people for today), 'yes' */
  function stateOf(s, root, had, where) {
    if (BigInt(s.left) === 0n) return 'empty';
    if (had >= BigInt(s.each)) return 'done';
    if (!(season.view(root).points > 0)) return 'op';
    const p = q.person.get(s.id, root);
    if (p && p.day === today()) return 'yes';
    if (where && q.around.get(s.id, where, today(), root).n >= AROUND) return 'place';
    if (s.day_max && q.dayN.get(s.id, today(), root).n >= s.day_max) return 'full';
    return 'yes';
  }
  const lim = { read: limiter(90, MIN), act: limiter(20, MIN) };
  const pass = (k, who, res) => {
    if (!lim[k].check(who)) {
      fail(res, 429, 'Too many requests. Wait a minute.');
      return false;
    }
    lim[k].hit(who);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  /** for anybody: is there a sale, at what price, how much is left */
  app.get('/api/thanks/open', async (req, res) => {
    if (!pass('read', place(req), res)) return undefined;
    const s = current();
    if (!s) return res.json({ on: false });
    const v = await saleView(s);
    return res.json({
      on: true,
      symbol: v.symbol,
      decimals: v.decimals,
      each: v.each,
      amount: v.amount,
      left: v.left,
      people: v.people,
      cap: v.cap,
      usd: v.coinUsd ? (Number(T.costOf(v.each, v.price)) / 1e18) * v.coinUsd : null,
      network: v.network,
    });
  });
  app.get('/api/thanks', needAccount, async (req, res) => {
    const root = rootOf(req.account);
    if (!pass('read', `u${root}`, res)) return undefined;
    const list = q.mine
      .all(root)
      .map((b) => ({
        id: b.id,
        amount: b.amount,
        cost: b.cost,
        symbol: b.symbol,
        decimals: b.decimals,
        hash: b.hash,
        state: b.state,
        at: b.at,
        explorer: (chainById(b.chain_id) || {}).explorer || '',
      }));
    const s = current();
    if (!s) return res.json({ on: false, state: 'off', list });
    await season.look().catch(() => {});
    let had;
    try {
      had = await boughtBy(s, root);
    } catch {
      had = BigInt(personOf(s, root).bought);
    }
    const p = q.person.get(s.id, root);
    const own = had > 0n && p.wallet ? p.wallet : walletOf(req);
    return res.json({
      on: true,
      state: stateOf(s, root, had, place(req)),
      sale: await saleView(s),
      mine: { bought: String(had), wallet: own, kept: had > 0n && !!p.wallet },
      list,
      around: AROUND,
      dayMax: s.day_max,
    });
  });
  /** a pass for this wallet: the contract accepts it for some minutes */
  app.post('/api/thanks/pass', needUser, async (req, res) => {
    const root = rootOf(req.account);
    if (!pass('act', `u${root}`, res)) return undefined;
    const s = current();
    if (!s) return fail(res, 409, 'There is no sale open right now.');
    const b = req.body || {};
    if (!/^[1-9]\d{0,38}$/.test(String(b.amount))) return fail(res, 400, 'Choose an amount.');
    const amount = BigInt(b.amount);
    await season.look().catch(() => {});
    let had;
    let now1;
    try {
      had = await boughtBy(s, root, true);
      now1 = await look(s);
    } catch {
      return fail(res, 503, 'The network does not answer right now. Try again in a moment.');
    }
    const st = stateOf(now1, root, had, place(req));
    const NO = {
      empty: 'Everything was bought.',
      done: 'You already have the maximum for one person.',
      op: 'Do one operation of $1 or more first: a swap, a bridge, a payment sent or received. It is seen here a minute after the network confirms it.',
      place: 'Two people already bought today from this internet connection. Come back tomorrow.',
      full: 'Enough people bought today. Come back tomorrow.',
    };
    if (st !== 'yes') return fail(res, 409, NO[st] || 'There is no sale open right now.');
    if (!same(now1.guide, guide.address)) return fail(res, 409, 'There is no sale open right now.');
    if (amount > BigInt(s.each) - had) return fail(res, 409, 'You would have more than the maximum for one person.');
    if (amount > BigInt(now1.left)) return fail(res, 409, 'There is not enough left for this amount.');
    const p = q.person.get(s.id, root);
    const wallet = had > 0n && p.wallet ? p.wallet : walletOf(req);
    if (!wallet) return fail(res, 409, 'Choose a wallet that has an address on this network.');
    q.pass.run(getAddress(wallet), place(req), today(), s.id, root);
    const until = secs() + GOOD;
    const sig = await guide.signTypedData(T.domain(s.chain_id, s.contract), T.TYPES, {
      sale: s.sale,
      person: p.person,
      wallet: getAddress(wallet),
      until,
    });
    return res.json({
      sale: s.sale,
      person: p.person,
      wallet: getAddress(wallet),
      amount: String(amount),
      until,
      pass: sig,
      cost: String(T.costOf(amount, s.price)),
      ...net(),
    });
  });
  /** the transaction has left: it is looked at until the network answers */
  app.post('/api/thanks/sent', needAccount, async (req, res) => {
    const root = rootOf(req.account);
    if (!pass('act', `u${root}`, res)) return undefined;
    const b = req.body || {};
    const s = q.sale.get(Number(b.id));
    const p = s && q.person.get(s.id, root);
    if (!p || !p.wallet || !/^0x[0-9a-f]{64}$/i.test(String(b.hash)) || !/^[1-9]\d{0,38}$/.test(String(b.amount)))
      return fail(res, 404, 'Not found.');
    if (!q.buyOf.get(low(b.hash)) && q.sentN.get(root).n >= 5) return fail(res, 429, 'Too many requests. Wait a minute.');
    q.buy.run(s.id, root, p.wallet, String(b.amount), low(b.hash), now());
    const x = q.buyOf.get(low(b.hash));
    if (x.user_id !== root) return fail(res, 404, 'Not found.');
    if (x.state === 'sent') await settle(x).catch(() => {});
    if (q.buyOf.get(x.hash).state === 'done') log(req.user.id, 'thanks_bought', req);
    return res.json({ state: q.buyOf.get(x.hash).state });
  });

  let busy = false;
  async function tick() {
    if (busy || !on()) return;
    busy = true;
    try {
      for (const s of q.waiting.all()) await arrive(s).catch(() => {});
      for (const b of q.sent.all()) await settle(b).catch(() => {});
      for (const s of q.on.all(contract)) await look(s).catch(() => {});
      q.forget.run(today() - 1);
    } finally {
      busy = false;
    }
  }
  if (!noTimers && on()) {
    setInterval(() => {
      tick().catch(() => {});
    }, 25_000).unref();
    setTimeout(() => {
      tick().catch(() => {});
    }, 3500).unref();
  }
  return {
    on,
    running,
    tick,
    current,
    contract,
    chainId,
    guide: () => (guide ? guide.address : null),
    /** what is not an operation: the tokens that come from here */ places: () => (contract ? [contract] : []),
  };
}
module.exports = { mountThanks, AROUND, GOOD };
