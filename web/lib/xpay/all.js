'use strict';
// "Everything at once": one button lets the posts of a person pay in every coin and stock, on every network, instead of one rule made by
// hand for each. Its author chooses limits in dollars, and how the money leaves:
//   pocket: the contract is the one of the payments by post (FortXPay). The wallet signs one rule for each coin and an ERC-20 permission,
//           all in a row. Nobody can take the network's own coin from a wallet: what the person chose is set aside in the contract.
//   own:    the rules are inside the person's own address (evm/src/FortRules.sol, EIP-7702): one signature for each network, and nothing
//           is set aside. The blockchain keeps the root of their list of limits; the list itself is in x_books. Solana keeps the pocket.
//   GET  /api/x/all        what there is to sign, network by network: caps, prices, and what the contracts already hold
//   POST /api/x/all/send   sends signed rules, twenty at a time, and nothing else than rules
//   POST /api/x/all/on     reads the contracts, then remembers the person's limits in dollars
//   POST /api/x/all/off    forgets a network once its rules are removed
// The contracts bound each coin. On top of that this server keeps each payment, and the sum of a day, all coins together, under the
// person's limits in dollars, at the prices of the moment.
const { Transaction, Interface, ZeroAddress } = require('ethers');
const SC = require('../../public/js/setcode');
const { HUB } = require('./chain');
const RISK_ALL = 3; // the text of the warning: raise it when it changes. 2: an app allowed to post for them can order payments too. 3: who audited the contracts, and how
const MOST = { each: 200, day: 2000, days: 366 };
const AT_ONCE = 20;
const LINES = 600;
const WAYS = ['pocket', 'own'];
const RULES = new Interface([
  'function setAuto(address token,uint64 xId,uint128 each,uint128 daily,uint64 until) payable',
  'function stopAuto(address[] tokens)',
]);
const ALLOW = new Interface(['function approve(address spender,uint256 amount) returns (bool)']);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const number = (v, min, max) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null);
const known = (iface, t) => {
  try {
    return iface.parseTransaction({ data: t.data, value: t.value });
  } catch {
    return null;
  }
};

function mountAll(
  app,
  {
    db,
    needUser,
    gate,
    safe,
    fail,
    limiter,
    log,
    RPC,
    chain,
    sol,
    SOL,
    on,
    everywhere,
    walletOf,
    tokenOf,
    priceOf,
    stable,
    stocks,
    loadStocks,
    netOf,
    q,
    dollars,
    moved = () => {},
    now,
    tick,
  }
) {
  const mine = {
    get: db.prepare('SELECT * FROM x_all WHERE user_id = ?'),
    del: db.prepare('DELETE FROM x_all WHERE user_id = ?'),
    forget: db.prepare('DELETE FROM x_autos WHERE user_id = ? AND chain_id = ?'),
    usd: db.prepare('UPDATE x_pays SET usd = ? WHERE id = ?'),
    set: db.prepare(
      'INSERT INTO x_all (user_id, each_usd, day_usd, until, way, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET each_usd = excluded.each_usd, day_usd = excluded.day_usd, until = excluded.until, way = excluded.way, at = excluded.at'
    ),
    spent: db.prepare(
      "SELECT COALESCE(SUM(usd), 0) s FROM x_pays WHERE from_user = ? AND auto = 1 AND at > ? AND state IN ('sent', 'paid', 'held', 'done')"
    ),
    keep: db.prepare('INSERT OR REPLACE INTO x_books (user_id, chain_id, root, book, at) VALUES (?, ?, ?, ?, ?)'),
    book: db.prepare('SELECT book FROM x_books WHERE user_id = ? AND chain_id = ? AND root = ?'),
    books: db.prepare('SELECT DISTINCT chain_id FROM x_books WHERE user_id = ? ORDER BY chain_id'),
    burn: db.prepare('DELETE FROM x_books WHERE user_id = ? AND chain_id = ?'),
    drop: db.prepare('DELETE FROM x_books WHERE user_id = ? AND chain_id = ? AND root = ? AND at = ?'),
    trim: db.prepare(
      'DELETE FROM x_books WHERE user_id = ? AND chain_id = ? AND root NOT IN (SELECT root FROM x_books WHERE user_id = ? AND chain_id = ? ORDER BY at DESC, rowid DESC LIMIT 4)'
    ), // the last ones: a transaction that never arrived leaves the rule before it in force
  };
  const lim = limiter(12, 60_000);
  const sends = limiter(60, 60_000);
  const told = new Map();
  const DAY = 86_400_000;
  const spent = (user) => mine.spent.get(user, now() - DAY).s;
  const later = (ms) =>
    new Promise((y) => {
      setTimeout(y, ms);
    });
  const view = (user) => {
    const p = mine.get.get(user);
    return p ? { each: p.each_usd, day: p.day_usd, until: p.until, way: p.way, at: p.at, used: Math.round(spent(user) * 100) / 100 } : null;
  };
  /** May a post of this person pay this now? null: yes. Else one word. Only for people who chose everything at once. */
  async function check(user, p, id) {
    const plan = mine.get.get(user);
    if (!plan) return null;
    if (plan.until < now()) return 'place';
    const v = await dollars(p).catch(() => null);
    if (!(v > 0)) return 'silent';
    if (v > plan.each_usd * 1.01 || spent(user) + v > plan.day_usd * 1.01) return 'limit';
    mine.usd.run(v, id);
    return null;
  }

  // ---- the rules inside a person's own address ----
  const listOf = (user, id, root) => {
    const r = mine.book.get(user, id, String(root).toLowerCase());
    try {
      return r ? SC.unpack(r.book) : null;
    } catch {
      return null;
    }
  };
  const has = (user, id) => id !== SOL && !!chain.hub.at(id) && mine.books.all(user).some((r) => r.chain_id === id);
  /** Is this payment allowed by the rule inside its author's address? { line, proof } to pay with it, or { why } in one word */
  async function straight(p, from) {
    const who = from.user.address;
    const s = await chain.hub.state(p.id, who).catch(() => null);
    if (!s) return { why: 'silent' };
    const list = s.on && s.xId === from.x_id ? listOf(from.user_id, p.id, s.root) : null;
    const i = list ? list.findIndex((l) => same(l.token, p.token)) : -1;
    if (i < 0) return { why: 'place' };
    const line = list[i];
    if (p.raw > line.each) return { why: 'limit' };
    const [[left], have, budget] = await Promise.all([
      chain.hub.left(p.id, who, [line]),
      chain.balance(p.id, p.token, who),
      chain.hub.budgetLeft(p.id, p.token),
    ]);
    if (p.raw > left) return { why: 'limit' };
    if (p.raw > have) return { why: 'balance' };
    if (p.raw > budget) return { why: 'busy' };
    return { line, proof: SC.proof(list, i) };
  }
  const isStock = (id, token) => stocks.on && id === stocks.chainId && !chain.tokens(id).some((t) => same(t.address, token));
  /** what the page shows of them, network by network */
  const ours = (user, xId) =>
    Promise.all(
      mine.books
        .all(user.id)
        .filter((r) => chain.hub.at(r.chain_id))
        .map(async ({ chain_id: id }) => {
          const s = await chain.hub.state(id, user.address).catch(() => null);
          const list = s && listOf(user.id, id, s.root);
          return {
            chainId: id,
            known: !!s,
            on: !!(s && s.on && list && s.xId === xId),
            until: s ? s.until : null,
            borrows: !!(s && s.obeys),
            stocks: list ? list.filter((l) => isStock(id, l.token)).length : 0,
            coins: list
              ? list
                  .map((l) => chain.tokens(id).find((t) => same(t.address, l.token)))
                  .filter(Boolean)
                  .map((t) => t.symbol)
              : [],
          };
        })
    );
  const any = (user) => q.autoAll.all(user).length + mine.books.all(user).length > 0; // rules somewhere, of one kind or the other
  /** the same without asking the blockchains: the networks where posts of this person can pay by themselves, for the page of the permissions */
  const where = (user) => {
    const list = [...q.autoAll.all(user.id), ...mine.books.all(user.id)].map((r) => r.chain_id);
    return [...new Set(list)]
      .sort((a, b) => a - b)
      .map((id) => ({
        chainId: id,
        coins: q.autoAll.all(user.id).filter((r) => r.chain_id === id).length,
        own: mine.books.all(user.id).some((r) => r.chain_id === id),
      }));
  };

  // ---- what there is to sign ----
  const coinsOf = (id) => {
    const C = on(id);
    return [
      ...C.tokens(id).map((t) => ({ symbol: t.symbol, address: t.address, decimals: t.decimals, stock: false })),
      ...(stocks.on && id === stocks.chainId
        ? stocks.list().map((t) => ({ symbol: t.symbol, address: t.address, decimals: t.decimals, stock: true }))
        : []),
    ].filter((t) => (C.cap(id, t.address) || {}).on);
  };
  async function look(id, user, l) {
    const C = on(id);
    const who = walletOf(id, user);
    if (!who) return { chainId: id, why: 'wallet' };
    const st = await C.status(id);
    if (!st) return { chainId: id, why: 'silent' };
    if (!st.open) return { chainId: id, contract: C.at(id), why: 'paused' };
    const at = id === SOL ? null : chain.hub.at(id);
    const list = coinsOf(id);
    const [rules, have, gas, s] = await Promise.all([
      C.autosOf(
        id,
        who,
        list.map((t) => t.address)
      ),
      C.balance(id, id === SOL ? 'native' : ZeroAddress, who),
      id === SOL ? null : C.gasPrice(id),
      at ? chain.hub.state(id, who).catch(() => null) : null,
    ]);
    const book = s && s.on && s.xId === l.x_id ? listOf(user.id, id, s.root) : null;
    const coins = await Promise.all(
      list.map(async (t, i) => {
        const a = rules[i];
        const c = C.cap(id, t.address);
        const own = book && book.find((x) => same(x.token, t.address));
        return {
          token: t.address,
          symbol: t.symbol,
          decimals: t.decimals,
          stock: t.stock,
          usd: stable(t.symbol) ? 1 : await priceOf(t.symbol).catch(() => null),
          least: String(c.least),
          most: String(c.each),
          known: !!a,
          ...(own ? { own: { each: String(own.each), daily: String(own.daily) } } : {}),
          ...(a
            ? {
                on: a.on && a.xId === l.x_id,
                each: String(a.each),
                daily: String(a.daily),
                until: a.until,
                left: String(a.total),
                have: String(a.have),
                ...(a.pocket === undefined ? {} : { pocket: String(a.pocket) }),
              }
            : {}),
        };
      })
    );
    return {
      chainId: id,
      contract: C.at(id),
      have: String(have),
      gas: gas === null ? null : String(gas),
      coins,
      own: at ? { at, known: !!s, on: !!book, until: s ? s.until : null, place: s ? s.place : null, lines: book ? book.length : 0 } : null,
    };
  }
  app.get(
    '/api/x/all',
    needUser,
    gate,
    safe(async (req, res) => {
      const l = q.link.get(req.user.id);
      if (!l) return fail(res, 400, 'Link your X account first.');
      if (!lim.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
      lim.hit(req.user.id);
      await loadStocks().catch(() => {});
      return res.json({
        risk: RISK_ALL,
        most: MOST,
        plan: view(req.user.id),
        nets: await Promise.all(everywhere().map((id) => look(id, req.user, l).catch(() => ({ chainId: id, why: 'silent' })))),
      });
    })
  );

  // ---- sending what was signed ----
  /** the list that a person signed for their own address, or null: only tokens we know, once each, with limits that mean something */
  function bookOf(hex, id) {
    let list;
    try {
      list = SC.unpack(hex);
    } catch {
      return null;
    }
    const seen = new Set();
    for (const l of list) {
      const k = l.token.toLowerCase();
      if (seen.has(k) || !tokenOf(id, l.token) || l.each <= 0n || l.daily < l.each) return null;
      seen.add(k);
    }
    return list.length <= LINES ? { root: SC.root(list), hex: SC.pack(list) } : null;
  }
  /** one signed rule of this person for this network, or null. Nothing else goes through this door */
  function rule(raw, id, user, xId, book) {
    if (typeof raw !== 'string' || raw.length > 16_000) return null;
    let t;
    const four = /^0x04/i.test(raw);
    try {
      t = four ? SC.parse(raw) : Transaction.from(raw);
    } catch {
      return null;
    }
    if (!t.from || !same(t.from, user.address) || Number(t.chainId) !== id || !t.to) return null;
    const hub = chain.hub.at(id);
    const fee = BigInt(t.gasLimit) * BigInt(t.maxFeePerGas ?? t.gasPrice ?? 0);
    if (four && (!SC.own(t) || !hub || !same(t.to, hub))) return null; // someone's address borrows this one code or none, together with its rule, and never anything else
    if (hub && same(t.to, hub)) {
      const d = known(HUB, t);
      if (!d || t.value !== 0n) return null;
      const place = four ? t.auths[0].address : null;
      if (d.name === 'stop') return !four || place === ZeroAddress ? { raw, hash: t.hash, value: 0n, fee } : null;
      return d.name === 'set' && (!four || same(place, hub)) && String(d.args.xId) === xId && book && same(book.root, d.args.root)
        ? { raw, hash: t.hash, value: 0n, fee, book }
        : null;
    }
    if (same(t.to, chain.at(id))) {
      const d = known(RULES, t);
      if (
        !d ||
        (d.name === 'setAuto' && String(d.args.xId) !== xId) ||
        (t.value > 0n && !(d.name === 'setAuto' && d.args.token === ZeroAddress))
      )
        return null;
      return { raw, hash: t.hash, value: t.value, fee, ...(d.name === 'setAuto' ? { token: d.args.token } : {}) };
    }
    if (t.value !== 0n || !tokenOf(id, t.to)) return null;
    const d = known(ALLOW, t);
    return d && same(d.args.spender, chain.at(id)) ? { raw, hash: t.hash, value: 0n, fee } : null;
  }
  app.post(
    '/api/x/all/send',
    needUser,
    gate,
    safe(async (req, res) => {
      const b = req.body || {};
      const id = Number(b.chainId);
      const l = q.link.get(req.user.id);
      const c = id === SOL ? null : netOf(id);
      if (!c || !chain.at(id)) return fail(res, 400, 'Unknown network.'); // without a link too: people can always remove their rules
      if (!sends.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
      sends.hit(req.user.id);
      if (!Array.isArray(b.raws) || !b.raws.length || b.raws.length > AT_ONCE) return fail(res, 400, 'Nothing to send.');
      if (b.book) await loadStocks().catch(() => {});
      const book = b.book ? bookOf(b.book, id) : null;
      const list = b.raws.map((r) => rule(r, id, req.user, l ? l.x_id : '', book));
      if (!list.every(Boolean)) return fail(res, 400, 'One of these transactions is not a rule of your tweets. Nothing was sent.');
      const px = await priceOf(c.symbol).catch(() => null);
      if (px && (Number(list.reduce((a, t) => a + t.fee, 0n)) / 1e18) * px > 200)
        return fail(res, 400, 'The network fee of this transaction is far too high. It was not sent, to protect you. Try again later.'); // as in the relay of server.js: a node that lies about fees
      const at = now();
      const fresh = list.some((t) => t.book) && !mine.book.get(req.user.id, id, book.root.toLowerCase());
      if (fresh) {
        mine.keep.run(req.user.id, id, book.root.toLowerCase(), book.hex, at);
        mine.trim.run(req.user.id, id, req.user.id, id);
      } // before it leaves: a rule without its list would be worth nothing
      const r = await RPC.sendMany(c, list);
      if (fresh && !r.sent && !/did not confirm/.test(r.error || '')) mine.drop.run(req.user.id, id, book.root.toLowerCase(), at);
      /* refused: it is on no blockchain */ for (const t of list.slice(0, r.sent)) {
        moved(req.user, id, t);
        if (t.token) q.autoAdd.run(req.user.id, id, tokenOf(id, t.token) ? tokenOf(id, t.token).address : t.token, now());
      } // written down at once: whoever stops half way can still see it and remove it
      if (r.sent && !(told.get(req.user.id) > now() - 10 * 60_000)) {
        if (told.size > 5000) told.clear();
        told.set(req.user.id, now());
        log(req.user.id, 'x_rules_sent', req);
      }
      return res.json({ sent: r.sent, error: r.error ? String(r.error).slice(0, 200) : null });
    })
  );
  /** The relay of server.js asks this for every other transaction that a person signed, on this site, in the extension or for a site they
   *  connected: nobody can make them sign rules for someone else's posts. null: nothing against it */
  function guard(user, id, t) {
    if (!t.to) return null;
    if (chain.hub.at(id) && same(t.to, chain.hub.at(id))) {
      const d = known(HUB, t);
      return d && d.name === 'set' ? 'The limits of your tweets can only be changed on the page "Send by tweet". Nothing was sent.' : null;
    }
    if (!chain.at(id) || !same(t.to, chain.at(id))) return null;
    const d = known(RULES, t);
    if (!d || d.name !== 'setAuto') return null;
    const l = q.link.get(user.id);
    return l && l.x_id === String(d.args.xId) ? null : 'This would let the tweets of another X account spend your money. Nothing was sent.';
  }

  // the person read this warning too, ticked every box and takes the whole risk: kept with its date and the version of the text, before anything is signed
  app.post('/api/x/all/accept', needUser, gate, (req, res) => {
    const b = req.body || {};
    if (!q.link.get(req.user.id)) return fail(res, 400, 'Link your X account first.');
    if (
      Number(b.version) !== RISK_ALL ||
      Number(b.common) !== q.RISK_VERSION ||
      !Array.isArray(b.ticked) ||
      b.ticked.length !== 4 ||
      !b.ticked.every((t) => t === true)
    )
      return fail(res, 400, 'The warning changed. Reload the page and read it again.');
    q.accept.run(req.user.id, 'x-auto-all', RISK_ALL, now());
    q.accept.run(req.user.id, 'x-auto', q.RISK_VERSION, now());
    log(req.user.id, 'risk_accepted_x_auto_all', req);
    return res.json({ ok: true });
  });
  const accepted = (user) => !!q.accepted.get(user, 'x-auto-all', RISK_ALL);
  app.post(
    '/api/x/all/on',
    needUser,
    gate,
    safe(async (req, res) => {
      const b = req.body || {};
      const l = q.link.get(req.user.id);
      if (!l) return fail(res, 400, 'Link your X account first.');
      if (!accepted(req.user.id)) return fail(res, 400, 'Read the warning and tick the boxes first.');
      const each = number(b.each, 1, MOST.each);
      const day = number(b.day, 1, MOST.day);
      const until = number(b.until, now(), now() + (MOST.days + 1) * DAY);
      if (!each || !day || day < each || !until || !WAYS.includes(b.way)) return fail(res, 400, 'Check your limits.');
      await loadStocks().catch(() => {});
      const want = b.expect && typeof b.expect === 'object' ? b.expect : {};
      const straightOn = async (id) => {
        const s = id !== SOL && chain.hub.at(id) ? await chain.hub.state(id, req.user.address).catch(() => null) : null;
        const list = s && s.on && s.xId === l.x_id ? listOf(req.user.id, id, s.root) : null;
        return list ? list.length : 0;
      };
      const nets = await Promise.all(
        everywhere().map(async (id) => {
          // a public server can be a second late: read again until the rules just sent are there
          const who = walletOf(id, req.user);
          if (!who) return { chainId: id, on: 0, own: 0 };
          const list = coinsOf(id);
          let got = [];
          let own = 0;
          const need = Number(want[id]) || 0;
          for (let i = 0; i < 5; i += 1) {
            const [a, o] = await Promise.all([
              on(id)
                .autosOf(
                  id,
                  who,
                  list.map((t) => t.address)
                )
                .catch(() => []),
              straightOn(id),
            ]);
            got = list.filter((t, k) => a[k] && a[k].on && a[k].xId === l.x_id);
            own = o;
            if ((b.way === 'own' && id !== SOL ? own : got.length) >= need) break;
            await later(tick || 1500);
          }
          for (const t of got) q.autoAdd.run(req.user.id, id, t.address, now());
          return { chainId: id, on: got.length, own, of: list.length };
        })
      );
      if (!nets.some((n) => n.on || n.own))
        return fail(res, 400, 'The contract does not have your limits yet. Wait a moment, then try again.');
      mine.set.run(req.user.id, each, day, Math.round(until), b.way, now());
      q.mode.run('auto', req.user.id);
      log(req.user.id, 'x_auto_all_on', req);
      return res.json({ ok: true, nets });
    })
  );
  /** the rules of a network were removed from the blockchain. After the last one, nothing pays by itself any more */
  app.post('/api/x/all/off', needUser, gate, (req, res) => {
    const id = Number((req.body || {}).chainId) || 0;
    mine.forget.run(req.user.id, id);
    mine.burn.run(req.user.id, id);
    rest(req.user.id);
    log(req.user.id, 'x_auto_off', req);
    res.json({ ok: true });
  });
  /** nothing is left anywhere: back to "ask me every time" */
  function rest(user) {
    if (any(user)) return;
    mine.del.run(user);
    q.mode.run('confirm', user);
  }
  return { check, view, accepted, has, straight, ours, any, rest, where, guard, RISK_ALL };
}
module.exports = { mountAll, RISK_ALL, MOST };
