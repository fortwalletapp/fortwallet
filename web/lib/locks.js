'use strict';
// Token locker: tokens that a contract keeps until a date, or lets go little by little (evm/src/FortLock.sol, public/js/locklib.js), with a public page that
// proves it (/lock/<number>). This is the server's side. The tokens and the dates are on the network, out of our reach: nothing here can move them, nor any date.
//   - It gives each lock a number and a page, once it has read on the network that it exists. What it shows is read on the network again and again.
//   - A lock has a price ($4, in dollars or in the coin of the network), paid by the very transaction that locks. It is free for those who hold the platform's
//     token: LOCKS_FREE_TOKENS, read at that moment (lib/holder.js). A lock made without either works all the same: it has no page here.
//   - Anyone can lock, with or without an account: with a wallet of Fort Wallet, or with their usual one (public/js/lockform.js).
// Off until LOCKS={"4663":"0x..."} is in web/.env. LOCKS_OPEN=0 stops new locks from this site; the existing ones never depend on us.
const { Interface, getAddress } = require('ethers');
const L = require('../public/js/locklib');
const { makeNames, rootOf } = require('./wallets');
const { clean, CORE } = require('./moves');
const { nice } = require('./history');
const { AD } = require('./cleanup');
const { bare } = require('./lookalike');
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
  'function getCurrentBlockTimestamp() view returns (uint256)',
]);
const ABI = new Interface(L.ABI);
const TOKEN = new Interface([
  ...L.TOKEN,
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function getReserves() view returns (uint112,uint112,uint32)',
]);
const TO = '0x92541DF9185684221f635C64C17EAACBD515Ac53';
const PAYS = ['USDG', 'USDC', 'USDT'];
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const HOME = [4663, 8453, 56];
const { low, same } = L;
const FAMOUS = new Set(
  [
    'USDT',
    'USDC',
    'USDG',
    'DAI',
    'TETHER',
    'USDCOIN',
    'ETH',
    'WETH',
    'ETHEREUM',
    'BTC',
    'WBTC',
    'BITCOIN',
    'SOL',
    'SOLANA',
    'BNB',
    'WBNB',
  ].map(bare)
);
/** what a wallet from outside is told when it does not know a network: public addresses only, never the ones of web/.env */
const PUBLIC = {
  1: 'https://ethereum-rpc.publicnode.com',
  10: 'https://mainnet.optimism.io',
  56: 'https://bsc-dataseed.bnbchain.org',
  137: 'https://polygon-bor-rpc.publicnode.com',
  4663: 'https://rpc.mainnet.chain.robinhood.com',
  8453: 'https://mainnet.base.org',
  42161: 'https://arb1.arbitrum.io/rpc',
};
function contracts(text) {
  let j = {};
  try {
    j = JSON.parse(text || '{}');
  } catch {
    console.error('LOCKS in web/.env cannot be read: the token locker stays off.');
  }
  const out = {};
  for (const [k, a] of Object.entries(j || {}))
    if (/^\d+$/.test(k) && /^0x[0-9a-fA-F]{40}$/.test(a)) out[Number(k)] = getAddress(a.toLowerCase());
  return out;
}
const amountOf = (v, d) => (v !== undefined && v !== '' && Number(v) >= 0 && Number.isFinite(Number(v)) ? Number(v) : d);

function mountLocks(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chainById,
    coinUsd,
    holder,
    facts = async () => null,
    prices = async () => new Map(),
    look = null /* lib/tokencheck.js */,
    holdings = async () => null,
    ours = () => null,
    tell = async () => {},
    isAdmin = () => false,
    place,
    counter = () => null /* lib/counter.js: what was paid beforehand, in our token or on another network */,
    used = () => {} /* lib/doors.js: one free try of this section is used */,
    env = process.env,
    now = () => Date.now(),
    multi = MULTI,
    noTimers,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS locks ( n INTEGER PRIMARY KEY AUTOINCREMENT, chain_id INTEGER NOT NULL, id INTEGER NOT NULL, token TEXT NOT NULL, who TEXT NOT NULL, by_who TEXT NOT NULL, amount TEXT NOT NULL, claimed TEXT NOT NULL, first INTEGER NOT NULL, parts INTEGER NOT NULL, from_at INTEGER NOT NULL, until_at INTEGER NOT NULL, fixed INTEGER NOT NULL, made INTEGER NOT NULL, hash TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, why TEXT, free INTEGER NOT NULL DEFAULT 0, looked INTEGER NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, UNIQUE (chain_id, id) );
    CREATE INDEX IF NOT EXISTS locks_token ON locks(token); CREATE INDEX IF NOT EXISTS locks_who ON locks(who); CREATE INDEX IF NOT EXISTS locks_by ON locks(by_who);
    CREATE TABLE IF NOT EXISTS lock_sends ( chain_id INTEGER NOT NULL, hash TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, why TEXT, free INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (chain_id, hash) );`); // state: 'sent', 'ok', 'failed', 'unpaid'
  const shops = contracts(env.LOCKS);
  const openToAll = env.LOCKS_OPEN !== '0';
  const COST = amountOf(env.LOCKS_PRICE_USD, 4);
  const FREE = Math.floor(amountOf(env.LOCKS_FREE_TOKENS, 100_000));
  const payTo = getAddress(
    (/^0x[0-9a-fA-F]{40}$/.test(env.LOCKS_PAY_TO || '')
      ? env.LOCKS_PAY_TO
      : /^0x[0-9a-fA-F]{40}$/.test(env.POCKETS_PAY_TO || '')
        ? env.POCKETS_PAY_TO
        : TO
    ).toLowerCase()
  );
  const FAMILY = 'SELECT id FROM users WHERE id = ?1 OR parent_id = ?1';
  const MYNE = "SELECT LOWER(address) a FROM users WHERE (id = ?1 OR parent_id = ?1) AND address != ''";
  const q = {
    send: db.prepare(
      "INSERT INTO lock_sends (chain_id, hash, user_id, why, free, state, at) VALUES (?, ?, ?, ?, ?, 'sent', ?) ON CONFLICT(chain_id, hash) DO UPDATE SET user_id = COALESCE(lock_sends.user_id, excluded.user_id)"
    ),
    sent: db.prepare('SELECT * FROM lock_sends WHERE chain_id = ? AND hash = ?'),
    waiting: db.prepare("SELECT * FROM lock_sends WHERE state = 'sent' ORDER BY at DESC LIMIT 40"),
    state: db.prepare('UPDATE lock_sends SET state = ? WHERE chain_id = ? AND hash = ?'),
    add: db.prepare(
      'INSERT OR IGNORE INTO locks (chain_id, id, token, who, by_who, amount, claimed, first, parts, from_at, until_at, fixed, made, hash, user_id, why, free, looked, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    get: db.prepare('SELECT * FROM locks WHERE n = ?'),
    ofHash: db.prepare('SELECT * FROM locks WHERE chain_id = ? AND hash = ? ORDER BY id'),
    change: db.prepare('UPDATE locks SET who = ?, claimed = ?, from_at = ?, until_at = ?, looked = ? WHERE n = ?'),
    mine: db.prepare(
      `SELECT * FROM locks WHERE user_id IN (${FAMILY}) OR by_who IN (${MYNE}) OR who IN (${MYNE}) ORDER BY n DESC LIMIT 60`
    ),
    ofToken: db.prepare('SELECT * FROM locks WHERE token = ? ORDER BY until_at DESC, n LIMIT 200'),
    ofWho: db.prepare('SELECT * FROM locks WHERE chain_id = ? AND token = ? AND who = ?'),
    oldest: db.prepare(
      'SELECT l.* FROM locks l WHERE l.claimed != l.amount AND l.who IN (SELECT LOWER(address) FROM users) ORDER BY looked LIMIT 60'
    ),
    told: db.prepare('UPDATE locks SET told = ? WHERE n = ?'),
    own: db.prepare(MYNE),
    byWallet: db.prepare('SELECT * FROM locks WHERE by_who = ?1 OR who = ?1 ORDER BY n DESC LIMIT 60'),
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    who: db.prepare("SELECT id, parent_id FROM users WHERE address = ? COLLATE NOCASE AND address != ''"),
    sums: db.prepare('SELECT chain_id, free, COUNT(DISTINCT hash) sends, COUNT(*) n FROM locks GROUP BY chain_id, free'),
    unpaid: db.prepare("SELECT COUNT(*) n FROM lock_sends WHERE state = 'unpaid'"),
  };
  const names = makeNames(db);
  const at = (id) => (Object.hasOwn(shops, id) && chainById(id) ? shops[id] : null);
  const on = () =>
    Object.keys(shops)
      .map(Number)
      .filter(at)
      .sort((a, b) => ((HOME.indexOf(a) + 99) % 99) - ((HOME.indexOf(b) + 99) % 99) || a - b);
  const rpc = (id, m, p, ms = 9000) => RPC.call(chainById(id), m, p, ms);
  const may = (account) => !!on().length && (openToAll || (account && isAdmin(account)));
  /** many questions in one, answered in the same block -> the answers, null where there was none */
  async function ask(id, calls) {
    const out = [];
    for (let i = 0; i < calls.length; i += 120) {
      const l = calls.slice(i, i + 120);
      const r = MC.decodeFunctionResult(
        'aggregate3',
        await rpc(
          id,
          'eth_call',
          [
            {
              to: multi,
              data: MC.encodeFunctionData('aggregate3', [
                l.map(([target, abi, fn, args = []]) => ({ target, allowFailure: true, callData: abi.encodeFunctionData(fn, args) })),
              ]),
            },
            'latest',
          ],
          12_000
        )
      )[0];
      r.forEach((x, k) => {
        try {
          const d = x.success ? l[k][1].decodeFunctionResult(l[k][2], x.returnData) : null;
          out.push(d && (d.length === 1 ? d[0] : d));
        } catch {
          out.push(null);
        }
      });
    }
    return out;
  }

  // ---- the price, or nothing for a holder ----
  const token = () => {
    const o = ours();
    return o ? { name: `$${o.symbol}`, symbol: o.symbol, address: o.address, chainId: o.chainId } : null;
  };
  /** the ways to pay on this network, in dollars and in its coin: [{ token, symbol, decimals, raw, usd }] */
  async function ways(id) {
    const c = chainById(id);
    const seen = new Set();
    const d = [...(CORE[id] || []), ...(c.tokens || [])]
      .filter((t) => PAYS.includes(t.symbol) && !seen.has(t.symbol) && seen.add(t.symbol))
      .map((t) => ({
        token: getAddress(low(t.address)),
        symbol: t.symbol,
        decimals: t.decimals,
        raw: String(BigInt(Math.round(COST * 100)) * 10n ** BigInt(t.decimals - 2)),
        usd: COST,
      }));
    const p = await coinUsd(c).catch(() => null);
    const coin =
      p > 0
        ? {
            token: L.COIN,
            symbol: c.symbol,
            decimals: 18,
            raw: String(BigInt(Math.ceil((COST / p) * 1e8)) * 10n ** 10n),
            usd: COST,
            coin: true,
          }
        : null;
    return [...d, ...(coin ? [coin] : [])];
  }
  /** do these wallets hold enough of our token now? null: the network does not answer */
  async function holds(list, fresh = false) {
    if (!FREE || !token()) return false;
    try {
      return await holder().has(list.filter(Boolean), FREE, fresh);
    } catch {
      return null;
    }
  }
  /** { usd, to, ways, free, need, name } for someone: their account, or the address they connect with */
  async function terms(id, owners, root = null, what = 'lock') {
    const t = token();
    const h = COST ? await holds(owners, true) : true;
    const till = COST && root && counter();
    const ticket = !!till && h !== true && till.has(root, what) > 0;
    const free = !COST || h === true || ticket;
    return {
      usd: COST,
      to: payTo,
      ways: free ? [] : await ways(id),
      free,
      ...(ticket ? { ticket: till.gift(root, what) ? 'free' : true } : {}),
      ...(till && !free ? { counter: what } : {}),
      ...(COST && t && FREE
        ? { need: FREE, name: t.name, token: t.address, tokenChain: t.chainId, ...(h === null ? { silent: true } : {}) }
        : {}),
    };
  }

  // ---- what the network says ----
  const row = (id, i, l, x) => [
    id,
    i,
    low(l.token),
    low(l.to),
    low(l.by),
    String(l.amount),
    String(l.claimed),
    Number(l.first),
    Number(l.parts),
    Number(l.from),
    Number(l.until),
    l.fixedTo ? 1 : 0,
    Number(l.made),
    x.hash,
    x.user_id,
    x.why,
    x.free ? 1 : 0,
    now(),
    now(),
  ];
  /** a transaction that a page announced: what it really did. Only what the contract wrote counts. -> 'sent' (not there yet), 'ok', 'unpaid', 'failed' */
  async function arrive(s) {
    const shop = at(s.chain_id);
    if (!shop) return s.state;
    const r = await rpc(s.chain_id, 'eth_getTransactionReceipt', [s.hash]).catch(() => undefined);
    if (r === undefined) return 'sent';
    const end = (state) => {
      q.state.run(state, s.chain_id, s.hash);
      return state;
    };
    if (!r) return now() - s.at > HOUR ? end('failed') : 'sent';
    if (r.status === '0x0') return end('failed');
    const logs = (r.logs || [])
      .filter((l) => same(l.address, shop))
      .map((l) => {
        try {
          return ABI.parseLog(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    const made = logs.filter((x) => x.name === 'Locked');
    if (!made.length) return end('failed');
    const by = low(made[0].args.by);
    const u = s.user_id && q.own.all(rootOf(q.user.get(s.user_id) || { id: 0 })).some((x) => x.a === by) ? q.user.get(s.user_id) : null;
    let good = !COST || !!(u && s.free); /* announced by the account that really locked: else nobody is named */
    for (const x of logs)
      if (!good && x.name === 'Paid' && same(x.args.to, payTo)) {
        const w = (await ways(s.chain_id)).find((y) => same(y.token, x.args.token));
        if (w) good = w.coin ? x.args.amount * 100n >= BigInt(w.raw) * 85n : x.args.amount >= BigInt(w.raw);
        else if (same(x.args.token, L.COIN)) return 'sent'; /* the price of the coin is not known at this moment: asked again */
      }
    let free = good && COST > 0 && !!(u && s.free);
    if (!good) {
      const h = await holds(u ? holder().ownersOf(u) : [by], true);
      if (h === null) return 'sent';
      good = h;
      free = h;
    }
    if (!good && u && counter()) good = counter().use(rootOf(u), 'lock', `${s.chain_id}:${s.hash}`);
    if (!good) return end('unpaid');
    const list = await ask(
      s.chain_id,
      made.map((x) => [shop, ABI, 'get', [x.args.id]])
    ).catch(() => []);
    if (list.length !== made.length || list.some((l) => !l)) return 'sent';
    db.exec('BEGIN');
    try {
      made.forEach((x, i) =>
        q.add.run(...row(s.chain_id, Number(x.args.id), list[i], { hash: s.hash, user_id: u ? u.id : null, why: s.why, free }))
      );
      q.state.run('ok', s.chain_id, s.hash);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    holder().forget();
    if (u) used(rootOf(u), 'lock', `${s.chain_id}:${s.hash}`);
    return 'ok';
  }
  /** the locks that another contract of ours made in one transaction (the launch of a token, lib/launch.js): the price was asked there. -> [{ id, n: the number of its page, to, amount, from, until, parts }], in their order */
  async function adoptAll({ chainId: id, hash, receipt, by, userId, why = 'team' }) {
    const shop = at(id);
    if (!shop) return [];
    const made = (receipt.logs || [])
      .filter((l) => same(l.address, shop))
      .map((l) => {
        try {
          return ABI.parseLog(l);
        } catch {
          return null;
        }
      })
      .filter((x) => x && x.name === 'Locked' && same(x.args.by, by));
    if (!made.length) return [];
    const read_ = await ask(
      id,
      made.map((x) => [shop, ABI, 'get', [x.args.id]])
    );
    made.forEach((x, i) => {
      if (read_[i]) q.add.run(...row(id, Number(x.args.id), read_[i], { hash, user_id: userId, why, free: false }));
    });
    holder().forget();
    const rows = q.ofHash.all(id, hash);
    return made.map((x) => {
      const r = rows.find((y) => y.id === Number(x.args.id));
      return {
        id: Number(x.args.id),
        n: r ? r.n : null,
        to: low(x.args.to),
        amount: String(x.args.amount),
        from: Number(x.args.from),
        until: Number(x.args.until),
        parts: Number(x.args.parts),
      };
    });
  }
  /** the locks of a list, read again. -> the rows, with `offered` when someone's place is offered */
  async function read(list, maxAge = 4000) {
    const by = new Map();
    for (const l of list) if (at(l.chain_id) && now() - l.looked > maxAge) by.set(l.chain_id, [...(by.get(l.chain_id) || []), l]);
    await Promise.all(
      [...by].map(async ([id, l]) => {
        try {
          const r = await ask(
            id,
            l.map((x) => [shops[id], ABI, 'get', [x.id]])
          );
          l.forEach((x, i) => {
            const v = r[i];
            if (v) q.change.run(low(v.to), String(v.claimed), Number(v.from), Number(v.until), now(), x.n);
          });
        } catch {
          /* the network does not answer: what we knew */
        }
      })
    );
    return list.map((x) => q.get.get(x.n));
  }
  const plain = (l) => ({
    from: l.from_at,
    until: l.until_at,
    parts: l.parts,
    first: l.first,
    amount: l.amount,
    claimed: l.claimed,
    made: l.made,
  });

  // ---- the token ----
  const known = new Map();
  const word = (x) => (typeof x === 'string' ? x : '');
  /** what a token is, whatever it is: its name (never one that advertises a site), what exists of it, its price, and what it is a share of when it is a V2 pool. null: no token there */
  async function thing(id, address) {
    const a = low(address);
    const k = `${id}|${a}`;
    const h = known.get(k);
    if (h && now() - h.t < MIN) return h.v;
    const core = (CORE[id] || []).find((t) => same(t.address, a));
    const o = ours();
    const own = !!o && o.chainId === id && same(o.address, a);
    const [s, n, d, supply, t0, t1, res] = await ask(id, [
      [a, TOKEN, 'symbol'],
      [a, TOKEN, 'name'],
      [a, TOKEN, 'decimals'],
      [a, TOKEN, 'totalSupply'],
      [a, TOKEN, 'token0'],
      [a, TOKEN, 'token1'],
      [a, TOKEN, 'getReserves'],
    ]);
    if (d === null || supply === null) {
      if (known.size > 3000) known.clear();
      known.set(k, { t: now(), v: null });
      return null;
    }
    const f = own ? { symbol: o.symbol } : core || (await facts(id, a).catch(() => null));
    const ad = !f && (AD.test(word(s)) || AD.test(word(n)));
    const symbol = f ? f.symbol : ad ? '' : clean(word(s));
    const name = ad ? '' : clean(word(n)).slice(0, 40);
    const fake = !f && [symbol, name].some((x) => x && FAMOUS.has(bare(x)));
    const v = {
      address: getAddress(a),
      chainId: id,
      symbol: symbol || 'TOKEN',
      name: name === symbol ? '' : name,
      decimals: Number(d),
      supply: String(supply),
      sure: !!f,
      ours: own,
      ...(ad ? { ad: true } : {}),
      ...(fake ? { fake: true } : {}),
      usd: null,
      pool: null,
    };
    if (t0 && t1 && res && supply > 0n) {
      const pair = await ask(
        id,
        [t0, t1].flatMap((x) => [
          [x, TOKEN, 'symbol'],
          [x, TOKEN, 'decimals'],
        ])
      );
      const p = await prices(id, [t0, t1]).catch(() => new Map());
      const side = [t0, t1].map((x, i) => {
        const u = p.get(low(x));
        return u ? (Number(res[i]) / 10 ** Number(pair[i * 2 + 1] ?? 18)) * u : null;
      });
      const sym = [t0, t1].map((x, i) => {
        const w = word(pair[i * 2]);
        const c = (CORE[id] || []).find((y) => same(y.address, x));
        return c ? c.symbol : AD.test(w) ? 'TOKEN' : clean(w) || 'TOKEN';
      });
      const one = side.find((x) => x !== null);
      const whole = side.every((x) => x !== null) ? side[0] + side[1] : one === undefined ? null : one * 2;
      v.pool = { of: [t0, t1].map((x) => getAddress(low(x))), symbols: sym };
      v.symbol = `${sym[0]}/${sym[1]}`;
      v.name = '';
      v.sure = false;
      delete v.fake;
      v.usd = whole === null ? null : whole / (Number(supply) / 10 ** Number(d));
    } else {
      const p = await prices(id, [a]).catch(() => new Map());
      v.usd = p.get(a) || null;
    }
    if (known.size > 3000) known.clear();
    known.set(k, { t: now(), v });
    return v;
  }
  const checks = new Map(); /** what its creator can still do with it, from the same check as the page /check. [] while nobody knows */
  async function risks(address) {
    if (!look) return null;
    const h = checks.get(low(address));
    if (h && now() - h.t < 30 * MIN) return h.v;
    const r = await Promise.race([
      look(low(address)).catch(() => null),
      new Promise((ok) => {
        setTimeout(() => ok(null), 12_000).unref();
      }),
    ]);
    const v =
      r && r.found
        ? r.notes.filter(([k]) =>
            [
              'mintable',
              'pausable',
              'blacklist',
              'balances',
              'hidden-owner',
              'closed',
              'tax-change',
              'buy-tax',
              'sell-tax',
              'honeypot',
              'sim-stuck',
              'cannot-sell',
            ].includes(k)
          )
        : null;
    if (v) {
      if (checks.size > 2000) checks.clear();
      checks.set(low(address), { t: now(), v });
    }
    return v;
  }

  // ---- what the pages are given ----
  const view = (l, t, account) => {
    const c = chainById(l.chain_id);
    const family = account ? new Set(q.own.all(account.id).map((x) => x.a)) : null;
    return {
      n: l.n,
      id: l.id,
      chainId: l.chain_id,
      network: c ? c.name : '',
      explorer: (c && c.explorer) || '',
      contract: at(l.chain_id),
      hash: l.hash,
      token: t || { address: getAddress(l.token), symbol: 'TOKEN', name: '', decimals: 0, supply: '0', unread: true },
      ...plain(l),
      to: getAddress(l.who),
      by: getAddress(l.by_who),
      why: l.why,
      fixed: !!l.fixed,
      free: !!l.free,
      now: Math.floor(now() / 1000),
      ...(account
        ? {
            forMe: family.has(l.who),
            byMe: family.has(l.by_who),
            toName: names.of(account.id, l.who),
            byName: names.of(account.id, l.by_who),
          }
        : {}),
    };
  };
  const full = async (list, account) =>
    Promise.all(list.map(async (l) => view(l, await thing(l.chain_id, l.token).catch(() => null), account)));
  /** all the locks of a token that we know, and what the contract says of the whole */
  async function ofToken(address) {
    const rows = await read(q.ofToken.all(low(address)), MIN);
    const nets = [...new Set(rows.map((l) => l.chain_id))];
    const list = await full(rows.filter((l) => l.claimed !== l.amount));
    const out = [];
    for (const id of nets) {
      const t = await thing(id, address).catch(() => null);
      const [held] = await ask(id, [[shops[id], ABI, 'held', [address]]]).catch(() => [null]);
      const mine = rows.filter((l) => l.chain_id === id).reduce((n, l) => n + BigInt(l.amount) - BigInt(l.claimed), 0n);
      out.push({
        chainId: id,
        network: chainById(id).name,
        token: t,
        held: held === null ? null : String(held),
        others: held === null || held <= mine ? '0' : String(held - mine),
      });
    }
    return { nets: out, locks: list };
  }
  /** for the token check: { share, from, until, count, n } of what is still locked now, or null */
  async function summary(id, address) {
    if (!at(id)) return null;
    const rows = await read(
      q.ofToken.all(low(address)).filter((l) => l.chain_id === id),
      5 * MIN
    );
    const t = Math.floor(now() / 1000);
    const left = rows.map((l) => ({ l, raw: BigInt(l.amount) - L.released(plain(l), t) })).filter((x) => x.raw > 0n);
    if (!left.length) return null;
    const what = await thing(id, address);
    if (!what || what.supply === '0') return null;
    const sum = left.reduce((n, x) => n + x.raw, 0n);
    return {
      share: Number((sum * 1_000_000n) / BigInt(what.supply)) / 1e4,
      until: Math.max(...left.map((x) => x.l.until_at)),
      next: Math.min(...left.map((x) => (L.next(plain(x.l), t) || { at: x.l.until_at }).at)),
      count: left.length,
      n: left.sort((a, b) => (b.raw > a.raw ? 1 : -1))[0].l.n,
    };
  }

  // ---- the questions of the pages ----
  const views = limiter(120, MIN);
  const sends = limiter(30, 10 * MIN);
  const slow = (req, res, next) => {
    const k = req.user ? `u${rootOf(req.user)}` : place(req);
    if (!views.check(k)) return fail(res, 429, 'Too many requests. Wait a minute.');
    views.hit(k);
    res.set('Cache-Control', 'no-store');
    return next();
  };
  const nets = () =>
    on().map((id) => {
      const c = chainById(id);
      return { chainId: id, name: c.name, contract: at(id), explorer: c.explorer || '', symbol: c.symbol, rpc: PUBLIC[id] || null };
    });
  const isA = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || '')) && !/^0x0{40}$/.test(a);
  app.get('/api/locks', needUser, slow, async (req, res) => {
    const a = req.account;
    const list = await read(q.mine.all(a.id));
    return res.json({
      on: !!on().length,
      canOpen: may(a),
      evm: !!req.user.address,
      networks: nets(),
      locks: await full(list, a),
      now: Math.floor(now() / 1000),
    });
  });
  /** the locks that an address made or receives, for a wallet connected from outside: all of this is public on the blockchain */
  app.get('/api/locks/by', slow, async (req, res) => {
    const w = String(req.query.wallet || '');
    if (!isA(w)) return fail(res, 400, 'This is not an address.');
    return res.json({ locks: await full(await read(q.byWallet.all(low(w)), 4000), null) });
  });
  app.get('/api/locks/config', slow, (req, res) =>
    res.json({ on: !!on().length, canOpen: may(req.account), networks: nets(), now: Math.floor(now() / 1000) })
  );
  /** what this lock will cost: for the account, or for the address of a connected wallet */
  app.get('/api/locks/terms', slow, async (req, res) => {
    const id = Number(req.query.chain);
    if (!at(id) || !may(req.account)) return fail(res, 404, 'The token locker is not open here yet.');
    const w = String(req.query.wallet || '');
    const own =
      req.user &&
      (!w ||
        (req.account &&
          holder()
            .ownersOf(req.user)
            .some((x) => same(x, w))))
        ? holder().ownersOf(req.user)
        : isA(w)
          ? [low(w)]
          : [];
    return res.json(
      await terms(
        id,
        own,
        req.account &&
          own.length &&
          holder()
            .ownersOf(req.user)
            .some((x) => same(x, own[0]))
          ? req.account.id
          : null
      )
    );
  });
  /** a token someone wants to lock: what it is, how much of it this wallet has, and what its creator can still do */
  app.get('/api/locks/token', slow, async (req, res) => {
    const id = Number(req.query.chain);
    const a = String(req.query.address || '');
    const w = String(req.query.wallet || '');
    if (!at(id) || !isA(a)) return fail(res, 400, 'This is not the address of a token.');
    try {
      const t = await thing(id, a);
      if (!t) return fail(res, 404, 'There is no token at this address, on this network.');
      const [b] = isA(w) ? await ask(id, [[a, TOKEN, 'balanceOf', [w]]]) : [null];
      return res.json({ ...t, balance: b === null || b === undefined ? null : String(b) });
    } catch {
      return fail(res, 503, 'The network did not answer. Try again in a moment.');
    }
  });
  app.get('/api/locks/risks', slow, async (req, res) => {
    const a = String(req.query.address || '');
    if (!isA(a)) return fail(res, 400, 'This is not the address of a token.');
    return res.json({ notes: await risks(a) });
  });
  /** the tokens of the wallet in use, on these networks */
  async function tokensOf(user, ids) {
    const out = [];
    if (user.address)
      await Promise.all(
        ids.map(async (id) => {
          const r = await holdings(chainById(id), user.address, user.id).catch(() => null);
          for (const x of (r && r.assets) || [])
            if (x.token && isA(x.token) && x.balance && x.balance !== '0') {
              const ad = AD.test(x.symbol || '') || AD.test(x.name || '');
              out.push({
                chainId: id,
                address: getAddress(low(x.token)),
                symbol: ad ? 'TOKEN' : clean(x.symbol) || 'TOKEN',
                name: ad ? '' : clean(x.name || '').slice(0, 40),
                decimals: x.decimals,
                balance: String(x.balance),
              });
            }
        })
      );
    return out.slice(0, 200);
  }
  app.get('/api/locks/tokens', needUser, slow, async (req, res) => res.json({ tokens: await tokensOf(req.user, on()) }));
  /** a transaction about to leave for the network. Announced before, so that nothing is lost if the page closes. Nothing here is believed: the network is read (arrive) */
  app.post('/api/locks/sent', slow, async (req, res) => {
    const b = req.body || {};
    const id = Number(b.chainId);
    const k = req.user ? `u${rootOf(req.user)}` : place(req);
    if (!at(id) || !/^0x[0-9a-f]{64}$/.test(low(b.hash)))
      return fail(res, 400, 'This lock could not be announced. Reload the page and try again.');
    if (!may(req.account)) return fail(res, 403, 'No new lock can be opened for now. The existing ones do not depend on us.');
    if (!sends.check(k)) return fail(res, 429, 'Too many requests. Wait a few minutes.');
    sends.hit(k);
    const owners = req.user ? holder().ownersOf(req.user) : isA(b.wallet) ? [low(b.wallet)] : [];
    const free = req.user ? (await holds(owners)) === true : false;
    q.send.run(id, low(b.hash), req.user ? req.user.id : null, L.WHY.includes(b.why) ? b.why : null, free ? 1 : 0, now());
    return res.json({ ok: true }); // a wallet from outside is read again when the lock is there: anyone could name a rich address here
  });
  app.get('/api/locks/sent', slow, async (req, res) => {
    const s = q.sent.get(Number(req.query.chain), low(req.query.hash));
    if (!s) return fail(res, 404, 'Not found.');
    const state = s.state === 'sent' ? await arrive(s).catch(() => 'sent') : s.state;
    return res.json({ state, locks: state === 'ok' ? q.ofHash.all(s.chain_id, s.hash).map((l) => l.n) : [] });
  });
  app.get('/api/locks/find', slow, async (req, res) => {
    const m = /0x[0-9a-fA-F]{40}/.exec(String(req.query.token || ''));
    if (!m || !isA(m[0])) return fail(res, 400, 'Paste the contract address of the token.');
    try {
      return res.json(await ofToken(m[0]));
    } catch {
      return fail(res, 503, 'The network did not answer. Try again in a moment.');
    }
  });
  app.get('/api/locks/of/:n', slow, async (req, res) => {
    const l = /^\d{1,12}$/.test(req.params.n) && q.get.get(Number(req.params.n));
    if (!l) return fail(res, 404, 'There is no lock with this number.');
    const [r] = await read([l], req.query.fresh ? -1 : 4000);
    const t = await thing(r.chain_id, r.token).catch(() => null);
    const v = view(r, t, req.account);
    let offered = null;
    try {
      const [o] = await ask(r.chain_id, [[at(r.chain_id), ABI, 'offered', [r.id]]]);
      offered = o && !same(o, L.COIN) ? o : null;
    } catch {
      /* asked again at the next look */
    }
    const rows = q.ofToken.all(r.token).filter((x) => x.chain_id === r.chain_id && x.n !== r.n && x.claimed !== x.amount);
    const sum = rows.reduce((n, x) => n + BigInt(x.amount) - BigInt(x.claimed), 0n);
    return res.json({
      ...v,
      offered,
      others: {
        count: rows.length,
        amount: String(sum),
        list: rows
          .slice(0, 8)
          .map((x) => ({
            n: x.n,
            amount: x.amount,
            claimed: x.claimed,
            from: x.from_at,
            until: x.until_at,
            first: x.first,
            parts: x.parts,
            why: x.why,
          })),
      },
    });
  });

  // ---- messages, and what is new ----
  async function care() {
    for (const s of q.waiting.all()) await arrive(s).catch(() => {});
    const t = Math.floor(now() / 1000);
    for (const l of await read(q.oldest.all(), 10 * MIN)) {
      const x = plain(l);
      const free = L.due(x, t);
      if (free === 0n || (t < l.until_at && free * 100n < BigInt(l.amount))) continue;
      const step = l.from_at === l.until_at || t >= l.until_at ? l.until_at : L.released(x, t) === 0n ? 0 : Math.floor(t / (30 * 86400));
      /* a message at the end, and at most one a month on the way */ if (!step || l.told >= step) continue;
      q.told.run(step, l.n);
      const u = q.who.get(l.who);
      const what = await thing(l.chain_id, l.token).catch(() => null);
      if (!u || !what || what.ad || what.fake) continue;
      if (!what.sure && !same(l.by_who, l.who) && !names.of(rootOf(u), l.by_who)) continue;
      /* an unknown token sent by a stranger: it waits on the page, and bothers nobody */ await tell(
        u.id,
        'lock_free',
        { amount: `${nice(free, what.decimals)} ${what.symbol}` },
        `/app/locks?n=${l.n}`
      ).catch(() => {});
    }
  }
  let busy = false;
  const tick = async () => {
    if (busy || !on().length) return;
    busy = true;
    try {
      await care();
    } finally {
      busy = false;
    }
  };
  if (!noTimers)
    setInterval(() => {
      tick().catch(() => {});
    }, 20_000).unref();
  const sums = () => ({
    on: on().map((id) => chainById(id).name),
    usd: COST,
    free: FREE,
    unpaid: q.unpaid.get().n,
    nets: q.sums
      .all()
      .map((r) => ({ network: (chainById(r.chain_id) || {}).name || `Network ${r.chain_id}`, free: !!r.free, sends: r.sends, locks: r.n })),
  });
  /** the title of the page of a lock, for the preview of its link. Read from what we have at hand: a page never waits for the network */
  async function title(n) {
    const l = /^\d{1,12}$/.test(String(n)) && q.get.get(Number(n));
    if (!l) return null;
    const t = await Promise.race([
      thing(l.chain_id, l.token).catch(() => null),
      new Promise((ok) => {
        setTimeout(() => ok(null), 1500).unref();
      }),
    ]);
    return { n: l.n, lock: plain(l), token: t, network: (chainById(l.chain_id) || {}).name || '' };
  }
  /** what the picture of a lock says (lib/card.js), or null when there is no such lock */
  async function card(n) {
    const x = await title(n);
    if (!x) return null;
    const { lock: l, token: t } = x;
    const at0 = Math.min(l.made, l.from);
    const at1 = Math.floor(now() / 1000);
    const d = new Date(l.until * 1000).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
    const whole = t ? BigInt(l.amount) / 10n ** BigInt(t.decimals) : null;
    const share = t && t.supply !== '0' ? L.share(l.amount, t.supply) : null;
    return {
      amount: whole === null ? '' : whole > 0n ? whole.toLocaleString('en-US') : '< 1',
      symbol: t && !t.ad && !t.fake ? t.symbol : 'tokens',
      share: share ? `${share} of all the tokens that exist` : null,
      when: at1 >= l.until ? `Unlocked since ${d}` : l.from === l.until ? `Locked until ${d}` : `Little by little until ${d}`,
      link: `fortwallet.app/lock/${x.n}`,
      done: (at1 - at0) / (l.until - at0 || 1),
    };
  }
  return {
    on,
    card,
    tick,
    arrive,
    ask,
    adoptAll,
    holds,
    risks,
    tokensOf,
    cost: () => ({ usd: COST, to: payTo }),
    ways,
    terms,
    thing,
    summary,
    sums,
    title,
    at,
    /** the locks of a token that belong to these addresses, for lib/holder.js: each is read again there */ of: (chainId, address, list) =>
      at(chainId)
        ? list
            .flatMap((a) => q.ofWho.all(chainId, low(address), low(a)))
            .filter((l) => l.claimed !== l.amount)
            .map((l) => ({ contract: shops[chainId], id: l.id }))
        : [],
  };
}
module.exports = { mountLocks, contracts, TO, FAMOUS };
