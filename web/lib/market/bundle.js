'use strict';
// The opening of a token: who bought in its first seconds, which of these wallets look like one person, and what they still hold. Traders call it a bundle: somebody buys with twenty wallets
// before everybody, then sells to whoever arrives after.
//   - The first transfers are read on the blockchain: by the node of Alchemy when there is a key (the one of the wallet tracker), by its own node on Robinhood Chain, by its signatures on Solana.
//   - Wallets are tied when one transaction bought for several of them, when the same wallet paid for their purchases, when their very first coin came from the same wallet, or when the maker of
//     the token gave it to them. An exchange, a bridge or a robot pays for thousands of strangers: it ties nobody.
//   - What happened in the opening never changes: it is read once and kept (market_openings). What these wallets hold is read again.
// What it cannot see, and the page says so: a wallet paid from an exchange looks like a stranger. So "nothing found" is never said as "nobody did it".
const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 86_400 * SEC;
const SPAN = 10 * SEC;
const MOST = 40;
const CRUMB = 0.0001;
/* of all the tokens: less is not a purchase, it is a gift to make the token look popular */ const BUSY = 3000;
/* transactions sent: past that, a wallet is a service */ const INNER = new Set([4663, 8453, 1, 56, 137]); // where Alchemy also says the coins that a contract sent
const low = (a) => String(a || '').toLowerCase();
const hex = (n) => `0x${Math.max(0, n).toString(16)}`;
const NOBODY = `0x${'0'.repeat(40)}`;
const MULTI = '0xca11bde05977b3631167028862be2a173976ca11';

/** buyers: [{ w, n: share of all the tokens, hash, payer, fund, gift }] -> the groups of wallets that are one person, as far as it shows, the largest first: { w: [wallets], share, why: ['tx', 'payer', 'fund', 'maker'], by: who paid } */
function groups(buyers, { maker = null, strangers = new Set() } = {}) {
  const up = new Map();
  const top = (x) => {
    let r = x;
    while (up.get(r) !== r) r = up.get(r);
    return r;
  };
  const put = (x) => {
    if (!up.has(x)) up.set(x, x);
    return x;
  };
  const tie = (x, y) => up.set(top(put(x)), top(put(y)));
  const knots = new Map();
  /* an address, or a transaction -> { w: the wallets that lead to it, why } */ const knot = (k, w, why) => {
    const t = knots.get(k) || { w: new Set(), why: new Set() };
    t.w.add(w);
    t.why.add(why);
    knots.set(k, t);
    tie(w, k);
  };
  for (const b of buyers) {
    put(b.w);
    if (b.hash) knot(`tx ${b.hash}`, b.w, 'tx');
    if (b.gift && maker) knot(maker, b.w, 'maker');
    for (const k of ['payer', 'fund']) {
      const x = b[k];
      if (!x || x === b.w) continue;
      if (maker && x === maker) knot(maker, b.w, 'maker');
      else if (!strangers.has(x)) knot(x, b.w, k);
    }
  }
  const mine = new Set(buyers.map((b) => b.w));
  const by = new Map();
  for (const b of buyers) {
    const r = top(b.w);
    by.set(r, [...(by.get(r) || []), b]);
  }
  const out = [];
  for (const [r, l] of by) {
    const own = [...knots].filter(([k, t]) => top(k) === r && (k === maker || t.w.size + (mine.has(k) ? 1 : 0) > 1));
    /* somebody who paid for one wallet only says nothing, unless they bought too */ if (!own.length) continue;
    const why = [...new Set(own.flatMap(([, t]) => [...t.why]))];
    const payers = own.filter(([k, t]) => k !== maker && !t.why.has('tx')).sort((x, y) => y[1].w.size - x[1].w.size);
    out.push({ w: l.map((b) => b.w), share: l.reduce((n, b) => n + b.n, 0), why, by: payers.length ? payers[0][0] : null });
  }
  return out.sort((x, y) => y.share - x.share);
}
/** a group counts when it is three wallets or more, or when the maker of the token is behind it */ const counts = (g) =>
  g.w.length >= 3 || g.why.includes('maker');
/** what the page says of it: 'bundle', 'some', 'fast' (a lot bought at once by wallets that nothing ties), 'clear'. born: what was bought in the very block where the token was born: nobody could know it yet but its maker, or robots that listen to
 *  every block. When the opening was announced, everybody could be there: it says nothing then */
const level = (o) => {
  const b = o.born || { n: 0, share: 0 };
  return (o.linked.n && o.linked.share >= 0.1) || (b.n >= 3 && b.share >= 0.1)
    ? 'bundle'
    : o.linked.n || (b.n >= 3 && b.share >= 0.05)
      ? 'some'
      : o.share >= 0.3 && o.n >= 3
        ? 'fast'
        : 'clear';
};

/** one transaction, its transfers of the token -> who has more of it after: Map wallet -> amount. from: who had it before */
function moved(rows) {
  const net = new Map();
  for (const t of rows) {
    net.set(t.from, (net.get(t.from) || 0n) - t.n);
    net.set(t.to, (net.get(t.to) || 0n) + t.n);
  }
  return { got: [...net].filter(([, n]) => n > 0n), gave: [...net].filter(([, n]) => n < 0n).map(([a]) => a) };
}

/** tools: what the story of a token already has (story.js). onCurve(address): is it a wallet of Solana, and not the account of a program */
function makeBundle({
  db,
  ask,
  sol,
  solTx,
  many,
  birth,
  alchemy = null,
  wide = () => false,
  chain = null,
  chainById,
  curveOf = async () => null,
  bornOf = async () => null,
  ata = () => null,
  onCurve = () => true,
  maker: makerOf = async () => null,
  burn = /^0x0{40}$|^0x0{36}dead$/i,
  now = () => Date.now(),
  log = () => {},
}) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS market_openings ( chain_id INTEGER NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL, level TEXT, share REAL, data TEXT NOT NULL, PRIMARY KEY (chain_id, token) ) WITHOUT ROWID;'
  );
  const q = {
    get: db.prepare('SELECT data, level, share FROM market_openings WHERE chain_id = ? AND token = ?'),
    put: db.prepare('INSERT OR REPLACE INTO market_openings (chain_id, token, at, level, share, data) VALUES (?, ?, ?, ?, ?, ?)'),
  };
  const jobs = new Map();
  const fails = new Map();
  const hold = new Map();

  // ================================================================ the networks of the 0x kind
  const MOVED = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const addr = (w) => low(`0x${String(w).slice(-40)}`);
  const codes = new Map();
  /** an address where somebody signs, and not a contract. 0xef0100…: a wallet that borrows code */ async function person(c, a) {
    const k = `${c.id}|${a}`;
    if (!codes.has(k)) {
      const code = await ask(c, 'eth_getCode', [a, 'latest']);
      if (codes.size > 8000) codes.clear();
      codes.set(k, !code || code === '0x' || /^0xef0100/i.test(code));
    }
    return codes.get(k);
  }
  /** the first transfers of the token, the oldest first: up to a thousand */
  async function firsts(id, a, block, light) {
    if (alchemy && !(light && wide(id)))
      try {
        const l = await alchemy(id, { fromBlock: hex(block), contractAddresses: [a], order: 'asc', maxCount: '0x3e8' });
        if (l.length)
          return l.map((t) => ({
            from: low(t.from),
            to: low(t.to),
            n: BigInt((t.rawContract || {}).value || 0),
            hash: t.hash,
            b: Number(t.blockNum),
            at: Date.parse((t.metadata || {}).blockTimestamp) || 0,
          }));
      } catch (e) {
        log('opening', e.message);
        if (!wide(id)) throw e;
      }
    if (!wide(id)) return null;
    const c = chainById(id);
    const last = Number(await ask(c, 'eth_blockNumber', [])) - 5;
    const out = [];
    let from = block;
    let size = Math.ceil((3 * MIN) / chain.pace(id)); // a few minutes, then wider and wider while nobody has bought
    for (let k = 0; k < 14 && from <= last; k += 1) {
      const to = Math.min(last, from + size - 1);
      let l;
      try {
        l = await ask(c, 'eth_getLogs', [{ address: a, topics: [MOVED], fromBlock: hex(from), toBlock: hex(to) }], 15_000);
      } catch (e) {
        if (size < 40) throw e;
        size = Math.ceil(size / 12);
        continue;
      }
      /* too many for one answer: a shorter moment */ out.push(
        ...l
          .filter((x) => !x.removed)
          .map((x) => ({
            from: addr(x.topics[1]),
            to: addr(x.topics[2]),
            n: x.data && x.data !== '0x' ? BigInt(x.data) : 0n,
            hash: x.transactionHash,
            b: Number(x.blockNumber),
          }))
      );
      if (new Set(out.map((x) => x.hash)).size >= 60 || out.length >= 1000) break;
      from = to + 1;
      size = Math.min(size * 6, 9_000_000);
    }
    const l = out.slice(0, 1000);
    await chain.dates(id, l);
    return l;
  }
  async function onEvm(id, a, head, light = false) {
    const c = chainById(id);
    const b = await birth(id, a, head);
    if (!b || !(b.block >= 0) || b.block === null) return null;
    const maker = await makerOf(id, a, b);
    const l = await firsts(id, a, b.block, light);
    if (!l || !l.length) return null;
    const read = async (data) => BigInt(await ask(c, 'eth_call', [{ to: a, data }, 'latest']));
    const supply = await read('0x18160ddd');
    if (!(supply > 0n)) return null;
    const share = (n) => Number((n * 1_000_000_000n) / supply) / 1e9;
    const txs = [];
    for (const t of l) {
      const z = txs.length && txs[txs.length - 1].hash === t.hash ? txs[txs.length - 1] : null;
      if (z) z.rows.push(t);
      else txs.push({ hash: t.hash, b: t.b, at: t.at, rows: [t] });
    }
    const buyers = new Map();
    let t0 = null;
    let first = null;
    let dev = 0n;
    let whole = true;
    const crumbs = new Set();
    let loops = 0;
    /* bought and sold in one transaction: nobody keeps anything, and it makes a volume */ const small = supply / BigInt(1 / CRUMB);
    const seenTx = []; /* the transaction that made the token, and those of the first seconds after the first purchase */
    for (const z of txs) {
      if (t0 !== null && z.at > t0 + SPAN) break;
      if (seenTx.length >= 160) {
        whole = false;
        break;
      }
      const m = moved(z.rows);
      if (!m.got.length && z.rows.length > 1) loops += 1;
      const got = [];
      for (const [w, n] of m.got)
        if (w === a || burn.test(w)) continue;
        else if (n < small) crumbs.add(w);
        else if (await person(c, w)) got.push([w, n]);
      if (!got.length) continue;
      const gave = m.gave.filter((x) => x !== NOBODY);
      const own = gave.length === 1 && gave[0] === maker;
      let sold = gave.length > 0 && !own && !(await person(c, gave[0]));
      /* from a market or a curve: a purchase */ if (!gave.length)
        for (const t of z.rows) if (!sold && t.from !== NOBODY && got.some(([w]) => w === t.to) && !(await person(c, t.from))) sold = true;
      /* made, put in its market and bought, all in one transaction */ if (sold && t0 === null) {
        t0 = z.at;
        first = z.b;
      }
      if (!sold && !own) continue;
      seenTx.push(z);
      for (const [w, n] of got) {
        if (w === maker) {
          if (sold) dev += n;
          continue;
        }
        const x = buyers.get(w) || { w, raw: 0n, b: z.b, hash: z.hash, gift: false };
        x.raw += n;
        x.gift = x.gift || own;
        buyers.set(w, x);
      }
    }
    if (t0 === null)
      return {
        at: null,
        n: 0,
        share: 0,
        born: [],
        dev: 0,
        whole: l.length < 1000,
        paid: false,
        crumbs: crumbs.size,
        loops,
        people: [],
        g: [],
      };
    const people = [...buyers.values()].sort((x, y) => (y.raw > x.raw ? 1 : -1));
    const near = people.slice(0, light ? 12 : MOST);
    await many(near, 4, async (x) => {
      const t = await ask(c, 'eth_getTransactionByHash', [x.hash]).catch(() => null);
      if (!t) {
        whole = false;
        return;
      }
      const from = low(t.from);
      x.fresh = from === x.w && Number(t.nonce) <= 2;
      if (from !== x.w && from !== a) {
        x.payer = from;
        x.calls = Number(t.nonce);
      }
    });
    let paid = false;
    if (alchemy && !light) {
      paid = true;
      await many(near, 4, async (x) => {
        try {
          const [f] = await alchemy(id, {
            fromBlock: '0x0',
            toAddress: x.w,
            category: INNER.has(id) ? ['external', 'internal'] : ['external'],
            order: 'asc',
            maxCount: '0x1',
          });
          x.fund = f ? low(f.from) : null;
        } catch {
          paid = false;
        }
      });
    }
    const strangers = new Set(near.filter((x) => x.payer && x.calls >= BUSY).map((x) => x.payer));
    const twice = new Set();
    const once = new Set();
    for (const x of near) for (const f of new Set([x.fund, x.payer])) if (f) (once.has(f) ? twice : once).add(f);
    await many(
      [...twice].filter((f) => f !== maker && !strangers.has(f)),
      4,
      async (f) => {
        try {
          if (!(await person(c, f)) || Number(await ask(c, 'eth_getTransactionCount', [f, 'latest'])) >= BUSY) strangers.add(f);
        } catch {
          strangers.add(f);
        }
      }
    );
    const list = people.map((x) => ({
      w: x.w,
      n: share(x.raw),
      hash: x.hash,
      payer: x.payer || null,
      fund: x.fund || null,
      gift: x.gift,
      fresh: !!x.fresh,
      b: x.b,
    }));
    const birthday = first - b.block <= Math.ceil(SEC / (chain && wide(id) ? chain.pace(id) : 2000));
    return {
      at: t0,
      n: list.length,
      share: list.reduce((n, x) => n + x.n, 0),
      born: birthday ? list.filter((x) => x.b === first).map((x) => x.w) : [],
      dev: share(dev),
      whole,
      paid,
      crumbs: crumbs.size,
      people: list.slice(0, 60).map((x) => ({ w: x.w, n: x.n, ...(x.fresh ? { fresh: true } : {}) })),
      g: groups(list, { maker, strangers }).filter(counts),
    };
  }

  // ================================================================ Solana
  const clock = async (s) => {
    for (let k = 0; k < 12; k += 1) {
      const t = await sol('getBlockTime', [s + k]).catch(() => null);
      if (t) return [s + k, t * 1000];
    }
    return null;
  }; // a slot can be empty
  /** the signature of a transaction that arrived just after this moment: one asks for what came before it. The pace of the network is measured on the way: 400 thousandths of a second for a slot in 2025, 215 in 2027 */
  async function after(t, slack = 3 * SEC) {
    const top = await clock((await sol('getSlot', [{ commitment: 'confirmed' }])) - 12);
    if (!top || t + slack + SEC >= top[1]) return null;
    let a = top;
    let b = await clock(Math.max(1, top[0] - Math.round((top[1] - t) / 400)));
    if (!b) return null;
    for (let k = 0; k < 9 && !(b[1] >= t && b[1] <= t + slack); k += 1) {
      const pace = a[0] !== b[0] ? Math.max(50, Math.min(1000, Math.abs((a[1] - b[1]) / (a[0] - b[0])))) : 400;
      const x = await clock(Math.max(1, b[0] + Math.round((t + slack / 2 - b[1]) / pace)));
      if (!x || x[0] === b[0]) break;
      a = b;
      b = x;
    }
    if (b[1] < t) return null;
    const l = await sol('getBlocks', [b[0], b[0] + 30]);
    for (const n of (l || []).slice(0, 3)) {
      const j = await sol(
        'getBlock',
        [n, { transactionDetails: 'signatures', rewards: false, maxSupportedTransactionVersion: 1 }],
        15_000
      ).catch(() => null);
      if (j && j.signatures && j.signatures.length) return j.signatures[j.signatures.length - 1];
    }
    return null;
  }
  /** the first signatures of an account, the oldest first, from a moment backwards. null: too many before we got to the very first one. Robots leave up to a thousand of them every second */
  async function start(door, from, pages) {
    const all = [];
    let before = from;
    for (let k = 0; k < pages; k += 1) {
      const l = await sol('getSignaturesForAddress', [door, { limit: 1000, ...(before ? { before } : {}) }], 15_000);
      all.push(...l);
      if (l.length < 1000) return all.reverse();
      before = l[l.length - 1].signature;
    }
    return null;
  }
  async function beginning(door, born) {
    if (born) {
      for (const [wait, slack, pages] of [
        [SPAN, 3 * SEC, 3],
        [SEC, 1.2 * SEC, 8],
      ]) {
        const hint = await after(born + wait, slack).catch(() => null);
        const l = hint ? await start(door, hint, pages) : null;
        if (l && l.length) return l;
      }
    }
    return start(door, null, 6);
  }
  /** the whole of a block, for the transactions that touch this token */ async function block(n, a) {
    const j = await sol(
      'getBlock',
      [
        n,
        {
          transactionDetails: 'accounts' /* who signed, and what each one holds before and after: a third of the weight */,
          rewards: false,
          maxSupportedTransactionVersion: 1,
        },
      ],
      25_000
    ).catch(() => null);
    return ((j && j.transactions) || [])
      .filter(
        (t) => t.meta && !t.meta.err && [...(t.meta.postTokenBalances || []), ...(t.meta.preTokenBalances || [])].some((x) => x.mint === a)
      )
      .map((t) => ({ ...t, slot: n }));
  }
  const keysOf = (t) => (t.transaction.accountKeys || t.transaction.message.accountKeys).map((k) => (typeof k === 'string' ? k : k.pubkey));
  /** what one transaction gave to each wallet, in tokens */
  function gains(t, mint) {
    const d = new Map();
    for (const [l, s] of [
      [t.meta.preTokenBalances || [], -1],
      [t.meta.postTokenBalances || [], 1],
    ])
      for (const x of l)
        if (x.mint === mint && x.owner) d.set(x.owner, (d.get(x.owner) || 0) + s * (Number((x.uiTokenAmount || {}).uiAmount) || 0));
    return d;
  }
  /** who sent its coins to a wallet, in one transaction */ function giver(t, w) {
    const k = keysOf(t);
    const d = k.map((x, i) => [x, t.meta.postBalances[i] - t.meta.preBalances[i]]);
    const me = d.find(([x]) => x === w);
    if (!me || me[1] <= 0) return null;
    const l = d.filter(([x, n]) => n < 0 && x !== w).sort((x, y) => x[1] - y[1]);
    return l.length ? l[0][0] : null;
  }
  async function onSolana(a, head, light = false) {
    const cv = await curveOf(a).catch(() => null);
    const said =
      [...((head && head.dexes) || []).map((d) => d.born), head && head.born].filter((x) => x > 1e12).sort((x, y) => x - y)[0] || null;
    const birth_ = await bornOf(a).catch(() => null);
    const born = birth_ && (!said || birth_ < said) ? birth_ : said;
    const s = await sol('getTokenSupply', [a]);
    const supply = Number(s.value.uiAmount) || 0;
    if (!(supply > 0)) return null;
    const doors = cv && cv.at ? [a, cv.at] : [a];
    let door = a;
    let r = null;
    for (const d of doors) {
      door = d;
      r = await beginning(d, born);
      if (r) break;
    }
    /* the address of the token first: nobody can name it before its birth, while the one of its curve is known in advance */ if (!r)
      return { far: true };
    const good = r.filter((x) => !x.err);
    if (!good.length) return null;
    const s0 = good[0].slot;
    const T = new Map();
    let fetched = 0;
    // the block where it was born and the next ones are read whole: a bundle is there. The rest of the first seconds, one transaction at a time
    await many(light ? [0, 1] : [0, 1, 2, 3], 2, async (k) => {
      for (const t of await block(s0 + k, a)) T.set(t.transaction.signatures[0], t);
    });
    if (!T.has(good[0].signature)) {
      const t = await solTx(sol, good[0].signature).catch(() => null);
      if (t && t.meta) T.set(good[0].signature, t);
    }
    const one = T.get(good[0].signature);
    if (!one || [...gains(one, a)].reduce((n, [, k]) => n + k, 0) < supply / 2)
      return { far: true }; /* the first thing that this node remembers is not its birth: free nodes forget after a day or two */
    const maker = keysOf(one)[0] || (await makerOf(501, a, cv));
    /* whoever signed its very first transaction */ let buyers;
    let crumbs;
    let whole;
    let dev;
    let t0;
    let first;
    let last;
    /** goes through the signatures, the oldest first, until ten seconds after the first purchase */
    async function walk(list) {
      buyers = new Map();
      crumbs = new Set();
      whole = true;
      dev = 0;
      t0 = null;
      first = null;
      last = good[0].blockTime;
      for (let n = 0; n < list.length; n += 1) {
        const x = list[n];
        if (t0 !== null && x.blockTime * SEC > t0 + SPAN) break;
        if (!T.has(x.signature) && x.slot > s0 + 3) {
          if (light || fetched >= 72) {
            whole = false;
            break;
          }
          const next = list.slice(n, n + 12).filter((y) => !T.has(y.signature));
          fetched += next.length;
          await many(next, 4, async (y) => {
            const t = await solTx(sol, y.signature).catch(() => null);
            if (t && t.meta) T.set(y.signature, t);
            else whole = false;
          });
        }
        const t = T.get(x.signature);
        if (!t) continue;
        last = x.blockTime;
        const d = [...gains(t, a)];
        for (const [w, k] of d) if (k > 0 && k < supply * CRUMB) crumbs.add(w);
        const got = d.filter(([w, k]) => k >= supply * CRUMB && onCurve(w));
        const gave = d.filter(([, k]) => k < 0).map(([w]) => w);
        const own = gave.length === 1 && gave[0] === maker;
        const sold = !own && (gave.some((w) => !onCurve(w)) || !gave.length);
        if (!got.length || (!sold && !own)) continue;
        if (sold && first === null) {
          first = x.slot;
          t0 = (x.blockTime || 0) * SEC;
        }
        const payer = keysOf(t)[0];
        for (const [w, k] of got) {
          if (w === maker) {
            if (sold) dev += k;
            continue;
          }
          const z = buyers.get(w) || { w, n: 0, b: x.slot, hash: x.signature, payer: payer !== w ? payer : null, gift: false };
          z.n += k;
          z.gift = z.gift || own;
          buyers.set(w, z);
        }
      }
    }
    await walk(good);
    if (t0 === null && !light) {
      const all = await start(door, null, 8).catch(() => null);
      if (all && all.length > r.length) await walk(all.filter((x) => !x.err));
    } // nobody at once: later, then
    if (t0 === null)
      return {
        at: light ? good[0].blockTime * 1000 : null,
        n: 0,
        share: 0,
        born: [],
        dev: 0,
        whole,
        paid: false,
        crumbs: crumbs.size,
        people: [],
        g: [],
      };
    /* light: nothing in its first four blocks, which is all that the lists ask */ const people = [...buyers.values()].sort(
      (x, y) => y.n - x.n
    );
    let paid = !light;
    const near2 = light ? [] : people.slice(0, 25);
    await many(near2, 3, async (x) => {
      try {
        const l = await sol('getSignaturesForAddress', [x.w, { before: x.hash, limit: 50 }]);
        x.fresh = l.length <= 3;
        if (l.length >= 50) return;
        /* a wallet that had already lived */ const t = await solTx(sol, l.length ? l[l.length - 1].signature : x.hash);
        x.fund = t && t.meta ? giver(t, x.w) : null;
      } catch {
        paid = false;
      }
    });
    const strangers = new Set();
    const once = new Set();
    const twice = new Set();
    for (const x of near2) for (const f of new Set([x.fund, x.payer])) if (f) (once.has(f) ? twice : once).add(f);
    await many(
      [...twice].filter((f) => f !== maker),
      3,
      async (f) => {
        try {
          const l = await sol('getSignaturesForAddress', [f, { limit: 1000 }], 15_000);
          if (l.length >= 1000 && l[0].blockTime - l[l.length - 1].blockTime < 5 * 86_400) strangers.add(f);
        } catch {
          strangers.add(f);
        }
      }
    ); // an exchange: a thousand transactions in less than five days
    const list = people.map((x) => ({ ...x, n: x.n / supply }));
    return {
      at: t0,
      span: whole ? SPAN / SEC : Math.max(1, Math.min(SPAN / SEC, last - t0 / SEC)),
      n: list.length,
      share: list.reduce((n, x) => n + x.n, 0),
      born: first === s0 ? list.filter((x) => x.b === first).map((x) => x.w) : [],
      dev: dev / supply,
      whole,
      paid,
      crumbs: crumbs.size,
      people: list.slice(0, 60).map((x) => ({ w: x.w, n: x.n, ...(x.fresh ? { fresh: true } : {}) })),
      g: groups(list, { maker, strangers }).filter(counts),
    };
  }

  // ================================================================ what they hold today
  const MC = '0x82ad56cb'; // aggregate3
  async function held(id, a, l) {
    const k = `${id}|${a}`;
    const h = hold.get(k);
    if (h && now() - h.at < MIN) return h.v;
    const v = new Map();
    if (!l.length) return v;
    if (id === 501) {
      const s = await sol('getTokenSupply', [a]);
      const all = Number(s.value.uiAmount) || 0;
      const info = await sol('getAccountInfo', [a, { encoding: 'base64' }]);
      const program = info.value.owner;
      const at = l.map((w) => ata(w, program, a));
      const r = await sol('getMultipleAccounts', [at.slice(0, 100), { encoding: 'jsonParsed' }]);
      r.value.forEach((x, i) =>
        v.set(l[i], x ? (Number((((x.data || {}).parsed || {}).info || { tokenAmount: {} }).tokenAmount.uiAmount) || 0) / all : 0)
      );
    } else {
      const c = chainById(id);
      const { AbiCoder } = require('ethers');
      const A = AbiCoder.defaultAbiCoder();
      const calls = [['0x18160ddd'], ...l.map((w) => [`0x70a08231${w.slice(2).padStart(64, '0')}`])].map(([d]) => [a, true, d]);
      const r = await ask(c, 'eth_call', [{ to: MULTI, data: MC + A.encode(['tuple(address,bool,bytes)[]'], [calls]).slice(2) }, 'latest']);
      const [o] = A.decode(['tuple(bool,bytes)[]'], r);
      const all = BigInt(o[0][1]);
      l.forEach((w, i) => {
        const x = o[i + 1];
        v.set(w, x[0] && x[1].length >= 66 && all > 0n ? Number((BigInt(x[1]) * 1_000_000_000n) / all) / 1e9 : null);
      });
    }
    if (hold.size > 400) hold.clear();
    hold.set(k, { at: now(), v });
    return v;
  }

  const KEEP = (d) => (d && d.at !== null && !d.far ? Infinity : 20 * MIN); // an opening that is over never changes. Nobody has bought yet, or too far to read: looked at again later
  /** what the lists say of it: its level, and how much one person, or the block of its birth, took */
  const short = (d) => {
    if (!d || d.far || d.at === null) return { level: null, share: null };
    const n = new Map(d.people.map((x) => [x.w, x.n]));
    const o = {
      n: d.n,
      share: d.share,
      born: { n: d.born.length, share: d.born.reduce((k, w) => k + (n.get(w) || 0), 0) },
      linked: { n: new Set(d.g.flatMap((g) => g.w)).size, share: d.g.reduce((k, g) => k + g.share, 0) },
    };
    return { level: level(o), share: Math.min(1, Math.max(o.born.share, o.linked.share)) };
  };
  /** light: for the lists, without asking who paid each wallet. Somebody who opens the page of the token gets the whole */
  async function opening(id, a, head, light = false) {
    const had = q.get.get(id, a);
    if (had) {
      const d = JSON.parse(had.data);
      if (now() - d.read < KEEP(d) && (light || !d.light) && !(d.paid === false && !d.light && alchemy && now() - d.read > DAY)) return d;
    }
    const k = `${id}|${a}`;
    const bad = fails.get(k);
    if (bad && now() - bad < 2 * MIN) return null;
    if (jobs.has(k)) {
      const p = jobs.get(k);
      if (light || !p.light) return p;
      await p;
    }
    const p = (id === 501 ? onSolana(a, head, light) : onEvm(id, a, head, light))
      .then((d) => {
        if (!d) return null;
        const out = { ...d, read: now(), ...(light ? { light: true } : {}) };
        /* the first seconds are not over, or not dated yet: not kept */ if (!(d.at > now() - 3 * SPAN)) {
          const x = short(out);
          q.put.run(id, a, now(), x.level, x.share, JSON.stringify(out));
        }
        return out;
      })
      .catch((e) => {
        log('opening', e.message);
        if (fails.size > 2000) fails.clear();
        fails.set(k, now());
        return null;
      })
      .finally(() => {
        if (jobs.get(k) === p) jobs.delete(k);
      });
    p.light = light;
    jobs.set(k, p);
    return p;
  }
  // ---- the lists: the tokens that people look at are read one by one, slowly, and the ones that look like a bundle are marked ----
  const todo = new Map();
  let busy = false;
  let day = 0;
  let done = 0;
  const A_DAY = 800;
  /** rows: [{ c, a }] -> the level of those already read, by `network|token` */ const flags = (rows) => {
    const out = new Map();
    for (const r of rows) {
      const x = q.get.get(r.c, r.a);
      if (x && x.level) out.set(`${r.c}|${r.a}`, { level: x.level, share: x.share });
    }
    return out;
  };
  function scout(rows) {
    for (const r of rows) {
      const k = `${r.c}|${r.a}`;
      if (todo.size >= 60) break;
      if (
        !todo.has(k) &&
        !(r.c !== 501 && !wide(r.c)) &&
        !(r.born > now() - 4 * SPAN) &&
        !q.get.get(r.c, r.a) &&
        !(now() - (fails.get(k) || 0) < 30 * MIN)
      )
        todo.set(k, { ...r, at: now() });
    }
  }
  /** one of them, if there is one: called every few seconds */
  async function step() {
    const today = Math.floor(now() / DAY);
    if (today !== day) {
      day = today;
      done = 0;
    }
    for (const [k, r] of todo) if (now() - r.at > 5 * MIN) todo.delete(k);
    /* nobody looks at that list any more */ if (busy || done >= A_DAY || !todo.size) return false;
    const [k, r] = todo.entries().next().value;
    todo.delete(k);
    busy = true;
    done += 1;
    try {
      await opening(r.c, r.a, { born: r.born || null, dexes: [] }, true);
    } finally {
      busy = false;
    }
    return true;
  }
  /** the whole: { state: 'ok' | 'reading' | 'far' | 'none' | 'unread', ... }. wait: how long the page can wait for the first reading */
  async function of(id, a, head, wait = 6 * SEC) {
    const d = await Promise.race([
      opening(id, a, head),
      new Promise((ok) => {
        const t = setTimeout(() => ok('late'), wait);
        if (t.unref) t.unref();
      }),
    ]);
    if (d === 'late') return { state: 'reading' };
    if (!d) return { state: 'unread' };
    if (d.far) return { state: 'far' };
    if (d.at === null) return { state: 'none', loops: d.loops || 0 };
    const l = d.people.map((x) => x.w);
    const in_ = new Map();
    d.g.forEach((g, i) => g.w.forEach((w) => in_.set(w, i)));
    const extra = [...new Set([...in_.keys(), ...d.born])].filter((w) => !l.includes(w)).slice(0, 40);
    const of_ = new Map(d.people.map((x) => [x.w, x.n]));
    const h = await held(id, a, [...l, ...extra]).catch(() => null);
    const sum = (ws) => (h && ws.every((w) => h.get(w) !== null && h.get(w) !== undefined) ? ws.reduce((n, w) => n + h.get(w), 0) : null);
    const tied = [...in_.keys()];
    const o = {
      state: 'ok',
      at: d.at,
      span: d.span || SPAN / SEC,
      n: d.n,
      share: d.share,
      born: {
        n: d.born.length,
        share: d.born.reduce((n, w) => n + (of_.get(w) || 0), 0),
        holds: d.born.length ? sum(d.born.filter((w) => h && h.has(w))) : 0,
      },
      dev: d.dev,
      whole: d.whole,
      paid: d.paid,
      crumbs: d.crumbs >= 20 ? d.crumbs : 0,
      holds: sum(l),
      linked: {
        n: tied.length,
        share: d.g.reduce((n, g) => n + g.share, 0),
        holds: tied.length ? sum(tied.filter((w) => h && h.has(w))) : 0,
      },
      g: d.g.map((g) => ({ n: g.w.length, share: g.share, why: g.why, by: g.by, holds: sum(g.w.filter((w) => h && h.has(w))) })),
      people: d.people
        .slice(0, 20)
        .map((x) => ({
          ...x,
          ...(d.born.includes(x.w) ? { born: true } : {}),
          ...(in_.has(x.w) ? { g: in_.get(x.w) } : {}),
          holds: h ? (h.get(x.w) ?? null) : null,
        })),
    };
    return { ...o, level: level(o) };
  }
  const origin = new Map(); /* wallet -> who sent its first coin: it never changes */
  /** wallets that put money in the same thing (lib/fair.js): which of them look like one person. list: [{ w, n: their part of the whole }]. null: who paid them cannot be read here */
  async function tied(id, list, maker = null) {
    const c = chainById(id);
    if (!alchemy || !c) return null;
    const near = list.slice(0, MOST).map((x) => ({ w: low(x.w), n: x.n }));
    let whole = true;
    await many(near, 4, async (x) => {
      const k = `${id}|${x.w}`;
      if (!origin.has(k)) {
        try {
          const [f] = await alchemy(id, {
            fromBlock: '0x0',
            toAddress: x.w,
            category: INNER.has(id) ? ['external', 'internal'] : ['external'],
            order: 'asc',
            maxCount: '0x1',
          });
          if (origin.size > 20_000) origin.clear();
          origin.set(k, f ? low(f.from) : null);
        } catch {
          whole = false;
          return;
        }
      }
      x.fund = origin.get(k);
    });
    const seen = new Map();
    for (const x of near) if (x.fund) seen.set(x.fund, (seen.get(x.fund) || 0) + 1);
    const strangers = new Set();
    await many(
      [...seen].filter(([f, n]) => n > 1 && f !== maker).map(([f]) => f),
      4,
      async (f) => {
        try {
          if (!(await person(c, f)) || Number(await ask(c, 'eth_getTransactionCount', [f, 'latest'])) >= BUSY) strangers.add(f);
        } catch {
          strangers.add(f);
        }
      }
    );
    return { whole, g: groups(near, { maker: maker ? low(maker) : null, strangers }).filter(counts) };
  }
  return {
    of,
    opening,
    flags,
    scout,
    step,
    tied,
    forget: () => {
      hold.clear();
      fails.clear();
      codes.clear();
      origin.clear();
    },
  };
}
module.exports = { makeBundle, groups, level, counts, moved, SPAN };
