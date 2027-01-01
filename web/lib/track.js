'use strict';
// Wallet tracker: what any wallet gained or lost, in the last days, on the tokens that it bought in these days, and its best buys. All of it is public on the networks.
//   - History: one reading for seven networks (Alchemy's transfers, with a free key: ALCHEMY_KEY in web/.env), Solana with the same key. Nothing is kept: a few minutes in memory.
//   - A purchase: money left the wallet (the coin of the network, or dollars) and a token came in, in the same transaction. A sale: the other way round. What is received without
//     paying (a gift, an airdrop, a transfer between two wallets) is not a purchase: selling it is not a gain here, since nobody knows what it cost.
//   - What is still held counts for what the market would really pay for it, not for the last price: a small pool cannot buy a large bag (lib/perf.js does the same).
// The coins themselves are not followed: holding ETH is not a trade. Network fees are not counted. The page says both.
const { MONEY } = require('./pnl');
const low = (a) => String(a || '').toLowerCase();
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MIN = 60_000;
const NETS = {
  4663: 'robinhood-mainnet',
  8453: 'base-mainnet',
  1: 'eth-mainnet',
  56: 'bnb-mainnet',
  42161: 'arb-mainnet',
  10: 'opt-mainnet',
  137: 'matic-mainnet',
};
const IDS = Object.fromEntries(Object.entries(NETS).map(([id, n]) => [n, Number(id)]));
const SOL = 501;
/** where Alchemy tells the coins that a contract gives ("internal"), which is how a sale is paid in ETH. Not on Arbitrum nor OP Mainnet (its documentation, 29 December 2026): there, the balance before and after the sale says it */
const INNER = new Set([4663, 8453, 1, 56, 137]);
const MOST_NETS = 5;
const HOSTS = { 'matic-mainnet': 'polygon-mainnet' };
/** the coin of each network, wrapped: the same money */
const WRAPPED = {
  ...Object.fromEntries(Object.entries(require('./cleanup').WRAPPED).map(([id, a]) => [id, low(a)])),
  501: 'So11111111111111111111111111111111111111112',
};
const PAGE = 1000;
const PAGES = 3;
const DUST = 1; // dollars: below, a purchase is noise
const clean = (s, n) =>
  String(s || '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff<>]/g, '')
    .trim()
    .slice(0, n);
const units = (raw, dec) => Number((BigInt(raw) * 1_000_000_000n) / 10n ** BigInt(dec)) / 1e9;
const nap = (ms) =>
  new Promise((r) => {
    setTimeout(r, ms);
  });

/** The sum of a wallet's trades. txs: [{ chain, hash, at, d: { token: quantity in (+) or out (-) } }]. isMoney(chain, token), usdAt(chain, token, at) for the money, now: Map "chain|token" -> { usd, sure, liq }.
 *  Returns { rows: one for each token bought in these days, others: sales of what was there before } */
function sum({ txs, isMoney, usdAt, now, minUsd = DUST }) {
  const by = new Map();
  const row = (chain, token) => {
    const k = `${chain}|${token}`;
    if (!by.has(k))
      by.set(k, {
        chain,
        token,
        qty: 0,
        cost: 0,
        bought: 0,
        spent: 0,
        sold: 0,
        got: 0,
        gain: 0,
        buys: 0,
        sells: 0,
        first: null,
        last: null,
        old: 0,
        gifts: 0,
        moved: 0,
        rough: false,
      });
    return by.get(k);
  };
  const worth = (chain, token, n) => {
    const x = now.get(`${chain}|${token}`);
    return x && x.usd > 0 ? n * x.usd : null;
  };
  for (const t of [...txs].sort((a, b) => a.at - b.at)) {
    let money = 0;
    let blind = false;
    const inn = [];
    const out = [];
    for (const [token, n] of Object.entries(t.d)) {
      if (!n) continue;
      if (isMoney(t.chain, token)) {
        const p = usdAt(t.chain, token, t.at);
        if (p === null) blind = true;
        else money += n * p;
      } else if (n > 0) inn.push([token, n]);
      else out.push([token, -n]);
    }
    if (!inn.length && !out.length) continue;
    /** a sum shared between several tokens of one transaction: by what they are worth now, else all to the first one that has a price */
    const share = (l, v) => {
      if (l.length === 1) return [v];
      const w = l.map(([k, n]) => worth(t.chain, k, n) || 0);
      const all = w.reduce((a, b) => a + b, 0);
      return all > 0 ? w.map((x) => (v * x) / all) : l.map(() => null);
    };
    let paid = inn.map(() => null);
    let got = out.map(() => null);
    let rough = false;
    if (!blind && money < 0 && inn.length && !out.length) paid = share(inn, -money);
    else if (!blind && money > 0 && out.length && !inn.length) got = share(out, money);
    else if (!blind && inn.length && out.length) {
      // a token for another: what was given is worth what came. The surest price of the two sides is the one that counts
      const a = out.map(([k, n]) => worth(t.chain, k, n));
      const b = inn.map(([k, n]) => worth(t.chain, k, n));
      const sure = (l) => l.every(([k]) => (now.get(`${t.chain}|${k}`) || {}).sure);
      const A = a.every((x) => x !== null) ? a.reduce((n, x) => n + x, 0) + Math.max(0, -money) : null;
      const B = b.every((x) => x !== null) ? b.reduce((n, x) => n + x, 0) + Math.max(0, money) : null;
      /* all that went out, all that came in: the same value */ const v =
        sure(out) && A !== null ? A : sure(inn) && B !== null ? B : A !== null && B !== null ? Math.min(A, B) : null;
      if (v !== null && v > 0) {
        rough = true;
        paid = share(inn, Math.max(0, v - Math.max(0, money)));
        got = share(out, Math.max(0, v - Math.max(0, -money)));
      }
    }
    inn.forEach(([k, n], i) => {
      const r = row(t.chain, k);
      r.last = t.at;
      if (paid[i] === null || paid[i] < 0.01) {
        r.gifts += n;
        return;
      }
      r.qty += n;
      r.cost += paid[i];
      r.bought += n;
      r.spent += paid[i];
      r.buys += 1;
      r.first = r.first || t.at;
      r.rough = r.rough || rough;
    });
    out.forEach(([k, n], i) => {
      const r = row(t.chain, k);
      r.last = t.at;
      const known = Math.min(n, r.qty);
      const cost = r.qty > 0 ? (r.cost * known) / r.qty : 0;
      r.qty -= known;
      r.cost -= cost;
      if (r.qty < 1e-12) {
        r.qty = 0;
        r.cost = 0;
      }
      if (got[i] === null) {
        if (known > 0) {
          r.moved += known;
          r.spent -= cost;
          r.bought -= known;
        }
        return;
      } // sent elsewhere: it leaves the count with what it cost, nothing gained, nothing lost
      const v = (got[i] * known) / n;
      if (known > 0) {
        r.sold += known;
        r.got += v;
        r.gain += v - cost;
        r.sells += 1;
        r.rough = r.rough || rough;
      }
      r.old += got[i] - v;
    });
  }
  const rows = [];
  let others = 0;
  for (const r of by.values()) {
    others += r.old;
    if (!(r.buys > 0) || r.spent < minUsd) continue;
    const x = now.get(`${r.chain}|${r.token}`);
    let value = 0;
    let blind = false;
    if (r.qty > 0) {
      if (!x || !(x.usd > 0)) blind = true;
      else if (x.sure) value = r.qty * x.usd;
      else {
        const half = Math.max(0, x.liq || 0) / 2;
        value = half > 0 ? (r.qty * x.usd * half) / (r.qty * x.usd + half) : 0;
      }
    }
    const gain = r.gain + value - r.cost;
    rows.push({
      chain: r.chain,
      token: r.token,
      spent: r.spent,
      got: r.got,
      value,
      gain,
      pct: gain / r.spent,
      buys: r.buys,
      sells: r.sells,
      first: r.first,
      last: r.last,
      held: r.bought > 0 ? Math.min(1, r.qty / r.bought) : 0,
      avg: r.spent / r.bought,
      price: x && x.usd > 0 ? x.usd : null,
      dead: blind,
      thin: !!x && !x.sure && (x.liq || 0) < 10_000,
      rough: r.rough,
    });
  }
  return { rows: rows.sort((a, b) => b.gain - a.gain), others };
}

/** what came in and went out of a wallet, read on seven networks at once */
function makeReader({
  key,
  fetchImpl = fetch,
  now = () => Date.now(),
  base = 'https://api.g.alchemy.com/data/v1',
  rpc = (net) => `https://${HOSTS[net] || net}.g.alchemy.com/v2/${key}`,
  wait = 700,
}) {
  async function page(body) {
    for (let k = 0; ; k += 1) {
      const r = await fetchImpl(`${base}/${key}/transfers/by-address`, {
        method: 'POST',
        signal: AbortSignal.timeout(25_000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      }).catch(() => null);
      if (r && r.ok) return r.json();
      if (r && (r.status === 401 || r.status === 403)) throw Object.assign(new Error('the key is refused'), { key: true });
      if (k >= 3) throw new Error('no answer');
      await nap(wait * (k + 1));
    }
  }
  /** what one transaction changed in the coins of a wallet: its balance after that block, less the one before, the network fee put aside. null when nobody answers */
  async function came(chain, me, t) {
    const n = BigInt(t.block);
    const ask = [
      ['eth_getTransactionReceipt', [t.hash]],
      ['eth_getBalance', [me, `0x${n.toString(16)}`]],
      ['eth_getBalance', [me, `0x${(n - 1n).toString(16)}`]],
    ].map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params }));
    for (let k = 0; k < 3; k += 1) {
      const r = await fetchImpl(rpc(NETS[chain]), {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(ask),
      }).catch(() => null);
      const j = r && r.ok ? await r.json().catch(() => null) : null;
      const [x, after, before] = [0, 1, 2].map((id) => ((Array.isArray(j) && j.find((y) => y.id === id)) || {}).result);
      if (x && after && before) {
        const fee = low(x.from) === me ? BigInt(x.gasUsed || 0) * BigInt(x.effectiveGasPrice || 0) + BigInt(x.l1Fee || 0) : 0n;
        return Number(BigInt(after) - BigInt(before) + fee) / 1e18;
      }
      await nap(wait * (k + 1));
    }
    return null;
  }
  /** -> { txs, since: how far it really goes back, silent: [networks without an answer], symbols: Map "chain|token" -> { symbol, decimals } } */
  return async function read(address, days, ids = Object.keys(NETS).map(Number)) {
    const me = low(address);
    const from = now() - days * DAY;
    const by = new Map();
    const about = new Map();
    const silent = new Set();
    let since = from;
    const groups = [];
    for (const l of [ids.filter((id) => INNER.has(id)), ids.filter((id) => !INNER.has(id))])
      for (let i = 0; i < l.length; i += MOST_NETS) groups.push(l.slice(i, i + MOST_NETS));
    const dim = new Set(ids.filter((id) => !INNER.has(id)));
    await Promise.all(
      groups.map(async (g) => {
        let pageKey = null;
        try {
          for (let k = 0; k < PAGES; k += 1) {
            const j = await page({
              address: me,
              direction: 'both',
              networks: g.map((id) => NETS[id]),
              fromTimestamp: `${new Date(from).toISOString().slice(0, 19)}Z`,
              category: INNER.has(g[0]) ? ['external', 'internal', 'erc20'] : ['external', 'erc20'],
              order: 'desc',
              maxCount: PAGE,
              ...(pageKey ? { pageKey } : {}),
            });
            for (const e of (j.error && j.error.partialErrors) || []) {
              const id = IDS[e.network];
              if (!id) continue;
              if (e.state === 'unsupported' && (j.transfers || []).some((t) => t.network === e.network)) dim.add(id);
              else silent.add(id);
            } // one kind of transfer is missing there, or the whole network
            for (const t of j.transfers || []) {
              const chain = IDS[t.network];
              const at = Date.parse(t.blockTimestamp);
              const f = t.fungible;
              if (!chain || !(at > 0) || !f || low(t.from) === low(t.to)) continue;
              const coin = t.category !== 'erc20';
              const token = coin ? 'native' : low(t.contractAddress);
              if (!coin && !/^0x[0-9a-f]{40}$/.test(token)) continue;
              const dec = coin ? 18 : Number(f.decimals);
              if (!Number.isInteger(dec) || dec < 0 || dec > 36) continue;
              let n;
              try {
                n = units(f.rawValue, dec);
              } catch {
                continue;
              }
              if (!(n > 0)) continue;
              const sign = low(t.to) === me ? 1 : low(t.from) === me ? -1 : 0;
              if (!sign) continue;
              const id = `${chain}|${low(t.hash)}`;
              const x = by.get(id) || by.set(id, { chain, hash: low(t.hash), at, block: t.blockNum, d: {} }).get(id);
              const k2 = token === WRAPPED[chain] ? 'native' : token;
              x.d[k2] = (x.d[k2] || 0) + sign * n;
              if (!coin) about.set(`${chain}|${token}`, { symbol: clean(f.asset, 20), decimals: dec });
            }
            pageKey = j.pageKey || null;
            const l = j.transfers || [];
            if (!pageKey || !l.length) break;
            if (k === PAGES - 1) since = Math.max(since, Date.parse(l[l.length - 1].blockTimestamp) || from); // a very busy wallet: only its last movements
          }
        } catch (e) {
          if (e.key) throw e;
          for (const id of g) silent.add(id);
        }
      })
    );
    const txs = [...by.values()].filter((t) => t.at >= since);
    const open = txs
      .filter((t) => {
        const e = Object.values(t.d);
        return (
          dim.has(t.chain) &&
          /^0x[0-9a-f]+$/i.test(t.block || '') &&
          e.some((n) => n < 0) &&
          !e.some((n) => n > 0) &&
          Object.keys(t.d).some((k) => k !== 'native')
        );
      })
      .sort((a, b) => b.at - a.at)
      .slice(0, 80); // tokens left and nothing came: sold for the coin, or sent to somebody
    let k = 0;
    await Promise.all(
      Array.from({ length: Math.min(5, open.length) }, async () => {
        while (k < open.length) {
          const t = open[k];
          k += 1;
          const n = await came(t.chain, me, t);
          if (n === null) silent.add(t.chain);
          else if (Math.abs(n) > 1e-9) t.d.native = n;
        }
      })
    );
    return { txs, since, silent: [...silent], about };
  };
}

/** the same on Solana: the last transactions that the wallet signed, and what each one changed in its accounts */
function makeSolReader({ call, now = () => Date.now(), most = 150, side = 6 }) {
  return async function read(address, days) {
    const from = now() - days * DAY;
    const list = [];
    let before;
    let cut = false;
    for (let k = 0; k < 3 && !cut; k += 1) {
      const l = await call('getSignaturesForAddress', [address, { limit: 1000, commitment: 'confirmed', ...(before ? { before } : {}) }]);
      for (const s of l) {
        if ((s.blockTime || 0) * 1000 < from) {
          cut = true;
          break;
        }
        if (!s.err) list.push(s);
      }
      if (l.length < 1000 || list.length >= most) break;
      before = l[l.length - 1].signature;
    }
    const mine = list.slice(0, most);
    const about = new Map();
    const txs = [];
    let k = 0;
    let lost = 0;
    await Promise.all(
      Array.from({ length: Math.min(side, mine.length) }, async () => {
        while (k < mine.length) {
          const s = mine[k];
          k += 1;
          let t = null;
          for (let z = 0; z < 4 && !t; z += 1) {
            try {
              t = await call('getTransaction', [
                s.signature,
                { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' },
              ]);
              if (!t) break;
            } catch {
              await nap(500 * (z + 1));
            }
          }
          if (!t) {
            lost += 1;
            continue;
          }
          const x = change(t, address, about);
          if (x) txs.push({ chain: SOL, hash: s.signature, at: (s.blockTime || t.blockTime) * 1000, d: x });
        }
      })
    );
    const since = list.length > most ? (mine[mine.length - 1].blockTime || 0) * 1000 : from;
    return { txs, since, silent: lost > mine.length / 5 ? [SOL] : [], about };
  };
}
/** one transaction of Solana -> { token: quantity in (+) or out (-) } for a wallet that signed it. The deposits of accounts and the fee are not a price */
function change(t, address, about = new Map()) {
  const m = t.meta;
  const keys = ((t.transaction || {}).message || {}).accountKeys || [];
  const at = keys.findIndex((x) => (x.pubkey || x) === address);
  if (!m || m.err || at < 0 || !(keys[at].signer ?? true)) return null;
  const d = {};
  const wsol = WRAPPED[SOL];
  for (const [l, sign] of [
    [m.preTokenBalances || [], -1],
    [m.postTokenBalances || [], 1],
  ])
    for (const b of l)
      if (b.owner === address) {
        const a = b.uiTokenAmount || {};
        const n = Number((BigInt(a.amount || 0) * 1_000_000_000n) / 10n ** BigInt(a.decimals || 0)) / 1e9;
        const k = b.mint === wsol ? 'native' : b.mint;
        d[k] = (d[k] || 0) + sign * n;
        if (k !== 'native') about.set(`${SOL}|${k}`, { symbol: '', decimals: a.decimals || 0 });
      }
  const opened = (m.postTokenBalances || []).filter(
    (b) => b.owner === address && !(m.preTokenBalances || []).some((p) => p.accountIndex === b.accountIndex)
  );
  const closed = (m.preTokenBalances || []).filter(
    (b) => b.owner === address && !(m.postTokenBalances || []).some((p) => p.accountIndex === b.accountIndex)
  );
  let sol = (m.postBalances[at] || 0) - (m.preBalances[at] || 0) + (at === 0 ? m.fee || 0 : 0);
  for (const b of opened) if (b.mint !== wsol) sol += m.postBalances[b.accountIndex] || 0;
  for (const b of closed)
    if (b.mint !== wsol) sol -= m.preBalances[b.accountIndex] || 0;
    else sol -= Math.max(0, (m.preBalances[b.accountIndex] || 0) - Number((b.uiTokenAmount || {}).amount || 0));
  for (const b of opened)
    if (b.mint === wsol) sol += Math.max(0, (m.postBalances[b.accountIndex] || 0) - Number((b.uiTokenAmount || {}).amount || 0));
  d.native = (d.native || 0) + sol / 1e9;
  for (const k of Object.keys(d)) if (Math.abs(d[k]) < 1e-9) delete d[k];
  if (Math.abs(d.native || 0) < 0.00005) delete d.native;
  return Object.keys(d).length ? d : null;
}

/** the price of a coin, hour by hour */
function makeHours({ fetchImpl = fetch, now = () => Date.now(), keep = 10 * MIN, base = 'https://api.exchange.coinbase.com' }) {
  const kept = new Map();
  return async (asset, days) => {
    const k = `${asset}|${days > 8 ? 30 : 8}`;
    const h = kept.get(k);
    if (h && now() - h.at < keep) return h.v;
    const step = days > 8 ? 21_600 : 3600;
    const end = now();
    const start = end - (days > 8 ? 31 : 8) * DAY;
    const map = new Map();
    const r = await fetchImpl(
      `${base}/products/${asset}-USD/candles?granularity=${step}&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`,
      { signal: AbortSignal.timeout(9000), headers: { Accept: 'application/json', 'User-Agent': 'fortwallet' } }
    );
    const j = r.ok ? await r.json() : null;
    if (!Array.isArray(j) || !j.length) {
      if (h) return h.v;
      throw new Error('no price');
    }
    for (const [t, lo, hi] of j) if (lo > 0 && hi > 0) map.set(Number(t), (lo + hi) / 2);
    const times = [...map.keys()].sort((a, b) => a - b);
    const v = (at) => {
      const s = Math.floor(at / 1000 / step) * step;
      if (map.has(s)) return map.get(s);
      let best = null;
      for (const x of times) if (best === null || Math.abs(x - s) < Math.abs(best - s)) best = x;
      return best === null ? null : map.get(best);
    };
    kept.set(k, { at: now(), v });
    return v;
  };
}

/** the pages: /app/tracker, and /pnl for anyone. follows: the wallets that somebody keeps an eye on */
function mountTrack(
  app,
  {
    db,
    needAccount,
    fail,
    limiter,
    place,
    chainById,
    solana = null,
    core = {},
    prices,
    coinUsd,
    facts = async () => null,
    isSol = () => false,
    doors = () => ({ shut: async () => null }),
    env = process.env,
    now = () => Date.now(),
    fetchImpl = fetch,
    base,
    rpc,
    hoursBase,
    solCall = null,
    keep = 5 * MIN,
    most = 6,
  }
) {
  const { bare } = require('./lookalike');
  const { AD } = require('./cleanup');
  const key = /^[\w-]{16,80}$/.test(env.ALCHEMY_KEY || '') ? env.ALCHEMY_KEY : null;
  const on = () => !!key;
  db.exec(
    'CREATE TABLE IF NOT EXISTS tracks ( id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, address TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE (user_id, address) );'
  );
  const q = {
    list: db.prepare('SELECT id, address, name FROM tracks WHERE user_id = ? ORDER BY id'),
    add: db.prepare(
      'INSERT INTO tracks (user_id, address, name, at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, address) DO UPDATE SET name = excluded.name'
    ),
    drop: db.prepare('DELETE FROM tracks WHERE id = ? AND user_id = ?'),
  };
  const read = key ? makeReader({ key, fetchImpl, now, ...(base ? { base } : {}), ...(rpc ? { rpc } : {}) }) : null;
  const readSol = key && solana && solCall ? makeSolReader({ call: solCall(key), now }) : null;
  const hours = makeHours({ fetchImpl, now, ...(hoursBase ? { base: hoursBase } : {}) });
  const ids = Object.keys(NETS)
    .map(Number)
    .filter((id) => chainById(id));
  /** the address as we write it, or null */
  const vet = (a) => {
    const x = String(a || '').trim();
    return /^0x[0-9a-fA-F]{40}$/.test(x) && !/^0x0{40}$/.test(x) ? low(x) : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x) && isSol(x) ? x : null;
  };
  const dollars = new Map();
  for (const id of [...ids, SOL])
    dollars.set(
      id,
      new Set(
        [
          ...(core[id] || []).filter((t) => t.usd),
          ...(((id === SOL ? solana : chainById(id)) || {}).tokens || []).filter((t) => /^(USDC|USDT|USDG)$/.test(t.symbol)),
        ].map((t) => (id === SOL ? t.address || t.mint : low(t.address)))
      )
    );
  const isMoney = (chain, token) => token === 'native' || dollars.get(chain).has(token);

  async function work(address, days) {
    const sol = !address.startsWith('0x');
    if (sol && !readSol) throw Object.assign(new Error('off'), { off: true });
    const h = await (sol ? readSol(address, days) : read(address, days, ids));
    const chains = [...new Set(h.txs.map((t) => t.chain))];
    const net = (id) => (id === SOL ? solana : chainById(id));
    const coins = new Map();
    await Promise.all(
      [...new Set(chains.map((id) => net(id).symbol))].map(async (s) => {
        try {
          coins.set(s, await hours(s, days));
        } catch {
          const c = chains.map(net).find((x) => x.symbol === s);
          const p = await coinUsd(c).catch(() => null);
          coins.set(s, p > 0 ? () => p : () => null);
        }
      })
    );
    const usdAt = (chain, token, at) => (token === 'native' ? coins.get(net(chain).symbol)(at) : 1);
    // the tokens that this wallet paid for, or got paid for: the price of the others does not matter
    const want = new Map();
    for (const t of h.txs) {
      const e = Object.entries(t.d);
      if (!e.some(([, n]) => n > 0) || !e.some(([, n]) => n < 0)) continue;
      for (const [k] of e)
        if (!isMoney(t.chain, k)) {
          if (!want.has(t.chain)) want.set(t.chain, new Set());
          want.get(t.chain).add(k);
        }
    }
    const px = new Map();
    let missed = 0;
    await Promise.all(
      [...want].map(async ([id, set]) => {
        const l = [...set].slice(0, 400);
        for (let i = 0; i < l.length; i += 60) {
          try {
            for (const [k, v] of await prices(net(id), l.slice(i, i + 60))) px.set(`${id}|${k}`, v);
          } catch {
            missed += 1;
          }
        }
      })
    );
    if (missed && !px.size) throw new Error('no prices');
    const r = sum({ txs: h.txs, isMoney, usdAt, now: px });
    const FAMOUS = new Set(
      ['USDT', 'USDC', 'USDG', 'DAI', 'TETHER', 'ETH', 'WETH', 'ETHEREUM', 'BTC', 'WBTC', 'BITCOIN', 'SOL', 'SOLANA', 'BNB', 'FORT'].map(
        bare
      )
    );
    const rows = r.rows.filter((x) => {
      const p = px.get(`${x.chain}|${x.token}`);
      return !(p && p.sure && MONEY.test((h.about.get(`${x.chain}|${x.token}`) || {}).symbol || ''));
    }); // one dollar for another is not a trade
    const view = async (x) => {
      const a = h.about.get(`${x.chain}|${x.token}`) || {};
      const p = px.get(`${x.chain}|${x.token}`) || {};
      const f = p.sure ? await facts(x.chain, x.token).catch(() => null) : null;
      const said = (f && f.symbol) || a.symbol || p.symbol || '';
      const ad = AD.test(said);
      const c = net(x.chain);
      return {
        chainId: x.chain,
        key: c.key,
        network: c.name,
        token: x.token,
        symbol: ad || !said ? `${x.token.slice(0, 6)}…${x.token.slice(-4)}` : clean(said, 16),
        ...(ad ? { ad: true } : {}),
        ...(!p.sure && FAMOUS.has(bare(said)) ? { fake: true } : {}),
        sure: !!p.sure,
        explorer: c.explorer || '',
        spent: x.spent,
        got: x.got,
        value: x.value,
        gain: x.gain,
        pct: x.pct,
        buys: x.buys,
        sells: x.sells,
        first: x.first,
        held: x.held,
        avg: x.avg,
        price: x.price,
        dead: x.dead,
        thin: x.thin,
        rough: x.rough,
      };
    };
    const t = (k) => rows.reduce((n, x) => n + x[k], 0);
    const good = rows.filter((x) => x.gain > 0);
    const bad = rows.filter((x) => x.gain <= 0).reverse();
    return {
      address,
      days,
      at: now(),
      since: h.since,
      cut: h.since > now() - days * DAY + HOUR,
      silent: h.silent.map((id) => net(id).name),
      missed: missed > 0,
      count: rows.length,
      up: good.length,
      gain: t('gain'),
      spent: t('spent'),
      got: t('got'),
      value: t('value'),
      others: r.others,
      bars: (rows.length > 60 ? [...rows.slice(0, 30), ...rows.slice(-30)] : rows).map((x) => Math.round(x.gain * 100) / 100),
      best: await Promise.all(good.slice(0, 20).map(view)),
      worst: await Promise.all(bad.slice(0, 10).map(view)),
    };
  }
  const kept = new Map();
  const jobs = new Map();
  function report(address, days) {
    const k = `${address}|${days}`;
    const h = kept.get(k);
    if (h && now() - h.at < keep) return Promise.resolve(h.v);
    if (jobs.has(k)) return jobs.get(k);
    if (jobs.size >= most) return Promise.reject(Object.assign(new Error('busy'), { busy: true }));
    const p = work(address, days)
      .then((v) => {
        if (kept.size > 400) for (const [x, y] of kept) if (now() - y.at >= keep) kept.delete(x);
        if (kept.size > 400) kept.clear();
        if (!v.silent.length && !v.missed) kept.set(k, { at: now(), v });
        return v;
      })
      .finally(() => jobs.delete(k));
    jobs.set(k, p);
    return p;
  }
  const out = limiter(10, 10 * MIN);
  const inn = limiter(60, 10 * MIN);
  const root = (u) => u.parent_id || u.id;
  app.get('/api/track', (req, res) => {
    res.set('Cache-Control', 'no-store');
    return res.json({
      on: on(),
      solana: !!readSol,
      networks: ids.map((id) => chainById(id).name),
      follows: req.account ? q.list.all(root(req.account)) : null,
    });
  });
  const tasted = new Map();
  app.post('/api/track', async (req, res) => {
    if (!on()) return fail(res, 404, 'The wallet tracker is not open yet.');
    const b = req.body || {};
    const a = vet(b.address);
    const days = [1, 7, 30].includes(Number(b.days)) ? Number(b.days) : 7;
    if (!a) return fail(res, 400, 'This is not the address of a wallet. It starts with 0x, or it is a Solana address.');
    if (!a.startsWith('0x') && !readSol) return fail(res, 400, 'Solana is not read yet. Try an address that starts with 0x.');
    /* a visitor: one wallet a day. An account: a few of them, that stay readable, then as many as one likes behind the door (lib/doors.js) */ const who2 =
      place(req);
    const key = await doors()
      .shut(req, 'track', a)
      .catch(() => null);
    if (key && req.account) return doors().refuse(res, key);
    if (key) {
      const day = Math.floor(now() / 86_400_000);
      const x = tasted.get(who2);
      if (x && x.day === day && x.a !== a) return doors().refuse(res, key);
      if (tasted.size > 50_000) tasted.clear();
      tasted.set(who2, { day, a });
    }
    res.set('Cache-Control', 'no-store');
    const h = kept.get(`${a}|${days}`);
    if (!(h && now() - h.at < keep)) {
      const l = req.account ? inn : out;
      const who = req.account ? `u${root(req.account)}` : place(req);
      if (!l.check(who)) return fail(res, 429, 'Too many readings. Wait a few minutes.');
      l.hit(who);
    }
    try {
      return res.json(await report(a, days));
    } catch (e) {
      return e.busy
        ? fail(res, 503, 'Many people are looking right now. Try again in a minute.')
        : fail(res, 502, 'The networks did not answer. Try again in a moment.');
    }
  });
  app.post('/api/track/follow', needAccount, (req, res) => {
    const b = req.body || {};
    const a = vet(b.address);
    if (!a) return fail(res, 400, 'This is not the address of a wallet. It starts with 0x, or it is a Solana address.');
    const me = root(req.account);
    const l = q.list.all(me);
    if (l.length >= 30 && !l.some((x) => x.address === a)) return fail(res, 400, 'You follow 30 wallets already. Remove one first.');
    q.add.run(me, a, clean(b.name, 24) || `${a.slice(0, 6)}…${a.slice(-4)}`, now());
    return res.json({ follows: q.list.all(me) });
  });
  app.post('/api/track/unfollow', needAccount, (req, res) => {
    const me = root(req.account);
    q.drop.run(Number((req.body || {}).id) || 0, me);
    return res.json({ follows: q.list.all(me) });
  });
  /** for the title and the picture of a shared link: only what is already in memory, or read once */
  const shared = async (a, days = 7) => {
    const x = vet(a);
    return x && on() && (x.startsWith('0x') || readSol) ? report(x, days) : null;
  };
  const dollar = (n) =>
    `${n < -0.005 ? '-' : n > 0.005 ? '+' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const rate = (v) => {
    const p = v * 100;
    const a = Math.abs(p);
    return `${p < 0 ? '-' : '+'}${a >= 10_000 ? `${Math.round(a / 100).toLocaleString('en-US')}×` : `${a >= 10 ? Math.round(a).toLocaleString('en-US') : a.toFixed(1)}%`}`;
  };
  const over = { 1: 'in 24 hours', 7: 'in 7 days', 30: 'in 30 days' };
  const said = (x) => !x.ad && !x.fake;
  /** the title and the line of a shared link; what its picture says */
  const words = (r) => ({
    title: `${dollar(r.gain)} ${over[r.days]}: ${r.address.slice(0, 6)}…${r.address.slice(-4)}`,
    line: `${rate(r.gain / (r.spent || 1))} on what this wallet bought. ${r.up} of its ${r.count} tokens are in profit.${r.best[0] && said(r.best[0]) ? ` Best buy: ${r.best[0].symbol}, ${rate(r.best[0].pct)}.` : ''} Check any wallet, no account.`,
  });
  const picture = (r) => ({
    sum: dollar(r.gain),
    up: r.gain >= 0,
    rate: rate(r.gain / (r.spent || 1)),
    when: { 1: 'Last 24 hours', 7: 'Last 7 days', 30: 'Last 30 days' }[r.days],
    who: `${r.address.slice(0, 6)}…${r.address.slice(-4)}`,
    count: `${r.up} of ${r.count} tokens in profit`,
    best: r.best
      .filter(said)
      .slice(0, 3)
      .map((x) => ({ symbol: x.symbol, rate: rate(x.pct), gain: x.gain })),
    bars: r.bars,
    link: 'fortwallet.app/pnl',
  });
  return { on, report, shared, vet, words, picture };
}

/** the node of a network at Alchemy, for a key */ const nodeOf = (id, key) =>
  id === SOL
    ? `https://solana-mainnet.g.alchemy.com/v2/${key}`
    : NETS[id]
      ? `https://${HOSTS[NETS[id]] || NETS[id]}.g.alchemy.com/v2/${key}`
      : null;
module.exports = { sum, change, makeReader, makeSolReader, makeHours, mountTrack, NETS, WRAPPED, SOL, MONEY, nodeOf };
