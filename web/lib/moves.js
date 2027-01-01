'use strict';
// The money that came in and went out of people's addresses, read on the networks themselves. No outside "history" service is asked:
// a node sees public addresses, as it already does for the balances. On each network, about every 40 seconds:
//   - tokens write a "Transfer" line: the new lines are asked for all addresses at once;
//   - the network's own coin (ETH, BNB, POL) writes none: the balances are compared with the last ones and, when one changed, the exact
//     block is found by halving, then read. The amount is then the real one, to the last unit, even when a contract paid it.
// Solana and Bitcoin keep a list per address: it is read when something changed there, or when its owner opens the page.
// What cannot be seen is said (`holes`: a network that stayed silent), and nothing is read from before the account existed here.
const { Interface, AbiCoder, toUtf8String } = require('ethers');
const SOL = require('../shared/solana');
const { bare } = require('./lookalike');
const alike = require('../public/js/alike');
const { solTx, isShut } = require('./rpc');
const { makeNames } = require('./wallets');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
  'function getEthBalance(address) view returns (uint256)',
]);
const SAFE = { 1: 2, 137: 25, 56: 6, 8453: 10, 10: 2, 42161: 12, 4663: 20, 31337: 0 }; // blocks left to settle before they are read
const WHO = 400;
const PER = 10;
const STEP = 9000;
const WIDE = { 4663: 29_000, 42161: 29_000 };
const BACK = 10 * DAY; // addresses and tokens in one question, blocks in one question (more where blocks are the shortest, and the nodes take it), how far the first reading goes back
const hex = (n) => `0x${n.toString(16)}`;
const pad = (a) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
const low = (a) => String(a || '').toLowerCase();
const chunk = (l, n) => {
  const out = [];
  for (let i = 0; i < l.length; i += n) out.push(l.slice(i, i + n));
  return out;
};
const nap = (ms) =>
  new Promise((r) => {
    setTimeout(r, ms);
  });
// the main tokens of each network: names and decimals read on the networks on 26 December 2026. usd: worth one dollar; like: follows the price of a coin
const t = (symbol, decimals, address, more) => ({ symbol, decimals, address, ...more });
const USD = { usd: true };
const ETH = { like: 'ETH' };
const BTC = { like: 'BTC' };
const CORE = {
  1: [
    t('USDC', 6, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', USD),
    t('USDT', 6, '0xdAC17F958D2ee523a2206206994597C13D831ec7', USD),
    t('WETH', 18, '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', ETH),
    t('DAI', 18, '0x6B175474E89094C44Da98b954EedeAC495271d0F', USD),
    t('WBTC', 8, '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', BTC),
    t('EURC', 6, '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c'),
    t('LINK', 18, '0x514910771AF9Ca656af840dff83E8264EcF986CA'),
  ],
  8453: [
    t('USDC', 6, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', USD),
    t('USDT', 6, '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', USD),
    t('WETH', 18, '0x4200000000000000000000000000000000000006', ETH),
    t('USDbC', 6, '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA', USD),
    t('cbBTC', 8, '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', BTC),
    t('DAI', 18, '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', USD),
    t('EURC', 6, '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42'),
  ],
  42161: [
    t('USDC', 6, '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', USD),
    t('USDT', 6, '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', USD),
    t('WETH', 18, '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', ETH),
    t('USDC.e', 6, '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', USD),
    t('DAI', 18, '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', USD),
    t('WBTC', 8, '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', BTC),
    t('ARB', 18, '0x912CE59144191C1204E64559FE8253a0e49E6548'),
  ],
  10: [
    t('USDC', 6, '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', USD),
    t('USDT', 6, '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', USD),
    t('WETH', 18, '0x4200000000000000000000000000000000000006', ETH),
    t('USDC.e', 6, '0x7F5c764cBc14f9669B88837ca1490cCa17c31607', USD),
    t('DAI', 18, '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', USD),
    t('OP', 18, '0x4200000000000000000000000000000000000042'),
  ],
  137: [
    t('USDC', 6, '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', USD),
    t('USDT', 6, '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', USD),
    t('WPOL', 18, '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', { like: 'POL' }),
    t('USDC.e', 6, '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', USD),
    t('WETH', 18, '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', ETH),
    t('DAI', 18, '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063', USD),
  ],
  56: [
    t('USDT', 18, '0x55d398326f99059fF775485246999027B3197955', USD),
    t('USDC', 18, '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', USD),
    t('WBNB', 18, '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', { like: 'BNB' }),
    t('BTCB', 18, '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', BTC),
    t('ETH', 18, '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', ETH),
    t('FDUSD', 18, '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409', USD),
  ],
  4663: [t('USDG', 6, '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', USD)],
};
const DOLLARS = new Set(['USDC', 'USDT', 'USDG', 'DAI', 'USDC.e', 'USDbC', 'FDUSD', 'tUSD']);
const COINS = new Set(['ETH', 'BTC', 'SOL', 'POL', 'BNB', 'AVAX']);
const clean = (s) =>
  String(s || '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}.$+\-_ ]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
const REAL = new Set(
  [
    ...Object.values(CORE)
      .flat()
      .map((x) => x.symbol),
    ...DOLLARS,
    ...COINS,
  ].map(bare)
);
const JUNK = 300;
const BUSY = 1000;
const LOOKS = 260;
const MANY = 60; // names worth copying; how many suspicious lines are kept per person; movements in a day that no person makes; questions to find what changed a balance, and changes explained one by one, at each look
/** the name a contract gives itself. One that borrows a known name without being on any list is told so */
const nameOf = (s) => {
  const n = clean(s) || 'Unknown token';
  return REAL.has(bare(n)) ? `${n} (unverified)` : n;
};
const TIRED = /too many requests|\b429\b|rate limit|request limit/i;
const LATE = /beyond|head block|unknown block|header not found|future/i;
const NEVER = /specify an address|limit exceeded|not (supported|allowed)|free plan|maximum of/i;
/* a node a few blocks late; what a node will never answer */ const SIZE = /results|response size|too large|returned more/i;
const RANGE = /range|spans|blocks? (are|is)|over \d+ blocks|too (many|large|wide)|response size|10,?000/i;

function makeMoves({
  db,
  RPC,
  nets,
  solana = null,
  bitcoin = null,
  btcApi = null,
  facts = async () => null,
  held = () => [],
  priceNow = async () => null,
  dayPrice = async () => null,
  onIn = async () => {},
  now = () => Date.now(),
  every = 40_000,
  safe = SAFE,
  gap = 120,
  beat = 60,
}) {
  const q = {
    users: db.prepare('SELECT id, parent_id, address, sol_address, btc_address, created_at FROM users ORDER BY id'),
    user: db.prepare('SELECT id, parent_id, address, sol_address, btc_address, created_at FROM users WHERE id = ?'),
    net: db.prepare('SELECT * FROM follow_nets WHERE chain_id = ?'),
    setNet: db.prepare(
      'INSERT INTO follow_nets (chain_id, block, at, holes, start) VALUES (?, ?, ?, ?, ?) ON CONFLICT(chain_id) DO UPDATE SET block = excluded.block, at = excluded.at, holes = excluded.holes'
    ),
    coin: db.prepare('SELECT * FROM follow_coins WHERE chain_id = ?'),
    setCoin: db.prepare(
      'INSERT INTO follow_coins (chain_id, user_id, raw, n, block) VALUES (?, ?, ?, ?, ?) ON CONFLICT(chain_id, user_id) DO UPDATE SET raw = excluded.raw, n = excluded.n, block = excluded.block'
    ),
    lately: db.prepare('SELECT 1 FROM transactions WHERE user_id = ? AND chain_id = ? AND created_at > ? LIMIT 1'),
    add: db.prepare(
      'INSERT INTO moves (user_id, chain_id, hash, pos, at, dir, token, symbol, decimals, raw, who, usd, known, ok) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, chain_id, hash, pos) DO UPDATE SET at = excluded.at, ok = excluded.ok WHERE moves.ok != excluded.ok'
    ),
    fee: db.prepare(
      'INSERT INTO move_fees (user_id, chain_id, hash, raw, usd, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, chain_id, hash) DO NOTHING'
    ),
    has: db.prepare('SELECT 1 FROM moves WHERE user_id = ? AND chain_id = ? AND hash = ? AND pos = ?'),
    met: db.prepare('SELECT 1 FROM follow_tokens WHERE chain_id = ? AND token = ?'),
    meet: db.prepare('INSERT OR IGNORE INTO follow_tokens (chain_id, token) VALUES (?, ?)'),
    waiting: db.prepare('SELECT id, hash FROM moves WHERE user_id = ? AND chain_id = ? AND ok = 0'),
    gone: db.prepare('DELETE FROM moves WHERE id = ? AND ok = 0'),
    mine: db.prepare('SELECT 1 FROM transactions WHERE user_id = ? AND chain_id = ? AND hash = ? COLLATE NOCASE'),
    settle: db.prepare("UPDATE transactions SET status = ? WHERE chain_id = ? AND hash = ? COLLATE NOCASE AND status = 'pending'"),
    wallet: db.prepare('SELECT * FROM follow_wallets WHERE user_id = ? AND chain_id = ?'),
    setWallet: db.prepare(
      'INSERT INTO follow_wallets (user_id, chain_id, mark, at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, chain_id) DO UPDATE SET mark = excluded.mark, at = excluded.at'
    ),
    watched: db.prepare(
      'SELECT token, MIN(r) k FROM (SELECT token, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY rowid DESC) r FROM watched_tokens WHERE chain_id = ?) GROUP BY LOWER(token) ORDER BY k, token LIMIT 100'
    ),
    /* the last one of each person, then the one before...: nobody can push out the tokens of the others */ followed: db.prepare(
      'SELECT token, symbol, decimals FROM watched_tokens WHERE user_id = ? AND chain_id = ? AND token = ? COLLATE NOCASE'
    ),
    paid: db.prepare(
      'SELECT recipient a, MAX(id) n FROM transactions WHERE user_id = ? AND recipient IS NOT NULL GROUP BY recipient ORDER BY n DESC LIMIT 400'
    ),
    junk: db.prepare('DELETE FROM moves WHERE known = 0 AND at < ?'),
    junkOf: db.prepare(
      'DELETE FROM moves WHERE known = 0 AND user_id = ?1 AND id NOT IN (SELECT id FROM moves WHERE known = 0 AND user_id = ?1 ORDER BY at DESC LIMIT 200)'
    ),
    junkN: db.prepare('SELECT COUNT(*) n FROM moves WHERE known = 0 AND user_id = ?'),
    busy: db.prepare('SELECT * FROM follow_busy'),
    setBusy: db.prepare(
      'INSERT INTO follow_busy (user_id, until, times, back, gaps) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET until = excluded.until, times = excluded.times, back = excluded.back, gaps = excluded.gaps'
    ),
    afresh: db.prepare('DELETE FROM follow_coins WHERE user_id = ?'),
    unread: db.prepare(
      'SELECT user_id FROM follow_wallets WHERE chain_id = ? AND (mark LIKE \'%"more":true%\' OR mark LIKE \'%"again":[[%\' OR mark LIKE \'%"back":[[%\')'
    ),
  };
  const names = makeNames(db);
  const ways = new Map();
  const steps = new Map();
  const tokens = new Map();
  const stuck = new Map(); // how each network accepts to be asked; what is known of tokens nobody listed; since when a network is silent
  const full = new Map();
  const room = (u) => {
    if (!full.has(u.id)) full.set(u.id, q.junkN.get(u.id).n);
    return full.get(u.id) < JUNK;
  }; // anybody can send thousands of worthless lines for a few cents: past a number, they are not even read
  // An account can be opened with the address of an exchange (addresses are public), and reading its thousands of movements would hold everybody else's: past
  // BUSY movements in a day, an address is left aside for an hour, then two, four... up to a month. What is not read is kept (`gaps`), and said on that person's page.
  const busy = new Map(q.busy.all().map((r) => [r.user_id, { ...r, gaps: JSON.parse(r.gaps) }]));
  const book = (u) => busy.get(u.id) || { until: 0, times: 0, back: 1, gaps: [] };
  const isBusy = (u) => book(u).until > now();
  const tally = new Map(); // person and day -> movements
  const keep = (u, b) => {
    busy.set(u.id, b);
    try {
      q.setBusy.run(u.id, b.until, b.times, b.back, JSON.stringify(b.gaps));
    } catch {
      /* the account was deleted meanwhile */
    }
  };
  /** between two moments, something of this person was not read: on one network, or on all of them (0). Two that touch are one */
  function miss(u, from, to, net, more = {}) {
    const b = book(u);
    const near = (g) => g[2] === net && from - g[1] < 2 * HOUR && g[0] - to < 2 * HOUR;
    const all = [[from, to], ...b.gaps.filter(near)];
    keep(u, {
      ...b,
      ...more,
      gaps: [...b.gaps.filter((g) => !near(g)), [Math.min(...all.map((g) => g[0])), Math.max(...all.map((g) => g[1])), net]]
        .sort((x, y) => x[0] - y[0])
        .slice(-20),
    });
  }
  function aside(u, at) {
    const b = book(u);
    const times = now() - b.until > 30 * DAY ? 0 : b.times;
    const until = now() + Math.min(30 * DAY, HOUR * 2 ** times);
    steps.clear();
    miss(u, Math.min(at, now()), until, 0, { until, times: times + 1, back: 0 });
  }
  /** one more movement of this person, that day. false: too many, nothing more of theirs is read for now */
  function count(u, at) {
    if (isBusy(u)) return false;
    const k = `${u.id}|${Math.floor(at / DAY)}`;
    const n = (tally.get(k) || 0) + 1;
    if (tally.size > 100_000) tally.clear();
    tally.set(k, n > BUSY ? BUSY - 200 : n);
    if (n > BUSY) aside(u, at);
    return n <= BUSY;
  }
  const only = (c, url) => ({ ...c, rpc: url, fallbackRpc: undefined });
  const doors = (c) => [...new Set([c.rpc, c.fallbackRpc].filter(Boolean))];
  const LOST = /historical state|missing trie|archive|pruned|not available|too many changes/i;
  const words = (e) => String((e.rpc && e.rpc.message) || e.message);
  // the wallet itself uses the same nodes: this reading never takes all their patience. One question at a time per node; when a node says "too many", five seconds of rest,
  // then ten, twenty... up to a minute if it says it again, and for ten minutes a pace twice as slow each time (up to one question a second)
  const turn = new Map();
  const rest = new Map();
  async function ask(c, url, method, params, ms = 12_000) {
    const r = rest.get(url) || { until: 0, n: 0, pace: beat };
    if (r.until > now()) throw Object.assign(new Error('resting: too many requests'), { transport: true });
    if (beat) {
      const t0 = Math.max(Date.now(), turn.get(url) || 0);
      turn.set(url, t0 + (now() - r.until < 10 * MIN ? r.pace : beat));
      if (t0 > Date.now()) await nap(t0 - Date.now());
    }
    try {
      return await RPC.call(only(c, url), method, params, ms);
    } catch (e) {
      if (TIRED.test(words(e))) {
        const x = rest.get(url) || { until: 0, n: 0, pace: beat };
        if (x.until <= now()) {
          const n = now() - x.until < 2 * MIN ? x.n + 1 : 1;
          rest.set(url, {
            until: now() + Math.min(MIN, 5000 * 2 ** (n - 1)),
            n,
            pace: Math.min(1000, 2 * (now() - x.until < 10 * MIN ? x.pace : beat)),
          });
        }
      }
      throw e;
    }
  }
  /** asks the first door, then the second, whatever the reason of the refusal: only one of them may keep the past */
  async function any(c, method, params, ms) {
    let last;
    let slow = false;
    for (const url of doors(c).sort((a, b) => isShut(a, method) - isShut(b, method))) {
      try {
        return await ask(c, url, method, params, ms);
      } catch (e) {
        last = e;
        slow = slow || !LOST.test(words(e));
      }
    }
    throw Object.assign(last, { slow });
  }
  /** the same, but when the node wants a rest, it is waited for (days of a wallet to read: nobody is waiting) */
  async function patient(c, url, method, params, ms) {
    for (let i = 0; ; i += 1) {
      const left = (rest.get(url) || { until: 0 }).until - now();
      if (gap && i < 8 && left > 0 && left <= 45_000) await nap(left + 100);
      try {
        return await ask(c, url, method, params, ms);
      } catch (e) {
        if (!gap || i >= 8 || !TIRED.test(words(e))) throw e;
      }
    }
  }
  /** a door that forgot simply says "nothing" (null): the others are asked before it is believed. null: nobody knows it any more */
  async function known(c, method, params, ms, how = ask) {
    let last = null;
    for (const url of doors(c).sort((a, b) => isShut(a, method) - isShut(b, method))) {
      try {
        const r = await how(c, url, method, params, ms);
        if (r) return r;
      } catch (e) {
        if (!last || LOST.test(words(last))) last = e;
      }
    }
    if (last && !LOST.test(words(last))) throw last;
    return null;
  }
  /** the network no longer knows that past: every door says so. One that was only busy may know it: it is asked again later */
  const lost = (e) => LOST.test(words(e)) && !e.slow;

  // ---- what a token is (null: one line too many of a token nobody listed) ----
  async function about(c, u, address, hash) {
    const k = `${c.id}|${low(address)}`;
    const core = (CORE[c.id] || []).find((x) => low(x.address) === low(address));
    if (core) return { ...core, known: true };
    const own = (c.tokens || []).find((x) => low(x.address) === low(address));
    if (own) return { symbol: own.symbol, decimals: own.decimals, known: true, usd: DOLLARS.has(own.symbol) };
    const w = q.followed.get(u.id, c.id, low(address));
    if (w) return { symbol: w.symbol, decimals: w.decimals, known: true };
    const f = await facts(c.id, low(address)).catch(() => null);
    if (f) return { ...f, symbol: clean(f.symbol) || 'TOKEN', known: true };
    const mine = !!q.mine.get(u.id, c.id, hash);
    if (!mine && !room(u)) return null;
    if (!tokens.has(k)) {
      let v = { symbol: 'Unknown token', decimals: 18 };
      try {
        const [s, d] = await Promise.all([
          any(c, 'eth_call', [{ to: address, data: '0x95d89b41' }, 'latest'], 8000).catch(() => '0x'),
          any(c, 'eth_call', [{ to: address, data: '0x313ce567' }, 'latest'], 8000),
        ]);
        let name = '';
        try {
          [name] = AbiCoder.defaultAbiCoder().decode(['string'], s);
        } catch {
          try {
            name = toUtf8String(s.slice(0, 66).replace(/(00)+$/, ''));
          } catch {
            /* none */
          }
        }
        const n = d && d !== '0x' ? Number(BigInt(d.slice(0, 66))) : 18;
        v = { symbol: nameOf(name), decimals: n >= 0 && n <= 36 ? n : 18 };
      } catch {
        /* unreadable: shown as unknown */
      }
      if (tokens.size > 5000) tokens.clear();
      tokens.set(k, v);
    }
    // a token nobody listed counts when the person got it with a transaction of their own; sent by a stranger, it is almost always bait
    return { ...tokens.get(k), known: mine };
  }
  /** dollars for one unit at that moment, or null when nobody can say */
  async function worth(c, token, info, at) {
    if (info.usd) return 1;
    const pair = token === 'native' ? c.symbol : info.like;
    if (now() - at < 45 * MIN) {
      const p = await priceNow(c, token).catch(() => null);
      if (p > 0) return p;
    }
    return pair && COINS.has(pair) && !c.testnet ? dayPrice(pair, at).catch(() => null) : null;
  }
  const units = (raw, decimals) => Number(raw) / 10 ** decimals;

  /** money that comes from an address made to be taken for one of this person, of their address book, or that they pay: whatever little it brings, it is there to be copied from the history */
  const copies = (u, who) =>
    !!alike.find(who, [u.address, u.sol_address, u.btc_address, ...names.all(u.id).keys(), ...q.paid.all(u.id).map((r) => r.a)]);
  /** writes down one movement. A tiny amount from a stranger is bait (an address that looks like one you use): kept apart with the unknown tokens */
  async function put(c, u, m) {
    const info = m.info;
    const own = m.own || !!q.mine.get(u.id, c.id, m.hash);
    const price = own || info.known ? await worth(c, m.token, info, m.at) : null;
    const usd = price === null ? null : units(m.raw, info.decimals) * price; // nobody is asked the price of a token nobody listed
    const dust = m.dir === 'in' && (usd !== null ? usd < 0.01 : units(m.raw, info.decimals) < 1e-6) && !(m.who && names.of(u.id, m.who));
    const copy = !own && !dust && info.known && m.dir === 'in' && !!m.who && !(usd >= 20) && !names.of(u.id, m.who) && copies(u, m.who);
    const known = own || (info.known && !dust && !copy);
    const fresh = !q.has.get(u.id, c.id, m.hash, m.pos);
    if (!known && fresh) {
      if (!room(u)) return;
      full.set(u.id, full.get(u.id) + 1);
    }
    if (fresh && !count(u, m.at)) return;
    q.add.run(
      u.id,
      c.id,
      m.hash,
      m.pos,
      m.at,
      m.dir,
      m.token,
      info.symbol,
      info.decimals,
      String(m.raw),
      m.who || null,
      usd,
      known ? 1 : 0,
      m.ok === false ? 0 : 1
    );
    if (fresh && m.dir === 'in' && known && !own && now() - m.at < HOUR)
      await Promise.resolve(onIn(u, { ...m, chainId: c.id, symbol: info.symbol, decimals: info.decimals, usd })).catch(() => {});
  }

  // ---- tokens: the lines they write ----
  function listed(c) {
    const seen = new Set();
    return [
      ...(CORE[c.id] || []),
      ...(c.tokens || []),
      ...q.watched.all(c.id).map((x) => ({ address: x.token })),
      ...held(c.id).map((a) => ({ address: a })),
    ]
      .map((x) => low(x.address))
      .filter((a) => /^0x[0-9a-f]{40}$/.test(a) && !seen.has(a) && seen.add(a))
      .slice(0, 160);
  }
  async function readWay(c, w, who, from, to) {
    const out = [];
    const list = w.open ? [null] : chunk(listed(c), PER);
    for (const part of chunk(who, WHO))
      for (const group of list)
        for (const topics of [
          [TRANSFER, null, part],
          [TRANSFER, part],
        ])
          out.push(
            ...(await ask(
              c,
              w.url,
              'eth_getLogs',
              [{ fromBlock: hex(from), toBlock: hex(to), ...(group ? { address: group } : {}), topics }],
              25_000
            ))
          );
    return out;
  }
  /** some nodes answer about every token, others only about ten named tokens at a time: the best way that works is kept, and looked for again now and then */
  async function linesOf(c, who, from, to) {
    const w0 = ways.get(c.id);
    const urls = doors(c);
    const list = [
      ...(w0 && (w0.open || now() - w0.at < 6 * HOUR) ? [w0] : []),
      ...urls.map((url) => ({ url, open: true })),
      ...urls.map((url) => ({ url, open: false })),
    ];
    let last = null;
    let wide = false;
    let size = false;
    let past = false;
    let tired = false;
    for (const w of list) {
      try {
        const r = await readWay(c, w, who, from, to);
        if (!w0 || w0.url !== w.url || w0.open !== w.open || now() - w0.at >= 6 * HOUR)
          ways.set(c.id, { url: w.url, open: w.open, at: now() });
        return r;
      } catch (e) {
        last = e;
        const m = words(e);
        const w1 = RANGE.test(m) || SIZE.test(m);
        if (!e.rpc || TIRED.test(m) || LATE.test(m) || !(w1 || LOST.test(m) || NEVER.test(m))) {
          tired = true;
          continue;
        }
        /* busy, late or in trouble: that says nothing about the question itself */ wide = wide || w1;
        size = size || SIZE.test(m);
        past = past || LOST.test(m);
      }
    }
    throw Object.assign(last || new Error('silent'), { wide, size, tired, past: past && !tired });
  }
  const clock = new Map(); // block -> its time
  async function timeOf(c, n) {
    const k = `${c.id}|${n}`;
    if (!clock.has(k)) {
      const b = await known(c, 'eth_getBlockByNumber', [hex(n), false]);
      if (!b) throw new Error('no such block yet');
      if (clock.size > 5000) clock.clear();
      clock.set(k, Number(BigInt(b.timestamp)) * 1000);
    }
    return clock.get(k);
  }
  const lines = async (c, byWho, from, to) => take(c, byWho, await linesOf(c, [...byWho.keys()].map(pad), from, to));
  async function take(c, byWho, got) {
    const seen = new Set();
    const alias = new Set([low(c.nativeAlias), low(c.twin)].filter(Boolean));
    const skip = new Set();
    let n = 0;
    for (const l of got.sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber) || Number(a.logIndex) - Number(b.logIndex))) {
      n += 1;
      if (n % 250 === 0) await nap(0);
      const k = `${l.transactionHash}|${l.logIndex}`;
      if (
        l.removed ||
        seen.has(k) ||
        !Array.isArray(l.topics) ||
        l.topics.length !== 3 ||
        l.topics[0] !== TRANSFER ||
        !/^0x[0-9a-f]{64}/i.test(l.data || '') ||
        alias.has(low(l.address))
      )
        continue;
      seen.add(k); // four topics: a collectible, not money
      const raw = BigInt(l.data.slice(0, 66));
      if (raw === 0n) continue;
      const a = `0x${l.topics[1].slice(26)}`.toLowerCase();
      const b = `0x${l.topics[2].slice(26)}`.toLowerCase();
      if (a === b) continue; // nothing moved: the usual way to plant a false address in a history
      const ts = l.blockTimestamp ? Number(BigInt(l.blockTimestamp)) : 0;
      let at = ts > 1e9 ? ts * 1000 : 0; // some nodes write a time of zero there: asked below, once somebody needs it
      for (const [dir, me, who] of [
        ['out', a, b],
        ['in', b, a],
      ])
        for (const u of byWho.get(me) || []) {
          if (isBusy(u)) continue;
          const s = `${low(l.address)}|${u.id}`;
          if (skip.has(s) && !q.mine.get(u.id, c.id, l.transactionHash)) continue;
          const info = await about(c, u, l.address, l.transactionHash);
          if (!info) {
            skip.add(s);
            continue;
          }
          if (!at) at = await timeOf(c, Number(l.blockNumber));
          if (dir === 'out' && info.known) stirred.add(`${c.id}|${u.id}`);
          await put(c, u, { hash: l.transactionHash, pos: `t${Number(l.logIndex)}${dir}`, at, dir, token: low(l.address), raw, who, info });
        }
    }
  }

  /** where nodes only answer about named tokens, a token that shows up in a wallet is named from then on, and looked for in the last hours */
  async function newcomers(c, byWho, head) {
    const w = ways.get(c.id);
    if (!w || w.open) return;
    const main = new Set((CORE[c.id] || []).map((x) => low(x.address)));
    const who = [...byWho.keys()].map(pad);
    for (const a of listed(c)
      .filter((x) => !main.has(x) && !q.met.get(c.id, x))
      .slice(0, 4)) {
      for (let i = 0; i < 8; i += 1) {
        const to = head - i * STEP;
        if (to < 1) break;
        let got = [];
        try {
          for (const part of chunk(who, WHO))
            for (const topics of [
              [TRANSFER, null, part],
              [TRANSFER, part],
            ])
              got.push(
                ...(await ask(
                  c,
                  w.url,
                  'eth_getLogs',
                  [{ fromBlock: hex(Math.max(1, to - STEP + 1)), toBlock: hex(to), address: [a], topics }],
                  25_000
                ))
              );
        } catch {
          got = null;
        }
        if (!got) break;
        await take(c, byWho, got);
        await nap(gap);
      }
      q.meet.run(c.id, a);
    }
  }

  // ---- the network's own coin: balances compared, then the block that changed them ----
  const balance = async (c, a, block) => BigInt(await any(c, 'eth_getBalance', [a, hex(block)]));
  // the balance, and how many transactions the address has signed: money that came and went back out leaves the balance as it was, not that number
  const both = async (c, a, block) => {
    const [raw, n] = await Promise.all([balance(c, a, block), any(c, 'eth_getTransactionCount', [a, hex(block)])]);
    return { raw, n: Number(BigInt(n)) };
  };
  const same = (x, y) => x.raw === y.raw && x.n === y.n;
  const sixty = new Map();
  async function balances(c, list, block) {
    const out = new Map();
    for (const part of chunk(list, 300)) {
      try {
        const m = c.multicall || MULTI;
        const r = await any(
          c,
          'eth_call',
          [
            {
              to: m,
              data: MC.encodeFunctionData('aggregate3', [
                part.map((a) => ({ target: m, allowFailure: true, callData: MC.encodeFunctionData('getEthBalance', [a]) })),
              ]),
            },
            hex(block),
          ],
          20_000
        );
        const [x] = MC.decodeFunctionResult('aggregate3', r);
        part.forEach((a, i) => {
          if (x[i].success) out.set(a, BigInt(x[i].returnData));
        });
      } catch (e) {
        if (e.transport || e.name === 'AbortError') throw e;
        const i = (sixty.get(c.id) || 0) % part.length;
        sixty.set(c.id, i + 60);
        for (const a of [...part.slice(i), ...part.slice(0, i)].slice(0, 60)) out.set(a, await balance(c, a, block)); // a network without that contract: sixty people at each look, in turn
      }
    }
    return out;
  }
  /** the blocks where something changed, between two moments. x, y: { raw, n } at each of them */
  async function changes(c, a, lo, x, hi, y, left = { n: LOOKS, most: MANY }, out = []) {
    if (same(x, y) || lo >= hi) return out;
    if (hi - lo === 1) {
      out.push({ block: hi, before: x.raw, after: y.raw, n: y.n });
      if (out.length > left.most) throw new Error('too many changes');
      return out;
    }
    left.n -= 1;
    if (left.n < 0) throw new Error('too many changes');
    const mid = lo + Math.floor((hi - lo) / 2);
    const m = await both(c, a, mid);
    await changes(c, a, lo, x, mid, m, left, out);
    await changes(c, a, mid, m, hi, y, left, out);
    return out;
  }
  const COIN = (c) => ({ symbol: c.symbol, decimals: 18, known: true });
  async function explain(c, u, { block, before, after }) {
    const b = await known(c, 'eth_getBlockByNumber', [hex(block), true], 20_000);
    if (!b) throw new Error('no such block');
    const at = Number(BigInt(b.timestamp)) * 1000;
    const me = low(u.address);
    let rest = after - before;
    const own = [];
    const info = COIN(c);
    let bare1 = null;
    const paid = async (hash, fee) => {
      const p = await worth(c, 'native', info, at);
      q.fee.run(u.id, c.id, hash, String(fee), p === null ? null : units(fee, 18) * p, at);
    };
    for (const x of (b.transactions || []).filter((y) => low(y.from) === me || low(y.to) === me)) {
      const r = await known(c, 'eth_getTransactionReceipt', [x.hash]);
      if (!r && now() - at < 10 * MIN) throw new Error('no receipt yet');
      const value = BigInt(x.value || 0);
      const good = r ? r.status !== '0x0' : value === 0n || (low(x.from) === me ? -rest : rest) >= value; // free nodes forget receipts after some hours or days: the balances before and after still say whether the money left
      if (low(x.from) === me) {
        own.push({ hash: x.hash, call: x.input && x.input !== '0x' });
        if (!r) bare1 = x.hash;
        else {
          const fee = BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice || x.gasPrice || 0) + BigInt(r.l1Fee || 0);
          rest += fee;
          q.settle.run(good ? 'confirmed' : 'failed', c.id, x.hash);
          await paid(x.hash, fee);
        }
        if (good && value > 0n && low(x.to) !== me) {
          rest += value;
          await put(c, u, {
            hash: x.hash,
            pos: 'c-out',
            at,
            dir: 'out',
            token: 'native',
            raw: value,
            who: low(x.to) || null,
            info,
            own: true,
          });
        }
      } else if (good && value > 0n) {
        rest -= value;
        await put(c, u, { hash: x.hash, pos: 'c-in', at, dir: 'in', token: 'native', raw: value, who: low(x.from), info });
      }
    }
    if (bare1 && rest < 0n) {
      await paid(bare1, -rest);
      rest = 0n;
    } // without its receipt, what is missing is its fee
    if (rest === 0n) return; // everything is explained. What is left was moved by a contract: a swap of this person, a bridge that arrives, a payment by tweet...
    const mine = own.find((o) => o.call) || own[0];
    const other = mine
      ? null
      : (b.transactions || []).find((x) =>
          String(x.input || '')
            .toLowerCase()
            .includes(me.slice(2))
        );
    await put(c, u, {
      hash: mine ? mine.hash : other ? other.hash : `block:${block}`,
      pos: rest > 0n ? 'c-in2' : 'c-out2',
      at,
      dir: rest > 0n ? 'in' : 'out',
      token: 'native',
      raw: rest > 0n ? rest : -rest,
      who: other ? low(other.to) : null,
      info,
      own: !!mine,
    });
  }
  const stirred = new Set(); // people whose tokens left: they signed something, so their coin moved too, even when it ends exactly as it was (another program had sent the exact network fee)
  const late = new Map();
  const begin = new Map(); // someone whose reading fails, and since when; where the reading of someone new begins, until it succeeds
  // a coin that moves at every block (anybody can send one unit a hundred times for a few cents) cannot be looked for movement by movement: for ten minutes, then
  // twenty, forty... only what it adds up to is written down. And nobody is always served last: who was left for the next look comes first
  const sums = new Map();
  const next = new Map();
  const entered = new Set();
  /** someone new here: what their coin was when their reading begins, noted before anything else, while the network still knows it. A busy node must not cost them their first minutes: `begin` waits */
  async function enter(c, users, block) {
    const has = new Set(q.coin.all(c.id).map((r) => r.user_id));
    let n = 0;
    for (const u of users) {
      const key = `${c.id}|${u.id}`;
      if (has.has(u.id) || begin.has(key)) continue;
      begin.set(key, block);
      n += 1;
      if (n <= 40)
        try {
          const x = await both(c, u.address, block);
          q.setCoin.run(c.id, u.id, String(x.raw), x.n, block);
          begin.delete(key);
          entered.add(key);
        } catch {
          /* asked again once the tokens are read */
        }
    }
  }
  async function coins(c, users, block, since) {
    const now0 = await balances(c, [...new Set(users.map((u) => low(u.address)))], block);
    const last = new Map(q.coin.all(c.id).map((r) => [r.user_id, r]));
    const wide = now() - since > 10 * MIN;
    let n = 0;
    let purse = wide ? 4000 : 900;
    let trouble = null;
    const i0 = Math.max(
      0,
      users.findIndex((u) => u.id >= (next.get(c.id) || 0))
    );
    next.delete(c.id);
    for (const u of [...users.slice(i0), ...users.slice(0, i0)]) {
      const raw = now0.get(low(u.address));
      if (raw === undefined || isBusy(u)) continue;
      if (n >= 40 || purse <= 0) {
        next.set(c.id, u.id);
        break;
      }
      let p = last.get(u.id);
      const key = `${c.id}|${u.id}`;
      if (!p) {
        // someone new: from the last look, or from now if the network no longer knows that moment
        const b0 = begin.get(key) ?? block;
        let x = null;
        let from = b0;
        purse -= 2;
        if (b0 < block)
          try {
            x = await both(c, u.address, b0);
          } catch (e) {
            if (!lost(e) && now() - (late.get(`${c.id}|${u.id}`) || now()) < 45 * MIN) {
              if (!late.has(`${c.id}|${u.id}`)) late.set(`${c.id}|${u.id}`, now());
              continue;
            }
          }
        if (!x) {
          from = block;
          x = await both(c, u.address, block).catch(() => null);
          if (x && b0 < block)
            miss(u, Math.min(Math.max(await timeOf(c, b0).catch(() => since || now()), u.created_at), now()), now(), c.id);
        }
        if (!x) continue;
        p = { raw: String(x.raw), n: x.n, block: from };
      }
      const far = wide || entered.has(key);
      let y = { raw, n: p.n };
      if (BigInt(p.raw) !== raw || far || stirred.has(`${c.id}|${u.id}`) || q.lately.get(u.id, c.id, since - 3 * MIN)) {
        const k = await any(c, 'eth_getTransactionCount', [u.address, hex(block)]).then(
          (x) => Number(BigInt(x)),
          () => null
        );
        if (k === null && BigInt(p.raw) === raw && stirred.has(`${c.id}|${u.id}`)) continue;
        y = { raw, n: k ?? p.n };
      }
      const x = { raw: BigInt(p.raw), n: p.n };
      entered.delete(key);
      if (same(x, y)) {
        if (!last.has(u.id) || block - p.block > 200) q.setCoin.run(c.id, u.id, String(raw), y.n, block);
        begin.delete(`${c.id}|${u.id}`);
        late.delete(`${c.id}|${u.id}`);
        stirred.delete(`${c.id}|${u.id}`);
        continue;
      }
      n += 1;
      let found = null;
      const s = sums.get(key);
      const left = { n: far ? LOOKS * 4 : LOOKS, most: far ? MANY * 4 : MANY };
      const had = left.n;
      if (!s || s.until <= now())
        try {
          found = await changes(c, u.address, p.block, x, block, y, left);
        } catch (e) {
          if (/too many changes/.test(e.message)) {
            if (!far) {
              const times = s && now() - s.until < DAY ? s.times : 0;
              if (sums.size > 5000) sums.clear();
              sums.set(key, { until: now() + Math.min(DAY, 10 * MIN * 2 ** times), times: times + 1 });
            }
          } else if (!lost(e) && !(late.get(key) < now() - 45 * MIN)) {
            if (!late.has(key)) late.set(key, now());
            purse -= had - Math.max(0, left.n);
            continue;
          } // the node was slow or busy: next time
        }
      purse -= had - Math.max(0, left.n);
      const about1 = (d, b, at) =>
        put(c, u, { hash: `block:${b}`, pos: 'c-about', at, dir: 'in', token: 'native', raw: d, who: null, info: COIN(c) }); // the sum, without its detail
      if (found) {
        // one after the other: what is explained is done (and written once). One that cannot be does not hold the others: it is tried again for 45 minutes, then only its sum is written
        let stop = false;
        purse -= found.length * 2;
        for (const f of found) {
          try {
            await explain(c, u, f);
          } catch (e) {
            if (!(late.get(key) < now() - 45 * MIN)) {
              if (!late.has(key)) late.set(key, now());
              trouble = e;
              stop = true;
              break;
            }
            const at = await timeOf(c, f.block).catch(() => now());
            miss(u, at - MIN, at + MIN, c.id);
            if (f.after > f.before) await about1(f.after - f.before, f.block, at);
          }
          q.setCoin.run(c.id, u.id, String(f.after), f.n, f.block);
          if (isBusy(u)) {
            stop = true;
            break;
          }
        }
        if (stop) continue;
      } else {
        miss(u, Math.min(await timeOf(c, p.block).catch(() => since || now()), now()), now(), c.id);
        if (raw > x.raw) await about1(raw - x.raw, block, now());
      } // the network no longer knows that past
      late.delete(key);
      q.setCoin.run(c.id, u.id, String(raw), y.n, block);
      begin.delete(`${c.id}|${u.id}`);
      stirred.delete(`${c.id}|${u.id}`);
    }
    if (trouble) throw trouble; // said to the admin; asked again at the next look
  }

  /** the block of a moment, close enough */
  async function blockAt(c, when, head) {
    let hi = head;
    let hiT = await timeOf(c, head);
    if (when >= hiT) return head;
    let lo = Math.max(1, head - 5000);
    let loT = await timeOf(c, lo);
    for (let i = 0; i < 40 && loT > when && lo > 1; i += 1) {
      const per = Math.max((hiT - loT) / (hi - lo), 50);
      hi = lo;
      hiT = loT;
      lo = Math.max(1, Math.floor(lo - ((loT - when) / per) * 1.1 - 50));
      loT = await timeOf(c, lo);
    }
    for (let i = 0; i < 40 && hi - lo > 1 && hiT - loT > 2 * MIN; i += 1) {
      const mid = lo + Math.max(1, Math.min(hi - lo - 1, Math.floor(((when - loT) / (hiT - loT)) * (hi - lo))));
      const m = await timeOf(c, mid);
      if (m > when) {
        hi = mid;
        hiT = m;
      } else {
        lo = mid;
        loT = m;
      }
    }
    return lo;
  }
  const jobs = new Map();
  const lastRun = new Map();
  const faults = new Map(); // faults: what a network answered when it could not be read, for the admin
  async function read(c, everybody) {
    let users = everybody.filter((u) => !isBusy(u));
    const people = () => {
      const m = new Map();
      for (const u of users) m.set(low(u.address), [...(m.get(low(u.address)) || []), u]);
      return m;
    };
    let byWho = people();
    if (!everybody.length) return;
    const head = Number(await any(c, 'eth_blockNumber', [])) - (safe[c.id] ?? 3);
    if (head < 1) return;
    const s = q.net.get(c.id);
    let holes = s && s.holes ? JSON.parse(s.holes) : [];
    let from;
    let at; // the next block to read, and its time
    if (!users.length) {
      q.setNet.run(c.id, head, now(), JSON.stringify(holes), now());
      return;
    } // only addresses left aside
    if (s) {
      from = s.block + 1;
      at = s.at;
    } else {
      at = Math.max(now() - BACK, Math.min(...users.map((u) => u.created_at)));
      from = now() - at < 3 * MIN ? head : await blockAt(c, at, head).catch(() => head);
    }
    const start = from - 1 > 0 ? from - 1 : from;
    const day0 = at;
    if (head < from) return;
    await enter(c, users, Math.min(start, head));
    let gone = null;
    let waits = 0; // since when nobody remembers
    for (let i = 0; i < 30 && from <= head; i += 1) {
      const most = WIDE[c.id] || STEP;
      const way = steps.get(c.id) || { n: most };
      const to = Math.min(head, from + way.n - 1);
      try {
        await lines(c, byWho, from, to);
        stuck.delete(c.id);
        if (way.size && to === from + way.n - 1) steps.set(c.id, way.n * 2 < most ? { n: way.n * 2, size: true } : { n: most });
      } catch (e) {
        if (e.past && now() - at > 20 * MIN) {
          if (gone === null) gone = at;
          from += Math.max(1, Math.ceil((head - from) / 2));
          at = await timeOf(c, from).catch(() => at + (now() - at) / 2);
          continue;
        } // the free nodes of some networks forget within the hour (BNB Chain): on from a moment they still know, and what is missing is said
        const least = e.size ? 1 : 40;
        if (e.wide && way.n > least) {
          steps.set(c.id, { n: Math.max(least, Math.floor(Math.min(way.n, head - from + 1) / 3)), size: e.size });
          continue;
        } // too many blocks for this node (it stays so), or too many lines in them (it passes)
        if (e.tired && gap && waits < 6 && now() - at > 10 * MIN) {
          const left = Math.min(...doors(c).map((d) => (rest.get(d) || { until: 0 }).until)) - now();
          if (left > 0 && left <= 20_000) {
            waits += 1;
            await nap(left + 200);
            continue;
          }
        } // days to catch up: a short rest is waited for
        const since = stuck.get(c.id) || now();
        stuck.set(c.id, since);
        if (now() - since < 45 * MIN) throw e; // silent for long: go on from now, and say what is missing
        holes = [...holes, [gone ?? at, now()]].slice(-20);
        stuck.delete(c.id);
        q.setNet.run(c.id, head, now(), JSON.stringify(holes), day0);
        gone = null;
        from = head + 1;
        break;
      }
      if (gone !== null) {
        holes = [...holes, [gone, at]].slice(-20);
        gone = null;
      }
      at = to === head ? now() : await timeOf(c, to).catch(() => at);
      q.setNet.run(c.id, to, at, JSON.stringify(holes), day0);
      from = to + 1;
      if (i > 2) await nap(gap);
      if (users.some(isBusy)) {
        users = users.filter((u) => !isBusy(u));
        byWho = people();
        if (!users.length) {
          q.setNet.run(c.id, head, now(), JSON.stringify(holes), day0);
          return;
        }
      }
    }
    if (from > head) {
      await coins(c, users, head, s ? s.at : 0);
      await newcomers(c, byWho, head).catch(() => {});
    } // the balances are compared once the tokens are up to date
  }
  const net = (c, users) => {
    if (!jobs.has(c.id)) {
      lastRun.set(c.id, now());
      jobs.set(
        c.id,
        read(c, users).finally(() => jobs.delete(c.id))
      );
    }
    return jobs.get(c.id);
  };

  // ---- Solana: the list of each account of the wallet ----
  const SPL = [SOL.TOKEN_PROGRAM, SOL.TOKEN_2022];
  const solCall = (m, p, ms) => any(solana, m, p, ms);
  async function solAccounts(owner) {
    const out = [];
    for (const programId of SPL) {
      const r = await known(
        solana,
        'getTokenAccountsByOwner',
        [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
        12_000,
        patient
      );
      for (const a of (r && r.value) || []) out.push(a.pubkey);
    }
    return out.slice(0, 40);
  }
  /** what one transaction did to this wallet: { fee, moves } */
  function solRead(tx, me) {
    const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey));
    const m = tx.meta;
    const i = keys.indexOf(me);
    const payer = keys[0] === me;
    const fee = payer ? BigInt(m.fee || 0) : 0n;
    const moves = [];
    let coin = i >= 0 ? BigInt(m.postBalances[i]) - BigInt(m.preBalances[i]) + fee : 0n;
    const by = new Map();
    const add = (list, sign) => {
      for (const b of list || []) {
        const k = `${b.owner}|${b.mint}`;
        const v = by.get(k) || { owner: b.owner, mint: b.mint, decimals: b.uiTokenAmount.decimals, d: 0n };
        v.d += sign * BigInt(b.uiTokenAmount.amount);
        by.set(k, v);
      }
    };
    add(m.postTokenBalances, 1n);
    add(m.preTokenBalances, -1n);
    const all = [...by.values()].filter((v) => v.d !== 0n && v.owner);
    for (const v of all.filter((x) => x.owner === me)) {
      const other = all
        .filter((x) => x.mint === v.mint && x.owner !== me && x.d > 0n !== v.d > 0n)
        .sort((x, y) => (abs(y.d) > abs(x.d) ? 1 : -1))[0];
      moves.push({ token: v.mint, decimals: v.decimals, raw: abs(v.d), dir: v.d > 0n ? 'in' : 'out', who: other ? other.owner : null });
    }
    // the deposit that opens a token account (about 0.002 SOL each) is a cost of the network, not a payment
    let cost = fee;
    const opened = (m.postTokenBalances || [])
      .filter((b) => b.mint !== SOL.WSOL && Number(m.preBalances[b.accountIndex]) === 0)
      .reduce((n, b) => n + BigInt(m.postBalances[b.accountIndex]), 0n);
    if (coin < 0n && opened > 0n && payer) {
      const d = -coin < opened ? -coin : opened;
      cost += d;
      coin += d;
    }
    if (coin !== 0n) {
      let who = null;
      let best = 0n;
      keys.forEach((k, j) => {
        if (k === me) return;
        const d = BigInt(m.postBalances[j]) - BigInt(m.preBalances[j]) + (j === 0 ? BigInt(m.fee || 0) : 0n);
        if (d > 0n !== coin > 0n && abs(d) > best) {
          best = abs(d);
          who = k;
        }
      });
      moves.push({ token: 'native', decimals: 9, raw: abs(coin), dir: coin > 0n ? 'in' : 'out', who });
    }
    return { fee: payer ? cost : 0n, moves, payer };
  }
  const abs = (x) => (x < 0n ? -x : x);
  const later = new Map(); // people with operations that no node shows for now, and when to ask again
  /** the operations of one account, the newest first. publicnode forgets them after about two days and then says "none": when older ones may be missing (`all`), every node is listened to */
  async function signatures(a, until, all) {
    const read = async (url) => {
      const out = [];
      let before;
      for (let i = 0; i < 4; i += 1) {
        const r =
          (await patient(solana, url, 'getSignaturesForAddress', [
            a,
            { limit: 100, commitment: 'confirmed', ...(until ? { until } : {}), ...(before ? { before } : {}) },
          ])) || [];
        out.push(...r);
        if (r.length < 100) break;
        before = r[r.length - 1].signature;
      }
      return out;
    };
    if (!all) {
      let last;
      for (const url of doors(solana))
        try {
          return await read(url);
        } catch (e) {
          last = e;
        }
      throw last;
    }
    const got = await Promise.allSettled(doors(solana).map(read));
    const no = got.find((r) => r.status === 'rejected');
    const k = `sol|${a}`;
    if (no) {
      if (!late.has(k)) late.set(k, now());
      if (now() - late.get(k) < HOUR || got.every((r) => r.status === 'rejected')) throw no.reason;
    }
    /* one of them stays silent for an hour: what the others know */ late.delete(k);
    const by = new Map();
    for (const s of got.flatMap((r) => r.value || [])) by.set(s.signature, s);
    return [...by.values()].sort((x, y) => y.slot - x.slot).slice(0, 400);
  }
  let turn2 = 0;
  const unfinished = new Set(solana ? q.unread.all(solana.id).map((r) => r.user_id) : []); // long lists, read sixty at a time
  async function solWallet(u) {
    const me = u.sol_address;
    if (!solana || !me) return;
    const w = q.wallet.get(u.id, solana.id);
    const st = w ? JSON.parse(w.mark) : {};
    const marks = st.marks || {};
    const list = new Map();
    const per = [];
    // a wallet that lived before its account was opened here: what comes now is read first, its old life after that, the newest first (`back`: [signature, its time])
    const old = !w || st.more || now() - w.at > DAY;
    let back = new Map(st.back || []);
    const olds = new Set();
    for (const a of [me, ...(await solAccounts(me))]) {
      const sigs = await signatures(a, marks[a], old || !marks[a]);
      per.push([a, sigs]);
      for (const s of sigs) {
        if (!marks[a] && s.blockTime && s.blockTime * 1000 < u.created_at - HOUR) {
          olds.add(s.signature);
          back.set(s.signature, s.blockTime);
        } else list.set(s.signature, s);
      }
    }
    back = new Map([...back].sort((x, y) => y[1] - x[1]).slice(0, 400));
    // what no node shows for now is put aside and asked again (at each look for five minutes, then every ten minutes, for a day): it never hides what comes after it. [signature, its time, first refusal, last try]
    const again = new Map((st.again || []).map((x) => [x[0], x]));
    const due = (x) => x[3] + (now() - x[2] < 5 * MIN ? 0 : 10 * MIN);
    const todo = [...list.values()].sort((x, y) => x.slot - y.slot || (y.signature < x.signature ? 1 : -1));
    const batch = [...[...again.values()].filter((x) => due(x) <= now()).map((x) => ({ signature: x[0], blockTime: x[1] })), ...todo].slice(
      0,
      60
    );
    const info = { symbol: 'SOL', decimals: 9, known: true };
    const t0 = now();
    const done = new Set();
    const mark = () => {
      // the oldest first: what is left comes at the next look
      for (const [a, sigs] of per) {
        const newest = sigs.find((s) => done.has(s.signature) || olds.has(s.signature));
        if (newest) marks[a] = newest.signature;
      }
      const more = todo.some((s) => !done.has(s.signature));
      if (more || back.size) unfinished.add(u.id);
      else unfinished.delete(u.id);
      if (again.size) later.set(u.id, Math.min(...[...again.values()].map(due)));
      else later.delete(u.id);
      q.setWallet.run(
        u.id,
        solana.id,
        JSON.stringify({ marks, more, seen: solSeen.get(u.id), again: [...again.values()], back: [...back] }),
        now()
      );
    };
    const each = async (s) => {
      let tx;
      try {
        tx = await solTx((m, p) => known(solana, m, p, 30_000, patient), s.signature);
        if (!tx || !tx.meta) throw new Error('not there yet');
        again.delete(s.signature);
      } catch (e) {
        const x = again.get(s.signature) || [s.signature, s.blockTime || 0, now(), 0];
        if (TIRED.test(words(e)) || (!again.has(s.signature) && again.size >= 8)) throw e; // the node is in trouble, not this operation: all of it at the next look
        if (now() - x[2] < DAY) {
          x[3] = now();
          again.set(s.signature, x);
          return;
        }
        again.delete(s.signature);
        faults.set(solana.id, { at: now(), why: `left out ${s.signature}: ${String(e.message).slice(0, 300)}` });
        const when = (s.blockTime || 0) * 1000 || now();
        miss(u, when - MIN, when + MIN, solana.id);
        return;
      }
      const at = (tx.blockTime || s.blockTime || 0) * 1000 || now();
      let r;
      try {
        r = solRead(tx, me);
      } catch {
        return;
      } // a form nobody expected: left out, it never blocks the rest
      const good = !tx.meta.err;
      q.settle.run(good ? 'confirmed' : 'failed', solana.id, s.signature);
      if (!good || !r.moves.length) count(u, at);
      if (r.fee > 0n) {
        const p = await worth(solana, 'native', info, at);
        q.fee.run(u.id, solana.id, s.signature, String(r.fee), p === null ? null : units(r.fee, 9) * p, at);
      }
      if (good)
        for (const [k, m] of r.moves.entries()) {
          let i = info;
          if (m.token !== 'native') {
            const own = (solana.tokens || []).find((x) => x.mint === m.token);
            const f = own || (await facts(solana.id, m.token).catch(() => null)) || q.followed.get(u.id, solana.id, m.token);
            i = f
              ? { symbol: clean(f.symbol) || 'TOKEN', decimals: m.decimals, known: true, usd: !!own && DOLLARS.has(own.symbol) }
              : { symbol: 'Unknown token', decimals: m.decimals, known: r.payer };
          }
          await put(solana, u, {
            hash: s.signature,
            pos: `s${k}${m.dir}`,
            at,
            dir: m.dir,
            token: m.token,
            raw: m.raw,
            who: m.who,
            info: i,
            own: r.payer,
          });
        }
    };
    if (back.size) mark(); // the list is known: it is not asked again
    for (const part of chunk(batch, 4)) {
      await Promise.all(part.map(each));
      for (const s of part) done.add(s.signature);
      if (part.length === 4) mark();
      if (now() - t0 > 25_000) break;
    } // what is done stays done, even if the next ones fail
    mark();
    while (back.size && now() - t0 < 25_000) {
      // old operations take a second each, and the free node wants rests: the others do not wait for the end of a long life
      const slow = doors(solana).some((d) => now() - (rest.get(d) || { until: 0 }).until < 10 * MIN);
      const r = await Promise.allSettled(
        [...back].slice(0, slow ? 2 : 4).map(async ([signature, blockTime]) => {
          await each({ signature, blockTime });
          back.delete(signature);
        })
      );
      mark();
      const no = r.find((x) => x.status === 'rejected');
      if (no) throw no.reason;
    }
  }
  // ---- Bitcoin: the list of the address ----
  async function btcWallet(u) {
    const me = u.btc_address;
    if (!bitcoin || !btcApi || !btcApi.txs || !me) return;
    const w = q.wallet.get(u.id, bitcoin.id);
    const st = w ? JSON.parse(w.mark) : {};
    let list = await btcApi.txs(me);
    if (!st.full && list.length >= 25)
      for (let i = 0; i < 6; i += 1) {
        const more = await btcApi.txs(me, list[list.length - 1].txid);
        if (!more.length) break;
        list = [...list, ...more];
        if (more.length < 25) break;
      }
    const info = { symbol: 'BTC', decimals: 8, known: true };
    for (const x of list) {
      const spent = (x.vin || []).reduce(
        (n, i) => n + (i.prevout && i.prevout.scriptpubkey_address === me ? BigInt(i.prevout.value) : 0n),
        0n
      );
      const got = (x.vout || []).reduce((n, o) => n + (o.scriptpubkey_address === me ? BigInt(o.value) : 0n), 0n);
      const fee = spent > 0n && (x.vin || []).every((i) => i.prevout && i.prevout.scriptpubkey_address === me) ? BigInt(x.fee || 0) : 0n;
      /* paid together with other addresses: nobody can say whose fee it is */ const d = got - spent + fee;
      const ok = !!(x.status && x.status.confirmed);
      const at = ok ? x.status.block_time * 1000 : now();
      if (!/^[0-9a-f]{64}$/.test(x.txid) || (d === 0n && fee === 0n)) continue;
      if (!ok && q.has.get(u.id, bitcoin.id, x.txid, d > 0n ? 'b-in' : 'b-out')) continue;
      const who =
        d > 0n
          ? (x.vin || []).map((i) => i.prevout && i.prevout.scriptpubkey_address).find((a) => a && a !== me)
          : (x.vout || []).map((o) => o.scriptpubkey_address).find((a) => a && a !== me);
      if (ok) q.settle.run('confirmed', bitcoin.id, x.txid);
      if (fee > 0n && ok) {
        const p = await worth(bitcoin, 'native', info, at);
        q.fee.run(u.id, bitcoin.id, x.txid, String(fee), p === null ? null : units(fee, 8) * p, at);
      }
      if (d !== 0n)
        await put(bitcoin, u, {
          hash: x.txid,
          pos: d > 0n ? 'b-in' : 'b-out',
          at,
          dir: d > 0n ? 'in' : 'out',
          token: 'native',
          raw: abs(d),
          who: who || null,
          info,
          ok,
          own: spent > 0n,
        });
    }
    const there = new Set(list.map((x) => x.txid));
    for (const r of q.waiting.all(u.id, bitcoin.id)) if (!there.has(r.hash)) q.gone.run(r.id); // announced, then replaced by another: it never happened
    q.setWallet.run(u.id, bitcoin.id, JSON.stringify({ full: true }), now());
  }
  const walletJobs = new Map(); // one reading at a time per person and network, and not more often than every 20 seconds
  function wallet(u, kind, force = false) {
    const c = kind === 'sol' ? solana : bitcoin;
    if (!c || !(kind === 'sol' ? u.sol_address : u.btc_address)) return Promise.resolve();
    const k = `${kind}|${u.id}`;
    if (walletJobs.has(k)) return walletJobs.get(k);
    if (isBusy(u)) return Promise.resolve();
    const w = q.wallet.get(u.id, c.id);
    if (!force && w && now() - w.at < 20_000) return Promise.resolve();
    const p = (kind === 'sol' ? solWallet(u) : btcWallet(u)).finally(() => walletJobs.delete(k));
    walletJobs.set(k, p);
    return p;
  }
  /** who received something on Solana? One question for a hundred addresses: the coin, and the accounts of USDC and USDT */
  const solSeen = new Map();
  async function solChanged(users) {
    const list = users.filter((u) => u.sol_address);
    const mints = (solana.tokens || []).slice(0, 2);
    const rows = list.flatMap((u) => [
      [u, u.sol_address],
      ...mints.map((m) => [u, SOL.tokenAccountOf(u.sol_address, m.mint, SOL.TOKEN_PROGRAM)]),
    ]);
    const now0 = new Map();
    for (const part of chunk(rows, 100)) {
      const r = await solCall('getMultipleAccounts', [part.map((x) => x[1]), { encoding: 'base64', commitment: 'confirmed' }]);
      part.forEach(([u], i) => {
        const v = r.value[i];
        now0.set(u.id, `${now0.get(u.id) || ''}|${v ? `${v.lamports}.${String((v.data || [])[0] || '').slice(80, 100)}` : '-'}`);
      });
    }
    const out = [];
    for (const u of list) {
      let was = solSeen.get(u.id);
      const is = now0.get(u.id);
      solSeen.set(u.id, is);
      if (was === undefined) {
        const w = q.wallet.get(u.id, solana.id);
        was = w ? JSON.parse(w.mark).seen : /^(\|-)+$/.test(is) ? is : undefined;
      }
      if (was !== is) out.push(u);
    }
    return out; // after a restart: compared with what was written down, so that what came meanwhile is seen
  }
  async function wallets(everybody) {
    const users = everybody.filter((u) => !isBusy(u));
    if (solana) {
      const now1 = (await solChanged(users).catch(() => [])).slice(0, 20);
      const soon = users.filter((x) => (later.get(x.id) || Infinity) <= now() && !now1.includes(x)).slice(0, 5);
      const long = users.filter((x) => unfinished.has(x.id) && !now1.includes(x) && !soon.includes(x));
      const one = long.find((x) => x.id > turn2) || long[0];
      if (one) turn2 = one.id;
      for (const u of [...now1, ...soon, ...(one ? [one] : [])])
        await wallet(u, 'sol', true).catch(() => {
          unfinished.add(u.id);
        });
    } // read again at the next look, even if nothing moves until then. Of those who have a long life to read, one at each look, in turn
    if (bitcoin && btcApi)
      for (const u of users
        .filter((x) => x.btc_address)
        .map((x) => [x, (q.wallet.get(x.id, bitcoin.id) || { at: 0 }).at])
        .filter(([, at]) => now() - at > 10 * MIN)
        .sort((a, b) => a[1] - b[1])
        .slice(0, 3)
        .map(([x]) => x))
        await wallet(u, 'btc', true).catch(() => {
          q.setWallet.run(u.id, bitcoin.id, (q.wallet.get(u.id, bitcoin.id) || { mark: '{}' }).mark, now());
        });
  }

  let wjob = null;
  let swept = 0;
  /** one look everywhere it is due. Returns when all of it is done (the tests wait for it; the clock below does not) */
  function round(force = false) {
    const users = q.users.all();
    if (!users.length) return Promise.resolve();
    for (const [id, b] of busy)
      if (!b.back && b.until <= now()) {
        q.afresh.run(id);
        keep({ id }, { ...b, back: 1 });
      }
    /* their time is over: read again, from now */ if (now() - swept > DAY) {
      swept = now();
      q.junk.run(now() - 60 * DAY);
      for (const u of users) q.junkOf.run(u.id);
      full.clear();
      steps.clear();
      tally.clear();
    }
    const list = nets(users.filter((u) => u.address))
      .filter(({ c, pace }) => force || now() - (lastRun.get(c.id) || 0) >= (pace || every))
      .map(({ c, users: l }) =>
        net(c, l).then(
          () => {
            faults.delete(c.id);
          },
          (e) => {
            faults.set(c.id, { at: now(), why: String((e.rpc && e.rpc.message) || e.message).slice(0, 200) });
          }
        )
      );
    if (!wjob)
      wjob = wallets(users)
        .catch(() => {})
        .finally(() => {
          wjob = null;
        });
    return Promise.all([...list, wjob]);
  }
  let timer = null;
  const start = () => {
    timer = setInterval(() => {
      round().catch(() => {});
    }, 10_000);
    timer.unref();
    setTimeout(() => {
      round().catch(() => {});
    }, 4000).unref();
  };
  /** somebody just traded here: this network is read in a few seconds rather than in forty, so that the trade is on the charts at once (lib/market/crowd.js). Never more than once in three seconds for the same one */
  const hurried = new Map();
  function soon(id, u) {
    if (!timer) return;
    const sol = !!solana && id === solana.id;
    const k = sol ? `sol|${u.id}` : String(id);
    for (const s of [3500, 9000])
      setTimeout(() => {
        if (now() - (hurried.get(k) || 0) < 3000) return;
        if (hurried.size > 5000) hurried.clear();
        hurried.set(k, now());
        if (sol) wallet(u, 'sol', true).catch(() => {});
        else {
          lastRun.delete(id);
          round().catch(() => {});
        }
      }, s).unref();
  }
  return {
    round,
    start,
    soon,
    stop: () => clearInterval(timer),
    wallet,
    user: (id) => q.user.get(id),
    state: (id) => q.net.get(id),
    missed: (id) => book({ id }).gaps,
    left: (id) => {
      const w = solana && q.wallet.get(id, solana.id);
      return w ? (JSON.parse(w.mark).back || []).length : 0;
    },
    aside: () => [...busy.values()].filter((b) => b.until > now()).length,
    changes,
    blockAt,
    solRead,
    ways,
    faults,
    about,
    worth,
  };
}
module.exports = { makeMoves, CORE, DOLLARS, COINS, clean, nameOf };
