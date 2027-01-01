'use strict';
// Shared pockets: someone puts coins or dollars in a contract of its own (evm/src/FortPocket.sol) and names the wallets that may come and take some, each up
// to a maximum fixed for good. This is the server's side. The rules and the money are on the network, out of our reach: nothing here can move a coin.
//   - It remembers who opened which pocket, with the words they typed, and tells the people whose wallets are on the list.
//   - A wallet that takes money signs a request; this carries it to the network and pays the fee, which the pocket pays back in the same transaction.
//     Only for the wallets of a Fort Wallet account, the main one or the imported ones. The contract itself also answers its wallets directly.
//   - Solana works differently, with a program of its own (solana/pocket/src/lib.rs): lib/pocketsol.js answers there.
//   - What this could lose is bounded, as in lib/gasless.js: each sending is tried first, one at a time per wallet, with a budget for the day.
// Opening one has a price ($4 in dollars, or $2 in the platform's own token once it exists), paid to Fort Wallet by the very transaction that opens it:
// the factory pays and opens, or does nothing. A pocket opened without that price works as any other, but this site does not show it to the people on its
// list and carries no request for it: its owner can take the money back.
// This is a test version, for everyone: the page says so, refuses large sums, and nobody uses it before they have read the risk, ticked it and signed it with
// their main wallet (pocket_terms). POCKETS_OPEN=0 stops new pockets; the wallets of the existing ones can always take their money.
const crypto = require('node:crypto');
const { Interface, verifyTypedData, verifyMessage, getAddress } = require('ethers');
const P = require('../public/js/pocketlib');
const { tidy, poses, LINK } = require('./asks');
const { makeNames, rootOf, REF } = require('./wallets');
const { nice } = require('./history');
const { WHY: WHYNOT } = require('./anycoin');
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
]);
const ABI = new Interface(P.ABI);
const DAY = 86_400_000;
const HOUR = 3600_000;
const low = (a) => {
  const s = String(a || '');
  return /^0x/i.test(s) ? s.toLowerCase() : s;
};
/* capitals count on Solana */ const same = (a, b) => low(a) === low(b);
const SOON = ['Solana']; // named on the page as coming, until they are there
const SOL = 501;
const show = (a) => (/^0x/i.test(a) ? getAddress(low(a)) : a);
const HOME = [4663, 46630, 31337]; // where our own token lives: a pocket is paid with it there only, as the price and the pocket are one transaction
const MONEY = {
  4663: ['USDG'],
  56: ['USDT', 'USDC'],
  8453: ['USDC'],
  42161: ['USDC'],
  10: ['USDC'],
  137: ['USDC'],
  1: ['USDC'],
  46630: ['USDG', 'USDC'],
  31337: ['USDC'],
}; // the dollars, besides the coin of the network: what pays an opening. Any other token that somebody holds can go in a pocket too (lib/anycoin.js)
const GAS = 130_000n;
const MARGIN = 1.3;
const LEAST = 0.01;
const MOST_USD = 0.12;
const KEEP_USD = 0.25;
const AT_ONCE = 21; // gas of one request; what is asked above the cost, which moves while one reads; the smallest fee in dollars; the dearest request; coin kept for the payments by tweet
const TO = '0x92541DF9185684221f635C64C17EAACBD515Ac53';
const OFF = 0.9; // where the price of a pocket goes; a price in our token is accepted while it is still worth 90 % of what was asked
const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const newId = () => {
  let s = '';
  while (s.length < 16) {
    const b = crypto.randomBytes(1)[0];
    if (b < 224) s += ABC[b % 56];
  }
  return s;
};
const okId = (id) => /^[2-9A-HJ-NP-Za-km-z]{16}$/.test(String(id || ''));

/** the addresses of the factories, from .env: POCKETS={"4663":"0x..."} */
function factories(text) {
  let j = {};
  try {
    j = JSON.parse(text || '{}');
  } catch {
    console.error('POCKETS in web/.env cannot be read: the shared pockets stay off.');
  }
  const out = {};
  for (const [k, a] of Object.entries(j || {}))
    if (/^\d+$/.test(k) && /^0x[0-9a-fA-F]{40}$/.test(a)) out[Number(k)] = getAddress(a.toLowerCase());
  return out;
}

function mountPockets(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chain,
    chainById,
    coinUsd,
    core = {},
    tell = async () => {},
    log = () => {},
    isAdmin = () => false,
    payee = null,
    fort = async () => null,
    ours = () => null,
    admins = () => [],
    solana = null /* the pockets of lib/pocketsol.js, or null */,
    anycoin = null /* lib/anycoin.js: what any token is */,
    counter = () => null /* lib/counter.js */,
    used = () => {} /* lib/doors.js: one free try of this section is used */,
    ip,
    env = process.env,
    now = () => Date.now(),
    multi = MULTI,
    noTimers,
  }
) {
  const shops = factories(env.POCKETS);
  const netOf = (id) => (Number(id) === SOL ? solana && solana.net : chainById(id));
  const isSol = (id) => Number(id) === SOL;
  const openToAll = env.POCKETS_OPEN !== '0';
  const dayUsd = Number(env.POCKETS_FEES_PER_DAY) > 0 ? Number(env.POCKETS_FEES_PER_DAY) : 3;
  const amountOf = (v, d) => (v !== undefined && v !== '' && Number(v) >= 0 && Number.isFinite(Number(v)) ? Number(v) : d);
  const COST = {
    usd: amountOf(env.POCKETS_PRICE_USD, 4),
    token: amountOf(env.POCKETS_PRICE_TOKEN_USD, 2),
    to: /^0x[0-9a-fA-F]{40}$/.test(env.POCKETS_PAY_TO || '') ? getAddress(env.POCKETS_PAY_TO.toLowerCase()) : getAddress(TO.toLowerCase()),
  };
  const testUsd = env.POCKETS_TEST_USD === '0' ? null : Number(env.POCKETS_TEST_USD) > 0 ? Number(env.POCKETS_TEST_USD) : 400; // the largest pocket of the test version. 0: it is not a test any more
  const q = {
    add: db.prepare(
      "INSERT INTO pockets (id, user_id, chain_id, hash, owner, name, note, labels, state, at, pay_token, pay_raw, pay_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)"
    ),
    get: db.prepare('SELECT * FROM pockets WHERE id = ?'),
    byHash: db.prepare('SELECT * FROM pockets WHERE chain_id = ? AND hash = ?'),
    opened: db.prepare(
      "UPDATE pockets SET address = ?, token = ?, back_from = ?, fee_most = ?, paid = ?, symbol = ?, decimals = ?, tp = ?, state = 'open' WHERE id = ?"
    ),
    wallet: db.prepare('INSERT OR IGNORE INTO pocket_wallets (pocket_id, wallet, most) VALUES (?, ?, ?)'),
    wallets: db.prepare('SELECT wallet, most FROM pocket_wallets WHERE pocket_id = ? ORDER BY rowid'),
    del: db.prepare('DELETE FROM pockets WHERE id = ?'),
    waiting: db.prepare("SELECT * FROM pockets WHERE state = 'sent' ORDER BY RANDOM() LIMIT 200"),
    newest: db.prepare("SELECT * FROM pockets WHERE state = 'sent' ORDER BY at DESC LIMIT 15"),
    untold: db.prepare("SELECT * FROM pockets WHERE state = 'open' AND paid = 1 AND told = 0 AND at > ? ORDER BY at LIMIT 30"),
    told: db.prepare('UPDATE pockets SET told = 1 WHERE id = ?'),
    today: db.prepare('SELECT COUNT(*) n FROM pockets WHERE user_id IN (SELECT id FROM users WHERE id = ?1 OR parent_id = ?1) AND at > ?2'),
    mine: db.prepare(
      'SELECT * FROM pockets WHERE user_id IN (SELECT id FROM users WHERE id = ?1 OR parent_id = ?1) AND id NOT IN (SELECT pocket_id FROM pocket_hides WHERE user_id = ?1) ORDER BY at DESC LIMIT 40'
    ),
    family: db.prepare(
      "SELECT * FROM users WHERE (id = ?1 OR parent_id = ?1) AND (address != '' OR sol_address IS NOT NULL) ORDER BY parent_id IS NOT NULL, id"
    ),
    forMe: db.prepare(
      "SELECT DISTINCT p.* FROM pockets p JOIN pocket_wallets w ON w.pocket_id = p.id WHERE p.state = 'open' AND p.paid = 1 AND w.wallet IN (SELECT LOWER(address) FROM users WHERE (id = ?1 OR parent_id = ?1) AND address != '' UNION SELECT sol_address FROM users WHERE (id = ?1 OR parent_id = ?1) AND sol_address IS NOT NULL) AND p.id NOT IN (SELECT pocket_id FROM pocket_hides WHERE user_id = ?1) ORDER BY p.at DESC LIMIT 40"
    ),
    hide: db.prepare('INSERT OR IGNORE INTO pocket_hides (pocket_id, user_id) VALUES (?, ?)'),
    who: db.prepare("SELECT id, parent_id FROM users WHERE address = ? COLLATE NOCASE AND address != ''"),
    whoSol: db.prepare('SELECT id, parent_id FROM users WHERE sol_address = ?'),
    born: db.prepare('UPDATE pockets SET born = ? WHERE id = ?'),
    taking: db.prepare(
      "INSERT INTO pocket_takes (pocket_id, user_id, wallet, hash, raw, fee_usd, cost, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?)"
    ),
    takes: db.prepare("SELECT * FROM pocket_takes WHERE state = 'sent' ORDER BY id LIMIT 60"),
    take: db.prepare("UPDATE pocket_takes SET state = ? WHERE hash = ? AND state = 'sent'"),
    cost: db.prepare('UPDATE pocket_takes SET cost = ? WHERE hash = ?'),
    ofHash: db.prepare('SELECT * FROM pocket_takes WHERE hash = ?'),
    flying: db.prepare("SELECT * FROM pocket_takes WHERE pocket_id = ? AND state = 'sent' ORDER BY id"),
    known: db.prepare('SELECT 1 FROM pocket_takes WHERE user_id = ? AND hash = ? COLLATE NOCASE'),
    bad: db.prepare("SELECT COUNT(DISTINCT hash) n FROM pocket_takes WHERE user_id = ? AND state = 'failed' AND at > ?"),
    spent: db.prepare(
      "SELECT COALESCE(SUM(CASE state WHEN 'done' THEN MAX(cost - fee_usd, 0) WHEN 'gone' THEN 0 ELSE cost END), 0) usd FROM pocket_takes WHERE at > ?"
    ),
    places: db.prepare(
      "SELECT address FROM pockets WHERE address IS NOT NULL AND (user_id IN (SELECT id FROM users WHERE id = ?1 OR parent_id = ?1) OR id IN (SELECT pocket_id FROM pocket_wallets WHERE wallet IN (SELECT LOWER(address) FROM users WHERE (id = ?1 OR parent_id = ?1) AND address != '' UNION SELECT sol_address FROM users WHERE (id = ?1 OR parent_id = ?1) AND sol_address IS NOT NULL)))"
    ),
    signed: db.prepare('SELECT * FROM pocket_terms WHERE user_id = ?'),
    sign: db.prepare(
      'INSERT INTO pocket_terms (user_id, version, lang, wallet, text, signature, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET version = excluded.version, lang = excluded.lang, wallet = excluded.wallet, text = excluded.text, signature = excluded.signature, at = excluded.at'
    ),
    report: db.prepare('INSERT OR IGNORE INTO pocket_reports (pocket_id, user_id, at) VALUES (?, ?, ?)'),
    reports: db.prepare('SELECT COUNT(*) n FROM pocket_reports WHERE pocket_id = ?'),
    known3: db.prepare(
      'SELECT 1 FROM pocket_reports r JOIN pockets p ON p.id = r.pocket_id WHERE p.user_id IN (SELECT id FROM users WHERE id = ?1 OR parent_id = ?1) GROUP BY p.id HAVING COUNT(*) >= 3 LIMIT 1'
    ),
    words: db.prepare("UPDATE pockets SET name = 'Someone', note = NULL WHERE id = ?"),
    tags: db.prepare(
      'SELECT DISTINCT t.hash, p.address FROM pocket_takes t JOIN pockets p ON p.id = t.pocket_id WHERE t.user_id = ? ORDER BY t.id DESC LIMIT 500'
    ),
    reported: db.prepare(
      'SELECT p.id, p.name, p.note, p.address, p.at, u.id user_id, u.email, COUNT(r.user_id) n FROM pocket_reports r JOIN pockets p ON p.id = r.pocket_id LEFT JOIN users w ON w.id = p.user_id LEFT JOIN users u ON u.id = COALESCE(w.parent_id, w.id) GROUP BY p.id ORDER BY n DESC, p.at DESC LIMIT 50'
    ),
    agreed: db.prepare('SELECT COUNT(*) n FROM pocket_terms'),
    sums: db.prepare(
      'SELECT state, COUNT(DISTINCT hash) n, COALESCE(SUM(fee_usd), 0) fee, COALESCE(SUM(cost), 0) cost FROM pocket_takes GROUP BY state'
    ),
    counts: db.prepare('SELECT state, COUNT(*) n FROM pockets GROUP BY state'),
    earned: db.prepare("SELECT chain_id, pay_token, pay_raw FROM pockets WHERE state = 'open' AND paid = 1 AND pay_raw IS NOT NULL"),
    unpaid: db.prepare("SELECT COUNT(*) n FROM pockets WHERE state = 'open' AND paid = 0"),
  };
  const names = makeNames(db);
  const at = (id) => (isSol(id) ? (solana ? solana.program : null) : Object.hasOwn(shops, id) && chainById(id) ? shops[id] : null);
  const addressOf = (u, id) => (isSol(id) ? u.sol_address : u.address) || null;
  const on = () =>
    [
      ...Object.keys(shops)
        .map(Number)
        .filter((id) => !isSol(id)),
      SOL,
    ]
      .filter(at)
      .sort((a, b) => HOME.includes(b) - HOME.includes(a) || a - b);
  const purse = { today: () => q.spent.get(now() - DAY).usd, add: () => {}, dayUsd };
  const may = (account) => !!on().length && (openToAll || isAdmin(account));
  const rpc = (id, method, params, ms = 9000) => RPC.call(chainById(id), method, params, ms);
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  /** the money a pocket can hold on this network */
  /** our own token, on its network: always offered, also to a wallet that has none of it yet */ const oursAt = (id) => {
    const o = ours();
    return o && Number(o.chainId) === Number(id) && /^0x[0-9a-fA-F]{40}$/.test(o.address)
      ? { ours: { token: getAddress(o.address.toLowerCase()), symbol: o.symbol, decimals: o.decimals } }
      : {};
  };
  function moneyOn(id) {
    if (isSol(id)) return solana ? solana.money : [];
    const c = chainById(id);
    const want = MONEY[id] || [];
    const seen = new Set();
    return [
      { token: 'native', symbol: c.symbol, decimals: 18 },
      ...[...(core[id] || []), ...(c.tokens || [])]
        .filter((t) => want.includes(t.symbol) && !seen.has(low(t.address)) && seen.add(low(t.address)))
        .map((t) => ({ token: getAddress(t.address.toLowerCase()), symbol: t.symbol, decimals: t.decimals })),
    ];
  }
  const moneyOf = (p) =>
    moneyOn(p.chain_id).find((m) => (m.token === 'native' ? p.token === 'native' : same(m.token, p.token))) ||
    (p.symbol ? { token: p.token, symbol: p.symbol, decimals: p.decimals, tp: p.tp || 0, any: true } : null);
  const usdPrice = async (id, m) =>
    m.token === 'native'
      ? coinUsd(netOf(id)).catch(() => null)
      : !m.any
        ? 1
        : anycoin
          ? anycoin
              .of(id, m.token)
              .then((t) => (t && !t.fake && !t.ad ? t.usd : null))
              .catch(() => null)
          : null;
  /** any money, the usual one or a token that somebody holds. null: it cannot go in a pocket ({ why } when we know). Throws when the network does not answer */
  async function moneyAt(id, token) {
    const m = moneyOn(id).find((x) => (x.token === 'native' ? token === 'native' : same(x.token, token)));
    if (m || !anycoin) return m || null;
    if (!(isSol(id) ? solana && solana.isAddress(token) : /^0x[0-9a-fA-F]{40}$/.test(String(token)))) return null;
    const t = await anycoin.of(id, token);
    return t
      ? {
          token: t.token,
          symbol: t.symbol,
          name: t.name,
          decimals: t.decimals,
          tp: t.tp || 0,
          usd: t.fake || t.ad ? null : t.usd,
          any: true,
          ...(t.why ? { why: t.why } : {}),
          ...(t.fake ? { fake: true } : {}),
          ...(t.ad ? { ad: true } : {}),
        }
      : null;
  }

  // ---- what opening one costs ----
  /** the ways to pay on this network: { usd, to, ways: [{ token, symbol, decimals, raw, usd, off }], soon, why }. off: how much less than in dollars, in %.
   *  soon: our token is announced and not there yet. elsewhere: the network where it pays, when this is another one. why: it exists, and has no sure price at this moment. free: { usd: 0, ways: [] } */
  async function ways(id, dollarsOnly = false) {
    const d = moneyOn(id).filter((m) => m.token !== 'native');
    if (!COST.usd || !d.length) return { usd: 0, to: isSol(id) ? solana.payTo : COST.to, ways: [], soon: false };
    const out = {
      usd: COST.usd,
      to: isSol(id) ? solana.payTo : COST.to,
      ways: d.map((m) => ({
        ...m,
        raw: String(BigInt(Math.round(COST.usd * 100)) * 10n ** BigInt(m.decimals - 2)),
        usd: COST.usd,
        off: 0,
      })),
      soon: false,
    };
    if (dollarsOnly || !(COST.token > 0 && COST.token < COST.usd)) return out;
    const off = Math.round((1 - COST.token / COST.usd) * 100);
    if (!HOME.includes(Number(id))) {
      const o = ours();
      const c = o && chainById(o.chainId);
      return c ? { ...out, elsewhere: c.name, symbol: o.symbol, half: COST.token, off } : out;
    }
    let clock;
    const t = await Promise.race([
      fort(id).catch(() => null),
      new Promise((r) => {
        clock = setTimeout(() => r({ symbol: (ours() || {}).symbol || 'FORT', why: 'unknown' }), 6000);
      }),
    ]);
    clearTimeout(clock);
    if (!t) return { ...out, soon: true, half: COST.token, off };
    const raw = t.usd ? P.worth(COST.token, t.usd, t.decimals) : null;
    if (raw)
      out.ways.push({
        token: getAddress(t.token.toLowerCase()),
        symbol: t.symbol,
        decimals: t.decimals,
        raw: String(raw),
        usd: COST.token,
        off,
        ours: true,
      });
    else Object.assign(out, { why: t.why || 'unknown', half: COST.token, off, symbol: t.symbol });
    return out;
  }
  /** the same, for somebody: ticket: it was paid beforehand, at the counter */
  const fare = async (req, id, what = 'pocket') => {
    const p = await ways(id);
    const till = p.usd && req.account && counter();
    return till
      ? { ...p, counter: what, ...(till.has(req.account.id, what) ? { ticket: till.gift(req.account.id, what) ? 'free' : true } : {}) }
      : p;
  };
  const drop = (p) => {
    q.del.run(p.id);
    if (counter() && p.user_id) counter().back(names.root(p.user_id), 'pocket', `${p.chain_id}:${p.hash}`);
  }; // it never was: what was paid beforehand is good again
  const NOPAY = {
    moving: 'The price of our token is moving too fast to be fair. Pay in dollars, or try again in a minute.',
    unknown: 'The price of our token cannot be read right now. Pay in dollars, or try again in a minute.',
  };

  // ---- what the network says ----
  const kept = new Map(); // a few seconds: the same pocket is looked at by several people
  const asked = new Map(); // network -> the pockets to read now: one question to the network for a whole page, answered in the same block
  async function flush(id) {
    const all = asked.get(id);
    asked.delete(id);
    for (let i = 0; i < all.length; i += 20) {
      const l = all.slice(i, i + 20);
      try {
        const r = MC.decodeFunctionResult(
          'aggregate3',
          await rpc(id, 'eth_call', [
            {
              to: multi,
              data: MC.encodeFunctionData('aggregate3', [
                l.flatMap((x) =>
                  [
                    ['held', []],
                    ['walletsOf', [x.list]],
                  ].map(([fn, args]) => ({ target: x.p.address, allowFailure: true, callData: ABI.encodeFunctionData(fn, args) }))
                ),
              ]),
            },
            'latest',
          ])
        )[0];
        l.forEach((x, k) => {
          const [h, w] = [r[k * 2], r[k * 2 + 1]];
          try {
            if (!h.success || !w.success) throw new Error('This pocket does not answer.');
            x.ok([ABI.decodeFunctionResult('held', h.returnData)[0], ABI.decodeFunctionResult('walletsOf', w.returnData)[0]]);
          } catch (e) {
            x.no(e);
          }
        });
      } catch (e) {
        for (const x of l) x.no(e);
      }
    }
  }
  const read = (p, list) =>
    new Promise((ok, no) => {
      if (!asked.has(p.chain_id)) {
        asked.set(p.chain_id, []);
        setImmediate(() => {
          flush(p.chain_id);
        });
      }
      asked.get(p.chain_id).push({ p, list, ok, no });
    });
  /** { held, wallets: Map(address -> { most, taken, fees, count }) } */
  async function look(p, fresh = false) {
    const h = kept.get(p.id);
    if (!fresh && h && now() - h.t < 4000) return h.v;
    const rows = q.wallets.all(p.id);
    const list = rows.map((w) => w.wallet);
    if (isSol(p.chain_id)) {
      if (!solana) throw new Error('Solana is off');
      const v2 = await solana.look(p, rows);
      if (kept.size > 3000) kept.clear();
      kept.set(p.id, { t: now(), v: v2 });
      return v2;
    }
    const [held, l] = await read(p, list);
    const v = {
      held,
      wallets: new Map(list.map((a, i) => [a, { most: l[i].most, taken: l[i].taken, fees: l[i].fees, count: l[i].count }])),
    };
    if (kept.size > 3000) kept.clear();
    kept.set(p.id, { t: now(), v });
    return v;
  }
  /** a pocket that was just sent to the network: is it there? What counts is what the factory wrote, never what the page said */
  async function arrive(p) {
    if (isSol(p.chain_id)) {
      const x = solana ? await solana.arrive(p).catch(() => 'silent') : 'silent';
      if (x === 'silent') return p;
      if (x === 'wait') {
        if (now() - p.at > HOUR) drop(p);
        return p;
      }
      if (!x) {
        drop(p);
        return null;
      }
      db.exec('BEGIN');
      try {
        q.opened.run(
          x.address,
          x.token,
          x.backFrom * 1000,
          String(x.feeMost),
          x.paid ? 1 : 0,
          x.symbol || null,
          x.decimals ?? null,
          x.tp || 0,
          p.id
        );
        q.born.run(x.born, p.id);
        for (const w of x.wallets) q.wallet.run(p.id, w.address, String(w.most));
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      used(p.user_id, 'pocket', `${p.chain_id}:${p.hash}`);
      return q.get.get(p.id);
    }
    const r = await rpc(p.chain_id, 'eth_getTransactionReceipt', [p.hash]).catch(() => undefined);
    if (r === undefined) return p;
    if (!r) {
      if (now() - p.at > HOUR) drop(p);
      return p;
    }
    let e = null;
    const shop = at(p.chain_id);
    if (r.status !== '0x0')
      for (const l of r.logs || [])
        if (shop && same(l.address, shop)) {
          try {
            const x = ABI.parseLog(l);
            if (x && x.name === 'Opened' && same(x.args.owner, p.owner)) e = x.args;
          } catch {
            /* another event */
          }
        }
    const token = e && (same(e.token, P.COIN) ? 'native' : getAddress(e.token));
    let what = null;
    if (e) {
      try {
        what = await moneyAt(p.chain_id, token);
      } catch {
        return p;
      }
    }
    if (!e || !what || e.wallets.length > P.LIST) {
      drop(p);
      return null;
    } // it failed, or it is not a pocket that this page makes
    let paid = p.pay_raw === null;
    for (const l of r.logs || [])
      if (!paid && same(l.address, shop)) {
        try {
          const x = ABI.parseLog(l);
          paid =
            !!x &&
            x.name === 'Paid' &&
            same(x.args.pocket, e.pocket) &&
            same(x.args.token, p.pay_token) &&
            same(x.args.to, p.pay_to) &&
            x.args.amount >= BigInt(p.pay_raw);
        } catch {
          /* another event */
        }
      }
    db.exec('BEGIN');
    try {
      q.opened.run(
        getAddress(e.pocket),
        token,
        Number(e.backFrom) * 1000,
        String(e.feeMost),
        paid ? 1 : 0,
        what.symbol,
        what.decimals,
        0,
        p.id
      );
      e.wallets.forEach((w, i) => q.wallet.run(p.id, low(w), String(e.most[i])));
      db.exec('COMMIT');
    } catch (x) {
      db.exec('ROLLBACK');
      throw x;
    }
    used(p.user_id, 'pocket', `${p.chain_id}:${p.hash}`);
    return q.get.get(p.id);
  }
  const said = (raw, m) => `${nice(raw, m.decimals)} ${m.symbol}`;
  /** once there is money in it, the people whose wallets are on the list hear of it: one message for each person, whatever the number of their wallets */
  async function announce(p) {
    const m = moneyOf(p);
    if (!m) return;
    const s = await look(p, true);
    if (s.held <= 0n) return;
    const price = await usdPrice(p.chain_id, m);
    if (m.any && price === null) {
      q.told.run(p.id);
      return;
    }
    /* a token that nobody buys, or that passes for another one: the pocket works, and bothers nobody */ const people = new Map();
    const own = p.user_id ? names.root(p.user_id) : null;
    if (own && q.known3.get(own)) {
      q.told.run(p.id);
      return;
    } // several people reported this person: their pockets still work, and bother nobody
    for (const [a, w] of s.wallets)
      for (const u of isSol(p.chain_id) ? q.whoSol.all(a) : q.who.all(a)) {
        const root = rootOf(u);
        if (root === own) continue;
        const x = people.get(root) || { sum: 0n, ids: [] };
        x.sum += w.most - w.taken;
        x.ids.push(u.id);
        people.set(root, x);
      }
    q.told.run(p.id);
    const dollars = (n) => (price === null ? null : (Number(n) / 10 ** m.decimals) * price);
    if (dollars(s.held) !== null && dollars(s.held) < 0.1 * people.size) return; // a few cents for many people: that is how one bothers strangers
    for (const [root, x] of people) {
      const sum = x.sum < s.held ? x.sum : s.held;
      if (sum <= 0n || (price !== null && dollars(sum) < 0.1)) continue;
      await tell(
        x.ids.length === 1 ? x.ids[0] : root,
        m.any && !isSol(p.chain_id) ? 'pocket_for_own' : 'pocket_for',
        { name: p.name, amount: said(sum, m) },
        '/app/pockets'
      ).catch(() => {});
    } // crumbs bother nobody
  }

  // ---- what a request costs ----
  /** { fee, feeTo, usd } in the money of this pocket, or { why } */
  async function price(id, m) {
    if (isSol(id)) return solana.price(purse);
    if (m.any) return { why: 'own' }; // the pocket could only pay us back in that token: each wallet pays the network itself
    const c = await chain.costOf(id, GAS);
    if (c.usd === null) return { why: 'busy' };
    if (c.usd > MOST_USD) return { why: 'costly' };
    const keep = BigInt(Math.round((KEEP_USD / c.coin) * 1e9)) * 1_000_000_000n;
    if (c.have < keep + GAS * c.price * 2n) return { why: 'empty' };
    if (purse.today() + c.usd > dayUsd) return { why: 'busy' };
    if (m.token === 'native') {
      const wei = (GAS * c.price * BigInt(Math.round(MARGIN * 100))) / 100n;
      return { fee: (wei / 1_000_000_000n + 1n) * 1_000_000_000n, feeTo: chain.relayer, usd: c.usd, keep, coin: c.coin };
    } // coin comes back to the wallet that paid it
    const usd = Math.max(LEAST, c.usd * MARGIN);
    let to = null;
    if (payee) to = await payee(id).catch(() => null);
    return {
      fee: BigInt(Math.ceil(usd * 1000)) * 10n ** BigInt(m.decimals - 3),
      feeTo: to || chain.relayer,
      usd: c.usd,
      keep,
      coin: c.coin,
    }; // dollars go where those of lib/gasless.js go
  }
  const priced = new Map(); /** the same, for the pages: a few seconds are kept */
  const quote = async (id, m) => {
    const k = `${id}|${m.token}`;
    const h = priced.get(k);
    if (h && now() - h.t < 5000) return h.v;
    const v = price(id, m).catch(() => ({ why: 'busy' }));
    priced.set(k, { t: now(), v });
    return v;
  };
  const WHY = {
    busy: 'Requests cannot be sent for you right now.',
    costly: 'The network is very expensive right now.',
    empty: 'Requests cannot be sent for you right now.',
    own: 'For this token, your wallet pays the network fee itself.',
  };

  // ---- the pages ----
  const views = limiter(120, 60_000);
  const slow = (req, res, next) => {
    const k = rootOf(req.user);
    if (!views.check(k)) return fail(res, 429, 'Too many requests. Wait a minute.');
    views.hit(k);
    return next();
  };
  const labelOf = (p, a) => {
    let l = {};
    try {
      l = JSON.parse(p.labels || '{}');
    } catch {
      /* none */
    }
    return l[a] || null;
  };
  /** a pocket for the person who opened it (all of it), or for someone whose wallets are on its list (only theirs) */
  async function view(p, account, mineToo, fresh = false) {
    const m = p.token ? moneyOf(p) : null;
    const c = netOf(p.chain_id);
    const out = {
      id: p.id,
      state: p.state,
      chainId: p.chain_id,
      network: c ? c.name : '',
      explorer: (c && c.explorer) || '',
      ...(isSol(p.chain_id) ? { sol: true, factory: at(p.chain_id) } : {}),
      address: p.address,
      hash: p.hash,
      owner: p.owner,
      name: p.name,
      note: p.note,
      at: p.at,
      mine: mineToo,
      backFrom: p.back_from || 0,
    };
    if (p.state !== 'open' || !m) return out;
    if (!p.paid) out.unpaid = true;
    let s = null;
    try {
      s = await look(p);
    } catch {
      /* the network does not answer: the page says so */
    }
    if (s && s.closed) out.closed = true;
    const flying = new Set(q.flying.all(p.id).map((x) => x.wallet));
    const family = q.family.all(account.id);
    Object.assign(out, {
      token: m.token,
      symbol: m.symbol,
      decimals: m.decimals,
      ...(m.tp ? { tp: m.tp } : {}),
      ...(m.any ? { any: true } : {}),
      ...(m.any && !isSol(p.chain_id) ? { own: true } : {}),
      feeMost: p.fee_most,
      held: s ? String(s.held) : null,
    });
    const line = (a, w) => ({
      address: show(a),
      ...(s && s.wallets.get(a).extra ? { extra: String(s.wallets.get(a).extra) } : {}),
      most: String(w.most),
      taken: s ? String(s.wallets.get(a).taken) : null,
      fees: s ? String(s.wallets.get(a).fees) : null,
      count: s ? String(s.wallets.get(a).count) : null,
      flying: flying.has(a),
    });
    const list = q.wallets.all(p.id);
    if (mineToo)
      out.wallets = list.map((w) => {
        const own = family.find((f) => same(addressOf(f, p.chain_id), w.wallet));
        return {
          ...line(w.wallet, w),
          label:
            labelOf(p, w.wallet) ||
            names.of(account.id, w.wallet) ||
            (own ? own.label || (own.parent_id ? `Imported wallet ${own.wallet_no}` : 'Main') : null),
          typed: !!labelOf(p, w.wallet),
        };
      });
    out.yours = (p.paid ? list : []).flatMap((w) => {
      const f = family.find((x) => same(addressOf(x, p.chain_id), w.wallet));
      return f ? [{ ...line(w.wallet, w), ref: f.parent_id ? f.wallet_ref : 'main', label: f.label, no: f.wallet_no }] : [];
    });
    out.count = list.length;
    out.reported = q.reports.get(p.id).n >= 3;
    if (out.yours.length) {
      const t = await quote(p.chain_id, m);
      out.terms = t.why ? { why: WHY[t.why] } : { fee: String(t.fee), feeTo: t.feeTo, now: Math.floor(now() / 1000) };
      if (fresh && isSol(p.chain_id) && !t.why) {
        const h = await solana.blockhash().catch(() => null);
        out.terms = h ? { ...out.terms, blockhash: h } : { why: WHY.busy };
      }
    }
    if (!mineToo) {
      out.known = names.of(account.id, p.owner);
      delete out.hash;
    }
    return out;
  }
  // ---- the risk of the test version: read, ticked and signed ----
  const agreed = (account) => {
    const s = q.signed.get(account.id);
    return s && s.version === P.VERSION ? s : null;
  };
  const unsigned = (req, res) => {
    if (testUsd === null || agreed(req.account)) return false;
    fail(res, 403, 'Read the text about the test version first, and sign it.');
    return true;
  };
  app.post('/api/pockets/agree', needUser, slow, (req, res) => {
    const b = req.body || {};
    const a = req.account;
    const t = Number(b.at);
    if (!on().length || !a.address || !P.LANGS.includes(b.lang) || !Number.isSafeInteger(t) || Math.abs(now() - t) > 15 * 60_000)
      return fail(res, 400, 'This page is too old. Reload it and try again.');
    const { text } = P.terms(b.lang, getAddress(a.address), t);
    let who = null;
    try {
      who = verifyMessage(text, String(b.signature || ''));
    } catch {
      /* not a signature */
    }
    if (!same(who, a.address)) return fail(res, 400, 'This signature is not the one of your main wallet.');
    q.sign.run(a.id, P.VERSION, b.lang, getAddress(a.address), text, String(b.signature), t);
    log(req.user.id, 'pocket_terms', req);
    return res.json({ ok: true, at: t, text, signature: String(b.signature) });
  });

  const mineOf = (p, account) => !!p.user_id && names.root(p.user_id) === account.id;
  const listed = (p, account) => {
    const f = new Set(
      q.family
        .all(account.id)
        .map((x) => low(addressOf(x, p.chain_id)))
        .filter(Boolean)
    );
    return q.wallets.all(p.id).some((w) => f.has(w.wallet));
  };
  const find = (req, res) => {
    const p = okId(req.params.id) && q.get.get(req.params.id);
    if (!p || !(mineOf(p, req.account) || (p.state === 'open' && p.paid && listed(p, req.account)))) {
      fail(res, 404, 'This pocket does not exist, or none of your wallets is on its list.');
      return null;
    }
    return p;
  };

  app.get('/api/pockets', needUser, slow, async (req, res) => {
    const a = req.account;
    const [mine, forMe] = await Promise.all([
      Promise.all(q.mine.all(a.id).map((p) => view(p, a, true))),
      Promise.all(
        q.forMe
          .all(a.id)
          .filter((p) => !mineOf(p, a))
          .map((p) => view(p, a, false))
      ),
    ]);
    const s = agreed(a);
    res.json({
      on: !!on().length,
      canOpen: may(a),
      evm: on().some((id) => !!addressOf(req.user, id)),
      test: testUsd !== null,
      most: testUsd,
      signed: s ? { at: s.at, text: s.text, signature: s.signature } : null,
      account: a.address ? getAddress(a.address) : null,
      now: now(),
      open: on().map((id) => netOf(id).name),
      soon: SOON.filter((n) => !on().some((id) => netOf(id).name === n)),
      networks: may(a)
        ? on()
            .filter((id) => !!addressOf(req.user, id))
            .map((id) => ({
              chainId: id,
              name: netOf(id).name,
              factory: at(id),
              money: moneyOn(id),
              ...oursAt(id),
              ...(isSol(id) ? { sol: true, most: solana.LIST } : {}),
            }))
        : [],
      mine,
      forMe,
    });
  });
  /** how many pockets wait for one of my wallets, and what they hold for me: the line on the wallet page */
  app.get('/api/pockets/waiting', needUser, slow, async (req, res) => {
    const l = await Promise.all(
      q.forMe
        .all(req.account.id)
        .filter((p) => !mineOf(p, req.account))
        .slice(0, 10)
        .map(async (p) => {
          const m = moneyOf(p);
          if (!m) return null;
          try {
            const s = await look(p);
            const f = q.family
              .all(req.account.id)
              .map((x) => low(addressOf(x, p.chain_id)))
              .filter(Boolean);
            let left = 0n;
            for (const [x, w] of s.wallets) if (f.includes(x)) left += w.most - w.taken;
            const sum = left < s.held ? left : s.held;
            return sum > 0n ? { id: p.id, name: p.name, amount: nice(sum, m.decimals), symbol: m.symbol, worth: sum } : null;
          } catch {
            return null;
          }
        })
    );
    res.json({ waiting: l.filter(Boolean).map(({ worth, ...x }) => x) });
  });
  /** what the form needs: what to set aside for the network fees of each wallet, and the price of the coin */
  app.get('/api/pockets/terms', needUser, slow, async (req, res) => {
    const id = Number(req.query.chain);
    if (!at(id) || !may(req.account)) return fail(res, 404, 'Shared pockets are not open here yet.');
    let m;
    try {
      m = await moneyAt(id, String(req.query.token || ''));
    } catch {
      return fail(res, 503, 'The network did not answer. Try again in a moment.');
    }
    if (!m) return fail(res, 404, 'This is not a token of this network.');
    if (m.why) return fail(res, 409, WHYNOT[m.why]);
    const said2 = m.any
      ? { coin: { symbol: m.symbol, decimals: m.decimals, tp: m.tp, ...(m.fake ? { fake: true } : {}), ...(m.ad ? { ad: true } : {}) } }
      : {};
    if (m.any && !isSol(id))
      return res.json({ ok: true, own: true, feeMost: '0', usd: m.usd, one: 0, price: await fare(req, id), ...said2 });
    if (isSol(id)) {
      try {
        const t = await solana.terms(m.token, m.any ? m : undefined);
        return t.feeUsd
          ? res.json({ ok: true, ...t, price: await fare(req, id), ...said2 })
          : fail(res, 503, 'The network did not answer. Try again in a moment.');
      } catch {
        return fail(res, 503, 'The network did not answer. Try again in a moment.');
      }
    }
    try {
      const [c, usd] = await Promise.all([chain.costOf(id, GAS), usdPrice(id, m)]);
      if (c.usd === null || usd === null) return fail(res, 503, 'The network did not answer. Try again in a moment.');
      const each = Math.min(2, Math.max(0.05, c.usd * MARGIN * 8)); // eight requests at today's price, and never less than 5 cents
      const raw =
        (BigInt(Math.ceil((each / usd) * 1e8)) * 10n ** BigInt(Math.max(0, m.decimals - 8))) /
        (m.decimals < 8 ? 10n ** BigInt(8 - m.decimals) : 1n);
      return res.json({ ok: true, feeMost: String(raw > 0n ? raw : 1n), usd, one: c.usd, price: await fare(req, id) });
    } catch {
      return fail(res, 503, 'The network did not answer. Try again in a moment.');
    }
  });
  /** a pocket about to leave for the network: the words that go with it. Sent before the transaction, so that nothing is lost if the page closes */
  app.post('/api/pockets', needUser, slow, async (req, res) => {
    const b = req.body || {};
    const id = Number(b.chainId);
    if (!may(req.account)) return fail(res, 403, 'No new pocket can be opened for now. The money of the existing ones can still be taken.');
    if (unsigned(req, res)) return undefined;
    if (
      !at(id) ||
      !addressOf(req.user, id) ||
      (b.dry !== true && !(isSol(id) ? /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(String(b.hash)) : /^0x[0-9a-f]{64}$/.test(low(b.hash))))
    )
      return fail(res, 400, 'This pocket could not be saved. Reload the page and try again.');
    const name = tidy(b.name, 30);
    const note = tidy(b.note, 80);
    if (name.length < 2) return fail(res, 400, 'Write your name, so that people know who opened this pocket.');
    if (poses(name) || LINK.test(name)) return fail(res, 400, 'Choose another name: yours, as your friends know you.');
    if (LINK.test(note) || /fort ?wallet|support/i.test(note))
      return fail(res, 400, 'Links, phone numbers and accounts are not allowed in the message.');
    const ticket = (b.pay || {}).ticket === true && !!counter() && counter().has(req.account.id, 'pocket') > 0;
    const cost = ticket
      ? { ways: [] }
      : await ways(
          id,
          moneyOn(id).some((m) => same(m.token, (b.pay || {}).token))
        );
    const want = /^\d{1,40}$/.test(String((b.pay || {}).raw)) ? BigInt(b.pay.raw) : 0n;
    const way = cost.ways.find((w) => same(w.token, (b.pay || {}).token)) || null; // the price moves while one reads: 10 % of it, never more
    if (cost.ways.length && !way)
      return fail(res, 409, cost.why ? NOPAY[cost.why] || NOPAY.unknown : 'The price has changed. Check again.');
    if (way && (way.ours ? want * 100n < BigInt(way.raw) * BigInt(Math.round(OFF * 100)) : want < BigInt(way.raw)))
      return fail(res, 409, 'The price has changed. Check again.');
    if (b.dry === true)
      return q.today.get(req.account.id, now() - DAY).n >= 10
        ? fail(res, 429, 'You opened many pockets today. Try again tomorrow.')
        : res.json({ ok: true });
    const old = q.byHash.get(id, low(b.hash));
    if (old)
      return old.user_id && names.root(old.user_id) === req.account.id
        ? res.json({ ok: true, id: old.id })
        : fail(res, 409, 'This pocket is already known.');
    if (q.today.get(req.account.id, now() - DAY).n >= 10) return fail(res, 429, 'You opened many pockets today. Try again tomorrow.');
    const labels = {};
    for (const [a, l] of Object.entries(b.labels && typeof b.labels === 'object' ? b.labels : {}).slice(0, 200)) {
      const t = tidy(l, 24);
      if ((isSol(id) ? solana.isAddress(a) : /^0x[0-9a-fA-F]{40}$/.test(a)) && t) labels[low(a)] = t;
    }
    const key = newId();
    if (ticket && !counter().use(req.account.id, 'pocket', `${id}:${low(b.hash)}`))
      return fail(res, 409, 'The price has changed. Check again.');
    q.add.run(
      key,
      req.user.id,
      id,
      low(b.hash),
      addressOf(req.user, id),
      name,
      note || null,
      JSON.stringify(labels),
      now(),
      way ? way.token : null,
      way ? String(want) : null,
      way ? cost.to : null
    );
    log(req.user.id, 'pocket_opened', req);
    return res.json({ ok: true, id: key });
  });
  app.get('/api/pockets/:id', needUser, slow, async (req, res) => {
    let p = find(req, res);
    if (!p) return undefined;
    if (p.state === 'sent') {
      p = await arrive(p);
      if (!p) return fail(res, 410, 'The network refused this pocket. Nothing was put in it.');
    }
    if (req.query.fresh === '1') {
      await settle(q.flying.all(p.id));
      kept.delete(p.id);
    }
    return res.json(await view(p, req.account, mineOf(p, req.account), req.query.fresh === '1'));
  });
  app.post('/api/pockets/:id/hide', needUser, (req, res) => {
    const p = find(req, res);
    if (!p) return;
    q.hide.run(p.id, req.account.id);
    res.json({ ok: true });
  });

  /** three different people: the owner of the site looks at it, and its page warns the others. The money can still be taken: a word from us must not lock it */
  app.post('/api/pockets/:id/report', needUser, slow, (req, res) => {
    const p = find(req, res);
    if (!p) return undefined;
    if (mineOf(p, req.account)) return fail(res, 400, 'This is your own pocket.');
    if (q.report.run(p.id, req.account.id, now()).changes && q.reports.get(p.id).n === 3)
      for (const id of admins()) tell(id, 'pocket_reported', { name: p.name }, '/app').catch(() => {});
    return res.json({ ok: true });
  });

  // ---- taking money: signed requests, carried by the site ----
  const tries = limiter(30, HOUR);
  const working = new Set();
  const SAY = {
    NotOnTheList: 'This wallet is not on the list of this pocket.',
    OverMaximum: 'This wallet has already taken its maximum.',
    FeeTooHigh: 'The money set aside for the network fees of this wallet is used up.',
    TransferFailed: 'The pocket holds less than that now. Reload the page.',
    BadSignature: 'This request was already used, or its signature is not right. Reload the page.',
    TooLittle: 'The pocket holds less than that now. Reload the page.',
    BadAccount: 'This pocket is closed.',
    old: 'This request is too old. Try again.',
    rent: 'An empty Solana wallet cannot receive so little SOL. Take a larger amount.',
    TooLate: 'This request is too old. Try again.',
  };
  /** the name of the contract's own error, if this is one */
  const reason = (e) => {
    const d = e && e.rpc && (typeof e.rpc.data === 'string' ? e.rpc.data : (e.rpc.data || {}).data);
    if (typeof d === 'string' && d.length >= 10) {
      try {
        return (ABI.parseError(d) || {}).name || null;
      } catch {
        /* not one of ours */
      }
    }
    const m = /custom error '?(\w+)\(/.exec(String((e && e.rpc && e.rpc.message) || ''));
    return m ? m[1] : null;
  };
  app.post('/api/pockets/:id/take', needUser, async (req, res) => {
    const p = find(req, res);
    if (!p || unsigned(req, res)) return undefined;
    const root = req.account.id;
    const m = moneyOf(p);
    if (!p.paid && p.state === 'open') return fail(res, 409, 'This pocket was opened without its price: requests are not carried for it.');
    if (p.state !== 'open' || !m || !at(p.chain_id)) return fail(res, 409, 'This pocket is not ready yet. Try again in a moment.');
    if (!tries.check(root) || q.bad.get(root, now() - DAY).n >= 3) return fail(res, 429, 'Too many tries. Wait a few minutes.');
    tries.hit(root);
    if (isSol(p.chain_id)) return takeSol(req, res, p, m, root);
    const list = Array.isArray((req.body || {}).orders) ? req.body.orders : [];
    if (!list.length || list.length > AT_ONCE) return fail(res, 400, 'This request is not complete. Reload the page and try again.');
    const family = q.family.all(root);
    let s;
    let t;
    try {
      [s, t] = await Promise.all([look(p, true), price(p.chain_id, m)]);
    } catch {
      return fail(res, 503, 'The network did not answer. Nothing was sent: try again.');
    }
    if (t.why) return fail(res, 503, WHY[t.why]);
    const num = (x) => (/^\d{1,40}$/.test(String(x)) ? BigInt(x) : null);
    const nowS = BigInt(Math.floor(now() / 1000));
    const calls = [];
    const seen = new Set();
    let total = 0n;
    const floor = (t.fee * 7n) / 10n; // the price moved a little since the page asked: fine
    for (const o of list) {
      const a = low(o && o.wallet);
      const w = family.find((x) => same(x.address, a));
      if (!w) return fail(res, 403, 'This wallet is not in your Fort Wallet account. Import it first, in "Your wallets".');
      const on2 = s.wallets.get(a);
      if (!on2) return fail(res, 400, SAY.NotOnTheList);
      if (seen.has(a)) return fail(res, 400, 'This request is not complete. Reload the page and try again.');
      seen.add(a);
      const amount = num(o.amount);
      const fee = num(o.fee);
      const deadline = num(o.deadline);
      if (
        amount === null ||
        amount <= 0n ||
        fee === null ||
        deadline === null ||
        deadline < nowS + 30n ||
        deadline > nowS + BigInt(P.LIFE) + 120n ||
        !/^0x[0-9a-fA-F]{130}$/.test(o.signature || '') ||
        !/^0x[0-9a-fA-F]{40}$/.test(o.feeTo || '')
      )
        return fail(res, 400, 'This request is not complete. Reload the page and try again.');
      if (on2.taken >= on2.most) return fail(res, 409, SAY.OverMaximum);
      if (amount > on2.most - on2.taken) return fail(res, 409, 'This wallet can take less than that now. Reload the page.');
      if (fee > BigInt(p.fee_most) - on2.fees) return fail(res, 409, SAY.FeeTooHigh);
      if (fee < floor || !same(o.feeTo, t.feeTo)) return fail(res, 409, 'The network fee has changed. Try again.');
      let who = null;
      try {
        who = verifyTypedData(
          P.domain(p.chain_id, p.address),
          P.TYPES,
          { wallet: getAddress(a), amount, fee, feeTo: o.feeTo, count: on2.count, deadline },
          o.signature
        );
      } catch {
        /* not a signature */
      }
      if (!same(who, a)) return fail(res, 400, SAY.BadSignature);
      total += amount + fee;
      calls.push({
        user: w,
        a,
        amount,
        fee,
        data: ABI.encodeFunctionData('takeFor', [getAddress(a), amount, fee, getAddress(low(o.feeTo)), deadline, o.signature]),
      });
    }
    if (total > s.held) return fail(res, 409, SAY.TransferFailed);
    const marks = calls.map((c) => `${p.id}|${c.a}`);
    const flying = new Set(q.flying.all(p.id).map((x) => x.wallet));
    if (marks.some((k) => working.has(k)) || calls.some((c) => flying.has(c.a)))
      return fail(res, 409, 'The last request of this wallet is still on its way. Wait a moment.');
    for (const k of marks) working.add(k);
    let hash = null;
    try {
      const tx =
        calls.length === 1
          ? { to: p.address, data: calls[0].data }
          : {
              to: multi,
              data: MC.encodeFunctionData('aggregate3', [calls.map((c) => ({ target: p.address, allowFailure: false, callData: c.data }))]),
            };
      if (calls.length === 1) {
        try {
          await rpc(p.chain_id, 'eth_call', [{ from: chain.relayer, ...tx }, 'latest'], 12_000);
        } catch (e) {
          if (e.rpc && !e.transport) return fail(res, 409, SAY[reason(e)] || 'The network refused this request. Nothing was sent.');
          return fail(res, 503, 'The network did not answer. Nothing was sent: try again.');
        }
      }
      const feeUsd = (c) => (m.token === 'native' ? (Number(c.fee) / 1e18) * t.coin : Number(c.fee) / 10 ** m.decimals);
      await chain.send(p.chain_id, tx, {
        maxUsd: MOST_USD * calls.length,
        maxGas: 80_000n + GAS * BigInt(calls.length),
        purse,
        keep: t.keep,
        before: (h) => {
          hash = h;
          for (const c of calls) q.taking.run(p.id, root, c.a, h, String(c.amount), feeUsd(c), t.usd, now());
        },
      });
    } catch (e) {
      if (hash) q.take.run('gone', hash);
      if (['spent', 'empty', 'costly'].includes(e.why)) return fail(res, 503, WHY[e.why === 'costly' ? 'costly' : 'busy']);
      return fail(
        res,
        502,
        e.why === 'silent'
          ? 'The network did not answer. Reload the page before you try again.'
          : SAY[e.why] || 'The network refused this request. Nothing was sent.'
      );
    } finally {
      for (const k of marks) working.delete(k);
      kept.delete(p.id);
    }
    log(req.user.id, 'pocket_taken', req);
    return res.json({ ok: true, hash });
  });
  /** the same on Solana. Each wallet signed a whole transaction, which we pay: built here again and compared byte for byte, then tried, then sent, one after the other */
  async function takeSol(req, res, p, m, root) {
    const list = Array.isArray((req.body || {}).orders) ? req.body.orders : [];
    const odd = 'This request is not complete. Reload the page and try again.';
    if (!list.length || list.length > solana.AT_ONCE) return fail(res, 400, odd);
    const family = q.family.all(root);
    let s;
    let t;
    try {
      [s, t] = await Promise.all([look(p, true), solana.price(purse)]);
    } catch {
      return fail(res, 503, 'The network did not answer. Nothing was sent: try again.');
    }
    if (t.why) return fail(res, 503, WHY[t.why]);
    if (s.closed) return fail(res, 409, SAY.BadAccount);
    const num = (x) => (/^\d{1,20}$/.test(String(x)) ? BigInt(x) : null);
    const calls = [];
    const seen = new Set();
    let total = 0n;
    const native = m.token === 'native';
    for (const o of list) {
      const a = String((o && o.wallet) || '');
      if (!family.some((x) => x.sol_address === a))
        return fail(res, 403, 'This wallet is not in your Fort Wallet account. Import it first, in "Your wallets".');
      const w = s.wallets.get(a);
      if (!w) return fail(res, 400, SAY.NotOnTheList);
      if (seen.has(a)) return fail(res, 400, odd);
      seen.add(a);
      const amount = num(o.amount);
      const fee = num(o.fee);
      if (amount === null || amount <= 0n || fee === null || typeof o.tx !== 'string' || o.tx.length > 1700) return fail(res, 400, odd);
      if (w.taken >= w.most) return fail(res, 409, SAY.OverMaximum);
      if (amount > w.most - w.taken) return fail(res, 409, 'This wallet can take less than that now. Reload the page.');
      if (fee < t.fee) return fail(res, 409, 'The network fee has changed. Try again.');
      if (fee + w.extra > BigInt(p.fee_most) - w.fees) return fail(res, 409, SAY.FeeTooHigh);
      if (!solana.exact(p, { wallet: a, amount, fee, tx: o.tx })) return fail(res, 400, SAY.BadSignature);
      total += amount + (native ? fee : 0n);
      calls.push({ a, amount, fee, tx: o.tx });
    }
    if (total > s.held) return fail(res, 409, SAY.TransferFailed);
    const marks = calls.map((c) => `${p.id}|${c.a}`);
    const flying = new Set(q.flying.all(p.id).map((x) => x.wallet));
    if (marks.some((k) => working.has(k)) || calls.some((c) => flying.has(c.a)))
      return fail(res, 409, 'The last request of this wallet is still on its way. Wait a moment.');
    for (const k of marks) working.add(k);
    const hashes = [];
    try {
      for (const c of calls) {
        let hash = null;
        try {
          await solana.carry(c.tx, t.usd, {
            maxUsd: MOST_USD,
            purse,
            before: (h) => {
              if (q.ofHash.get(h)) throw Object.assign(new Error('already used'), { why: 'BadSignature' });
              hash = h;
              q.taking.run(p.id, root, c.a, h, String(c.amount), (Number(c.fee) / 1e9) * t.coin, t.usd, now());
            },
          });
          hashes.push(hash);
        } catch (e) {
          if (hash) q.take.run('gone', hash);
          if (hashes.length) break;
          /* the others left: the page shows what each one took */ if (['spent', 'empty', 'costly'].includes(e.why))
            return fail(res, 503, WHY[e.why === 'costly' ? 'costly' : 'busy']);
          return fail(
            res,
            409,
            e.why === 'silent'
              ? 'The network did not answer. Reload the page before you try again.'
              : SAY[e.why] || 'The network refused this request. Nothing was sent.'
          );
        }
      }
    } finally {
      for (const k of marks) working.delete(k);
      kept.delete(p.id);
    }
    log(req.user.id, 'pocket_taken', req);
    return res.json({ ok: true, hash: hashes[hashes.length - 1], hashes });
  }
  /** what became of a sending, and what it really cost. The person who opened the pocket hears who came */
  async function after(r) {
    if (isSol(r.chain_id)) {
      const f = solana ? await solana.fate(r.hash) : null;
      if (f === null) {
        if (now() - r.at > 5 * 60_000) q.take.run('gone', r.hash);
        /* worth nothing after about a minute */ return;
      }
      return finished(r, f === 'done');
    }
    const x = await rpc(r.chain_id, 'eth_getTransactionReceipt', [r.hash]).catch(() => null);
    if (!x) {
      if (now() - r.at > HOUR) q.take.run('gone', r.hash);
      return;
    }
    const l = q.ofHash.all(r.hash);
    const real = await chain.paidFor(r.chain_id, x).catch(() => null);
    if (real !== null) q.cost.run(real / l.length, r.hash);
    return finished(r, x.status === '0x1');
  }
  async function finished(r, ok) {
    const l = q.ofHash.all(r.hash);
    if (!q.take.run(ok ? 'done' : 'failed', r.hash).changes) return;
    kept.delete(r.pocket_id);
    if (!ok) return;
    const p = q.get.get(r.pocket_id);
    const m = p && moneyOf(p);
    if (!m || !p.user_id) return;
    for (const t of l) {
      if (names.root(p.user_id) === t.user_id) continue;
      await tell(
        p.user_id,
        'pocket_took',
        { name: labelOf(p, t.wallet) || names.of(p.user_id, t.wallet) || short(show(t.wallet)), amount: said(BigInt(t.raw), m) },
        '/app/pockets'
      ).catch(() => {});
    }
  }

  /** the sendings of this list, each one once: several wallets can share the same transaction */
  async function settle(list) {
    const done = new Set();
    for (const t of list) {
      if (done.has(t.hash)) continue;
      done.add(t.hash);
      const p = q.get.get(t.pocket_id);
      if (p) await after({ ...t, chain_id: p.chain_id }).catch(() => {});
    }
  }

  // ---- the link that its owner sends: the page of someone who may not have an account yet ----
  const seen = limiter(120, 60_000);
  app.get('/api/pocket/:id', async (req, res) => {
    const here = ip(req);
    if (!seen.check(here)) return fail(res, 429, 'Too many requests. Wait a minute.');
    seen.hit(here);
    const p = okId(req.params.id) && q.get.get(req.params.id);
    if (!p || p.state !== 'open' || !p.paid) return fail(res, 404, 'This pocket does not exist.');
    const m = moneyOf(p);
    return res.json({
      id: p.id,
      name: p.name,
      note: p.note,
      symbol: m ? m.symbol : '',
      ...(m && m.any && !isSol(p.chain_id) ? { own: true } : {}),
      network: (netOf(p.chain_id) || {}).name || '',
      test: testUsd !== null,
      reported: q.reports.get(p.id).n >= 3,
      yours: !!req.account && (mineOf(p, req.account) || listed(p, req.account)),
    });
  });

  // a pocket on its way is looked for at once, then less and less often: numbers of transactions that do not exist, sent on purpose, must neither hide the real ones nor wear out the network's node
  const looked = new Map();
  const due = (p) => {
    const t = now();
    if (t - (looked.get(p.id) || 0) < Math.max(3000, (t - p.at) / 10)) return false;
    if (looked.size > 5000) looked.clear();
    looked.set(p.id, t);
    return true;
  };
  let busy = false;
  async function tick() {
    if (busy || !on().length) return;
    busy = true;
    try {
      const first = q.newest.all();
      const waiting = [...first, ...q.waiting.all().filter((p) => !first.some((x) => x.id === p.id))];
      const go = [];
      for (const p of waiting) if (go.length < 30 && due(p)) go.push(p);
      await Promise.all(go.map((p) => arrive(p).catch(() => {})));
      for (const p of q.untold.all(now() - 2 * DAY)) await announce(p).catch(() => {});
      await settle(q.takes.all());
    } finally {
      busy = false;
    }
  }
  if (!noTimers)
    setInterval(() => {
      tick().catch(() => {});
    }, 4000).unref();
  return {
    tick,
    on,
    at,
    may,
    open: openToAll,
    /** for the pockets to claim from (lib/claims.js) */ base: {
      netOf,
      isSol,
      addressOf,
      oursAt,
      moneyAt,
      usdPrice,
      agreed,
      unsigned,
      testUsd,
      names,
    },
    /** for the pacts (lib/pacts.js): the same prices, the same money */ fares: {
      ways,
      fare,
      moneyOn,
      NOPAY,
      OFF,
      to: COST.to,
      usd: COST.usd,
    },
    /** did this person take this money from a pocket themselves? */ taken: (userId, hash) => !!q.known.get(names.root(userId), hash),
    places: (userId) => q.places.all(names.root(userId)).map((r) => low(r.address)),
    /** hash -> the pocket it came from, for the history */ tags: (userId) =>
      new Map(q.tags.all(names.root(userId)).map((r) => [r.hash.toLowerCase(), { address: low(r.address), name: 'Shared pocket' }])),
    /** the owner of the site takes the words of someone away: the pocket still works */ silence: (id) => q.words.run(id).changes,
    sums: () => ({
      on: on().length,
      open: openToAll,
      most: testUsd,
      pockets: q.counts.all(),
      takes: q.sums.all(),
      signed: q.agreed.get().n,
      reported: q.reported.all(),
      price: COST,
      unpaid: q.unpaid.get().n,
      earned: (() => {
        const by = new Map();
        for (const x of q.earned.all()) {
          const k = `${x.chain_id}|${low(x.pay_token)}`;
          const g = by.get(k) || { chain: x.chain_id, token: x.pay_token, n: 0, raw: 0n };
          g.n += 1;
          g.raw += BigInt(x.pay_raw);
          by.set(k, g);
        }
        return [...by.values()].map((g) => {
          const o = ours();
          const m = moneyOn(g.chain).find((x) => same(x.token, g.token)) || (o && same(o.address, g.token) ? o : null);
          return {
            chain: (netOf(g.chain) || {}).name || String(g.chain),
            token: g.token,
            n: g.n,
            amount: m ? nice(g.raw, m.decimals) : `${g.n} in`,
            symbol: m ? m.symbol : short(g.token),
          };
        });
      })(),
      dayUsd,
      today: purse.today(),
    }),
    REF,
  };
}
module.exports = { mountPockets, factories, GAS };
