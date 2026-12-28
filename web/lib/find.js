'use strict';
// "Where is my money?": the two reasons people think their crypto is lost, answered in plain words.
//   1. It arrived on a network their wallet does not show: the same address exists on every EVM network. All the networks of our list are
//      looked at (lib/networks.json), with their coin and their main tokens.
//   2. Someone says "I have sent it": the transaction number is looked up on every network we know, on Solana and on Bitcoin, and the page
//      says where it went, to whose address, or that it failed. Nothing is stored; only public nodes are asked.
const { AbiCoder, toUtf8String } = require('ethers');
const Holdings = require('./holdings');
const { CORE, clean, nameOf: called } = require('./moves');
const { plain } = require('./history');
const { solTx } = require('./rpc');
const { makeNames } = require('./wallets');
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const low = (a) => String(a || '').toLowerCase();
const HOUR = 3600_000;
const soon = (p, ms) =>
  new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error('slow')), ms);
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
/** runs a job on each item, a few at a time; the answers in the same order, null where there was none */
async function pool(list, n, job) {
  const out = new Array(list.length).fill(null);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, list.length) }, async () => {
      while (i < list.length) {
        const k = i;
        i += 1;
        try {
          out[k] = await job(list[k]);
        } catch {
          out[k] = null;
        }
      }
    })
  );
  return out;
}
/** what was pasted: a number, a link to an explorer, or an address by mistake */
function readText(text) {
  const s = String(text || '')
    .trim()
    .slice(0, 400);
  const evm = s.match(/0x[0-9a-fA-F]{64}(?![0-9a-fA-F])/);
  if (evm) return { evm: evm[0].toLowerCase() };
  const a = s.match(/^(?:.*[/:=])?(0x[0-9a-fA-F]{40})\/?$/);
  if (a) return { address: a[1] };
  const hex = s.match(/(?<![0-9a-zA-Z])[0-9a-fA-F]{64}(?![0-9a-zA-Z])/);
  if (hex) return { btc: hex[0].toLowerCase(), evm: `0x${hex[0].toLowerCase()}` };
  const sol = s.match(/(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{85,90}(?![1-9A-HJ-NP-Za-km-z])/);
  if (sol) return { sol: sol[0] };
  const other = s.match(/(?<![0-9a-zA-Z])(bc1[02-9ac-hj-np-z]{20,70}|[1-9A-HJ-NP-Za-km-z]{32,44})$/);
  return other ? { address: other[1] } : {};
}

function mountFind(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chains,
    nets,
    solana,
    bitcoin,
    btcApi,
    tokensOf,
    coinUsd,
    moves,
    holdings,
    facts = async () => null,
    vaults = async () => [],
    now = () => Date.now(),
    slow = 9000,
  }
) {
  const names = makeNames(db);
  const q = {
    way: db.prepare('SELECT symbol, from_chain, to_chain, at FROM crossings WHERE user_id = ? ORDER BY at DESC LIMIT 5'),
    pending: db.prepare(
      "SELECT chain_id, hash, created_at FROM transactions WHERE user_id = ? AND status = 'pending' AND created_at > ? ORDER BY created_at DESC LIMIT 10"
    ),
    watched: db.prepare('SELECT 1 FROM watched_tokens WHERE user_id = ? AND chain_id = ? AND token = ? COLLATE NOCASE'),
  };
  const kept = { at: 0, by: {} };
  let job = null; // the tokens of the networks nobody has added yet: one question an hour, for everybody
  async function lists(ids) {
    if (now() - kept.at < HOUR) return kept.by;
    if (!job)
      job = tokensOf(ids)
        .then(
          (by) => {
            kept.by = by;
            kept.at = now();
          },
          () => {
            kept.at = now() - HOUR + 60_000;
          }
        )
        .finally(() => {
          job = null;
        });
    await job;
    return kept.by;
  }
  const shownIds = (u) =>
    new Set(
      [
        ...(u.address ? [...chains.map((c) => c.id), ...nets.added(u).map((c) => c.id)] : []),
        (u.address || u.sol_address) && solana && solana.id,
        (u.address || u.btc_address) && bitcoin && bitcoin.id,
      ].filter(Boolean)
    );
  const nameOf = (id) =>
    ([...chains, solana, bitcoin].find((c) => c && c.id === id) || nets.catalog.get(id) || {}).name || 'another network';

  async function scan(u) {
    const shown = shownIds(u);
    const rest = u.address ? [...nets.catalog.values()].filter((c) => !shown.has(c.id)) : [];
    /* an imported Solana or Bitcoin key has no address there */ const by = await lists([...nets.catalog.keys()]);
    const rows = await pool(rest, 14, async (c) => {
      const list = (by[c.id] || [])
        .filter((t) => t.verificationStatus !== 'flagged')
        .sort((a, b) => (b.verificationStatus === 'verified') - (a.verificationStatus === 'verified'))
        .slice(0, 380);
      const r = await soon(Holdings.evm(c, u.address, { call: RPC.call, list, max: 380 }), slow);
      const usd = await coinUsd(c).catch(() => null);
      return {
        id: c.id,
        assets: r.assets
          .filter((a) => a.balance !== '0')
          .map((a) => {
            const price = a.token ? a.price : usd || a.price;
            const amount = plain(a.balance, a.decimals);
            return { symbol: a.symbol, token: a.token, amount, usd: price ? Number(amount) * price : null };
          })
          .filter((a) => !a.token || (a.usd !== null && a.usd >= 0.01)),
      };
    });
    const found = [];
    const silent = [];
    rest.forEach((c, i) => {
      const r = rows[i];
      if (!r) silent.push(c.name);
      else if (r.assets.length)
        found.push({ id: c.id, name: c.name, assets: r.assets, usd: r.assets.reduce((n, a) => n + (a.usd || 0), 0) });
    });
    found.sort((a, b) => b.usd - a.usd);
    const mine = await soon(holdings(u), 15_000).catch(() => null);
    const small = mine
      ? mine
          .flatMap((r) =>
            (r.assets || [])
              .filter((a) => a.token && a.balance !== '0' && !a.known)
              .map((a) => ({
                network: nameOf(r.chainId),
                symbol: a.symbol,
                usd: a.price ? Number(plain(a.balance, a.decimals)) * a.price : null,
              }))
          )
          .filter((a) => a.usd === null || a.usd < 1)
      : [];
    return {
      looked: rest.length + shown.size - silent.length,
      found,
      silent,
      small: { n: small.length, usd: small.reduce((n, a) => n + (a.usd || 0), 0) },
      vaults: await soon(vaults(u), 9000).catch(() => []),
      moving: q.way
        .all(u.id)
        .filter((x) => now() - x.at < 3 * 24 * HOUR)
        .map((x) => ({ symbol: x.symbol, to: nameOf(x.to_chain), at: x.at })),
      pending: q.pending.all(u.id, now() - 7 * 24 * HOUR).map((t) => ({ network: nameOf(t.chain_id), at: t.created_at })),
    };
  }

  // ---- one transaction, on every network ----
  const mineOf = (u, a) =>
    [u.address, u.sol_address, u.btc_address].some((x) => x && a && low(x) === low(a) && (/^(0x|bc1)/i.test(a) || x === a));
  const label = (u, a) => names.of(u.id, a);
  async function token(c, address) {
    const core =
      (CORE[c.id] || []).find((x) => low(x.address) === low(address)) || (c.tokens || []).find((x) => low(x.address) === low(address));
    if (core) return { symbol: core.symbol, decimals: core.decimals, known: true };
    const f =
      (await facts(c.id, low(address)).catch(() => null)) ||
      (kept.by[c.id] || []).find((x) => low(x.address) === low(address) && x.verificationStatus === 'verified');
    if (f) return { symbol: clean(f.symbol) || 'TOKEN', decimals: f.decimals, known: true };
    const read = (data) => RPC.call(c, 'eth_call', [{ to: address, data }, 'latest'], 6000);
    const [s, d] = await Promise.all([read('0x95d89b41').catch(() => '0x'), read('0x313ce567').catch(() => '0x')]);
    let n = '';
    try {
      [n] = AbiCoder.defaultAbiCoder().decode(['string'], s);
    } catch {
      try {
        n = toUtf8String(s.slice(0, 66).replace(/(00)+$/, ''));
      } catch {
        /* none */
      }
    }
    const dec = d && d !== '0x' ? Number(BigInt(d.slice(0, 66))) : 18;
    return { symbol: called(n), decimals: dec >= 0 && dec <= 36 ? dec : 18, known: false };
  }
  async function onEvm(u, hash) {
    const list = [
      ...chains.filter((c) => !c.testnet || c.id === 31337),
      ...nets.catalog.values(),
      ...nets.added(u).filter((c) => c.custom),
    ];
    const silent = [];
    const seen = [];
    await pool(list, 20, async (c) => {
      try {
        const t = await soon(RPC.call(c, 'eth_getTransactionByHash', [hash], slow), slow);
        if (t && low(t.hash) === hash) seen.push([c, t]);
      } catch {
        silent.push(c.name);
      }
    });
    if (!seen.length) return { silent };
    const out = []; // the same number can exist on two networks (a copy of a signature): each is told
    for (const [c, t] of seen.slice(0, 3)) {
      const net = { id: c.id, name: c.name, explorer: c.explorer || '', shown: shownIds(u).has(c.id), listed: nets.catalog.has(c.id) };
      if (!t.blockNumber) {
        out.push({ state: 'pending', network: net, to: t.to, mine: mineOf(u, t.to) });
        continue;
      }
      let r = await RPC.call(c, 'eth_getTransactionReceipt', [hash], 8000).catch(() => null);
      const b = await RPC.call(c, 'eth_getBlockByNumber', [t.blockNumber, false], 8000).catch(() => null);
      const at = b ? Number(BigInt(b.timestamp)) * 1000 : null;
      if (!r && (!t.input || t.input === '0x') && BigInt(t.value || 0) > 0n) r = { logs: [] };
      /* a plain payment that is in a block went through */ if (!r) {
        out.push({ state: 'unsure', network: net, at, mine: mineOf(u, t.from) || mineOf(u, t.to) });
        continue;
      }
      /* old: free nodes forget receipts, never the block */ if (r.status === '0x0') {
        out.push({ state: 'failed', network: net, at, mine: mineOf(u, t.from) });
        continue;
      }
      const lines = [];
      const value = BigInt(t.value || 0);
      if (value > 0n) lines.push({ from: low(t.from), to: low(t.to), token: null, raw: value });
      for (const l of r.logs || [])
        if (
          l.topics &&
          l.topics.length === 3 &&
          l.topics[0] === TRANSFER &&
          l.data &&
          l.data.length >= 66 &&
          BigInt(l.data.slice(0, 66)) > 0n
        )
          lines.push({
            from: `0x${l.topics[1].slice(26)}`,
            to: `0x${l.topics[2].slice(26)}`,
            token: low(l.address),
            raw: BigInt(l.data.slice(0, 66)),
          });
      const me = lines.filter((x) => mineOf(u, x.to) || mineOf(u, x.from));
      const used = (me.length ? me : lines).slice(0, 6);
      const parts = [];
      for (const x of used) {
        const k = x.token ? await token(c, x.token) : { symbol: c.symbol, decimals: 18, known: true };
        parts.push({
          symbol: k.symbol,
          amount: plain(x.raw, k.decimals),
          token: x.token,
          known: k.known || (x.token ? !!q.watched.get(u.id, c.id, x.token) : true),
          from: x.from,
          to: x.to,
          mine: mineOf(u, x.to) ? 'in' : mineOf(u, x.from) ? 'out' : null,
          name: label(u, x.to),
        });
      }
      // coin paid by a contract leaves no line: the reading of the networks (lib/moves.js) knows it when it reached this person
      const own = db
        .prepare(
          "SELECT symbol, decimals, raw FROM moves WHERE user_id = ? AND chain_id = ? AND hash = ? COLLATE NOCASE AND dir = 'in' AND token = 'native'"
        )
        .all(u.id, c.id, hash);
      for (const m of own)
        if (!parts.some((p) => p.mine === 'in' && !p.token))
          parts.unshift({
            symbol: m.symbol,
            amount: plain(m.raw, m.decimals),
            token: null,
            known: true,
            from: low(t.to),
            to: low(u.address),
            mine: 'in',
            name: null,
          });
      const code = t.to && !me.length && value === 0n && !lines.length;
      out.push({
        state: parts.some((p) => p.mine === 'in') ? 'yours' : parts.some((p) => p.mine === 'out') || mineOf(u, t.from) ? 'sent' : 'other',
        network: net,
        at,
        parts,
        call: !!code,
      });
    }
    return { list: out, silent };
  }
  async function onSolana(u, sig) {
    if (!solana) return {};
    const x = await solTx((m, p) => RPC.call(solana, m, p, 12_000), sig);
    if (!x) return {};
    const net = { id: solana.id, name: 'Solana', explorer: solana.explorer, shown: true };
    const at = (x.blockTime || 0) * 1000 || null;
    const [first] = x.transaction.message.accountKeys;
    const payer = typeof first === 'string' ? first : first.pubkey;
    const own = !!u.sol_address && payer === u.sol_address;
    if (x.meta && x.meta.err) return { list: [{ state: 'failed', network: net, at, mine: own }] };
    const sym = async (m) => {
      if (m === 'native') return { symbol: 'SOL', known: true };
      const own = (solana.tokens || []).find((t) => t.mint === m) || (await facts(solana.id, m).catch(() => null));
      return own ? { symbol: clean(own.symbol) || 'TOKEN', known: true } : { symbol: 'Unknown token', known: false };
    };
    const of = async (me, dirs) => {
      const r = moves.solRead(x, me);
      const out = [];
      for (const m of r.moves.filter((y) => dirs.includes(y.dir))) {
        const s = await sym(m.token);
        out.push({
          symbol: s.symbol,
          known: s.known,
          amount: plain(m.raw, m.decimals),
          token: m.token === 'native' ? null : m.token,
          from: m.dir === 'in' ? m.who : me,
          to: m.dir === 'in' ? me : m.who,
          dir: m.dir,
        });
      }
      return out;
    };
    const mine = u.sol_address ? await of(u.sol_address, ['in', 'out']) : [];
    if (mine.length)
      return {
        list: [
          {
            state: mine.some((m) => m.dir === 'in') ? 'yours' : 'sent',
            network: net,
            at,
            parts: mine.map((m) => ({ ...m, mine: m.dir, name: label(u, m.to) })),
          },
        ],
      };
    if (own) return { list: [{ state: 'sent', network: net, at, parts: [] }] };
    const parts = await of(payer, ['out']);
    return {
      list: [
        { state: 'other', network: net, at, parts: parts.map((m) => ({ ...m, mine: null, name: label(u, m.to) })), call: !parts.length },
      ],
    };
  }
  async function onBitcoin(u, id) {
    if (!bitcoin || !btcApi || !btcApi.tx) return {};
    let x;
    try {
      x = await btcApi.tx(id);
    } catch (e) {
      if (e.status === 404) return {};
      throw e;
    }
    const net = { id: bitcoin.id, name: 'Bitcoin', explorer: bitcoin.explorer, shown: true };
    const ok = !!(x.status && x.status.confirmed);
    const from = new Set((x.vin || []).map((i) => i.prevout && i.prevout.scriptpubkey_address));
    const outs = (x.vout || []).filter((o) => o.scriptpubkey_address && !from.has(o.scriptpubkey_address));
    const sent = u.btc_address && from.has(u.btc_address);
    const me = outs.filter((o) => o.scriptpubkey_address === u.btc_address);
    const parts = (me.length ? me : outs)
      .slice(0, 6)
      .map((o) => ({
        symbol: 'BTC',
        amount: plain(o.value, 8),
        token: null,
        known: true,
        to: o.scriptpubkey_address,
        from: null,
        mine: o.scriptpubkey_address === u.btc_address ? 'in' : sent ? 'out' : null,
        name: label(u, o.scriptpubkey_address),
      }));
    return {
      list: [
        {
          state: !ok ? 'pending' : me.length ? 'yours' : sent ? 'sent' : 'other',
          network: net,
          at: ok ? x.status.block_time * 1000 : null,
          parts,
          mine: me.length > 0,
        },
      ],
    };
  }
  async function trace(u, text) {
    const w = readText(text);
    if (w.address && !w.evm && !w.sol) return { state: mineOf(u, w.address) ? 'my-address' : 'address', name: label(u, w.address) };
    if (!w.evm && !w.sol && !w.btc) return { state: 'unread' };
    const parts = await Promise.all([
      w.evm ? onEvm(u, w.evm) : {},
      w.sol ? onSolana(u, w.sol).catch(() => ({ silent: ['Solana'] })) : {},
      w.btc ? onBitcoin(u, w.btc).catch(() => ({ silent: ['Bitcoin'] })) : {},
    ]);
    const list = parts.flatMap((p) => p.list || []);
    const silent = parts.flatMap((p) => p.silent || []);
    return list.length ? { state: 'found', list, hash: w.sol || w.btc || w.evm } : { state: 'none', silent };
  }
  const scans = limiter(6, 10 * 60_000);
  const looks = limiter(12, 5 * 60_000);
  const running = new Set();
  const slowly = (l, req, res, next) => {
    // each search asks fifty networks: one at a time per person, five at once for everybody
    if (!l.check(req.user.id)) return fail(res, 429, 'Too many tries. Wait a few minutes.');
    if (running.has(req.user.id)) return fail(res, 429, 'A search is already running. Wait for its answer.');
    if (running.size >= 5) return fail(res, 503, 'Many people are searching right now. Try again in a minute.');
    l.hit(req.user.id);
    running.add(req.user.id);
    res.on('close', () => running.delete(req.user.id));
    return next();
  };
  app.post(
    '/api/find/scan',
    needUser,
    (req, res, next) => slowly(scans, req, res, next),
    async (req, res) => res.json(await scan(req.user))
  );
  app.post(
    '/api/find/transaction',
    needUser,
    (req, res, next) => slowly(looks, req, res, next),
    async (req, res) => {
      const t = (req.body || {}).text;
      if (typeof t !== 'string' || !t.trim()) return fail(res, 400, 'Paste the transaction number first.');
      return res.json(await trace(req.user, t));
    }
  );
  return { scan, trace };
}
module.exports = { mountFind, readText, pool };
