'use strict';
// Asking for money: a link or a QR code that says "Paul asks you for 20 dollars". Whoever opens it pays from Fort Wallet in a few presses, or
// with any other wallet. The person who asks chooses what, never where: their address is the same on every EVM network, so 20 dollars can
// come in USDC, USDT or USDG on any of them, or on Solana. "Paid" is never taken on trust: it is read on the network.
// The page belongs to us but its words come from a stranger: names that pass for a company and links are refused, and the page says whose request it is.
const crypto = require('node:crypto');
const { CORE } = require('./moves');
const { solTx } = require('./rpc');
const { makeNames } = require('./wallets');
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const DAY = 86_400_000;
const LIFE = 30 * DAY;
const low = (a) => String(a || '').toLowerCase();
const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const newId = () => {
  let s = '';
  while (s.length < 16) {
    const b = crypto.randomBytes(1)[0];
    if (b < 224) s += ABC[b % 56];
  }
  return s;
}; // 56 letters, none that can be mistaken for another
const UNITS = {
  USD: { d: 2, least: 0.01, most: 100_000 },
  ETH: { d: 8, least: 0.00001, most: 100 },
  BNB: { d: 8, least: 0.0001, most: 1000 },
  POL: { d: 6, least: 0.01, most: 1_000_000 },
  SOL: { d: 9, least: 0.0001, most: 5000 },
  BTC: { d: 8, least: 0.00001, most: 10 },
};
const DOLLAR = new Set(['USDC', 'USDT', 'USDG']);
const FIRST = [8453, 4663, 42161, 10, 137, 56, 501, 1]; // the cheap networks first
const tidy = (s, n) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S}\p{Z}\u200d\ufe0f]/gu, ' ')
    .replace(/[<>\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
const { bare } = require('./lookalike');
const NAMES = [
  'fortwa',
  'fortxpay',
  'support',
  'suport',
  'helpdesk',
  'helpcenter',
  'customerserv',
  'official',
  'oficial',
  'officiel',
  'administrat',
  'moderator',
  'security',
  'securite',
  'seguridad',
  'binance',
  'coinbase',
  'kraken',
  'metamask',
  'phantom',
  'trustwallet',
  'ledger',
  'trezor',
  'paypal',
  'revolut',
  'robinhood',
  'police',
  'government',
  'gouvernement',
  'taxoffice',
  'impots',
  'airdrop',
  'giveaway',
  'refund',
  'rembours',
].map(bare);
/** a name that passes for a company, for us or for an authority */
const poses = (s) => {
  const x = bare(s);
  return NAMES.some((n) => x.includes(n)) || /^admin/.test(x);
};
const LINK =
  /https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|app|xyz|me|ru|top|info|link|site|online|shop|cc|co|gg|ly|dev|fi|live|vip|pro|club)\b|t\.me|wa\.me|telegram|whats ?app|discord|\b[a-z0-9-]{2,}\.[a-z]{2,}(?![a-z])|@[a-z0-9_]{3,}|\+?\d[\d\s().-]{8,}\d|seed|phrase|12 words|private key|mots secrets|\b0x[0-9a-f]{40}\b/i;

function mountAsks(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chains,
    solana,
    bitcoin,
    btcApi,
    moves,
    coinUsd,
    tell = async () => {},
    handleOf = () => null,
    ip,
    admins = () => [],
    now = () => Date.now(),
    noTimers,
  }
) {
  const q = {
    add: db.prepare(
      "INSERT INTO asks (id, user_id, unit, amount, name, note, people, handle, state, at, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)"
    ),
    get: db.prepare('SELECT * FROM asks WHERE id = ?'),
    mine: db.prepare('SELECT * FROM asks WHERE user_id = ? ORDER BY at DESC LIMIT 60'),
    state: db.prepare('UPDATE asks SET state = ? WHERE id = ? AND state = ?'),
    open: db.prepare("SELECT COUNT(*) n FROM asks WHERE user_id = ? AND state = 'open' AND until > ?"),
    today: db.prepare('SELECT COUNT(*) n FROM asks WHERE user_id = ? AND at > ?'),
    del: db.prepare('DELETE FROM asks WHERE id = ? AND user_id = ?'),
    user: db.prepare('SELECT id, address, sol_address, btc_address FROM users WHERE id = ?'),
    pays: db.prepare('SELECT * FROM ask_pays WHERE ask_id = ? ORDER BY at'),
    pay: db.prepare(
      'INSERT OR IGNORE INTO ask_pays (ask_id, chain_id, hash, payer, name, amount, symbol, state, told, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    one: db.prepare('SELECT * FROM ask_pays WHERE ask_id = ? AND hash = ?'),
    sure: db.prepare(
      "INSERT INTO ask_pays (ask_id, chain_id, hash, payer, name, amount, symbol, state, told, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'paid', 1, ?8) ON CONFLICT(ask_id, hash) DO UPDATE SET state = 'paid', told = 1, payer = excluded.payer, name = COALESCE(excluded.name, ask_pays.name), amount = excluded.amount, symbol = excluded.symbol"
    ),
    waiting: db.prepare("SELECT COUNT(*) n FROM ask_pays WHERE payer = ? AND state = 'seen'"),
    elsewhere: db.prepare(
      "SELECT p.* FROM ask_pays p JOIN asks a ON a.id = p.ask_id WHERE a.user_id = ? AND p.chain_id = ? AND p.hash = ? COLLATE NOCASE AND p.ask_id != ? AND p.state != 'seen'"
    ),
    toldOf: db.prepare(
      "SELECT p.* FROM ask_pays p JOIN asks a ON a.id = p.ask_id WHERE a.user_id = ? AND p.chain_id = ? AND p.hash = ? COLLATE NOCASE AND p.state = 'seen'"
    ),
    count: db.prepare("SELECT COUNT(*) n FROM ask_pays WHERE ask_id = ? AND state IN ('paid', 'hand')"),
    undo: db.prepare('DELETE FROM ask_pays WHERE ask_id = ? AND hash = ?'),
    seen: db.prepare("SELECT p.*, a.user_id FROM ask_pays p JOIN asks a ON a.id = p.ask_id WHERE p.state = 'seen' ORDER BY p.at LIMIT 30"),
    drop: db.prepare("DELETE FROM ask_pays WHERE ask_id = ? AND hash = ? AND state = 'seen'"),
    openOf: db.prepare("SELECT * FROM asks WHERE user_id = ? AND state = 'open' AND until > ? ORDER BY at"),
    came: db.prepare("SELECT * FROM moves WHERE user_id = ? AND dir = 'in' AND known = 1 AND ok = 1 AND at > ? ORDER BY at LIMIT 500"),
    refused: db.prepare('INSERT OR IGNORE INTO ask_nots (ask_id, hash) VALUES (?, ?)'),
    not: db.prepare('SELECT 1 FROM ask_nots WHERE ask_id = ? AND hash = ?'),
    report: db.prepare('INSERT OR IGNORE INTO ask_reports (ask_id, place, at) VALUES (?, ?, ?)'),
    reports: db.prepare('SELECT COUNT(*) n FROM ask_reports WHERE ask_id = ?'),
    old: db.prepare('DELETE FROM asks WHERE until < ?'),
  };
  const real = chains.filter((c) => !c.testnet || c.id === 31337);
  const rank = (id) => {
    const i = FIRST.indexOf(id);
    return i < 0 ? 50 : i;
  };
  const toRaw = (amount, decimals) => {
    const [w, f = ''] = String(amount).split('.');
    return BigInt(w + f.padEnd(decimals, '0').slice(0, decimals));
  };
  /** every way to pay this request: { chainId, network, token, symbol, decimals, raw, to } */
  function ways(a, u) {
    const out = [];
    const add = (c, t, to) => {
      if (to)
        out.push({
          chainId: c.id,
          network: c.name,
          token: t.token,
          symbol: t.symbol,
          decimals: t.decimals,
          raw: String(toRaw(a.amount, t.decimals)),
          to,
        });
    };
    if (a.unit === 'USD') {
      for (const c of real) {
        const seen = new Set();
        for (const t of [...(CORE[c.id] || []), ...(c.tokens || [])])
          if (DOLLAR.has(t.symbol) && !seen.has(low(t.address))) {
            seen.add(low(t.address));
            add(c, { token: t.address, symbol: t.symbol, decimals: t.decimals }, u.address);
          }
      }
      if (solana)
        for (const t of solana.tokens || [])
          if (DOLLAR.has(t.symbol)) add(solana, { token: t.mint, symbol: t.symbol, decimals: t.decimals }, u.sol_address);
    } else if (a.unit === 'SOL') {
      if (solana) add(solana, { token: 'native', symbol: 'SOL', decimals: 9 }, u.sol_address);
    } else if (a.unit === 'BTC') {
      if (bitcoin) add(bitcoin, { token: 'native', symbol: 'BTC', decimals: 8 }, u.btc_address);
    } else for (const c of real) if (c.symbol === a.unit) add(c, { token: 'native', symbol: c.symbol, decimals: 18 }, u.address);
    return out.sort((x, y) => rank(x.chainId) - rank(y.chainId));
  }
  const status = (a) => (a.state === 'open' && a.until < now() ? 'late' : a.state);
  const said = (a) => (a.unit === 'USD' ? `$${a.amount}` : `${a.amount} ${a.unit}`);
  function settle(a) {
    if (q.count.get(a.id).n >= a.people) return q.state.run('done', a.id, 'open').changes > 0;
    return false;
  }
  async function announce(a, name) {
    const all = settle(a);
    await tell(
      a.user_id,
      all && a.people > 1 ? 'ask_all' : name ? 'ask_paid' : 'ask_paid_anon',
      { amount: said(a), n: a.people, ...(name ? { name } : {}) },
      '/app/request'
    ).catch(() => {});
  }

  const names = makeNames(db);
  const nameOf = (a, who) => names.of(a.user_id, who); // a contact, or another wallet of the same person
  const reopen = (id) => {
    const o = q.get.get(id);
    if (o && q.count.get(id).n < o.people) q.state.run('open', id, 'done');
  };
  /** money that came in, read on the network: does it answer a request? Exactly the amount asked, on one of its ways. Returns true when it does */
  async function match(u, m, quiet = false) {
    for (const p of q.toldOf.all(u.id, m.chain_id, m.hash)) if (await verify(p)) return true; // its payer said which request it is for
    for (const a of q.openOf.all(u.id, now())) {
      if (m.at < a.at - 5 * 60_000 || q.not.get(a.id, m.hash) || q.elsewhere.get(u.id, m.chain_id, m.hash, a.id)) continue;
      const w = ways(a, u).find((x) => x.chainId === m.chain_id && low(x.token) === low(m.token) && x.raw === String(m.raw));
      if (!w) continue;
      if (q.pay.run(a.id, m.chain_id, m.hash, m.who || null, null, a.amount, w.symbol, 'paid', 0, now()).changes) {
        if (quiet) settle(a);
        else await announce(a, nameOf(a, m.who));
      }
      return true;
    }
    return false;
  }
  /** a payment read on the network, that its payer gave for this request. When it had only been recognised by its amount for another one, it is given back to this one */
  async function take(a, chainId, hash, r, name) {
    const here = q.one.get(a.id, hash);
    const other = q.elsewhere.get(a.user_id, chainId, hash, a.id);
    if (other && other.told) return false;
    if (other) {
      q.undo.run(other.ask_id, other.hash);
      reopen(other.ask_id);
    }
    q.sure.run(a.id, chainId, hash, r.who || null, name || null, a.amount, r.symbol, now());
    if (other || (here && here.state === 'paid')) settle(a);
    else await announce(a, name || (here && here.name) || nameOf(a, r.who));
    return true; // the person already heard of this money
  }
  /** what a payer told us, looked at on the network. { who, symbol }: paid, null: not there yet, false: it is not a payment of this request, or not theirs (payer: their own address there) */
  async function check(a, u, chainId, hash, payer) {
    const r = await read(a, u, chainId, hash, payer);
    return r && payer && low(r.who) !== low(payer) ? false : r;
  }
  async function read(a, u, chainId, hash, payer) {
    const l = ways(a, u).filter((w) => w.chainId === chainId);
    if (!l.length) return false;
    if (solana && chainId === solana.id) {
      const x = await solTx((m, p) => RPC.call(solana, m, p, 9000), hash);
      if (!x || !x.meta) return null;
      if (x.meta.err || (x.blockTime && x.blockTime * 1000 < a.at - 5 * 60_000)) return false;
      const m = moves
        .solRead(x, u.sol_address)
        .moves.find((y) => y.dir === 'in' && l.some((w) => w.token === y.token && y.raw >= BigInt(w.raw)));
      return m ? { who: m.who, symbol: l.find((w) => w.token === m.token).symbol } : false;
    }
    if (bitcoin && chainId === bitcoin.id) {
      let x;
      try {
        x = await btcApi.tx(hash);
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
      const got = (x.vout || []).filter((o) => o.scriptpubkey_address === u.btc_address).reduce((n, o) => n + BigInt(o.value), 0n);
      if (got < BigInt(l[0].raw)) return false;
      if (!x.status || !x.status.confirmed) return null;
      return x.status.block_time * 1000 < a.at - 2 * 3600_000
        ? false
        : { who: ((x.vin || [])[0] || {}).prevout ? x.vin[0].prevout.scriptpubkey_address : null, symbol: 'BTC' };
    }
    const c = real.find((x) => x.id === chainId);
    const [r, t] = await Promise.all([
      RPC.call(c, 'eth_getTransactionReceipt', [hash], 9000),
      RPC.call(c, 'eth_getTransactionByHash', [hash], 9000),
    ]);
    if (!r || !t) return null;
    if (r.status === '0x0') return false;
    const b = await RPC.call(c, 'eth_getBlockByNumber', [r.blockNumber, false], 9000);
    if (b && Number(BigInt(b.timestamp)) * 1000 < a.at - 5 * 60_000) return false; // an old payment, given again
    for (const w of l) {
      if (w.token === 'native') {
        if (low(t.to) === low(w.to) && BigInt(t.value) >= BigInt(w.raw)) return { who: low(t.from), symbol: w.symbol };
        continue;
      }
      const got = (r.logs || []).filter(
        (x) =>
          low(x.address) === low(w.token) &&
          x.topics.length === 3 &&
          x.topics[0] === TRANSFER &&
          low(`0x${x.topics[2].slice(26)}`) === low(w.to) &&
          (!payer || low(`0x${x.topics[1].slice(26)}`) === low(payer))
      );
      if (got.reduce((n, x) => n + BigInt(x.data), 0n) >= BigInt(w.raw))
        return { who: low(`0x${got[0].topics[1].slice(26)}`), symbol: w.symbol };
    }
    return false;
  }
  /** a payment told by its payer and not seen yet: is it there now? */
  async function verify(p) {
    const a = q.get.get(p.ask_id);
    const u = a && q.user.get(a.user_id);
    if (!u) return false;
    let r;
    try {
      r = await check(a, u, p.chain_id, p.hash, p.payer);
    } catch {
      r = null;
    }
    if (r === null) {
      if (now() - p.at > (bitcoin && p.chain_id === bitcoin.id ? DAY : 3600_000)) q.drop.run(a.id, p.hash);
      return false;
    }
    if (r && (await take(a, p.chain_id, p.hash, r, p.name))) return true;
    q.drop.run(a.id, p.hash);
    return false;
  }
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      for (const p of q.seen.all()) await verify(p);
      q.old.run(now() - 90 * DAY);
    } finally {
      busy = false;
    }
  }
  if (!noTimers)
    setInterval(() => {
      tick().catch(() => {});
    }, 12_000).unref();
  const catchUp = async (u) => {
    const l = q.openOf.all(u.id, now());
    if (l.length) for (const m of q.came.all(u.id, l[0].at - 5 * 60_000)) await match(u, m, true);
  }; // what arrived while nobody was looking

  // ---- the person who asks ----
  const make = limiter(20, 3600_000);
  const mineView = (a) => ({
    id: a.id,
    unit: a.unit,
    amount: a.amount,
    said: said(a),
    name: a.name,
    note: a.note,
    people: a.people,
    handle: a.handle,
    state: status(a),
    at: a.at,
    until: a.until,
    reported: q.reports.get(a.id).n >= 3,
    paid: q.count.get(a.id).n,
    pays: q.pays
      .all(a.id)
      .map((p) => ({
        hash: p.hash,
        chainId: p.chain_id,
        state: p.state,
        at: p.at,
        name: p.name || nameOf(a, p.payer),
        payer: p.payer,
        symbol: p.symbol,
      })),
  });
  app.get('/api/asks', needUser, async (req, res) => {
    await catchUp(req.user).catch(() => {});
    res.json({
      asks: q.mine.all(req.user.id).map(mineView),
      units: Object.keys(UNITS).filter((unit) => ways({ unit, amount: '1' }, req.user).length),
      handle: handleOf(req.user.id),
    });
  });
  app.post('/api/asks', needUser, (req, res) => {
    const b = req.body || {};
    const unit = String(b.unit || '');
    const k = Object.hasOwn(UNITS, unit) && UNITS[unit];
    const amount = String(b.amount || '').trim();
    const people = Number(b.people || 1);
    if (!k || !/^\d{1,9}(\.\d{1,9})?$/.test(amount) || (amount.split('.')[1] || '').length > k.d) return fail(res, 400, 'Enter an amount.');
    if (Number(amount) < k.least || Number(amount) > k.most) return fail(res, 400, 'This amount is too small or too large for a request.');
    if (!Number.isInteger(people) || people < 1 || people > 20) return fail(res, 400, 'Between 1 and 20 people can pay a request.');
    const name = tidy(b.name, 30);
    const note = tidy(b.note, 80);
    if (name.length < 2) return fail(res, 400, 'Write your name, so that people know who asks.');
    if (poses(name) || LINK.test(name)) return fail(res, 400, 'Choose another name: yours, as your friends know you.');
    if (LINK.test(note) || /fort ?wallet|support/i.test(note))
      return fail(res, 400, 'Links, phone numbers and accounts are not allowed in the message.');
    if (!make.check(req.user.id) || q.open.get(req.user.id, now()).n >= 30 || q.today.get(req.user.id, now() - DAY).n >= 40)
      return fail(res, 429, 'You have many open requests. Close some first.');
    make.hit(req.user.id);
    const tidyAmount = amount.includes('.') ? amount.replace(/0+$/, '').replace(/\.$/, '') : amount.replace(/^0+(?=\d)/, '');
    if (!ways({ unit, amount: tidyAmount }, req.user).length) return fail(res, 400, 'Activate this network on your wallet page first.');
    const id = newId();
    q.add.run(
      id,
      req.user.id,
      unit,
      tidyAmount,
      name,
      note || null,
      people,
      b.showX === true ? handleOf(req.user.id) : null,
      now(),
      now() + LIFE
    );
    return res.json({ ok: true, ask: mineView(q.get.get(id)) });
  });
  const own = (req, res) => {
    const a = q.get.get(String((req.body || {}).id || ''));
    if (!a || a.user_id !== req.user.id) {
      fail(res, 404, 'This request does not exist any more.');
      return null;
    }
    return a;
  };
  app.post('/api/asks/close', needUser, (req, res) => {
    const a = own(req, res);
    if (!a) return;
    q.state.run('closed', a.id, 'open');
    res.json({ ok: true, ask: mineView(q.get.get(a.id)) });
  });
  app.post('/api/asks/delete', needUser, (req, res) => {
    const a = own(req, res);
    if (!a) return;
    q.del.run(a.id, req.user.id);
    res.json({ ok: true });
  });
  app.post('/api/asks/hand', needUser, (req, res) => {
    const a = own(req, res);
    if (!a) return undefined;
    if (q.count.get(a.id).n >= a.people) return fail(res, 400, 'Everyone has paid already.');
    q.pay.run(
      a.id,
      0,
      `hand:${crypto.randomBytes(6).toString('hex')}`,
      null,
      tidy((req.body || {}).name, 30) || null,
      a.amount,
      a.unit,
      'hand',
      0,
      now()
    );
    settle(a);
    return res.json({ ok: true, ask: mineView(q.get.get(a.id)) });
  }); // paid in cash, or another way
  app.post('/api/asks/undo', needUser, (req, res) => {
    const a = own(req, res);
    if (!a) return;
    const h = String((req.body || {}).hash || '');
    if (q.undo.run(a.id, h).changes) {
      q.refused.run(a.id, h);
      reopen(a.id);
    }
    res.json({ ok: true, ask: mineView(q.get.get(a.id)) });
  });

  // ---- the person who pays ----
  const views = limiter(240, 60_000);
  const told = limiter(30, 10 * 60_000);
  const okId = (id) => /^[2-9A-HJ-NP-Za-km-z]{16}$/.test(id);
  app.get('/api/ask/:id', async (req, res) => {
    const here = ip(req);
    if (!views.check(here)) return fail(res, 429, 'Too many requests. Wait a minute.');
    views.hit(here);
    const a = okId(req.params.id) && q.get.get(req.params.id);
    const u = a && q.user.get(a.user_id);
    if (!u) return fail(res, 404, 'This request does not exist any more.');
    const c = a.unit === 'USD' ? null : [...real, solana, bitcoin].find((x) => x && x.symbol === a.unit);
    const price = c ? await coinUsd(c).catch(() => null) : null;
    const n = q.count.get(a.id).n;
    return res.json({
      id: a.id,
      name: a.name,
      note: a.note,
      handle: a.handle && handleOf(a.user_id) === a.handle ? a.handle : null /* still theirs */,
      unit: a.unit,
      amount: a.amount,
      said: said(a),
      usd: a.unit === 'USD' ? Number(a.amount) : price ? Number(a.amount) * price : null,
      people: a.people,
      paid: Math.min(n, a.people),
      state: status(a),
      until: a.until,
      reported: q.reports.get(a.id).n >= 3,
      mine: !!req.user && names.root(req.user.id) === names.root(a.user_id), // from any of their wallets
      ways: status(a) === 'open' ? ways(a, u) : [],
    });
  });
  // told by someone logged in here: it must be a payment of their own address. Money that comes from elsewhere is recognised by its amount (match)
  app.post('/api/ask/:id/paid', needUser, async (req, res) => {
    if (!told.check(req.user.id)) return fail(res, 429, 'Too many tries. Wait a few minutes.');
    told.hit(req.user.id);
    const a = okId(req.params.id) && q.get.get(req.params.id);
    const b = req.body || {};
    const id = Number(b.chainId);
    const onSol = id === (solana || {}).id;
    const onBtc = id === (bitcoin || {}).id;
    const hash = onSol || onBtc ? String(b.hash || '') : low(b.hash);
    const have = a && q.one.get(a.id, hash);
    if (
      a &&
      have &&
      have.state === 'paid' &&
      low(have.payer) === low(onSol ? req.user.sol_address : onBtc ? req.user.btc_address : req.user.address)
    ) {
      const n = tidy(b.name, 30);
      if (!have.told) q.sure.run(a.id, id, hash, have.payer, n && !poses(n) && !LINK.test(n) ? n : null, have.amount, have.symbol, have.at);
      return res.json({ ok: true, state: 'paid' });
    } // the network told us first
    if (!a || status(a) !== 'open') return fail(res, 404, 'This request does not exist any more.');
    const u = q.user.get(a.user_id);
    const me = onSol ? req.user.sol_address : onBtc ? req.user.btc_address : low(req.user.address);
    if (
      !me ||
      !(onSol ? /^[1-9A-HJ-NP-Za-km-z]{80,90}$/ : onBtc ? /^[0-9a-f]{64}$/ : /^0x[0-9a-f]{64}$/).test(hash) ||
      !ways(a, u).some((w) => w.chainId === id)
    )
      return fail(res, 400, 'This is not a payment of this request.');
    if (q.not.get(a.id, hash)) return res.json({ ok: true, state: 'no' });
    const name = tidy(b.name, 30);
    const good = name && !poses(name) && !LINK.test(name) ? name : null;
    let r;
    try {
      r = await check(a, u, id, hash, me);
    } catch {
      r = null;
    }
    if (r) return res.json({ ok: true, state: (await take(a, id, hash, r, good)) ? 'paid' : 'no' });
    if (r === false) {
      if (have && have.state === 'seen' && low(have.payer) === low(me)) q.drop.run(a.id, hash);
      return res.json({ ok: true, state: 'no' });
    }
    if (!have) {
      if (q.waiting.get(me).n >= 3) return fail(res, 429, 'Too many tries. Wait a few minutes.');
      q.pay.run(a.id, id, hash, me, good, a.amount, null, 'seen', 1, now());
    }
    return res.json({ ok: true, state: 'seen' });
  });
  app.post('/api/ask/:id/report', async (req, res) => {
    const here = ip(req);
    if (!told.check(`r${here}`)) return fail(res, 429, 'Too many tries. Wait a few minutes.');
    told.hit(`r${here}`);
    const a = okId(req.params.id) && q.get.get(req.params.id);
    if (
      a &&
      q.report.run(a.id, crypto.createHash('sha256').update(`${a.id}|${here}`).digest('hex').slice(0, 24), now()).changes &&
      q.reports.get(a.id).n === 3
    )
      for (const id of admins()) tell(id, 'ask_reported', { name: a.name }, '/app').catch(() => {});
    return res.json({ ok: true });
  });
  return { match, ways, tick, check, q };
}
module.exports = { mountAsks, tidy, poses, LINK, UNITS };
