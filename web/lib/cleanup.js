'use strict';
// "Clean up": the small money that sleeps in a wallet (/app/cleanup, and /cleanup for anyone, without an account).
//   - Solana: the deposits kept by token accounts (shared/solana-cleanup.js says what they are, and writes the transactions).
//   - Ethereum-type networks: no deposit sleeps behind a token there, so burning one gives nothing back and costs a fee: never proposed. What can really be recovered:
//     wrapped coins (WETH, WBNB...), and the small leftovers that still have a price, when they are worth more than the network fees of their sale.
//   - Bitcoin: nothing, and the page does not pretend otherwise.
// The server only reads. Every transaction is written, checked and signed in the browser (public/js/cleanup.js). It is free: Fort Wallet keeps nothing of it.
const { Interface } = require('ethers');
const C = require('../shared/solana-cleanup');
const X = require('../shared/solana-xpay');
const MIN = 60_000;
const HOUR = 60 * MIN;
const PROGRAMS = [X.TOKEN, C.TOKEN22];
const SURE = { commitment: 'confirmed' };
const META = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'; // Metaplex: where the names of ordinary tokens are written
const BIDI = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff<>]/g;
const clean = (s, n) =>
  String(s || '')
    .normalize('NFKC')
    .replace(BIDI, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
/** a stranger chooses the name of a token: one that sends people to a site is not repeated here */
const AD =
  /https?:|www\.|t\.me|\b[a-z0-9-]{2,}\s?[.,]\s?(com|net|org|io|xyz|app|fi|gg|me|co|site|online|live|top|vip|pro|club|info|cc|lol|fun|claims?|finance|network|events?|gift|gifts|bot|ai|dev|sh|to|us|ru|cn|in)\b|claim|airdrop|reward|voucher|\bvisit\b|\bbonus\b|free mint/i;

/** name and symbol in the account that Metaplex keeps for a token: its key, who can change it, the token, then the two texts with their length */
function readMeta(b) {
  if (!b || b.length < 72 || b[0] !== 4) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 65;
  const text = () => {
    if (i + 4 > b.length) return '';
    const n = v.getUint32(i, true);
    i += 4;
    if (n > 200 || i + n > b.length) {
      i = b.length;
      return '';
    }
    const s = new TextDecoder().decode(b.slice(i, i + n)).replace(/\0+/g, '');
    i += n;
    return s;
  };
  const name = text();
  return { name, symbol: text() };
}

function makeCleanup({ solana, call, spot, listOf = async () => [], coinUsd = async () => null, now = () => Date.now() }) {
  const ask = (m, p, ms = 12_000) => call(solana, m, p, ms);
  // ---- the deposit that the network asks today: (128 + size) bytes at one price for all. Two answers of the network give this price, and prove that it still works this way
  let rule = null;
  let job = null;
  async function deposit() {
    if (rule && now() - rule.at < 5 * MIN) return rule;
    if (job) return job;
    job = Promise.all([0, 165].map((n) => ask('getMinimumBalanceForRentExemption', [n])))
      .then(([a, b]) => {
        const each = (b - a) / 165;
        if (!Number.isInteger(a) || !Number.isInteger(each) || !(each > 0) || a !== 128 * each)
          throw new Error('the deposit is worked out in another way');
        rule = { each, at: now() };
        return rule;
      })
      .finally(() => {
        job = null;
      });
    return job;
  }
  const least = (r, size) => BigInt((128 + size) * r.each);

  /** every token account of a wallet: { list, odd: how many have a form that we do not know } */
  async function accounts(owner) {
    const got = await Promise.all(
      PROGRAMS.map((programId) => ask('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed', ...SURE }], 25_000))
    );
    const list = [];
    let odd = 0;
    for (const r of got)
      for (const x of (r && r.value) || []) {
        const a = C.read(x);
        if (a && a.owner === owner) list.push(a);
        else odd += 1;
      }
    return { list, odd };
  }
  const solPrice = async () => {
    const p = await coinUsd().catch(() => null);
    return p > 0 ? p : null;
  };

  /** What comes back, in a few numbers. back: without touching a single token (deposits in excess, empty accounts) */
  function count(list, r) {
    const n = { back: 0n, extra: { n: 0, sol: 0n }, empty: { n: 0, sol: 0n }, held: { n: 0, sol: 0n }, wsol: { n: 0, sol: 0n }, stuck: 0 };
    const put = (k, v) => {
      n[k].n += 1;
      n[k].sol += v;
    };
    for (const a of list.map((x) => C.sort(x, least(r, x.size)))) {
      if (a.kind === 'wsol') {
        if (!a.shut) put('wsol', a.whole);
        continue;
      }
      if (a.kind === 'empty' && !a.shut) {
        put('empty', a.whole);
        n.back += a.whole;
        continue;
      }
      if (a.extra > 0n) {
        put('extra', a.extra);
        n.back += a.extra;
      }
      if (a.shut) n.stuck += 1;
      else put('held', a.whole - a.extra);
    }
    return n;
  }
  const kept = new Map();
  const jobs = new Map();
  const text = (n) => ({
    back: String(n.back),
    stuck: n.stuck,
    ...Object.fromEntries(['extra', 'empty', 'held', 'wsol'].map((k) => [k, { n: n[k].n, sol: String(n[k].sol) }])),
  });
  /** for anyone, by address. Kept two minutes in memory, written nowhere */
  async function sums(owner) {
    const h = kept.get(owner);
    if (h && now() - h.at < 2 * MIN) return h.v;
    if (jobs.has(owner)) return jobs.get(owner);
    if (jobs.size >= 12) throw Object.assign(new Error('busy'), { busy: true });
    const p = (async () => {
      const [r, { list, odd }, usd] = await Promise.all([deposit(), accounts(owner), solPrice()]);
      const v = { address: owner, accounts: list.length, odd, usd, each: r.each, ...text(count(list, r)) };
      for (const [k, x] of kept) if (now() - x.at > 2 * MIN) kept.delete(k);
      if (kept.size > 1000) kept.clear();
      kept.set(owner, { at: now(), v });
      return v;
    })().finally(() => jobs.delete(owner));
    jobs.set(owner, p);
    return p;
  }
  const forget = (owner) => {
    kept.delete(owner);
  };

  const MOST = 3000; // accounts shown at once: the ones that give the most first
  /** for the wallet page: each account, as short as possible. The page sorts them again with the same code, and the network has the last word before anything is signed */
  async function view(owner) {
    const [r, { list, odd }, usd, coin] = await Promise.all([deposit(), accounts(owner), solPrice(), ask('getBalance', [owner, SURE])]);
    list.sort((a, b) => (b.lamports > a.lamports ? 1 : b.lamports < a.lamports ? -1 : 0));
    forget(owner);
    return {
      address: owner,
      usd,
      each: r.each,
      coin: String(coin.value),
      odd,
      more: Math.max(0, list.length - MOST),
      accounts: list
        .slice(0, MOST)
        .map((a) => ({
          a: a.address,
          p: PROGRAMS.indexOf(a.program),
          s: a.size,
          l: String(a.lamports),
          m: a.mint,
          q: String(a.amount),
          d: a.decimals,
          ...(a.frozen ? { f: 1 } : {}),
          ...(a.native ? { n: 1 } : {}),
          ...(a.closer ? { c: a.closer } : {}),
          ...(a.tax ? { t: 1 } : {}),
        })),
    };
  }

  // ---- what the tokens are: their name, and what they are worth. No price is never "worth nothing": it is "nobody we know buys it right now"
  const names = new Map();
  async function naming(mints) {
    const todo = mints.filter((m) => !names.has(m));
    for (let i = 0; i < todo.length; i += 50) {
      const part = todo.slice(i, i + 50);
      const places = part.map((m) => X.derive([new TextEncoder().encode('metadata'), X.raw(META), X.raw(m)], META));
      let got;
      try {
        got = await Promise.all([
          ask('getMultipleAccounts', [part, { encoding: 'jsonParsed', ...SURE }], 15_000),
          ask('getMultipleAccounts', [places, { encoding: 'base64', ...SURE }], 15_000),
        ]);
      } catch {
        continue; /* without a name, for now */
      }
      if (names.size > 20_000) names.clear();
      part.forEach((m, k) => {
        const a = got[0].value[k];
        const b = got[1].value[k];
        const info = a && a.data && a.data.parsed && a.data.parsed.info;
        const own = info && (info.extensions || []).find((x) => x.extension === 'tokenMetadata');
        const t = own && own.state ? own.state : b && b.owner === META ? readMeta(new Uint8Array(Buffer.from(b.data[0], 'base64'))) : null;
        names.set(m, {
          name: t ? t.name : '',
          symbol: t ? t.symbol : '',
          one: !!info && info.supply === '1' && Number(info.decimals) === 0,
        });
      });
    }
  }
  async function tokens(mints) {
    const list = new Map((await listOf().catch(() => [])).map((t) => [t.address, t]));
    const [prices] = await Promise.all([spot.prices(501, mints).catch(() => null), naming(mints)]);
    return mints.map((m) => {
      const l = list.get(m);
      const n = names.get(m) || {};
      const real = !!l && l.verificationStatus === 'verified';
      const said = [real ? l.name : n.name, real ? l.symbol : n.symbol];
      const ad = !real && said.some((s) => AD.test(String(s || '')));
      const usd = prices ? prices.get(m) || (l && Number(l.priceUSD) > 0 ? Number(l.priceUSD) : null) : undefined;
      return {
        mint: m,
        name: ad ? '' : clean(said[0], 40),
        symbol: ad ? '' : clean(said[1], 14),
        ...(ad ? { ad: true } : {}),
        ...(real ? { known: true } : {}),
        ...(n.one ? { one: true } : {}),
        usd: usd === undefined ? null : usd,
        ...(usd === undefined ? { silent: true } : {}),
      }; // silent: the source of prices did not answer. That is not "no price"
    });
  }
  return { deposit, accounts, count, sums, view, tokens, forget, least };
}

// ---------------------------------------------------------------- Ethereum-type networks
/** the wrapped coin of each network: withdraw() gives the coin back, one for one. Checked on a copy of each network (tools/try-cleanup.js) */
const WRAPPED = {
  1: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  8453: '0x4200000000000000000000000000000000000006',
  42161: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  10: '0x4200000000000000000000000000000000000006',
  137: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
  56: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  4663: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
};
const ERC20 = new Interface(['function balanceOf(address) view returns (uint256)']);
const low = (a) => String(a || '').toLowerCase();
const SMALL = 10; // dollars: above, it is not a leftover any more, and the page Buy / Sell shows its price at leisure
const GAS = { unwrap: 60_000n, sell: 420_000n }; // a permission and a sale; what the network really asks is said before the signature

function makeLeftovers({
  call,
  wrapped = WRAPPED,
  rowOf,
  listOf = async () => [],
  coinUsd,
  sells = () => true,
  trapOf = async () => ({ level: 'unknown' }),
  ours = () => false,
}) {
  /** one network of this wallet: what can really be recovered there */
  async function network(c, owner, user) {
    const w = wrapped[c.id] || null;
    const [row, price, usd, held, list] = await Promise.all([
      rowOf(c, owner, user),
      call(c, 'eth_gasPrice', [], 8000).then(BigInt),
      coinUsd(c),
      w
        ? call(c, 'eth_call', [{ to: w, data: ERC20.encodeFunctionData('balanceOf', [owner]) }, 'latest'], 8000).then((x) =>
            BigInt(x === '0x' ? 0 : x)
          )
        : 0n,
      listOf(c.id).catch(() => []),
    ]);
    if (row.error && !row.assets.length) throw new Error('silent');
    if (!(usd > 0)) return { id: c.id, name: c.name, symbol: c.symbol, noPrice: true, wrapped: null, small: [], tiny: 0, traps: 0 };
    const fee = (units) => (Number(price * units) / 1e18) * usd;
    const by = new Map(list.map((t) => [low(t.address), t]));
    const coin = row.assets.find((a) => !a.token);
    const small = [];
    let tiny = 0;
    let traps = 0;
    if (sells())
      for (const a of row.assets) {
        if (
          !a.token ||
          low(a.token) === low(w) ||
          (c.nativeAlias && low(a.token) === low(c.nativeAlias)) ||
          !a.balance ||
          a.balance === '0' ||
          a.found /* on no list: not touched */ ||
          ours(c.id, a.token)
        )
          continue;
        const value = a.price > 0 ? (Number(a.balance) / 10 ** a.decimals) * a.price : 0;
        if (value > SMALL) continue;
        if (!(value > fee(GAS.sell) * 1.1 + 0.01)) {
          tiny += 1;
          continue;
        } // selling it would cost as much as it gives
        const l = by.get(low(a.token));
        const real = !!l && l.verificationStatus === 'verified';
        if (!real && small.length < 15) {
          const t = await trapOf(c, a.token).catch(() => ({ level: 'unknown' }));
          if (t.level !== 'ok' && t.level !== 'warn') {
            traps += 1;
            continue;
          }
        } // a token that may be a trap is never touched, not even to sell it
        small.push({
          token: a.token,
          symbol: clean(a.symbol, 14) || 'Token',
          name: clean(a.name, 40),
          decimals: a.decimals,
          raw: a.balance,
          usd: value,
          known: real,
        });
      }
    small.sort((x, y) => y.usd - x.usd);
    const wUsd = (Number(held) / 1e18) * usd;
    return {
      id: c.id,
      name: c.name,
      symbol: c.symbol,
      coin: coin ? coin.balance : null,
      coinUsd: usd,
      fee: { unwrap: fee(GAS.unwrap), sell: fee(GAS.sell) },
      wrapped: held > 0n && wUsd > fee(GAS.unwrap) ? { token: w, raw: String(held), usd: wUsd } : null,
      small: small.slice(0, 15),
      tiny,
      traps,
    };
  }
  /** soon: a network that takes more than this is left out, and said */
  const soon = (p, ms) =>
    new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error('slow')), ms);
      if (t.unref) t.unref();
      p.then(
        (v) => {
          clearTimeout(t);
          ok(v);
        },
        (e) => {
          clearTimeout(t);
          no(e);
        }
      );
    });
  const look = (chains, owner, user) =>
    Promise.all(chains.map((c) => soon(network(c, owner, user), 30_000).catch(() => ({ id: c.id, name: c.name, silent: true }))));
  return { look, network };
}

function mountCleanup(
  app,
  {
    db,
    fail,
    needUser,
    limiter,
    place,
    solana,
    clean: tool,
    leftovers,
    chainsOf,
    isSol,
    isBtc = () => false,
    family = () => [],
    view: viewOf = (w) => w,
    tell = async () => {},
    noTimers,
    now = () => Date.now(),
  }
) {
  const mine = limiter(20, 10 * MIN);
  const own = limiter(30, 5 * MIN);
  const busy = (res, e) =>
    e.busy
      ? fail(res, 503, 'Many people are looking right now. Try again in a minute.')
      : fail(res, 502, 'Solana did not answer. Try again in a moment.');
  // for anyone: how much SOL sleeps behind an address. It travels in the body of the request, is kept two minutes in memory and written nowhere
  app.post('/api/cleanup', async (req, res) => {
    if (!solana) return fail(res, 404, 'Solana is not available here.');
    const text = String((req.body || {}).address || '')
      .trim()
      .slice(0, 400);
    const [a] = (text.match(/(?<![0-9a-zA-Z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![0-9a-zA-Z])/g) || []).filter(isSol);
    if (secret(text))
      return fail(
        res,
        400,
        'Stop: this looks like a secret, not an address. Never paste your key or your words anywhere. We did not keep it.'
      );
    if (!a)
      return fail(
        res,
        400,
        /0x[0-9a-fA-F]{40}/.test(text) || isBtc(text)
          ? 'This is not a Solana address. On the other networks, no deposit sleeps behind a token.'
          : /\.sol$/i.test(text)
            ? 'Paste the address itself, not its .sol name.'
            : 'Paste a Solana address: 32 to 44 letters and numbers.'
      );
    const who = place(req);
    if (!mine.check(who)) return fail(res, 429, 'Too many checks. Wait a few minutes.');
    mine.hit(who);
    res.set('Cache-Control', 'no-store');
    try {
      return res.json(await tool.sums(a));
    } catch (e) {
      return busy(res, e);
    }
  });
  if (!solana && !leftovers) return { tick: async () => 0 };
  const pace = (req, res) => {
    if (own.check(req.user.id)) {
      own.hit(req.user.id);
      return true;
    }
    fail(res, 429, 'Too many requests. Wait a minute.');
    return false;
  };
  app.get('/api/cleanup/solana', needUser, async (req, res) => {
    if (!solana || !req.user.sol_address) return res.json({ address: null });
    if (!pace(req, res)) return undefined;
    try {
      return res.json(await tool.view(req.user.sol_address));
    } catch (e) {
      return busy(res, e);
    }
  });
  app.post('/api/cleanup/tokens', needUser, async (req, res) => {
    const l = (req.body || {}).mints;
    if (!solana || !Array.isArray(l) || !l.length || l.length > 60 || !l.every((m) => typeof m === 'string' && isSol(m)))
      return fail(res, 400, 'Invalid list.');
    const k = `t${req.user.id}`;
    if (!own.check(k)) return fail(res, 429, 'Too many requests. Wait a minute.');
    if (l.length > 5) own.hit(k);
    return res.json({ tokens: await tool.tokens([...new Set(l)]) });
  });
  // the other wallets of the same account: how much sleeps in each, so that nobody has to open them one by one
  app.get('/api/cleanup/wallets', needUser, async (req, res) => {
    if (!solana) return res.json({ wallets: [] });
    const l = family(req.account)
      .filter((w) => w.sol_address && w.id !== req.wallet.id)
      .slice(0, 20);
    const out = [];
    for (let i = 0; i < l.length; i += 4)
      out.push(
        ...(await Promise.all(
          l.slice(i, i + 4).map(async (w) => {
            const s = await tool.sums(w.sol_address).catch(() => null);
            return { ...viewOf(w), back: s ? s.back : null };
          })
        ))
      );
    return res.json({ wallets: out });
  });
  app.get('/api/cleanup/evm', needUser, async (req, res) => {
    if (!leftovers || !req.user.address) return res.json({ networks: [] });
    if (!pace(req, res)) return undefined;
    return res.json({ networks: await leftovers.look(chainsOf(req.user), req.user.address, req.user) });
  });

  // ---- the day Solana lowers its deposit again (two steps were still to come on 29 December 2026), there is SOL to take back once more: its people hear of it, once
  const kv = {
    get: db.prepare('SELECT value FROM app_secrets WHERE name = ?'),
    set: db.prepare('INSERT INTO app_secrets (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value'),
  };
  const KEY = 'cleanup_step';
  const next = db.prepare('SELECT id, sol_address FROM users WHERE sol_address IS NOT NULL AND id > ? ORDER BY id LIMIT ?');
  let running = false;
  /** one look: has the price of a byte fallen since the last time? If so, everyone is looked at, a few people at each look. Returns how many were told */
  async function tick(most = 40) {
    if (!solana || running) return 0;
    running = true;
    let told = 0;
    try {
      const { each } = await tool.deposit();
      const raw = kv.get.get(KEY);
      const s = raw ? JSON.parse(raw.value) : null;
      if (!s) {
        kv.set.run(KEY, JSON.stringify({ each, at: null }));
        return 0;
      }
      if (each < s.each) {
        s.each = each;
        s.at = 0;
      } else if (each > s.each) s.each = each; // raised again: nothing to say
      if (s.at !== null) {
        const l = next.all(s.at, most);
        for (const u of l) {
          const v = await tool.sums(u.sol_address).catch(() => null);
          if (v && BigInt(v.back) >= 1_000_000n) {
            await tell(u.id, 'cleanup_more', { amount: amount(v.back) }, '/app/cleanup');
            told += 1;
          }
          s.at = u.id;
        }
        if (l.length < most) s.at = null;
      }
      kv.set.run(KEY, JSON.stringify(s));
      return told;
    } catch {
      return told; /* next time */
    } finally {
      running = false;
    }
  }
  if (!noTimers)
    setInterval(() => {
      tick().catch(() => {});
    }, HOUR / 4).unref();
  return { tick };
}
/** words or a key instead of an address. The page looks first (js/cleanup-check.js): this is the second lock */
const secret = (t) => {
  const s = String(t).trim();
  return (
    s.split(/\s+/).length >= 11 ||
    /^(0x)?([0-9a-fA-F]{64}|[0-9a-fA-F]{128})$/.test(s) ||
    /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(s) ||
    /^\[\s*\d{1,3}(\s*,\s*\d{1,3}){20,}/.test(s)
  );
};
/** lamports for a message: "0.1491 SOL" */
const amount = (raw) => {
  const v = Number(BigInt(raw)) / 1e9;
  return `${v >= 1 ? v.toFixed(2) : v.toFixed(4)} SOL`;
};
module.exports = { makeCleanup, makeLeftovers, mountCleanup, readMeta, secret, amount, AD, WRAPPED, SMALL };
