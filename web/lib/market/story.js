'use strict';
// The story of a token, for whoever trades memecoins: who made it, what its maker did with their own tokens (sold, sent to other wallets, locked, burned, put in a market or taken out of it),
// and whether it left the launchpad where it was born: when, at which value of all its tokens, and at which value the tokens of that launchpad leave it on average.
//   - Its maker: whoever sent the transaction that made the token, read on the blockchain. GeckoTerminal and GoPlus say who on the other networks. A service that launches for others is said as such.
//   - The moves: the transfers of the token from and to that wallet, one by one, with the receipt of each transaction to know a sale from a gift. Robinhood Chain: its own node. The other
//     networks of the 0x kind: Alchemy, with the free key of the wallet tracker (ALCHEMY_KEY). Solana: its node.
//   - The migration: GeckoTerminal, and on Pump.fun the curve itself. The average is ours: the value of each token when it left, from the first candle of its new market, kept in market_left.
// What cannot be read is said (whole: false, or nothing), never guessed.
const { id: hashOf } = require('ethers');
const { ed25519 } = require('@noble/curves/ed25519');
const { sha256 } = require('@noble/hashes/sha256');
const { base58 } = require('@scure/base');
const { EVENTS } = require('./chain');
const { NETS, norm, clean } = require('./feeds');
const { holders, BURN, LOCKERS } = require('../analysis');
const { makeBundle } = require('./bundle');
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const low = (a) => String(a || '').toLowerCase();
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const ZERO = `0x${'0'.repeat(40)}`;
const word = (a) => `0x${low(a).slice(2).padStart(64, '0')}`;
const addr = (w) => low(`0x${String(w).slice(-40)}`);
const hex = (n) => `0x${Math.max(0, n).toString(16)}`;
const MOVED = hashOf('Transfer(address,address,uint256)');
const REACH = 10_000_000; // blocks in one question, on Robinhood Chain
const SWAP = new Set([...Object.values(EVENTS), hashOf('Swap(address,address,uint256,uint256,uint256,uint256)')]);
const PUT = new Set([
  hashOf('Mint(address,uint256,uint256)'),
  hashOf('Mint(address,address,int24,int24,uint128,uint256,uint256)'),
  hashOf('IncreaseLiquidity(uint256,uint128,uint256,uint256)'),
]);
const TAKE = new Set([hashOf('Burn(address,uint256,uint256,address)'), hashOf('DecreaseLiquidity(uint256,uint128,uint256,uint256)')]);
const FOUR = hashOf('ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)');
/** the launchpads whose tokens begin on a curve, then migrate to a real market: how GeckoTerminal and DexScreener call them, how their addresses end */
const PADS = {
  'pump-fun': 'Pump.fun',
  pons: 'Pons',
  'letsbonk-fun': 'LetsBonk',
  launchlab: 'LaunchLab',
  'four-meme': 'Four.meme',
  'meteora-dbc': 'Meteora',
  'bags-fm': 'Bags',
  moonshot: 'Moonshot',
  virtuals: 'Virtuals',
  flap: 'Flap',
  'boop-fun': 'Boop',
  believe: 'Believe',
  'jup-studio': 'Jupiter Studio',
  moonit: 'Moonit',
  heaven: 'Heaven',
};
const ALSO = {
  pumpfun: 'pump-fun',
  pumpswap: 'pump-fun',
  'pump-fun': 'pump-fun',
  'pump-fun-ecosystem': 'pump-fun',
  'pons-v2': 'pons',
  'pons-v2-dex': 'pons',
  'pons-dot-family': 'pons',
  'pons-v3': 'pons',
  letsbonk: 'letsbonk-fun',
  'letsbonk-fun': 'letsbonk-fun',
  'bonk-fun': 'letsbonk-fun',
  'raydium-launchlab': 'launchlab',
  launchlab: 'launchlab',
  fourmeme: 'four-meme',
  'four-meme': 'four-meme',
  'four-meme-ecosystem': 'four-meme',
  meteoradbc: 'meteora-dbc',
  'meteora-dbc': 'meteora-dbc',
  bags: 'bags-fm',
  'bags-fm': 'bags-fm',
  'bags-app': 'bags-fm',
  moonshot: 'moonshot',
  moonit: 'moonit',
  virtuals: 'virtuals',
  'virtuals-robinhood': 'virtuals',
  'virtuals-base': 'virtuals',
  'virtuals-solana': 'virtuals',
  flap: 'flap',
  'flap-sh': 'flap',
  boop: 'boop-fun',
  'boop-fun': 'boop-fun',
  believe: 'believe',
  'believe-app': 'believe',
  'jup-studio': 'jup-studio',
  'jupiter-studio': 'jup-studio',
  heaven: 'heaven',
};
const ENDS = {
  501: [
    [/pump$/, 'pump-fun'],
    [/bonk$/, 'letsbonk-fun'],
    [/BAGS$/, 'bags-fm'],
    [/moon$/, 'moonshot'],
    [/jups$/, 'jup-studio'],
    [/boop$/, 'boop-fun'],
  ],
  56: [
    [/4444$/, 'four-meme'],
    [/(7777|8888)$/, 'flap'],
  ],
};
/** the exchanges of GeckoTerminal where the tokens of a launchpad arrive once they migrated: read little by little for the average */ const ARRIVE =
  [
    [4663, 'pons-v2-dex', 'pons'],
    [501, 'pumpswap', 'pump-fun'],
  ];
/** the contracts that make the tokens of a launchpad, when nobody else names it */ const MAKERS = {
  4663: { '0x0e1651aec67b2a049a4fa6aeb6c1c305aabfc35b': 'pons', '0x134216de473810945cd63d6c874e7a5c42e64ced': 'pons-v3' },
};
/** the ones that begin in a real market at once: nothing to migrate */ const AT_ONCE = {
  bankr: 'Bankr',
  'bankr-robinhood': 'Bankr',
  'bankr-base': 'Bankr',
  clanker: 'Clanker',
  'clanker-robinhood': 'Clanker',
  'clanker-base': 'Clanker',
  'pons-v3': 'Pons',
  zora: 'Zora',
};

// ---- addresses that Solana works out from others ----
const free = (h) => {
  try {
    ed25519.ExtendedPoint.fromHex(h);
    return false;
  } catch {
    return true;
  }
};
const bytes = (x) => (typeof x === 'string' ? base58.decode(x) : x);
const text = (s) => new TextEncoder().encode(s);
function pda(program, seeds) {
  const tail = [bytes(program), text('ProgramDerivedAddress')];
  for (let b = 255; b >= 0; b -= 1) {
    const h = sha256(Buffer.concat([...seeds.map(bytes), Uint8Array.of(b), ...tail].map((x) => Buffer.from(x))));
    if (free(h)) return base58.encode(h);
  }
  return null;
}
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SPL = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const LOCKS = new Set(['strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m', 'LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn']);
const COINS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);
/** where the curve of a token of Pump.fun is */ const curveAt = (mint) => pda(PUMP, [text('bonding-curve'), mint]);
/** the account of a curve of Pump.fun: how far it is, and at which value of all the tokens it ends */
function curve(data) {
  const b = Buffer.from(data, 'base64');
  if (b.length < 49) return null;
  const u = (i) => Number(b.readBigUInt64LE(8 + i * 8));
  const [vt, vs, rt, , all] = [0, 1, 2, 3, 4].map(u);
  const done = b[48] === 1;
  const maker = b.length >= 81 ? base58.encode(b.subarray(49, 81)) : null;
  if (!(all > 0)) return null;
  const FIRST = 793_100_000e6;
  const left = vt - rt;
  return {
    done,
    maker: maker && !/^1+$/.test(maker) ? maker : null,
    progress: done ? 1 : rt > 0 && all === 1e15 ? Math.max(0, Math.min(1, 1 - rt / FIRST)) : null,
    end: !done && left > 0 ? (((vs * vt) / left / left) * all) / 1e9 : null,
  };
}

/** what the receipt of a transaction says of it: an exchange, money put in a market, or taken out of one */
function read(r) {
  const x = { swap: false, put: false, take: false };
  for (const l of (r && r.logs) || []) {
    const t = l.topics[0];
    if (SWAP.has(t)) x.swap = true;
    else if (PUT.has(t)) x.put = true;
    else if (TAKE.has(t)) x.take = true;
    else if (t === FOUR) {
      const d = String(l.data).slice(2 + 128, 2 + 192);
      if (/^[89a-f]/.test(d)) x.take = true;
      else if (!/^0*$/.test(d)) x.put = true;
    }
  }
  return x;
}
/** t: { from, to }, out: does it leave its maker? */
function kindOf(t, out, r, { pools, safe, ours = null }) {
  if (out) {
    if (BURN.test(t.to)) return 'burn';
    if (safe.has(t.to)) return 'lock';
    if (ours && ours.has(t.to)) return 'fort';
    /* the chests and the community sale: the tokens wait there for other people */ if (r && r.put && !r.swap) return 'pool';
    if ((r && r.swap) || pools.has(t.to)) return 'sell';
    return 'send';
  }
  if (t.from === ZERO) return 'mint';
  if (r && r.take && !r.swap) return 'unpool';
  if ((r && r.swap) || pools.has(t.from)) return 'buy';
  return 'get';
}
/** the middle of what was seen, without the tenth at each end */ function middle(l) {
  if (l.length < 3) return null;
  const s = [...l].sort((a, b) => a - b);
  const cut = Math.floor(s.length / 10);
  const m = s.slice(cut, s.length - cut);
  return m.reduce((a, b) => a + b, 0) / m.length;
}

function makeStory({
  db,
  call,
  chainById,
  feeds,
  chain = null,
  goplus = async () => null,
  launch = () => null,
  lockers = () => [],
  places = () => [],
  coinUsd = async () => null,
  key = '',
  rpc = null,
  solana = null,
  solTx = null,
  now = () => Date.now(),
  fetchImpl = fetch,
  noTimers = false,
  log = () => {},
}) {
  const soft = (name, p) =>
    Promise.resolve(p).catch((e) => {
      log(name, e.message);
      return null;
    });
  db.exec(
    'CREATE TABLE IF NOT EXISTS market_left ( chain_id INTEGER NOT NULL, token TEXT NOT NULL, pad TEXT NOT NULL, at INTEGER NOT NULL, cap REAL, PRIMARY KEY (chain_id, token) ) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS market_births ( chain_id INTEGER NOT NULL, token TEXT NOT NULL, maker TEXT, made INTEGER, hash TEXT, block INTEGER, robot INTEGER NOT NULL DEFAULT 0, by TEXT, first TEXT, PRIMARY KEY (chain_id, token) ) WITHOUT ROWID;'
  );
  const q = {
    put: db.prepare(
      'INSERT INTO market_left (chain_id, token, pad, at, cap) VALUES (?, ?, ?, ?, ?) ON CONFLICT(chain_id, token) DO UPDATE SET pad = excluded.pad, at = excluded.at, cap = COALESCE(excluded.cap, cap)'
    ),
    one: db.prepare('SELECT * FROM market_left WHERE chain_id = ? AND token = ?'),
    born: db.prepare(
      'INSERT OR REPLACE INTO market_births (chain_id, token, maker, made, hash, block, robot, by, first) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    birth: db.prepare('SELECT * FROM market_births WHERE chain_id = ? AND token = ?'),
    last: db.prepare('SELECT cap FROM market_left WHERE chain_id = ? AND pad = ? AND cap > 0 AND at > ? ORDER BY at DESC LIMIT 400'),
  };
  const kept = new Map();
  const jobs = new Map();
  function once(k, keep, f, stale = 30 * MIN) {
    const h = kept.get(k);
    if (h && now() - h.at < keep) return Promise.resolve(h.v);
    if (jobs.has(k)) return jobs.get(k);
    const p = f()
      .then(
        (v) => {
          if (kept.size > 800) for (const [x, y] of kept) if (now() - y.at > 5 * MIN) kept.delete(x);
          if (kept.size > 800) kept.clear();
          kept.set(k, { at: now(), v });
          return v;
        },
        (e) => {
          if (h && now() - h.at < stale) return h.v;
          throw e;
        }
      )
      .finally(() => jobs.delete(k));
    jobs.set(k, p);
    return p;
  }
  const many = async (l, n, f) => {
    let k = 0;
    await Promise.all(
      Array.from({ length: Math.min(n, l.length) }, async () => {
        while (k < l.length) {
          const i = k;
          k += 1;
          await f(l[i], i);
        }
      })
    );
  };
  const own = (id, a) => {
    const L = launch();
    return L && L.has(id, a) ? L.row(id, a) : null;
  };
  /** a question to the node, again when it is too busy or late. What is not a search of events goes to the node of Alchemy when there is a key: it takes more questions */
  async function ask(c, method, params, ms = 10_000) {
    const at = key && rpc && method !== 'eth_getLogs' && rpc(c.id) ? { ...c, rpc: rpc(c.id), fallbackRpc: c.rpc } : c;
    for (let k = 0; ; k += 1) {
      try {
        return await call(at, method, params, ms);
      } catch (e) {
        if (k >= 5 || !/too many|429|rate|limit|beyond current head|header not found|timeout|abort/i.test(`${e.message} ${e.name}`))
          throw e;
        await new Promise((r) => {
          setTimeout(r, 250 * (k + 1) ** 1.6);
        });
      }
    }
  }
  const info = (id, a) =>
    once(
      `i|${id}|${a}`,
      90 * SEC,
      async () => ((await feeds.gecko(`/networks/${NETS[id].gt}/tokens/${a}/info`)).data || {}).attributes || null
    );

  // ================================================================ who made it
  /** the wallet that sent the first transaction of the token. { maker, made, hash, block, service: a robot that launches for others, whose clients are not written } */
  const birth = (id, a, head) =>
    once(`b|${id}|${a}`, DAY, async () => {
      const had = q.birth.get(id, a);
      if (had)
        return { maker: had.maker, made: had.made, hash: had.hash, block: had.block, service: !!had.robot, by: had.by, first: had.first };
      const c = chainById(id);
      let hash = null;
      let block = null;
      let made = null;
      let first = null; /* who received the tokens at their birth: the curve, on some launchpads */
      if (wide(id)) {
        const top = Number(await ask(c, 'eth_blockNumber', [])) - 5;
        const ms = chain.pace(id);
        let to = Math.min(top, head && head.born ? top - Math.floor((now() - head.born) / ms) + 400_000 : top);
        for (let k = 0; k < 24 && to > 0; k += 1) {
          const from = Math.max(0, to - REACH + 1);
          const l = await ask(
            c,
            'eth_getLogs',
            [{ address: a, topics: [MOVED, word(ZERO)], fromBlock: hex(from), toBlock: hex(to) }],
            12_000
          );
          if (l.length) {
            hash = l[0].transactionHash;
            block = Number(l[0].blockNumber);
            first = addr(l[0].topics[2]);
          } else if (hash || k > 3) break;
          to = from - 1;
        }
      } else if (key && rpc) {
        const r = await alchemy(id, { fromBlock: '0x0', fromAddress: ZERO, contractAddresses: [a], order: 'asc', maxCount: '0x1' });
        if (r[0]) {
          hash = r[0].hash;
          block = Number(r[0].blockNum);
          first = low(r[0].to);
          made = Date.parse((r[0].metadata || {}).blockTimestamp) || null;
        }
      }
      if (!hash) return null;
      const tx = await ask(c, 'eth_getTransactionByHash', [hash]);
      if (!tx) return null;
      if (!made) {
        const b = await ask(c, 'eth_getBlockByNumber', [hex(block), false]).catch(() => null);
        made = b ? Number(b.timestamp) * 1000 : null;
      }
      const from = low(tx.from);
      const out = { maker: from, made, hash, block, service: false, by: low(tx.to) || null, first };
      if (Number(await ask(c, 'eth_getTransactionCount', [from, 'latest']).catch(() => 0)) >= 4000) {
        // a robot sent it: the client is one of the addresses written in the call, when there is only one that is a person
        const written = [
          ...new Set(
            (
              String(tx.input || tx.data || '')
                .slice(10)
                .match(/.{64}/g) || []
            )
              .filter((w) => /^0{24}[0-9a-f]{40}$/.test(w) && !/^0{36}/.test(w))
              .map((w) => `0x${w.slice(24)}`)
          ),
        ]
          .filter((x) => x !== from && x !== a)
          .slice(0, 12);
        const people = [];
        await many(written, 3, async (x) => {
          if ((await ask(c, 'eth_getCode', [x, 'latest']).catch(() => '0x1')) === '0x') people.push(x);
        });
        out.maker = people.length === 1 ? people[0] : null;
        out.service = true;
      }
      q.born.run(id, a, out.maker, out.made, out.hash, out.block, out.service ? 1 : 0, out.by, out.first);
      return out;
    });
  const wide = (id) => !!chain && chain.covers(id);
  /** a token launched here: what its maker bought first and locked, and what they set aside for themselves, went straight to the locker in the transaction of the launch. Their wallet never had it */
  function atBirth(d, maker, { units, share, pool, locker }) {
    let o = null;
    try {
      o = d.opts ? JSON.parse(d.opts) : null;
    } catch {
      /* nothing more is known */
    }
    const one = (k, raw, who) => ({ at: d.made, k, n: units(raw), share: share(raw), who, hash: d.hash });
    const first = Number(d.until_at) ? BigInt(d.bought || 0) : 0n;
    return [
      ...(first > 0n ? [one('buy', first, pool), one('lock', first, locker)] : []),
      ...((o && o.asides) || []).filter((x) => low(x.to) === maker).map((x) => one('lock', BigInt(x.part) * 10n ** 23n, locker)),
    ];
  }
  async function alchemy(id, ask) {
    const r = await fetchImpl(rpc(id), {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'alchemy_getAssetTransfers',
        params: [{ category: ['erc20'], withMetadata: true, excludeZeroValue: true, ...ask }],
      }),
    });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error('no answer');
    return (j.result && j.result.transfers) || [];
  }

  // ================================================================ what its maker did, on the networks of the 0x kind
  const books = new Map();
  const seen = new Map(); // what was already read: asked again only from there
  async function transfers(id, a, maker, block) {
    const c = chainById(id);
    const k = `${id}|${a}|${maker}`;
    const b = books.get(k) || { out: [], in: [], to: Math.max(0, block - 1), whole: true, used: 0 };
    b.used = now();
    if (!books.has(k)) {
      if (books.size >= 150) books.delete([...books].sort((x, y) => x[1].used - y[1].used)[0][0]);
      books.set(k, b);
    }
    if (wide(id)) {
      const top = Number(await ask(c, 'eth_blockNumber', [])) - 5;
      while (b.to < top) {
        const from = b.to + 1;
        const to = Math.min(top, from + REACH - 1);
        const get = (topics) => ask(c, 'eth_getLogs', [{ address: a, topics, fromBlock: hex(from), toBlock: hex(to) }], 12_000);
        const [o, i] = [await get([MOVED, word(maker)]), await get([MOVED, null, word(maker)])];
        const row = (l) => ({
          from: addr(l.topics[1]),
          to: addr(l.topics[2]),
          n: l.data && l.data !== '0x' ? BigInt(l.data) : 0n,
          hash: l.transactionHash,
          b: Number(l.blockNumber),
          i: Number(l.logIndex),
        });
        b.out.push(...o.filter((l) => !l.removed).map(row));
        b.in.push(...i.filter((l) => !l.removed).map(row));
        b.to = to;
      }
      const undated = [...b.out, ...b.in].filter((x) => !x.at);
      if (undated.length) await chain.dates(id, undated);
      return b;
    }
    if (!key || !rpc) return null;
    const get = (x) => alchemy(id, { fromBlock: hex(block), contractAddresses: [a], order: 'desc', maxCount: '0x64', ...x });
    const [o, i] = await Promise.all([get({ fromAddress: maker }), get({ toAddress: maker })]);
    const row = (t) => ({
      from: low(t.from),
      to: low(t.to),
      n: BigInt((t.rawContract || {}).value || 0),
      hash: t.hash,
      b: Number(t.blockNum),
      at: Date.parse((t.metadata || {}).blockTimestamp) || null,
    });
    return { out: o.map(row), in: i.map(row), whole: o.length < 100 && i.length < 100 };
  }
  const receipt = async (c, hash) => {
    const k = `${c.id}|${hash}`;
    if (seen.has(k)) return seen.get(k);
    const r = await ask(c, 'eth_getTransactionReceipt', [hash]).catch(() => null);
    if (!r) return null;
    const x = read(r);
    if (seen.size > 6000) seen.clear();
    seen.set(k, x);
    return x;
  };
  async function onEvm(id, a, head, g, leaving) {
    const c = chainById(id);
    const mine = own(id, a);
    const b = await soft('birth', birth(id, a, head));
    let maker = mine ? low(mine.creator) : b && b.maker;
    if (!maker && !(b && b.service) && g && g.creator_address) {
      const code = await ask(c, 'eth_getCode', [low(g.creator_address), 'latest']).catch(() => '0x1');
      if (code === '0x' && !BURN.test(g.creator_address)) maker = low(g.creator_address);
    }
    if (!maker) return b ? { a: null, made: b.made, service: b.service, moves: [], whole: false } : null;
    const get = (to, data) => ask(c, 'eth_call', [{ to, data }, 'latest']);
    const [supply, held, dec, t] = await Promise.all([
      get(a, '0x18160ddd').then(BigInt),
      get(a, `0x70a08231${word(maker).slice(2)}`).then(BigInt),
      get(a, '0x313ce567')
        .then(Number)
        .catch(() => 18),
      soft('transfers', transfers(id, a, maker, b ? b.block : 0)),
    ]);
    if (!(supply > 0n)) return null;
    const share = (n) => Number((n * 1_000_000_000n) / supply) / 1e9;
    const units = (n) => Number(n) / 10 ** dec;
    const out = {
      a: maker,
      made: b ? b.made : null,
      service: !!(b && b.service),
      holds: share(held),
      held: units(held),
      whole: !!t && t.whole,
      moves: [],
    };
    if (!t) return { ...out, blind: true };
    const h = holders(g, { pairs: head && head.pool ? [head.pool.at] : [], lockers: lockers(id) });
    const pools = new Set([
      ...(h ? h.list.filter((x) => x.kind === 'pool').map((x) => x.at) : []),
      ...((head && head.places) || []).map(low),
    ]);
    const pad = await leaving;
    if (b && b.first && b.first !== maker && b.first !== b.by && pad && !pad.direct) pools.add(b.first);
    /* its curve: buying from it and selling to it are not gifts */ const safe = new Set([
      ...LOCKERS,
      ...lockers(id).map(low),
      ...(h ? h.list.filter((x) => x.kind === 'locked').map((x) => x.at) : []),
    ]);
    const all = [
      ...t.out.filter((x) => x.to !== maker).map((x) => ({ ...x, out: true })),
      ...t.in.filter((x) => x.from !== maker).map((x) => ({ ...x, out: false })),
    ].sort((x, y) => y.b - x.b || (y.i || 0) - (x.i || 0));
    const near = all.length > 52 ? [...all.slice(0, 40), ...all.slice(-12)] : all;
    /* the last ones, and those of the first day */ const R = new Map();
    await many([...new Set(near.map((x) => x.hash))], 3, async (z) => {
      R.set(z, await receipt(c, z));
    });
    // one transaction can move the same tokens several times (a purchase in two parts): they are one move
    const ours = new Set(places(id).map(low));
    const by = new Map();
    for (const x of near) {
      const kind = kindOf(x, x.out, R.get(x.hash), { pools, safe, ours });
      const k = `${x.hash}|${kind}|${kind === 'send' ? x.to : ''}`;
      const m = by.get(k);
      if (m) m.n += x.n;
      else by.set(k, { at: x.at, k: kind, n: x.n, who: x.out ? x.to : x.from, hash: x.hash });
    }
    out.moves = [...by.values()].map((m) => ({ at: m.at, k: m.k, n: units(m.n), share: share(m.n), who: m.who, hash: m.hash }));
    if (mine)
      out.moves = [
        ...out.moves,
        ...atBirth(mine, maker, { units, share, pool: head && head.pool ? low(head.pool.at) : '', locker: low(lockers(id)[0]) }),
      ].sort((m, n) => n.at - m.at);
    if (all.length > near.length) out.whole = false;
    const to = [...new Set(out.moves.filter((m) => m.k === 'send').map((m) => m.who))].slice(0, 12);
    let still = 0n;
    let ok = true;
    await many(to, 3, async (w) => {
      try {
        const v = BigInt(await get(a, `0x70a08231${word(w).slice(2)}`));
        still += v;
      } catch {
        ok = false;
      }
    });
    out.sentTo = to.length;
    out.sentHold = to.length && ok ? share(still) : null;
    return out;
  }

  // ================================================================ on Solana
  const sol = async (m, p, ms = 12_000) => {
    if (key && rpc)
      try {
        return await call({ rpc: rpc(501) }, m, p, ms);
      } catch {
        /* the public nodes, below */
      }
    for (let k = 0; ; k += 1) {
      try {
        return await call(solana, m, p, ms);
      } catch (e) {
        if (k >= 4 || !/too many|429|rate|limit|timeout|abort/i.test(`${e.message} ${e.name}`)) throw e;
        await new Promise((r) => {
          setTimeout(r, 350 * (k + 1) ** 1.6);
        });
      }
    }
  };
  const curveOf = (a) =>
    once(`v|${a}`, 15 * SEC, async () => {
      const at = curveAt(a);
      const r = await sol('getAccountInfo', [at, { encoding: 'base64' }]);
      const v = r && r.value;
      return v && v.owner === PUMP ? { ...curve(v.data[0]), at } : null;
    });
  async function onSolana(a, head, g, x) {
    const cv = await curveOf(a).catch(() => null);
    const said = g && Array.isArray(g.creators) && g.creators[0] ? g.creators[0].address : null;
    const sure = (x && x.developer_address) || said || null;
    const maker = sure || (cv && cv.maker) || null;
    /* the "creator" that the curve writes is who receives the fees: not always who made the token */ if (!maker) return null;
    const s = await sol('getTokenSupply', [a]);
    const supply = Number(s.value.uiAmount) || 0;
    if (!(supply > 0)) return null;
    const l = await sol('getTokenAccountsByOwner', [maker, { mint: a }, { encoding: 'jsonParsed' }]).catch(() => null);
    const acc = ((l && l.value) || []).map((y) => ({
      at: y.pubkey,
      n: Number((((y.account.data || {}).parsed || {}).info || {}).tokenAmount.uiAmount) || 0,
    }));
    const held = acc.reduce((n, y) => n + y.n, 0);
    const out = { a: maker, made: null, service: false, holds: held / supply, held, whole: false, moves: [] };
    const doors = [...new Set([...acc.map((y) => y.at), ...SPL.map((p) => pda(ATA, [maker, p, a]))])].slice(0, 3);
    const sigs = new Map();
    let full = true;
    for (const d of doors) {
      const r = await sol('getSignaturesForAddress', [d, { limit: 60 }]).catch(() => null);
      if (!r) {
        full = false;
        continue;
      }
      if (r.length >= 60) full = false;
      for (const y of r) if (!y.err) sigs.set(y.signature, (y.blockTime || 0) * 1000);
    }
    const list = [...sigs].sort((p, r) => r[1] - p[1]);
    const near = list.slice(0, 30);
    if (list.length > near.length) full = false;
    const moves = [];
    await many(near, 4, async ([sig, at]) => {
      const t = await solTx(sol, sig).catch(() => null);
      if (!t || !t.meta) {
        full = false;
        return;
      }
      const m = readSol(t, a, maker);
      if (m) moves.push({ at: at || (t.blockTime || 0) * 1000, ...m, share: m.n / supply, hash: sig });
    });
    moves.sort((p, r) => r.at - p.at);
    out.moves = moves;
    out.whole = full;
    if (!sure && !moves.length) return null;
    const to = [...new Set(moves.filter((m) => m.k === 'send' && m.who).map((m) => m.who))].slice(0, 6);
    let still = 0;
    let ok = to.length > 0;
    await many(to, 3, async (w) => {
      try {
        const r = await sol('getTokenAccountsByOwner', [w, { mint: a }, { encoding: 'jsonParsed' }]);
        still += r.value.reduce((n, y) => n + (Number(y.account.data.parsed.info.tokenAmount.uiAmount) || 0), 0);
      } catch {
        ok = false;
      }
    });
    out.sentTo = to.length;
    out.sentHold = ok ? still / supply : null;
    return out;
  }

  // ================================================================ did it leave its launchpad?
  function padOf(id, a, { cats = [], dexes = [] }) {
    for (const x of [...cats, ...dexes]) {
      const k = ALSO[low(x)] || (Object.hasOwn(PADS, low(x)) ? low(x) : null);
      if (k) return k;
    }
    for (const [re, k] of ENDS[id] || []) if (re.test(a)) return k;
    return null;
  }
  /** the value of all the tokens when it arrived in its new market: the first candle there */
  async function valueThen(id, a, pool, at, all, calm = false) {
    if (!pool || !(at > 0)) return null;
    const s = Math.floor(at / 1000);
    const j = await feeds.gecko(
      `/networks/${NETS[id].gt}/pools/${pool}/ohlcv/minute?aggregate=1&limit=8&currency=usd&token=${a}&before_timestamp=${s + 420}`,
      10 * MIN,
      calm
    );
    const l = (((j.data || {}).attributes || {}).ohlcv_list || [])
      .map((x) => x.map(Number))
      .filter((x) => x[0] >= s - 90 && x[1] > 0)
      .sort((p, r) => p[0] - r[0]);
    return l.length && all > 0 ? l[0][1] * all : null;
  }
  function average(id, pad) {
    for (const days of [30, 120, 3650]) {
      const l = q.last.all(id, pad, now() - days * DAY).map((x) => x.cap);
      if (l.length >= (days === 3650 ? 3 : 8)) return { cap: Math.round(middle(l)), n: l.length, days: days === 3650 ? null : days };
    }
    return null;
  }
  async function migration(id, a, head, x, all) {
    const mine = own(id, a);
    if (mine) return { key: 'fort', name: 'Fort Launch', direct: true };
    const places = (head && head.dexes) || [];
    const cv = id === 501 ? await curveOf(a).catch(() => null) : null;
    const d = x && x.launchpad_details;
    let pad = padOf(id, a, { cats: (x && x.gt_category_ids) || [], dexes: places.map((p) => p.dex) }) || (cv ? 'pump-fun' : null);
    const b = pad || !wide(id) ? null : await birth(id, a, head).catch(() => null);
    if (b && b.by) pad = (MAKERS[id] || {})[b.by] || null;
    const kept_ = q.one.get(id, a);
    const done = !!(cv && cv.done) || !!(d && d.completed) || !!kept_;
    const rate = d && num(d.graduation_percentage);
    const p = cv && !cv.done ? cv.progress : done ? 1 : rate !== null && rate !== undefined ? rate / 100 : null;
    if (!pad && (done || p !== null)) {
      const pool = (d && d.migrated_destination_pool_address) || (head && head.pool && head.pool.at);
      const j = pool ? await feeds.gecko(`/networks/${NETS[id].gt}/pools/${pool}`, DAY).catch(() => null) : null;
      const dex = j && (((j.data || {}).relationships || {}).dex || {}).data;
      if (dex) pad = ALSO[low(dex.id)] || null;
    }
    const name = pad ? PADS[pad] || AT_ONCE[pad] || null : null;
    if (!done && p === null) {
      const at = Object.keys(AT_ONCE).find((k) => places.some((y) => low(y.dex) === k) || ((x && x.gt_category_ids) || []).includes(k));
      return at || name ? { key: pad || at, name: name || AT_ONCE[at], direct: true } : null;
    }
    const avg = pad ? average(id, pad) : null;
    const out = { key: pad, name, moved: done, progress: p, at: null, cap: null, avg, goal: null };
    if (done) {
      const at =
        (d && Date.parse(d.completed_at)) ||
        (kept_ && kept_.at) ||
        places
          .filter((y) => !ALSO[low(y.dex)] || /swap$|-dex$/.test(low(y.dex)))
          .map((y) => y.born)
          .filter(Boolean)
          .sort((m, n) => m - n)[0] ||
        null;
      out.at = at;
      out.cap =
        kept_ && kept_.cap > 0 ? kept_.cap : await valueThen(id, a, d && d.migrated_destination_pool_address, at, all).catch(() => null);
      if (at && (!kept_ || (out.cap && !(kept_.cap > 0)))) {
        q.put.run(id, a, pad || '?', at, out.cap);
        if (pad) out.avg = average(id, pad);
      }
    } else if (cv && cv.end) {
      const usd = await coinUsd(solana).catch(() => null);
      if (usd > 0) out.goal = Math.round(cv.end * usd);
    }
    return out;
  }
  /** was its page on DexScreener paid for? null when nobody answers */
  const paid = (id, a) =>
    once(`p|${id}|${a}`, 5 * MIN, async () => {
      const j = await feeds.dex(`/orders/v1/${NETS[id].ds}/${a}`);
      const l = Array.isArray(j) ? j : (j && j.orders) || [];
      return l.some((x) => x.status === 'approved' && /tokenProfile|communityTakeover/.test(x.type));
    });

  // ================================================================ the whole
  const story = (id, token) => {
    const a = norm(id, token);
    return once(`s|${id}|${a}`, 30 * SEC, async () => {
      const head = await feeds.head(id, a).catch(() => null);
      const [g, x, pay] = await Promise.all([
        soft(
          'goplus',
          goplus(id, [a]).then((r) => (r && r[a]) || null)
        ),
        soft('info', info(id, a)),
        soft('paid', paid(id, a)),
      ]);
      const all = head && head.fdv && head.usd ? head.fdv / head.usd : head && head.cap && head.usd ? head.cap / head.usd : null;
      const leaving = soft('pad', migration(id, a, head, x, all));
      const [dev, pad] = await Promise.all([
        soft('dev', id === 501 ? (solana ? onSolana(a, head, g, x) : null) : onEvm(id, a, head, g, leaving)),
        leaving,
      ]);
      if (dev) {
        const sum = (k) => dev.moves.filter((m) => m.k === k).reduce((n, m) => n + m.share, 0);
        const nth = (k) => dev.moves.filter((m) => m.k === k);
        await many(dev.moves.filter((m) => (m.k === 'sell' || m.k === 'buy') && !(m.usd > 0)).slice(0, 40), 3, async (m) => {
          const p = await feeds.priceAt(id, a, m.at).catch(() => null);
          if (p > 0) m.usd = m.n * p;
        });
        const last = nth('sell')[0];
        Object.assign(dev, {
          bought: sum('buy'),
          sold: sum('sell'),
          sent: sum('send'),
          locked: sum('lock'),
          fort: sum('fort'),
          burned: sum('burn'),
          pooled: sum('pool'),
          pulled: sum('unpool'),
          got: sum('get') + sum('mint'),
          sales: nth('sell').length,
          soldUsd: nth('sell').reduce((n, m) => n + (m.usd || 0), 0) || null,
          lastSold: last ? last.at : null,
        });
        dev.moves = dev.moves
          .slice(0, 60)
          .map((m) => ({
            ...m,
            n: Number(m.n.toPrecision(6)),
            share: Number(m.share.toFixed(7)),
            usd: m.usd ? Math.round(m.usd * 100) / 100 : null,
          }));
        if (!dev.made && head && head.born) dev.made = null;
      }
      const h = x && x.holders;
      return {
        dev,
        pad,
        paid: pay,
        mint: x ? (x.mint_authority === 'no' ? false : x.mint_authority === 'yes' ? true : null) : null,
        freeze: x ? (x.freeze_authority === 'no' ? false : x.freeze_authority === 'yes' ? true : null) : null,
        count: h ? num(h.count) : null,
        top: h && h.distribution_percentage ? (num(h.distribution_percentage.top_10) || 0) / 100 : null,
        at: now(),
      };
    });
  };

  // ================================================================ the average of each launchpad, read little by little while people look
  let looked = 0;
  let turn = 0;
  const todo = new Map();
  async function census() {
    if (now() - looked > 2 * HOUR) return;
    const [id, dex, pad] = ARRIVE[turn % ARRIVE.length];
    turn += 1;
    if (!chainById(id) && id !== 501) return;
    const k = `${id}|${dex}`;
    let l = todo.get(k);
    if (!l || !l.list.length) {
      if (l && now() - l.at < 20 * MIN) return;
      const page = l ? (l.page % 5) + 1 : 1;
      const j = await feeds.gecko(
        `/networks/${NETS[id].gt}/dexes/${dex}/pools?include=base_token&page=${page}&sort=h24_volume_usd_desc`,
        10 * MIN,
        true
      );
      const at = [
        ...new Set(
          ((j && j.data) || [])
            .map((p) =>
              String((((p.relationships || {}).base_token || {}).data || {}).id || '')
                .split('_')
                .slice(1)
                .join('_')
            )
            .filter(Boolean)
            .map((t) => norm(id, t))
        ),
      ].filter((t) => !q.one.get(id, t));
      l = { at: now(), page, list: [] };
      todo.set(k, l);
      if (!at.length) return;
      const m = await feeds.gecko(`/networks/${NETS[id].gt}/tokens/multi/${at.slice(0, 30).join(',')}`, 10 * MIN, true);
      l.list = ((m && m.data) || [])
        .map((t) => t.attributes || {})
        .filter((t) => t.launchpad_details && t.launchpad_details.completed && t.launchpad_details.migrated_destination_pool_address)
        .map((t) => ({
          a: norm(id, t.address),
          at: Date.parse(t.launchpad_details.completed_at),
          pool: t.launchpad_details.migrated_destination_pool_address,
          all: num(t.normalized_total_supply),
        }))
        .filter((t) => t.at > now() - 120 * DAY);
      return;
    }
    const t = l.list.shift();
    const cap = await valueThen(id, t.a, t.pool, t.at, t.all, true).catch(() => null);
    if (cap > 100 && cap < 1e9) q.put.run(id, t.a, pad, t.at, cap);
  }
  if (!noTimers)
    setInterval(() => {
      census().catch(() => {});
    }, 20 * SEC).unref();
  // ================================================================ its first seconds (bundle.js)
  const bundle = makeBundle({
    db,
    ask,
    sol,
    solTx,
    many,
    birth,
    alchemy: key && rpc ? alchemy : null,
    wide,
    chain,
    chainById,
    curveOf,
    ata: (w, program, a) => pda(ATA, [w, program, a]),
    onCurve: (w) => {
      try {
        return !free(base58.decode(w));
      } catch {
        return false;
      }
    },
    burn: BURN,
    now,
    log,
    /* when its first market was made. The curve of a token that migrated is no longer its market, but DexScreener still knows its date */ bornOf:
      async (a) => {
        const at = curveAt(a);
        const l = await feeds.dex(`/token-pairs/v1/solana/${a}`).catch(() => null);
        const d = (Array.isArray(l) ? l : []).find((p) => p.pairAddress === at);
        if (d && d.pairCreatedAt > 0) return Number(d.pairCreatedAt);
        const j = await feeds.gecko(`/networks/${NETS[501].gt}/tokens/${a}/pools?page=1`, 10 * MIN, true);
        return (
          ((j && j.data) || [])
            .filter((p) => String((p.attributes || {}).address) === at)
            .map((p) => Date.parse(p.attributes.pool_created_at))
            .filter((x) => x > 0)[0] || null
        );
      },
    maker: async (id, a, b) => {
      if (id !== 501) {
        const mine = own(id, a);
        return mine ? low(mine.creator) : (b && b.maker) || null;
      }
      const x = await soft('info', info(501, a));
      const g =
        x && x.developer_address
          ? null
          : await soft(
              'goplus',
              goplus(501, [a]).then((r) => (r && r[a]) || null)
            );
      return (
        (x && x.developer_address) || (g && Array.isArray(g.creators) && g.creators[0] && g.creators[0].address) || (b && b.maker) || null
      );
    },
  });
  if (!noTimers)
    setInterval(() => {
      bundle.step().catch(() => {});
    }, 7 * SEC).unref();
  return {
    flags: bundle.flags,
    scout: bundle.scout,
    step: bundle.step,
    tied: bundle.tied,
    opening: async (id, token, wait) => {
      const a = norm(id, token);
      return bundle.of(id, a, await feeds.head(id, a).catch(() => null), wait);
    },
    of: (id, a) => {
      looked = now();
      return story(id, a);
    },
    census: () => {
      looked = now();
      return census();
    },
    average,
    birth,
    forget: () => {
      kept.clear();
      books.clear();
      seen.clear();
    },
  };
}
/** what one transaction of Solana changed in the tokens of its maker: { k, n, usd: null, who } or null. A sale is when money came back */
function readSol(t, mint, me) {
  const pre = t.meta.preTokenBalances || [];
  const post = t.meta.postTokenBalances || [];
  const amount = (l, who, m) =>
    l.filter((x) => x.owner === who && x.mint === m).reduce((n, x) => n + (Number((x.uiTokenAmount || {}).uiAmount) || 0), 0);
  const d = amount(post, me, mint) - amount(pre, me, mint);
  if (Math.abs(d) < 1e-9) return null;
  const keys = t.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey));
  const i = keys.indexOf(me);
  const lamports = i >= 0 ? (t.meta.postBalances[i] - t.meta.preBalances[i] + (i === 0 ? t.meta.fee : 0)) / 1e9 : 0;
  const coins = [...COINS].reduce((n, m) => n + (m[0] === 'S' ? amount(post, me, m) - amount(pre, me, m) : 0), 0);
  const usd = [...COINS].filter((m) => m[0] === 'E').reduce((n, m) => n + amount(post, me, m) - amount(pre, me, m), 0);
  const money = lamports + coins;
  const others = new Map();
  for (const [l, s] of [
    [pre, -1],
    [post, 1],
  ])
    for (const x of l)
      if (x.mint === mint && x.owner !== me)
        others.set(x.owner, (others.get(x.owner) || 0) + s * (Number((x.uiTokenAmount || {}).uiAmount) || 0));
  const far = [...others].sort((a, b) => (d < 0 ? b[1] - a[1] : a[1] - b[1]))[0];
  const who = far && (d < 0 ? far[1] > 0 : far[1] < 0) ? far[0] : null;
  if (d < 0) {
    if (money > 0.004 || usd > 0.5) return { k: 'sell', n: -d, usd: null, who };
    if (keys.some((k) => LOCKS.has(k))) return { k: 'lock', n: -d, usd: null, who };
    if (!who) return { k: 'burn', n: -d, usd: null, who: null };
    return { k: 'send', n: -d, usd: null, who };
  }
  return money < -0.004 || usd < -0.5 ? { k: 'buy', n: d, usd: null, who } : { k: who ? 'get' : 'mint', n: d, usd: null, who };
}
module.exports = { makeStory, curveAt, curve, kindOf, read, readSol, middle, pda, PADS, clean };
