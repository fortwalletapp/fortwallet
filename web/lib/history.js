'use strict';
// The history of a wallet: what was received, sent and exchanged, with names and dollars, on one page (/app/history), and as a file for a
// tax return. It joins what this person sent from here (table transactions) with what lib/moves.js read on the networks (table moves).
// Tokens nobody listed and dust from strangers are kept apart: such lines are planted so that people copy a false address from their history.
const { COINS } = require('./moves');
const { makeNames } = require('./wallets');
const DAY = 86_400_000;
const low = (a) => String(a || '').toLowerCase();
const plain = (raw, decimals) => {
  const v = BigInt(raw);
  const s = String(v < 0n ? -v : v).padStart(decimals + 1, '0');
  const w = s.slice(0, s.length - decimals);
  const f = decimals ? s.slice(-decimals).replace(/0+$/, '') : '';
  return `${v < 0n ? '-' : ''}${w}${f ? `.${f}` : ''}`;
};
/** an amount for a message: at most six figures after the dot, never "0" */
const nice = (raw, decimals) => {
  const x = plain(raw, decimals);
  const [w, f = ''] = x.split('.');
  const lead = f.match(/^0*/)[0].length;
  const cut = f.slice(0, w === '0' ? Math.max(6, lead + 3) : 6).replace(/0+$/, '');
  return `${w.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${cut ? `.${cut}` : ''}`;
};

function mountHistory(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    moves,
    chainFor,
    solana,
    bitcoin,
    places = () => new Map(),
    tags = () => new Map() /* hash -> { address, name }: what we know of a transaction itself */,
    facts = async () => null,
    settle = async () => {},
    chains = [],
    now = () => Date.now(),
  }
) {
  const q = {
    keys: db.prepare(`SELECT chain_id, hash, at, k FROM (SELECT chain_id, hash, MAX(at) at, k FROM (SELECT chain_id, hash, at, chain_id || ':' || LOWER(hash) k FROM moves WHERE user_id = ?1 AND known >= ?2 UNION ALL SELECT chain_id, hash, created_at, chain_id || ':' || LOWER(hash) FROM transactions WHERE user_id = ?1) GROUP BY k)
      WHERE at < ?3 OR (at = ?3 AND k < ?4) ORDER BY at DESC, k DESC LIMIT ?5`), // two operations can have the same time: the place in the list is the time and the operation
    moves: db.prepare('SELECT * FROM moves WHERE user_id = ? AND chain_id = ? AND hash = ? COLLATE NOCASE ORDER BY id'),
    tx: db.prepare('SELECT * FROM transactions WHERE user_id = ? AND chain_id = ? AND hash = ? COLLATE NOCASE'),
    fee: db.prepare('SELECT raw, usd FROM move_fees WHERE user_id = ? AND chain_id = ? AND hash = ? COLLATE NOCASE'),
    hidden: db.prepare('SELECT COUNT(DISTINCT chain_id || hash) n FROM moves WHERE user_id = ? AND known = 0'),
    first: db.prepare(
      'SELECT MIN(at) at FROM (SELECT MIN(at) at FROM moves WHERE user_id = ?1 UNION ALL SELECT MIN(created_at) FROM transactions WHERE user_id = ?1)'
    ),
    cross: db.prepare('SELECT to_chain FROM crossings WHERE user_id = ? AND hash = ? COLLATE NOCASE'),
    pay: db.prepare('SELECT from_user, from_handle, to_handle FROM x_pays WHERE hash = ? COLLATE NOCASE LIMIT 1'),
    claim: db.prepare(
      'SELECT p.from_handle FROM x_deposits d JOIN x_pays p ON p.chain_id = d.chain_id AND p.deposit = d.id WHERE d.hash = ? COLLATE NOCASE LIMIT 1'
    ),
    dollars: db.prepare('SELECT raw FROM gasless WHERE hash = ?'),
    unseen: db.prepare(
      "SELECT 1 FROM transactions t WHERE user_id = ? AND kind = 'cleanup' AND status != 'failed' AND created_at > ? AND NOT EXISTS (SELECT 1 FROM moves m WHERE m.user_id = t.user_id AND m.hash = t.hash) LIMIT 1"
    ), // a clean up that was just signed: what came back is not read yet, so the page asks again
    watched: db.prepare('SELECT symbol, decimals FROM watched_tokens WHERE user_id = ? AND chain_id = ? AND token = ? COLLATE NOCASE'),
    nets: db.prepare('SELECT * FROM follow_nets'),
    start: db.prepare('SELECT MIN(start) t FROM follow_nets'),
  };
  const names = makeNames(db); // contacts, and the other wallets of the same person
  const coinOf = (c) => ({ symbol: c.symbol, decimals: c.decimals || 18 });
  /** everything about one transaction of this person, in the words of the page */
  async function entry(u, k, ctx, all) {
    const c = chainFor(u, k.chain_id) ||
      ctx.nets.get(k.chain_id) || { id: k.chain_id, name: `Network ${k.chain_id}`, symbol: '', explorer: '' };
    const tx = q.tx.get(u.id, k.chain_id, k.hash);
    const rows = q.moves.all(u.id, k.chain_id, k.hash).filter((m) => all || m.known || tx);
    const by = new Map();
    for (const m of rows) {
      const x = `${m.dir}|${low(m.token)}`;
      const v = by.get(x);
      if (v) {
        v.raw += BigInt(m.raw);
        v.usd = v.usd === null || m.usd === null ? null : v.usd + m.usd;
      } else
        by.set(x, {
          dir: m.dir,
          token: m.token,
          symbol: m.symbol,
          decimals: m.decimals,
          raw: BigInt(m.raw),
          usd: m.usd,
          who: m.who,
          known: !!m.known,
          ok: !!m.ok,
        });
    }
    let list = [...by.values()]; // the same token in and out of one transaction: only the difference moved
    for (const o of list.filter((x) => x.dir === 'out')) {
      const i = list.find((x) => x.dir === 'in' && low(x.token) === low(o.token));
      if (!i) continue;
      const d = o.raw - i.raw;
      const [keep, drop] = d >= 0n ? [o, i] : [i, o];
      if (keep.usd !== null) keep.usd *= Number(d < 0n ? -d : d) / Number(keep.raw);
      keep.raw = d < 0n ? -d : d;
      list = list.filter((x) => x !== drop && x.raw > 0n);
    }
    let tried = null;
    if (tx && !list.some((x) => x.dir === 'out') && ['native', 'token'].includes(tx.kind) && tx.amount) {
      // not read on the network yet, or a network that is not read
      const t =
        tx.kind === 'native'
          ? coinOf(c)
          : (c.tokens || []).find((x) => low(x.address || x.mint) === low(tx.token)) ||
            q.watched.get(u.id, c.id, tx.token || '') ||
            (await facts(c.id, low(tx.token)).catch(() => null));
      if (tx.status === 'failed') tried = t ? `${nice(tx.amount, t.decimals)} ${t.symbol}` : 'a token';
      else if (t)
        list.push({
          dir: 'out',
          token: tx.kind === 'native' ? 'native' : tx.token,
          symbol: t.symbol,
          decimals: t.decimals,
          raw: BigInt(tx.amount),
          usd: null,
          who: tx.recipient,
          known: true,
          ok: true,
        });
    }
    // the network fee was paid in the same dollars (lib/gasless.js): what went to the recipient, and what the fee was
    let own = null;
    const gl = tx && list.length === 1 && list[0].dir === 'out' && q.dollars.get(k.hash);
    if (gl && list[0].raw > BigInt(gl.raw)) {
      const o = list[0];
      const extra = o.raw - BigInt(gl.raw);
      const usd = o.usd === null ? null : (o.usd * Number(extra)) / Number(o.raw);
      own = { amount: plain(extra, o.decimals), symbol: o.symbol, usd };
      if (o.usd !== null) o.usd -= usd;
      o.raw = BigInt(gl.raw);
      o.who = tx.recipient;
    }
    const outs = list.filter((x) => x.dir === 'out');
    const ins = list.filter((x) => x.dir === 'in');
    const cross = tx && q.cross.get(u.id, k.hash);
    const kind =
      tx && tx.kind === 'cleanup'
        ? 'clean'
        : tx && tx.kind === 'trade'
          ? cross && cross.to_chain !== c.id
            ? 'bridge'
            : 'swap'
          : outs.length && ins.length
            ? 'swap'
            : ins.length
              ? 'in'
              : outs.length
                ? 'out'
                : 'call';
    const pay = q.pay.get(k.hash);
    const claim = !pay && ins.length ? q.claim.get(k.hash) : null;
    const other = kind === 'in' || kind === 'out' ? (kind === 'in' ? ins : outs).find((x) => x.who) : null;
    const address = other ? other.who : kind === 'call' && tx ? tx.recipient : null;
    let who = null;
    if (pay)
      who =
        kind === 'in' || pay.from_user !== u.id
          ? { address, name: `@${pay.from_handle}`, kind: 'x' }
          : { address, name: `@${pay.to_handle}`, kind: 'x' };
    else if (claim) who = { address, name: `@${claim.from_handle}`, kind: 'x' };
    else if (ctx.tags.has(low(k.hash))) who = { ...ctx.tags.get(low(k.hash)), kind: 'place' };
    else if (address && !/^0x0{40}$/.test(address)) {
      const name = ctx.names.get(address) || ctx.names.get(low(address));
      const place = ctx.places.get(low(address));
      who = name
        ? { address, name, kind: 'contact' }
        : [low(u.address), low(u.sol_address), low(u.btc_address)].includes(low(address))
          ? { address, name: 'You', kind: 'you' }
          : place
            ? { address, name: place, kind: 'place' }
            : { address, name: null, kind: 'address' };
    }
    const fee = q.fee.get(u.id, k.chain_id, k.hash);
    const sum = (l) => (l.length && l.every((x) => x.usd !== null) ? l.reduce((n, x) => n + x.usd, 0) : null);
    const usd = kind === 'in' || kind === 'clean' ? sum(ins) : kind === 'out' ? sum(outs) : (sum(outs) ?? sum(ins));
    const status = tx ? tx.status : rows.some((m) => !m.ok) ? 'pending' : 'confirmed';
    return {
      key: `${k.chain_id}:${k.hash}`,
      at: rows.length ? Math.max(...rows.map((m) => m.at)) : k.at,
      chainId: k.chain_id,
      network: c.name,
      hash: /^block:/.test(k.hash) ? null : k.hash,
      block: /^block:/.test(k.hash) ? Number(k.hash.slice(6)) : null,
      explorer: c.explorer || '',
      kind,
      status,
      usd,
      who,
      about: rows.some((m) => m.pos === 'c-about'),
      hidden: rows.length > 0 && !rows.some((m) => m.known) && !tx,
      ...(tried ? { tried } : {}),
      text: tx && tx.kind === 'trade' && !(outs.length && ins.length) ? tx.recipient : null,
      fee: own || (fee ? { amount: plain(fee.raw, coinOf(c).decimals), symbol: c.symbol, usd: fee.usd } : null),
      moves: list.map((x) => ({
        dir: x.dir,
        token: x.token,
        symbol: x.symbol,
        amount: plain(x.raw, x.decimals),
        usd: x.usd,
        known: x.known,
      })),
    };
  }
  const context = (u) => ({
    names: names.all(u.id),
    places: places(u),
    tags: tags(u),
    nets: new Map([solana, bitcoin].filter(Boolean).map((c) => [c.id, c])),
  });
  const fits = (e, kind, text) =>
    (!kind || (kind === 'swap' ? ['swap', 'bridge'].includes(e.kind) : e.kind === kind || (kind === 'in' && e.kind === 'clean'))) &&
    (!text ||
      [e.network, e.hash, e.text, e.who && e.who.name, e.who && e.who.address, ...e.moves.flatMap((m) => [m.symbol, m.token])].some((x) =>
        low(x).includes(text)
      ));

  /** what could not be read for this person, in a few lines: the networks that miss the same hours together */
  function gapsOf(u, holes) {
    const out = [];
    const near = (a, b) => Math.abs(a - b) < 30 * 60_000;
    for (const [from, to, id] of moves.missed(u.id)) {
      if (to <= u.created_at) continue;
      const name = id ? (chainFor(u, id) || {}).name || `Network ${id}` : null;
      const h = name && holes.find((x) => x.network === name && x.from <= from + 30 * 60_000 && x.to >= to - 2 * 3600_000);
      if (h) {
        h.to = Math.max(h.to, to);
        continue;
      }
      const g = name && out.find((x) => x.networks && near(x.from, from) && near(x.to, to));
      if (g) {
        if (!g.networks.includes(name)) g.networks.push(name);
        g.from = Math.min(g.from, from);
        g.to = Math.max(g.to, to);
      } else out.push({ from, to, networks: name ? [name] : null });
    }
    return out.slice(-5);
  }
  const limit = limiter(60, 60_000);
  const now6 = limiter(6, 60_000);
  const wait = (p, ms) =>
    Promise.race([
      p.then(
        () => true,
        () => true
      ),
      new Promise((r) => {
        setTimeout(() => r(false), ms).unref();
      }),
    ]);
  app.get('/api/history', needUser, async (req, res) => {
    if (!limit.check(req.user.id)) return fail(res, 429, 'Too many requests. Wait a minute.');
    limit.hit(req.user.id);
    const u = req.user;
    const [, b1, b2] = String(req.query.before || '').match(/^(\d{1,16})~(\d+:[\w:]{1,120})$/) || [];
    const n = Math.min(Math.max(Number(req.query.limit) || 30, 1), 50);
    const kind = ['in', 'out', 'swap'].includes(req.query.kind) ? req.query.kind : null;
    const text = low(String(req.query.q || '').trim()).slice(0, 80);
    const all = req.query.hidden === '1';
    const fresh = req.query.fresh === '1' && now6.check(u.id);
    if (fresh) now6.hit(u.id); // "Refresh" was pressed: Solana and Bitcoin are read now, even if they were a moment ago
    let done = true;
    if (!b1)
      done = (
        await Promise.all([
          wait(Promise.all([moves.wallet(u, 'sol', fresh), moves.wallet(u, 'btc', fresh)].map((p) => p.catch(() => {}))), 900),
          wait(settle(u), 1800),
        ])
      ).every(Boolean); // a slow network does not hold the page: it asks again
    const ctx = context(u);
    const out = [];
    let at = b1 ? Number(b1) : now() + DAY;
    let last = b2 || '';
    let more = true;
    for (let i = 0; i < 60 && out.length < n && more; i += 1) {
      const keys = q.keys.all(u.id, all ? 0 : 1, at, last, 60);
      more = keys.length === 60;
      for (const k of keys) {
        at = k.at;
        last = k.k;
        const e = await entry(u, k, ctx, all);
        if (e.hidden && !all) continue;
        if (fits(e, kind, text)) out.push(e);
        if (out.length >= n) {
          more = true;
          break;
        }
      }
    }
    const first = (q.first.get(u.id) || {}).at;
    const holes = q.nets
      .all()
      .flatMap((r) =>
        (r.holes ? JSON.parse(r.holes) : [])
          .filter(([, b]) => b > u.created_at)
          .map(([a, b]) => ({ network: (chainFor(u, r.chain_id) || {}).name, from: a, to: b }))
      )
      .filter((h) => h.network);
    const years = [];
    for (let y = new Date(first || now()).getUTCFullYear(); y <= new Date(now()).getUTCFullYear(); y += 1) years.unshift(y);
    return res.json({
      entries: out,
      next: more && out.length ? `${at}~${last}` : null,
      hidden: q.hidden.get(u.id).n,
      since: Math.max(u.created_at, q.start.get().t || 0),
      opened: u.created_at,
      reading: !done || Boolean(q.unseen.get(u.id, now() - 10 * 60_000)),
      older: moves.left(u.id),
      behind: q.nets
        .all()
        .filter((r) => now() - r.at > 10 * 60_000 && chains.some((c) => c.id === r.chain_id && !c.testnet))
        .map((r) => ({ network: chains.find((c) => c.id === r.chain_id).name, at: Math.max(r.at, u.created_at) })),
      gaps: gapsOf(u, holes),
      holes: holes.slice(-5),
      years,
      explorers: [
        ...chains
          .filter((c) => u.address && !c.testnet && c.explorer)
          .map((c) => ({ name: c.name, url: `${c.explorer}/address/${u.address}` })),
        ...(solana && u.sol_address ? [{ name: 'Solana', url: `${solana.explorer}/account/${u.sol_address}` }] : []),
        ...(bitcoin && u.btc_address ? [{ name: 'Bitcoin', url: `${bitcoin.explorer}/address/${u.btc_address}` }] : []),
      ],
    });
  });

  // ---- the file ----
  const KINDS = { in: 'Received', out: 'Sent', swap: 'Swap', bridge: 'Bridge', clean: 'Clean up', call: 'Other' };
  /** a cell of text: a spreadsheet must never run it as a formula (a stranger chooses the name of a token) */
  const cell = (x) => {
    const v = String(x ?? '').replace(/[\r\n\t]+/g, ' ');
    return `"${(/^[=+\-@|%]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  };
  async function file(u, year, european) {
    const from = Date.UTC(year, 0, 1);
    const to = Date.UTC(year + 1, 0, 1);
    const ctx = context(u);
    const sep = european ? ';' : ',';
    const num = (x) => (x === null || x === undefined || x === '' ? '' : european ? String(x).replace('.', ',') : String(x));
    const usd = (x) => (x === null || x === undefined ? '' : num(x.toFixed(2)));
    const rows = [];
    let at = to;
    let last = '';
    for (let i = 0; i < 2000; i += 1) {
      const keys = q.keys.all(u.id, 1, at, last, 200);
      if (!keys.length) break;
      for (const k of keys) {
        at = k.at;
        last = k.k;
        if (k.at < from) break;
        const e = await entry(u, k, ctx, false);
        if (e.hidden || e.at < from || e.at >= to || e.status === 'pending') continue;
        const outs = e.moves.filter((m) => m.dir === 'out');
        const ins = e.moves.filter((m) => m.dir === 'in');
        if (!outs.length && !ins.length && !e.fee && !e.text) continue;
        for (let j = 0; j < Math.max(outs.length, ins.length, 1); j += 1) {
          // several tokens in one operation: one line each, the fee on the first
          const o = outs[j];
          const n = ins[j];
          const value = o && o.usd !== null ? o.usd : n ? n.usd : null;
          rows.push(
            [
              cell(new Date(e.at).toISOString().replace('T', ' ').slice(0, 19)),
              cell(e.status === 'failed' ? 'Failed' : KINDS[e.kind]),
              num(o && o.amount),
              cell(o && o.symbol),
              num(n && n.amount),
              cell(n && n.symbol),
              j ? '' : num(e.fee && e.fee.amount),
              cell(j || !e.fee ? '' : e.fee.symbol),
              usd(value),
              j ? '' : usd(e.fee && e.fee.usd),
              cell(e.network),
              cell(e.who && e.who.name),
              cell(e.who && e.who.address),
              cell(e.text),
              cell(e.hash),
              cell(e.hash && e.explorer ? `${e.explorer}/tx/${e.hash}` : ''),
            ].join(sep)
          );
        }
      }
      if (keys[keys.length - 1].at < from) break;
    }
    const head = [
      'Date (UTC)',
      'Type',
      'Sent amount',
      'Sent currency',
      'Received amount',
      'Received currency',
      'Fee amount',
      'Fee currency',
      'Value (USD)',
      'Fee (USD)',
      'Network',
      'With',
      'Address',
      'Note',
      'Transaction',
      'Link',
    ];
    return `\ufeff${[head.map(cell).join(sep), ...rows.reverse()].join('\r\n')}\r\n`;
  }
  const files = limiter(12, 10 * 60_000);
  app.get('/api/history/file', needUser, async (req, res) => {
    const year = Number(req.query.year);
    if (!Number.isInteger(year) || year < 2009 || year > 2100) return fail(res, 400, 'Choose a year.');
    if (!files.check(req.user.id)) return fail(res, 429, 'Too many files. Wait a few minutes.');
    files.hit(req.user.id);
    const body = await file(req.user, year, req.query.format === 'european');
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="fort-wallet-${year}.csv"`,
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(body);
  });
  return { entry, file, context };
}

/** the price of a coin on a day that is over. Asked once per coin and day (Coinbase, no key), then kept */
function makeDayPrice({ db, fetchImpl = fetch, now = () => Date.now() }) {
  const get = db.prepare('SELECT usd FROM day_prices WHERE asset = ? AND day = ?');
  const put = db.prepare('INSERT OR REPLACE INTO day_prices (asset, day, usd) VALUES (?, ?, ?)');
  const none = new Map();
  const jobs = new Map();
  return async (asset, at) => {
    if (!COINS.has(asset) || !(at > 0) || at > now() + DAY) return null;
    const day = new Date(at).toISOString().slice(0, 10);
    const k = `${asset}|${day}`;
    const h = get.get(asset, day);
    if (h) return h.usd;
    if (now() - (none.get(k) || 0) < 10 * 60_000) return null;
    if (!jobs.has(k))
      jobs.set(
        k,
        (async () => {
          try {
            const r = await fetchImpl(`https://api.coinbase.com/v2/prices/${asset}-USD/spot?date=${day}`, {
              signal: AbortSignal.timeout(8000),
              headers: { Accept: 'application/json' },
            });
            const p = Number((((await r.json()) || {}).data || {}).amount);
            if (!r.ok || !(p > 0)) throw new Error('no price');
            put.run(asset, day, p);
            return p;
          } catch {
            if (none.size > 5000) none.clear();
            none.set(k, now());
            return null;
          } finally {
            jobs.delete(k);
          }
        })()
      );
    return jobs.get(k);
  };
}
module.exports = { mountHistory, makeDayPrice, plain, nice };
