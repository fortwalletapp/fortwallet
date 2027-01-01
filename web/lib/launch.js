'use strict';
// Tokens launched with Fort Wallet (evm/src/FortLaunch.sol, public/js/launchlib.js). This is the server's side. The token, its market and the shares are on the network, out of our reach:
// nothing here can take a token, its liquidity, or the money of a creator. What this file keeps is what a contract cannot say well: the picture, the words and the links.
//   - A launch begins with a draft: the address of its page (/t/<number>.json) is written in the token for ever, so it exists before the token does.
//   - A launch costs the same as a lock ($4 in the coin of the network, paid by the very transaction that launches), and nothing for those who hold the platform's token (lib/locks.js).
//     A token launched with neither works all the same: it has no page here.
//   - Anyone can report a page. The owner of the site can hide it: its picture and its words disappear, the token stays, as it must.
//   - What a creator chose (starting value, opening, first minutes, shares, tokens set aside) is read in what the contract wrote, never in what the page said. The page only names the lines.
//   - The creator can add a link that was missing, and write news under the token. What was written on the first day never changes.
//   - A token can also open at one price, the same for everybody (evm/src/FortFair.sol, LAUNCH_FAIR={"4663":"0x..."}): it is kept here like the others, and lib/fair.js follows what people put in.
// Off until LAUNCH={"4663":"0x..."} is in web/.env. LAUNCH_OLD: the same, for a contract that this one replaced: its tokens keep their page, and their creators are paid there. LAUNCH_OPEN=0 stops new launches from this site; what exists never depends on us.
const crypto = require('node:crypto');
const { Interface, getAddress } = require('ethers');
const L = require('../public/js/launchlib');
const F = require('../public/js/fairlib');
const { makeFair } = require('./fair');
const { contracts } = require('./locks');
const { makeNames, rootOf } = require('./wallets');
const { tidy: cleanPhoto } = require('./photo');
const { AD } = require('./cleanup');
const { bare } = require('./lookalike');
const ABI = new Interface(L.ABI);
const FAIR = new Interface(F.ABI);
const POOL = new Interface(['function slot0() view returns (uint160 sqrt,int24 tick,uint16 a,uint16 b,uint16 c,uint8 fee,bool free)']);
const { low, same } = L;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const FAMOUS = new Set(
  [
    'USDT',
    'USDC',
    'USDG',
    'USDE',
    'DAI',
    'TETHER',
    'USDCOIN',
    'ETH',
    'WETH',
    'ETHER',
    'ETHEREUM',
    'BTC',
    'WBTC',
    'BITCOIN',
    'SOL',
    'SOLANA',
    'BNB',
    'WBNB',
    'BINANCE',
    'XRP',
    'RIPPLE',
    'DOGE',
    'DOGECOIN',
    'SHIB',
    'SHIBAINU',
    'PEPE',
    'TRUMP',
    'HOOD',
    'ROBINHOOD',
    'COINBASE',
    'UNISWAP',
    'METAMASK',
    'PHANTOM',
    'CLAUDE',
    'ANTHROPIC',
  ].map(bare)
);
const OURS = /^(the)?f[o0]r+t+(w[a4][l1i]+[e3]t|t[o0]k[e3]n|c[o0][i1]n|tr[a4]d[e3]|p[a4]d|[l1i][a4]unch|b[e3]t|app)?$/;
const OFFICIAL = /official|support|helpdesk|customer|giveaway|presale|refund|recovery/i;
const RUDE = /n[i1]gg|f[a4]gg|k[i1]ke|h[i1]tler|naz[i1]|\br[a4]p(e|i)|cunt|ch[i1]nk|tr[a4]nn|p[e3]d[o0]|porn|jeet|\bisis\b|child|suicid/i;

function mountLaunch(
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
    locks,
    market = () => null,
    photoOf = () => null,
    nameOf = () => null,
    ours = () => null,
    isAdmin = () => false,
    needAdmin,
    place,
    tell = async () => {},
    site = () => 'https://www.fortwallet.app',
    fetchImpl = null,
    log = () => {},
    counter = () => null,
    used = () => {} /* lib/doors.js: one free try of this section is used */,
    tied = async () => null /* lib/market/bundle.js: which wallets look like one person */,
    env = process.env,
    now = () => Date.now(),
    noTimers,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS launches ( id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, who TEXT NOT NULL, chain_id INTEGER NOT NULL, name TEXT NOT NULL, symbol TEXT NOT NULL, words TEXT NOT NULL, links TEXT NOT NULL, photo BLOB, uri TEXT NOT NULL, state TEXT NOT NULL, free INTEGER NOT NULL DEFAULT 0, hash TEXT, token TEXT, pool TEXT, creator TEXT, spent TEXT, bought TEXT, until_at INTEGER NOT NULL DEFAULT 0, lock_n INTEGER, made INTEGER, hidden INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, shop TEXT, tag TEXT, opts TEXT, labels TEXT );
    CREATE UNIQUE INDEX IF NOT EXISTS launches_token ON launches(chain_id, token) WHERE token IS NOT NULL; CREATE INDEX IF NOT EXISTS launches_made ON launches(made) WHERE state = 'on'; CREATE INDEX IF NOT EXISTS launches_user ON launches(user_id);
    CREATE TABLE IF NOT EXISTS launch_reports ( launch TEXT NOT NULL REFERENCES launches(id) ON DELETE CASCADE, who TEXT NOT NULL, reason TEXT NOT NULL, words TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (launch, who) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS launch_news ( n INTEGER PRIMARY KEY, launch TEXT NOT NULL REFERENCES launches(id) ON DELETE CASCADE, words TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL ); CREATE INDEX IF NOT EXISTS launch_news_of ON launch_news(launch, at);
    CREATE TABLE IF NOT EXISTS launch_people ( launch TEXT NOT NULL REFERENCES launches(id) ON DELETE CASCADE, who TEXT NOT NULL, PRIMARY KEY (launch, who) ) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS launch_people_who ON launch_people(who);
    CREATE TABLE IF NOT EXISTS launch_wait ( launch TEXT NOT NULL REFERENCES launches(id) ON DELETE CASCADE, who INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (launch, who) ) WITHOUT ROWID; /* who asked to be told before it opens */`);
  {
    const has = new Set(
      db
        .prepare('PRAGMA table_info(launches)')
        .all()
        .map((c) => c.name)
    );
    for (const c of ['shop', 'tag', 'opts', 'labels']) if (!has.has(c)) db.exec(`ALTER TABLE launches ADD COLUMN ${c} TEXT`);
  } // state: 'draft', 'sent', 'on', 'failed', 'unpaid'
  const shops = contracts(env.LAUNCH);
  const olds = contracts(env.LAUNCH_OLD);
  const fairs = contracts(env.LAUNCH_FAIR);
  const OLD = new Interface(['function places(address token) view returns (address creator,address pool)']);
  const openToAll = env.LAUNCH_OPEN !== '0';
  const FAMILY = 'SELECT id FROM users WHERE id = ?1 OR parent_id = ?1';
  const MYNE = "SELECT LOWER(address) a FROM users WHERE (id = ?1 OR parent_id = ?1) AND address != ''";
  const COLS =
    'id, user_id, who, chain_id, name, symbol, words, links, uri, state, free, hash, token, pool, creator, spent, bought, until_at, lock_n, made, hidden, at, shop, tag, opts, labels';
  const q = {
    draft: db.prepare(
      "INSERT INTO launches (id, user_id, who, chain_id, name, symbol, words, links, photo, uri, state, at, shop, tag, labels) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)"
    ),
    get: db.prepare(`SELECT ${COLS} FROM launches WHERE id = ?`),
    photo: db.prepare('SELECT photo, hidden FROM launches WHERE id = ?'),
    sent: db.prepare(
      "UPDATE launches SET state = 'sent', hash = ?, free = ?, at = ? WHERE id = ? AND state IN ('draft', 'sent', 'failed')"
    ),
    end: db.prepare('UPDATE launches SET state = ? WHERE id = ?'),
    on: db.prepare(
      "UPDATE launches SET state = 'on', token = ?, pool = ?, creator = ?, spent = ?, bought = ?, until_at = ?, lock_n = ?, made = ?, opts = ? WHERE id = ?"
    ),
    byToken: db.prepare(`SELECT ${COLS} FROM launches WHERE chain_id = ? AND token = ? AND state = 'on'`),
    waiting: db.prepare(`SELECT ${COLS} FROM launches WHERE state = 'sent' ORDER BY at DESC LIMIT 40`),
    old: db.prepare("DELETE FROM launches WHERE state IN ('draft', 'failed') AND at < ?"),
    mine: db.prepare(
      `SELECT ${COLS} FROM launches WHERE state IN ('sent', 'on', 'unpaid') AND (user_id IN (${FAMILY}) OR creator IN (${MYNE}) OR id IN (SELECT launch FROM launch_people WHERE who IN (${MYNE}))) ORDER BY at DESC LIMIT 60`
    ),
    person: db.prepare('INSERT OR IGNORE INTO launch_people (launch, who) VALUES (?, ?)'),
    newest: db.prepare(`SELECT ${COLS} FROM launches WHERE state = 'on' AND hidden = 0 ORDER BY made DESC LIMIT ?`),
    all: db.prepare(`SELECT ${COLS} FROM launches WHERE state = 'on' ORDER BY made DESC LIMIT 500`),
    own: db.prepare(MYNE),
    today: db.prepare(
      `SELECT COUNT(*) n FROM launches WHERE state IN ('sent', 'on') AND at > ? AND user_id IN (SELECT id FROM users WHERE id = ? OR parent_id = ?)`
    ),
    twins: db.prepare("SELECT COUNT(*) n FROM launches WHERE state = 'on' AND chain_id = ? AND symbol = ? COLLATE NOCASE"),
    report: db.prepare(
      'INSERT INTO launch_reports (launch, who, reason, words, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(launch, who) DO UPDATE SET reason = excluded.reason, words = excluded.words, at = excluded.at'
    ),
    reports: db.prepare('SELECT reason, words, at FROM launch_reports WHERE launch = ? ORDER BY at DESC LIMIT 20'),
    counted: db.prepare('SELECT launch, COUNT(*) n, MAX(at) at FROM launch_reports GROUP BY launch'),
    hide: db.prepare('UPDATE launches SET hidden = ? WHERE id = ?'),
    bought: db.prepare('UPDATE launches SET spent = ?, bought = ? WHERE id = ?'),
    locked: db.prepare('UPDATE launches SET lock_n = ? WHERE id = ?'),
    heal: db.prepare('DELETE FROM launch_reports WHERE launch = ?'),
    pass: db.prepare('UPDATE launches SET creator = ? WHERE id = ?'),
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    root: db.prepare("SELECT id, parent_id FROM users WHERE address = ? COLLATE NOCASE AND address != ''"),
    news: db.prepare('SELECT n, words, hidden, at FROM launch_news WHERE launch = ? ORDER BY at DESC LIMIT 30'),
    addNews: db.prepare('INSERT INTO launch_news (launch, words, at) VALUES (?, ?, ?)'),
    newsToday: db.prepare('SELECT COUNT(*) n FROM launch_news WHERE launch = ? AND at > ?'),
    hideNews: db.prepare('UPDATE launch_news SET hidden = ? WHERE n = ?'),
    links: db.prepare('UPDATE launches SET links = ? WHERE id = ?'),
    wait: db.prepare('INSERT OR IGNORE INTO launch_wait (launch, who) VALUES (?, ?)'),
    unwait: db.prepare('DELETE FROM launch_wait WHERE launch = ? AND who = ?'),
    waits: db.prepare('SELECT 1 FROM launch_wait WHERE launch = ? AND who = ?'),
    waited: db.prepare('SELECT COUNT(*) n FROM launch_wait WHERE launch = ?'),
    waiters: db.prepare('SELECT who FROM launch_wait WHERE launch = ?'),
    served: db.prepare('DELETE FROM launch_wait WHERE launch = ?'),
    opening: db.prepare(`SELECT ${COLS} FROM launches WHERE state = 'on' AND id IN (SELECT launch FROM launch_wait)`),
  };
  const names = makeNames(db);
  const at = (id) => (Object.hasOwn(shops, id) && chainById(id) ? shops[id] : null);
  /** the contract of a token: the one of today, the one that it replaced, or the one of the openings at one price */ const shopOf = (d) =>
    !at(d.chain_id)
      ? null
      : d.shop
        ? same(d.shop, shops[d.chain_id]) || same(d.shop, olds[d.chain_id]) || same(d.shop, fairs[d.chain_id])
          ? d.shop
          : null
        : olds[d.chain_id] || shops[d.chain_id];
  const isFair = (d) => !!d.shop && same(d.shop, fairs[d.chain_id]);
  const isOld = (d) => !isFair(d) && !same(shopOf(d), shops[d.chain_id]);
  const atFair = (id) => (at(id) && Object.hasOwn(fairs, id) ? fairs[id] : null);
  const abiOf = (d) => (isFair(d) ? FAIR : isOld(d) ? OLD : ABI);
  const on = () => Object.keys(shops).map(Number).filter(at);
  const may = (account) => !!on().length && (openToAll || (account && isAdmin(account)));
  const rpc = (id, m, p, ms = 9000) => RPC.call(chainById(id), m, p, ms);
  const ask = (id, calls) => locks.ask(id, calls);

  // ---- what may be written ----
  /** a name that passes for a famous token, for ours or for a service, or that insults. null: nothing wrong */
  function refused(name, symbol) {
    for (const x of [name, symbol]) {
      const b = bare(x);
      const plain = low(x).replace(/[^a-z0-9]/g, '');
      if (OURS.test(plain) || OURS.test(b) || (ours() && bare(ours().symbol) === b))
        return 'This name looks like ours. Choose another one.';
      if (FAMOUS.has(b)) return 'This is the name of a famous token or company. Choose another one.';
      if (AD.test(x) || OFFICIAL.test(x)) return 'A name cannot be an advertisement, or pass for a service.';
      if (RUDE.test(x) || RUDE.test(b)) return 'This name is not accepted here.';
    }
    return null;
  }
  const plainWords = (s) =>
    String(s || '')
      .normalize('NFKC')
      .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff<>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 280);
  const secret = (s) => /\b(?:[a-z]{3,8}\s+){11,}[a-z]{3,8}\b/.test(low(s)) && !/[.,!?]/.test(s); // twelve words in a row: perhaps the ones of a wallet, that must never be published

  // ---- what the network says ----
  const kept = new Map();
  const pools = new Map();
  /** the transaction that a page announced: what it really did. Only what the contract wrote counts. -> the state */
  async function arrive(d) {
    const shop = shopOf(d);
    if (!shop) return d.state;
    const r = await rpc(d.chain_id, 'eth_getTransactionReceipt', [d.hash]).catch(() => undefined);
    if (r === undefined) return 'sent';
    const end = (s) => {
      q.end.run(s, d.id);
      return s;
    };
    if (!r) return now() - d.at > HOUR ? end('failed') : 'sent';
    if (r.status === '0x0') return end('failed');
    const logs = (r.logs || [])
      .filter((l) => same(l.address, shop))
      .map((l) => {
        try {
          return (isFair(d) ? FAIR : ABI).parseLog(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    const born = logs.find((x) => x.name === (isFair(d) ? 'Announced' : 'Launched') && x.args.uri === d.uri);
    if (!born) return end('failed');
    const a = born.args;
    const by = low(a.creator);
    const u = d.user_id ? q.user.get(d.user_id) : null;
    const mine = !!u && q.own.all(rootOf(u)).some((x) => x.a === by);
    if (!mine || a.name !== d.name || a.symbol !== d.symbol) return end('failed');
    const cost = locks.cost();
    let good = !cost.usd || !!d.free;
    const paid = logs
      .filter((x) => x.name === 'Paid' && same(x.args.token, a.token) && same(x.args.to, cost.to))
      .reduce((n, x) => n + x.args.amount, 0n);
    if (!good && paid > 0n) {
      const w = (await locks.ways(d.chain_id)).find((x) => x.coin);
      if (!w) return 'sent';
      good = paid * 100n >= BigInt(w.raw) * 85n;
    }
    if (!good) {
      const h = await locks.holds(holder().ownersOf(u), true);
      if (h === null) return 'sent';
      good = h;
    }
    if (!good && counter()) good = counter().use(rootOf(u), 'launch', d.id);
    if (!good) return end('unpaid');
    let list = [];
    let n = null;
    try {
      list = await locks.adoptAll({ chainId: d.chain_id, hash: d.hash, receipt: r, by: shop, userId: u.id });
    } catch {
      return 'sent';
    }
    const of = (name) => logs.find((x) => x.name === name && same(x.args.token, a.token));
    const fair = isFair(d);
    const kept_ = of('Kept');
    if (!fair && Number(a.until) && list.length) n = list[list.length - 1].n;
    const rules = fair ? born : of('Rules');
    const shared = of('Shared');
    const aside = of('SetAside');
    const first = aside ? Number(aside.args.lock) : 0;
    const opts = rules
      ? {
          ...(fair
            ? {
                fair: {
                  from: Number(a.from),
                  until: Number(a.until),
                  least: Number(a.least),
                  keep: kept_ ? { from: Number(kept_.args.from), until: Number(kept_.args.until), parts: Number(kept_.args.parts) } : null,
                },
                opens: Number(a.until),
                calm: 0,
                most: 0,
              }
            : {
                size: Number(rules.args.size),
                opens: Number(rules.args.opens),
                calm: Number(rules.args.calm),
                most: Number(rules.args.most),
              }),
          back: Number(rules.args.back),
          people: shared ? shared.args.people.map((x) => ({ to: low(x.to), part: Number(x.part) })) : [],
          asides: aside
            ? list
                .filter((x) => x.id >= first && x.id < first + Number(aside.args.locks))
                .map((x) => ({
                  to: x.to,
                  part: Number(BigInt(x.amount) / 10n ** 23n),
                  from: x.from,
                  until: x.until,
                  parts: x.parts,
                  lock: x.n,
                }))
            : [],
        }
      : null;
    const b = await rpc(d.chain_id, 'eth_getBlockByNumber', [r.blockNumber, false]).catch(() => null);
    q.on.run(
      low(a.token),
      low(a.pool),
      by,
      fair ? '0' : String(a.spent),
      fair ? '0' : String(a.bought),
      fair ? (kept_ ? Number(kept_.args.until) : 0) : Number(a.until),
      n,
      b ? Number(b.timestamp) * 1000 : now(),
      opts ? JSON.stringify(opts) : null,
      d.id
    );
    for (const x of opts ? opts.people : []) q.person.run(d.id, x.to);
    if (fair) {
      live.born(d.id, Number(r.blockNumber));
      await live.fresh(q.get.get(d.id), 0).catch(() => {});
    }
    kept.clear();
    pools.clear();
    used(rootOf(u), 'launch', d.id);
    return 'on';
  }
  /** the price in the pool of a token at this moment, in coins, and the coins that are in it */
  async function pool(d) {
    if (isFair(d) && !live.isOpen(d)) return null;
    const k = d.token;
    const h = pools.get(k);
    if (h && now() - h.at < 4000) return h.v;
    const [s, w] = await ask(d.chain_id, [
      [d.pool, POOL, 'slot0'],
      [wrapped(d.chain_id), HELD, 'balanceOf', [d.pool]],
    ]);
    const v = s ? { px: L.priceOf(s.sqrt), coins: w ? Number(w) / 1e18 : 0 } : null;
    const least = isFair(d) ? 0 : L.priceOf(L.STARTS[(optsOf(d) || { size: L.SIZE }).size]);
    if (v && !(v.px >= least)) v.px = least;
    /* somebody can push the price of an empty pool anywhere, for nothing */ if (pools.size > 3000) pools.clear();
    pools.set(k, { at: now(), v });
    return v;
  }
  const HELD = new Interface(['function balanceOf(address) view returns (uint256)']);
  const coins = new Map();
  const wrapped = (id) => coins.get(id);
  const ready = async () => {
    for (const id of on())
      if (!coins.has(id)) {
        const [w] = await ask(id, [[at(id), ABI, 'wrapped']]).catch(() => [null]);
        if (w) coins.set(id, getAddress(low(w)));
      }
  };
  const optsOf = (d) => {
    try {
      return d.opts ? JSON.parse(d.opts) : null;
    } catch {
      return null;
    }
  };
  const linksOf = (d) => {
    const l = JSON.parse(d.links);
    return L.LINKS.filter((k) => l[k]).map((k) => ({ kind: k, url: l[k], host: new URL(l[k]).hostname.replace(/^www\./, '') }));
  };
  /** what the trading pages need of a token that the lists of the market do not know yet: { pool, born, symbol, name, links, px (dollars), liq } or null */
  async function fresh(id, token) {
    const d = q.byToken.get(Number(id), low(token));
    if (!d) return null;
    await ready();
    const [p, usd] = await Promise.all([pool(d).catch(() => null), coinUsd(chainById(d.chain_id)).catch(() => null)]);
    if (!p || !(usd > 0)) return null;
    const px = p.px * usd;
    return {
      pool: d.pool,
      born: isFair(d) ? live.openedAt(d) || d.made : d.made,
      symbol: d.symbol,
      name: d.name,
      links: d.hidden ? [] : linksOf(d),
      usd: px,
      cap: px * 1e9,
      liq: p.coins * usd,
      quote: wrapped(d.chain_id),
    };
  }
  /** for the safety check and the analysis: { url, share: % that the creator bought first, until, lock } or null */
  function facts(id, token) {
    const d = q.byToken.get(Number(id), low(token));
    return d
      ? {
          made: d.made,
          share: Number((BigInt(d.bought) * 1_000_000n) / L.SUPPLY) / 1e4,
          until: d.until_at,
          lock: d.lock_n,
          opts: optsOf(d),
          ...(isFair(d) ? { fair: live.short(d) } : {}),
        }
      : null;
  }

  /** the rule of its first minutes while it holds: { opens, calm } in seconds, { most } in ten-thousandths; or null */
  const rule = (id, token) => {
    const d = q.byToken.get(Number(id), low(token));
    const o = d && optsOf(d);
    if (o && o.fair)
      return live.isOpen(d) ? null : { opens: Math.max(o.fair.until, Math.floor(now() / 1000) + 60), calm: Infinity, most: 0, fair: true };
    return o && o.calm > now() / 1000 ? { opens: o.opens || 0, calm: o.calm, most: o.most } : null;
  };
  /** the same once it is open, with the most that a wallet can hold when it buys, and what this one has, in units; null: no limit now */
  const room = async (id, token, wallet) => {
    const r = rule(id, token);
    if (!r || r.opens > now() / 1000) return null;
    const [has] = await ask(Number(id), [[low(token), HELD, 'balanceOf', [wallet]]]);
    return { ...r, max: BigInt(r.most) * 10n ** 23n, has: BigInt(has) };
  };

  /** the same, with its market when the lists do not know it yet */
  const known = async (id, token) => {
    const f = facts(id, token);
    return f ? { ...f, now: await fresh(id, token).catch(() => null) } : null;
  };

  // ---- what the pages are given ----
  const personOf = (d) => {
    const u = q.root.get(d.creator);
    const id = u && rootOf(u);
    return id && nameOf(id) ? { name: nameOf(id), photo: photoOf(id) } : null;
  }; // only somebody who chose to show their trades has a name here
  const view = (d, more = {}) => {
    const c = chainById(d.chain_id);
    const f = facts(d.chain_id, d.token);
    return {
      id: d.id,
      chainId: d.chain_id,
      net: c ? c.key : '',
      network: c ? c.name : '',
      explorer: (c && c.explorer) || '',
      token: d.token ? getAddress(d.token) : null,
      name: d.name,
      symbol: d.symbol,
      words: d.hidden ? '' : d.words,
      links: d.hidden ? [] : linksOf(d),
      made: d.made,
      creator: d.creator ? getAddress(d.creator) : null,
      person: d.creator && !d.hidden ? personOf(d) : null,
      share: f ? f.share : null,
      until: d.until_at,
      lock: d.lock_n,
      hidden: !!d.hidden,
      state: d.state,
      tag: d.tag || null,
      opts: named(d),
      ...(isFair(d) ? { fair: live.short(d) } : {}),
      ...more,
    };
  };
  /** the choices of a creator as the contract wrote them, with the names that the creator gave to the lines */
  const named = (d) => {
    const o = optsOf(d);
    if (!o) return null;
    let l = {};
    try {
      l = d.labels ? JSON.parse(d.labels) : {};
    } catch {
      /* no name */
    }
    const put = (list, names_) =>
      list.map((x, i) => ({ ...x, to: getAddress(x.to), ...(!d.hidden && names_ && names_[i] ? { label: names_[i] } : {}) }));
    return { ...o, people: put(o.people, l.people), asides: put(o.asides, l.asides) };
  };
  async function heads(rows) {
    const m = market();
    const by = new Map();
    if (!m) return by;
    for (const id of new Set(rows.map((d) => d.chain_id))) {
      const l = rows.filter((d) => d.chain_id === id).map((d) => d.token);
      const h = await m.feeds.heads(id, l).catch(() => new Map());
      for (const [a, v] of h) by.set(`${id}|${a}`, v);
    }
    return by;
  }
  const numbers = (h) =>
    h
      ? {
          usd: h.usd,
          cap: h.cap,
          vol: h.vol.h24,
          hot: (h.vol.m5 || 0) * 12 + (h.vol.h1 || 0) * 2 + (h.vol.h24 || 0) / 12,
          ch: h.change.h24,
          moves: [h.change.h24, h.change.h6, h.change.h1, h.change.m5],
          buys: h.buys,
          sells: h.sells,
          liq: h.liq,
        }
      : {};

  const lim = {
    look: limiter(120, MIN),
    write: limiter(12, HOUR),
    news: limiter(10, HOUR),
    pic: limiter(400, MIN),
    report: limiter(6, HOUR),
  };
  const pass = (k, req, res, who = place(req)) => {
    if (!lim[k].check(who)) {
      fail(res, 429, 'Too many requests. Wait a little, then try again.');
      return false;
    }
    lim[k].hit(who);
    return true;
  };
  const slow = (req, res, next) => {
    if (!pass('look', req, res)) return undefined;
    res.set('Cache-Control', 'no-store');
    return next();
  };
  const nets = () =>
    on().map((id) => {
      const c = chainById(id);
      return { chainId: id, key: c.key, name: c.name, symbol: c.symbol, contract: at(id), fair: atFair(id), explorer: c.explorer || '' };
    });
  app.get('/api/launch', needUser, slow, async (req, res) => {
    const a = req.account;
    await ready();
    const rows = q.mine.all(a.id).filter((d) => shopOf(d));
    const there = rows.filter((d) => d.state === 'on');
    const hs = await heads(there);
    const own = new Set(q.own.all(a.id).map((x) => x.a));
    const due = new Map();
    for (const id of on()) {
      const l = there.filter((d) => d.chain_id === id);
      if (!l.length) continue;
      const r = await ask(
        id,
        l.flatMap((d) => [
          [shopOf(d), abiOf(d), 'places', [d.token]],
          isOld(d) ? [shopOf(d), OLD, 'places', [d.token]] : [shopOf(d), abiOf(d), 'sharesOf', [d.token]],
        ])
      ).catch(() => []);
      l.forEach((d, i) => {
        const p = r[i * 2];
        const s = r[i * 2 + 1];
        if (!p) return;
        if (isOld(d)) {
          if (low(p.creator) !== d.creator) {
            q.pass.run(low(p.creator), d.id);
            d.creator = low(p.creator);
          }
          due.set(d.id, { shares: [{ i: 0, to: getAddress(low(p.creator)), part: L.WHOLE, mine: own.has(low(p.creator)) }] });
          return;
        }
        due.set(d.id, {
          back: Number(p.back),
          pot: String(p.pot),
          last: Number(p.last),
          shares: (s || [])
            .map((x, k) => ({ i: k, to: getAddress(low(x.to)), part: Number(x.part), mine: own.has(low(x.to)) }))
            .filter((x) => x.part),
        });
      });
    }
    return res.json({
      on: !!on().length,
      canOpen: may(a),
      evm: !!req.user.address,
      networks: nets(),
      start: L.startCap(),
      now: now(),
      ins: live.ofWallets(own).map(({ id, coins: in_ }) => ({ ...view(q.get.get(id)), coins: in_ })),
      mine: rows.map((d) =>
        view(d, {
          contract: shopOf(d),
          old: isOld(d),
          news: q.news.all(d.id).map((x) => ({ n: x.n, words: x.words, at: x.at, hidden: !!x.hidden })),
          ...numbers(hs.get(`${d.chain_id}|${d.token}`)),
          ...(due.get(d.id) || {}),
          forMe: (due.get(d.id) || { shares: [] }).shares.some((x) => x.mine),
          byMe: own.has(d.creator),
          wallet: d.creator && own.has(d.creator) ? names.of(a.id, d.creator) : null,
        })
      ),
    });
  });
  app.get('/api/launch/terms', needUser, slow, async (req, res) => {
    const id = Number(req.query.chain);
    if (!at(id) || !may(req.account)) return fail(res, 404, 'The launchpad is not open here yet.');
    const t = await locks.terms(id, holder().ownersOf(req.user), rootOf(req.user), 'launch');
    const usd = await coinUsd(chainById(id)).catch(() => null);
    return res.json({ ...t, ways: t.ways.filter((w) => w.coin), coin: usd });
  });
  app.post('/api/launch/draft', needUser, async (req, res) => {
    if (!pass('write', req, res, `u${rootOf(req.user)}`)) return undefined;
    const b = req.body || {};
    const id = Number(b.chainId);
    const shop = b.way === 'fair' ? atFair(id) : at(id);
    if (!shop) return fail(res, 404, 'The launchpad is not open here yet.');
    if (!may(req.account)) return fail(res, 403, 'No new token can be launched from here for now.');
    if (!req.user.address) return fail(res, 400, 'This wallet has no address on this network.');
    const w = {
      name: L.tidy(b.name),
      symbol: L.tidy(b.symbol).replace(/^\$/, ''),
      words: plainWords(b.words),
      ...Object.fromEntries(L.LINKS.map((x) => [x, b[x]])),
    };
    const bad = L.wrong(w);
    const k = Object.keys(bad)[0];
    if (k) return res.status(400).json({ error: bad[k], field: k });
    const no = refused(w.name, w.symbol);
    if (no) return res.status(400).json({ error: no, field: 'name' });
    if (secret(w.words))
      return res.status(400).json({ error: 'This looks like the 12 words of a wallet. Never write them anywhere.', field: 'words' });
    if (RUDE.test(w.words)) return res.status(400).json({ error: 'These words are not accepted here.', field: 'words' });
    const root = rootOf(req.user);
    if (q.today.get(now() - DAY, root, root).n >= 5) return fail(res, 429, 'At most 5 launches a day. Come back tomorrow.');
    let photo = null;
    if (typeof b.jpeg === 'string' && b.jpeg.length < 90_000) photo = cleanPhoto(Buffer.from(b.jpeg, 'base64'));
    if (!photo) return res.status(400).json({ error: 'Choose a picture for your token.', field: 'photo' });
    const links = {};
    for (const x of L.LINKS) {
      const u = L.link(x, w[x]);
      if (u) links[x] = u;
    }
    const tag = Object.hasOwn(L.KINDS, b.tag) ? b.tag : null;
    const said = (l, most) =>
      Array.isArray(l)
        ? l.slice(0, most).map((x) => {
            const t = plainWords(x).slice(0, 24);
            return RUDE.test(t) || AD.test(t) ? '' : t;
          })
        : [];
    const labels = { people: said((b.labels || {}).people, L.MOST_PEOPLE), asides: said((b.labels || {}).asides, L.MOST_ASIDES) };
    const key = crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x');
    const uri = `${site()}/t/${key}.json`;
    q.draft.run(
      key,
      req.user.id,
      low(req.user.address),
      id,
      w.name,
      w.symbol,
      w.words,
      JSON.stringify(links),
      photo,
      uri,
      now(),
      low(shop),
      tag,
      JSON.stringify(labels)
    );
    return res.json({ id: key, uri, name: w.name, symbol: w.symbol, contract: shop, twins: q.twins.get(id, w.symbol).n });
  });
  /** a transaction about to leave. Announced before, so that nothing is lost if the page closes. Nothing here is believed: the network is read (arrive) */
  app.post('/api/launch/sent', needUser, slow, async (req, res) => {
    const b = req.body || {};
    const d = q.get.get(String(b.id || ''));
    if (!d || !/^0x[0-9a-f]{64}$/.test(low(b.hash)) || rootOf(q.user.get(d.user_id) || { id: 0 }) !== rootOf(req.user))
      return fail(res, 404, 'Not found.');
    const free = (await locks.holds(holder().ownersOf(req.user), true)) === true;
    q.sent.run(low(b.hash), free ? 1 : 0, now(), d.id);
    return res.json({ ok: true });
  });
  app.get('/api/launch/sent', needUser, slow, async (req, res) => {
    const d = q.get.get(String(req.query.id || ''));
    if (!d || rootOf(q.user.get(d.user_id) || { id: 0 }) !== rootOf(req.user)) return fail(res, 404, 'Not found.');
    const s = d.state === 'sent' ? await arrive(d).catch(() => 'sent') : d.state;
    return res.json({ state: s, ...(s === 'on' ? { it: view(q.get.get(d.id)) } : {}) });
  });
  /** the public list: the newest, those that move now, the most traded, the largest, and those that open later */
  const SORTS = ['new', 'hot', 'vol', 'cap', 'soon', 'fair'];
  async function board(sort) {
    const h = kept.get(sort);
    if (h && now() - h.at < 8000) return h.v;
    await ready();
    const rows = q.newest.all(sort === 'new' ? 90 : 300).filter((d) => shopOf(d));
    const hs = await heads(rows);
    const t = now() / 1000;
    const l0 = rows.map((d) => view(d, numbers(hs.get(`${d.chain_id}|${d.token}`))));
    let l = l0.filter((x) => !(x.fair && x.fair.state === 3));
    const later = (x) => (x.fair ? x.fair.state < 2 : !!(x.opts && x.opts.opens > t));
    if (sort === 'fair') l = l.filter((x) => x.fair && x.fair.state < 2).sort((a, b) => a.fair.until - b.fair.until);
    if (sort === 'soon') l = l.filter(later).sort((a, b) => a.opts.opens - b.opts.opens);
    if (sort === 'hot') l = l.filter((x) => x.hot > 0).sort((a, b) => b.hot - a.hot);
    if (sort === 'vol') l = l.filter((x) => x.vol > 0).sort((a, b) => b.vol - a.vol);
    if (sort === 'cap') l = l.filter((x) => x.cap > 0).sort((a, b) => b.cap - a.cap);
    const v = {
      list: l.slice(0, 60),
      count: db.prepare("SELECT COUNT(*) n FROM launches WHERE state = 'on'").get().n,
      soon: l0.filter(later).length,
      fair: l0.filter((x) => x.fair && x.fair.state < 2).length,
      one: on().some(atFair),
    };
    kept.set(sort, { at: now(), v });
    return v;
  }
  app.get('/api/launch/list', slow, async (req, res) => {
    const s = SORTS.includes(req.query.sort) ? String(req.query.sort) : 'new';
    if (!on().length) return res.json({ list: [], count: 0, soon: 0, fair: 0 });
    return res.json(await board(s));
  });

  // ---- the tokens that open at one price: what people put in, until it opens ----
  const live = makeFair(app, {
    db,
    ask,
    rpc,
    chainById,
    coinUsd,
    slow,
    fail,
    tied,
    tell,
    now,
    shopOf,
    optsOf,
    waiters: (id) => q.waiters.all(id).map((x) => x.who),
    served: (id) => q.served.run(id),
    onOpen: (d, x) => {
      q.bought.run(String(x.spent), String(x.bought), d.id);
      kept.clear();
      pools.clear();
    },
    onGiven: async (d, hash) => {
      const r = await rpc(d.chain_id, 'eth_getTransactionReceipt', [hash]);
      const l = r ? await locks.adoptAll({ chainId: d.chain_id, hash, receipt: r, by: shopOf(d), userId: d.user_id }) : [];
      const x = l.find((y) => y.to === d.creator);
      if (x && x.n) q.locked.run(x.n, d.id);
    },
    rows: () => q.all.all().filter((d) => shopOf(d) && isFair(d)),
    get: (id) => {
      const d = q.get.get(id);
      return d && d.state === 'on' && shopOf(d) ? d : null;
    },
    byToken: (id, a) => {
      const d = q.byToken.get(id, a);
      return d && shopOf(d) && isFair(d) ? d : null;
    },
  });

  // ---- the last purchases and sales of all the tokens launched here, as they happen. Read on the network while somebody looks ----
  const SWAP = new Interface([
    'event Swap(address indexed sender,address indexed recipient,int256 a,int256 b,uint160 sqrt,uint128 liquidity,int24 tick)',
  ]);
  const SEEN = SWAP.getEvent('Swap').topicHash;
  const flow = new Map(); /* chain -> { block, at, list, busy } */
  async function pulse(id) {
    const f = flow.get(id) || { block: 0, at: 0, list: [], busy: null };
    flow.set(id, f);
    if (f.busy) return f.busy;
    if (now() - f.at < 3500) return f.list;
    f.at = now();
    const job = (async () => {
      const rows = q.newest.all(200).filter((d) => d.chain_id === id && d.pool);
      if (!rows.length) return f.list;
      const by = new Map(rows.map((d) => [d.pool, d]));
      const head = Number(await rpc(id, 'eth_blockNumber', []));
      const from = Math.max(f.block ? f.block + 1 : 0, head - 5000, 0);
      if (from > head) return f.list;
      const logs = [];
      for (let i = 0; i < rows.length; i += 50)
        logs.push(
          ...(await rpc(id, 'eth_getLogs', [
            {
              fromBlock: `0x${from.toString(16)}`,
              toBlock: `0x${head.toString(16)}`,
              address: rows.slice(i, i + 50).map((d) => d.pool),
              topics: [SEEN],
            },
          ]))
        );
      f.block = head;
      if (!logs.length) return f.list;
      const usd = await coinUsd(chainById(id)).catch(() => null);
      const [a, b] = await Promise.all(
        [from, head].map((n) => rpc(id, 'eth_getBlockByNumber', [`0x${n.toString(16)}`, false]).catch(() => null))
      );
      const t0 = a ? Number(a.timestamp) : now() / 1000;
      const t1 = b ? Number(b.timestamp) : now() / 1000;
      const l = logs
        .map((x) => {
          const d = by.get(low(x.address));
          let e;
          try {
            e = SWAP.parseLog(x);
          } catch {
            return null;
          }
          if (!d || !e) return null;
          const buy = e.args.a > 0n;
          const c = Number(buy ? e.args.a : -e.args.a) / 1e18;
          const n = Number(x.blockNumber);
          return {
            k: `${x.transactionHash}|${x.logIndex}`,
            chainId: id,
            net: chainById(id).key,
            token: getAddress(d.token),
            symbol: d.symbol,
            buy,
            coins: c,
            usd: usd ? c * usd : null,
            cap: usd ? L.priceOf(e.args.sqrt) * 1e9 * usd : null,
            at: Math.round((t0 + ((t1 - t0) * (n - from)) / Math.max(1, head - from)) * 1000),
          };
        })
        .filter((x) => x && x.coins > 0);
      f.list = [...l.reverse(), ...f.list].slice(0, 60);
      return f.list;
    })();
    f.busy = job;
    try {
      return await job;
    } catch {
      return f.list;
    } finally {
      f.busy = null;
    }
  }
  app.get('/api/launch/pulse', slow, async (req, res) => {
    const l = (await Promise.all(on().map(pulse)))
      .flat()
      .sort((a, b) => b.at - a.at)
      .slice(0, 40);
    return res.json({ list: l, now: now() });
  });

  // ---- what a creator adds afterwards: a link that was missing, and news. Nothing that was written on the first day changes ----
  const mineOnly = (req, res) => {
    const d = q.get.get(String((req.body || {}).id || ''));
    if (!d || d.state !== 'on' || !q.own.all(rootOf(req.user)).some((x) => x.a === d.creator)) {
      fail(res, 404, 'Not found.');
      return null;
    }
    if (d.hidden) {
      fail(res, 403, 'This page is hidden: write to us first.');
      return null;
    }
    return d;
  };
  app.post('/api/launch/link', needUser, (req, res) => {
    if (!pass('news', req, res, `u${rootOf(req.user)}`)) return undefined;
    const d = mineOnly(req, res);
    if (!d) return undefined;
    const k = String(req.body.kind || '');
    if (!L.LINKS.includes(k)) return fail(res, 400, 'Unknown link.');
    const l = JSON.parse(d.links);
    if (l[k]) return fail(res, 409, 'This link is already there. What was written cannot be changed.');
    const u = L.link(k, req.body.url);
    if (!u)
      return res
        .status(400)
        .json({ error: L.wrong({ name: 'x', symbol: 'X', [k]: req.body.url || '-' })[k] || 'This link is not right.', field: k });
    l[k] = u;
    q.links.run(JSON.stringify(l), d.id);
    kept.clear();
    return res.json({ ok: true, links: linksOf(q.get.get(d.id)) });
  });
  /** somebody received a share: the network is read again, so that they see the token among theirs */
  app.post('/api/launch/look', needUser, slow, async (req, res) => {
    const d = q.get.get(String((req.body || {}).id || ''));
    if (!d || d.state !== 'on' || isOld(d)) return fail(res, 404, 'Not found.');
    const [s] = await ask(d.chain_id, [[shopOf(d), abiOf(d), 'sharesOf', [d.token]]]).catch(() => [null]);
    for (const x of s || []) if (Number(x.part)) q.person.run(d.id, low(x.to));
    return res.json({ ok: !!s });
  });
  app.post('/api/launch/news', needUser, (req, res) => {
    if (!pass('news', req, res, `u${rootOf(req.user)}`)) return undefined;
    const d = mineOnly(req, res);
    if (!d) return undefined;
    const words = plainWords(req.body.words);
    if (words.length < 3) return res.status(400).json({ error: 'Write a few words.', field: 'words' });
    if (secret(words))
      return res.status(400).json({ error: 'This looks like the 12 words of a wallet. Never write them anywhere.', field: 'words' });
    if (RUDE.test(words)) return res.status(400).json({ error: 'These words are not accepted here.', field: 'words' });
    if (q.newsToday.get(d.id, now() - DAY).n >= 5) return fail(res, 429, 'At most 5 news a day.');
    q.addNews.run(d.id, words, now());
    return res.json({ ok: true, news: newsOf(d) });
  });
  const newsOf = (d) =>
    d.hidden
      ? []
      : q.news
          .all(d.id)
          .filter((x) => !x.hidden)
          .map((x) => ({ n: x.n, words: x.words, at: x.at }));
  const SUPPLY = new Interface(['function totalSupply() view returns (uint256)']);
  const sums = new Map();
  /** how many tokens were destroyed since the first day, and the coins that wait to buy it back */ const gone = async (d) => {
    const h = sums.get(d.token);
    if (h && now() - h.at < 15_000) return h.v;
    const [s, p] = await ask(d.chain_id, [
      [d.token, SUPPLY, 'totalSupply'],
      [shopOf(d), abiOf(d), 'places', [d.token]],
    ]).catch(() => [null, null]);
    const v = {
      burned: s === null || s === undefined ? null : Number((L.SUPPLY - s) / 10n ** 12n) / 1e6,
      pot: p && p.pot !== undefined ? Number(p.pot) / 1e18 : null,
      back: p && p.back !== undefined ? Number(p.back) : null,
    };
    if (sums.size > 2000) sums.clear();
    if (s) sums.set(d.token, { at: now(), v });
    return v;
  };
  /** told five minutes before it opens: the people who asked, once */
  app.post('/api/launch/wait', needUser, (req, res) => {
    const root = rootOf(req.user);
    if (!pass('news', req, res, `u${root}`)) return undefined;
    const d = q.get.get(String((req.body || {}).id || ''));
    if (!d || d.state !== 'on') return fail(res, 404, 'This token is not here.');
    const o = optsOf(d);
    const off = (req.body || {}).on === false;
    if (off) q.unwait.run(d.id, root);
    else {
      if (!o || o.opens * 1000 <= now()) return fail(res, 409, 'It is already open.');
      q.wait.run(d.id, root);
    }
    return res.json({ ok: true, wait: !off, waiting: q.waited.get(d.id).n });
  });
  app.get('/api/launch/of/:chain/:token', slow, async (req, res) => {
    const d = q.byToken.get(Number(req.params.chain), low(req.params.token));
    return d
      ? res.json({
          ...view(d),
          ...(await gone(d)),
          wait: req.user ? !!q.waits.get(d.id, rootOf(req.user)) : null,
          waiting: q.waited.get(d.id).n,
          contract: shopOf(d),
          news: newsOf(d),
          now: now(),
          reasons: L.REASONS,
        })
      : fail(res, 404, 'This token was not launched here.');
  });
  app.post('/api/launch/report', async (req, res) => {
    if (!pass('report', req, res)) return undefined;
    const b = req.body || {};
    const d = q.get.get(String(b.id || ''));
    if (!d || d.state !== 'on' || !Object.hasOwn(L.REASONS, b.reason)) return fail(res, 404, 'Not found.');
    const who = crypto
      .createHash('sha256')
      .update(`launch|${req.user ? `u${rootOf(req.user)}` : place(req)}`)
      .digest('base64url')
      .slice(0, 22);
    q.report.run(d.id, who, b.reason, plainWords(b.words), now());
    return res.json({ ok: true });
  });

  // ---- the page that the token names, for explorers and other wallets ----
  const open = (res) =>
    res.set({ 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff' });
  app.get(/^\/t\/([A-Za-z0-9]{12})\.json$/, (req, res) => {
    if (!pass('pic', req, res)) return undefined;
    const d = q.get.get(req.params[0]);
    if (!d) return fail(res, 404, 'Not found.');
    const l = d.hidden ? {} : JSON.parse(d.links);
    return open(res)
      .set('Cache-Control', 'public, max-age=300')
      .json({
        name: d.name,
        symbol: d.symbol,
        ...(d.hidden ? { description: '' } : { description: d.words, image: `${site()}/t/${d.id}.jpg` }),
        external_link: l.site || (d.token ? `${site()}/market/${(chainById(d.chain_id) || {}).key}/${d.token}` : site()),
        ...(l.x ? { twitter: l.x } : {}),
        ...(l.telegram ? { telegram: l.telegram } : {}),
        ...(l.discord ? { discord: l.discord } : {}),
      });
  });
  app.get(/^\/t\/([A-Za-z0-9]{12})\.jpg$/, (req, res) => {
    if (!pass('pic', req, res)) return undefined;
    const d = q.photo.get(req.params[0]);
    if (!d || d.hidden || !d.photo) return fail(res, 404, 'Not found.');
    return open(res).set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' }).send(Buffer.from(d.photo));
  });
  /** the picture of a token launched here, for lib/logos.js: a buffer, false (hidden), or null (not ours) */
  const picture = (id, token) => {
    const d = q.byToken.get(Number(id), low(token));
    if (!d) return null;
    if (d.hidden) return false;
    const p = q.photo.get(d.id);
    return p && p.photo ? Buffer.from(p.photo) : false;
  };

  // ---- the owner of the site ----
  async function share() {
    const out = [];
    await ready();
    for (const [id, shop, fair] of on().flatMap((x) => [[x, at(x), false], ...(atFair(x) ? [[x, atFair(x), true]] : [])])) {
      const all = q.all
        .all()
        .filter((d) => d.chain_id === id && !isOld(d) && isFair(d) === fair && (!fair || live.isOpen(d)))
        .map((d) => d.token);
      try {
        const [p] = await ask(id, [[shop, ABI, 'treasury']]);
        const to = getAddress(low(p));
        let raw = 0n;
        for (let i = 0; i < all.length || i === 0; i += 40) {
          const [x] = await ask(id, [[shop, ABI, 'take', [to, all.slice(i, i + 40)]]]);
          if (i === 0) raw += x || 0n;
          else {
            const [d] = await ask(id, [[shop, ABI, 'due', [to]]]);
            raw += (x || 0n) - (d || 0n);
          }
        }
        const usd = await coinUsd(chainById(id)).catch(() => null);
        out.push({
          chainId: id,
          network: chainById(id).name,
          fair,
          contract: shop,
          symbol: chainById(id).symbol,
          to,
          raw: String(raw),
          usd: usd ? (Number(raw) / 1e18) * usd : null,
          tokens: all.slice(0, 40),
        });
      } catch {
        out.push({ chainId: id, network: chainById(id).name, silent: true });
      }
    }
    return out;
  }
  if (needAdmin) {
  }
  async function remind() {
    for (const d of q.opening.all()) {
      const o = optsOf(d);
      if (o && o.fair) continue;
      /* lib/fair.js */ const at = o ? o.opens * 1000 : 0;
      if (at > now() + 5 * MIN) continue;
      const l = q.waiters.all(d.id);
      q.served.run(d.id);
      if (at < now() - 5 * MIN || d.hidden) continue;
      const c = chainById(d.chain_id);
      for (const w of l)
        await tell(w.who, 'launch_open', { name: d.symbol }, `/market/${c ? c.key : d.chain_id}/${d.token}`).catch(() => {});
    }
  }
  async function tick() {
    await remind();
    await live.tick();
    for (const d of q.waiting.all()) {
      const s = await arrive(d).catch(() => 'sent');
      if (s === 'on') {
        const x = q.get.get(d.id);
        kept.clear();
        if (x.user_id) await tell(x.user_id, 'launch_on', { name: x.symbol }, `/app/launch?t=${x.id}`).catch(() => {});
      }
    }
    q.old.run(now() - 2 * DAY);
  }
  // ---- the source of each token, and of the launch contract, for everybody to read: given to Sourcify, where explorers and checkers look. It is the same for every token ----
  const proved = new Set();
  async function prove() {
    if (env.LAUNCH_SOURCE === '0' || (!fetchImpl && noTimers)) return;
    const get = fetchImpl || fetch;
    const todo = [
      ...on().map((id) => [id, at(id), 'FortLaunch']),
      ...on()
        .filter(atFair)
        .map((id) => [id, atFair(id), 'FortFair']),
      ...q.all
        .all()
        .slice(0, 20)
        .map((d) => [d.chain_id, d.token, isFair(d) ? 'FairToken' : 'FortToken']),
    ]
      .filter(([id, a]) => chainById(id) && !chainById(id).testnet && id !== 31337 && !proved.has(`${id}|${low(a)}`))
      .slice(0, 3);
    for (const [id, a, what] of todo) {
      const k = `${id}|${low(a)}`;
      const url = `https://sourcify.dev/server/v2`;
      const r = await get(`${url}/contract/${id}/${a}`, { signal: AbortSignal.timeout(12_000) });
      const j = await r.json().catch(() => null);
      if (j && j.match) {
        proved.add(k);
        continue;
      }
      const s = await get(`${url}/verify/${id}/${a}`, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stdJsonInput: require(/Fair/.test(what) ? './fair-source.json' : './launch-source.json'),
          compilerVersion: '0.8.38+commit.1835d247',
          contractIdentifier: `src/${/Fair/.test(what) ? 'FortFair' : 'FortLaunch'}.sol:${what}`,
        }),
      });
      if (s.status === 409) proved.add(k);
    }
  }
  let turns = 0;
  let busy = false;
  if (!noTimers)
    setInterval(async () => {
      if (busy || !on().length) return;
      busy = true;
      try {
        await tick();
        turns += 1;
        if (turns % 12 === 1) await prove();
      } catch {
        /* the next time */
      } finally {
        busy = false;
      }
    }, 15_000).unref();
  return {
    on,
    at,
    may,
    arrive,
    tick,
    prove,
    fresh,
    facts,
    rule,
    room,
    known,
    picture,
    refused,
    share,
    view,
    has: (id, token) => !!q.byToken.get(Number(id), low(token)),
    row: (id, token) => q.byToken.get(Number(id), low(token)) || null,
    newest: (n) => q.newest.all(n),
    locker: at,
    atFair,
    isFair,
    live,
    /** a token that opens at one price, by the key of its network and its address, for its page: null when it is not one. on: its market is open */ opening:
      (net, token) => {
        if (!/^0x[0-9a-fA-F]{40}$/.test(String(token || ''))) return null;
        const c = on()
          .map(chainById)
          .find((x) => x.key === net || String(x.id) === String(net));
        const d = c && q.byToken.get(c.id, low(token));
        return d && isFair(d)
          ? {
              id: d.id,
              net: c.key,
              chainId: c.id,
              netName: c.name,
              address: getAddress(d.token),
              name: d.hidden ? '' : d.name,
              symbol: d.symbol,
              on: live.isOpen(d),
            }
          : null;
      },
  };
}
module.exports = { mountLaunch };
