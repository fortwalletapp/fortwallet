'use strict';
// Agents: a program that pays in somebody's name. Claude, ChatGPT, Grok and the others through one address (lib/agents/mcp.js, lib/agents/oauth.js), or the small agent of the platform that
// executes the orders its owner wrote (lib/agents/orders.js). Each one has a pocket of its own, a contract (evm/src/FortAgent.sol) with the money that its owner put in it, and nothing else of theirs.
//   - The limits are in the contract: so much for one payment, so much in 24 hours, for each money; perhaps a list of people, perhaps a last day. The owner stops it, or takes everything back, at any
//     moment, without us.
//   - We never have what it takes to pay. The key of an agent is made in the browser of its owner (public/js/agentlib.js), shut there with a secret that goes to the agent and that we do not keep.
//     When the agent asks for a payment its secret comes with the question: the key is opened for one signature, and forgotten. Somebody who takes a copy of this database finds shut keys only.
//   - What an agent asks is read as what a stranger would ask: it may have been fooled by a page or by a letter. Above its limits, or for somebody new when its owner wants that, it has to ask its
//     owner, who pays with their own wallet or says no.
//   - Each payment is carried to the network by our small wallet and paid back by the pocket in the same transaction, as for the shared pockets (lib/pockets.js), with a budget for the day.
// This is a test version, for everyone: the pages say so, and ask for small sums. Setting: AGENTS={"4663":"0x..."}, the contract FortAgents of each network. Nothing of this shows without it.
const crypto = require('node:crypto');
const { Interface, Wallet, getAddress, getCreate2Address, getCreateAddress, keccak256, AbiCoder, concat } = require('ethers');
const A = require('../../public/js/agentlib');
const B = require('../../public/js/agentbrands');
const { tidy } = require('../asks');
const { rootOf } = require('../wallets');
const { nice } = require('../history');
const { factories } = require('../pockets');
const I = new Interface(A.ABI);
const COIN = A.COIN;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const low = (a) => String(a || '').toLowerCase();
const same = (a, b) => low(a) === low(b);
const GAS = 190_000n;
const MARGIN = 1.3;
const LEAST = 0.01;
const MOST_USD = 0.25;
const KEEP_USD = 0.25; // the gas of one payment; what is asked above its cost, which moves while one signs; the smallest fee, the dearest payment; coin kept for the payments by tweet
const MANY = 12; // agents of one account
const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const newId = (n = 16) => {
  let s = '';
  while (s.length < n) {
    const b = crypto.randomBytes(1)[0];
    if (b < 224) s += ABC[b % 56];
  }
  return s;
};
const okId = (id) => /^[2-9A-HJ-NP-Za-km-z]{16}$/.test(String(id || ''));
/** the address of the pocket of this owner with this number, the same on each network where the factory is the same */
const placeOf = (factory, owner, number) =>
  getCreate2Address(
    factory,
    keccak256(AbiCoder.defaultAbiCoder().encode(['address', 'uint256'], [owner, number])),
    keccak256(
      concat([
        '0x3d602d80600a3d3981f3363d3d373d3d3d363d73',
        getCreateAddress({ from: factory, nonce: 1 }),
        '0x5af43d82803e903d91602b57fd5bf3',
      ])
    )
  );
/** what the contract says, for the agent: in English, and with what it can do about it */
const SAY = {
  NotAllowed: 'This cannot be done.',
  IsStopped: 'Your owner has stopped you: you cannot pay anything until they start you again in Fort Wallet.',
  TooLate: 'Your time is over: your owner has to give you a new last day in Fort Wallet.',
  WasUsed: 'This payment was already made.',
  BadSignature: 'Your key was replaced by your owner. Ask them to connect you again.',
  BadAmount: 'The amount has to be more than zero.',
  BadPerson: 'Money sent to this address would be lost.',
  OverEach: 'This is more than one payment can be.',
  OverDay: 'This is more than what is left for these 24 hours.',
  FeeTooHigh: 'The network fee is higher than what your owner accepts right now. Try again later.',
  NotListed: 'You can only pay the people of the list that your owner wrote, and this address is not in it.',
  TransferFailed: 'The money did not move: there is not enough in your pocket, or the address refuses it.',
  BadOrder: 'This order does not exist any more.',
  TooEarly: 'It is too early for this order.',
};

function mountAgents(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chain,
    chainById,
    coinUsd,
    moneyOn,
    prices = async () => new Map(),
    payee = null,
    names,
    ours = () => null,
    tell = async () => {},
    log = () => {},
    counter = () => null,
    used = () => {},
    isAdmin = () => false,
    houseKey = null /* the key of Fort Agent: it can only say "now" to an order that its owner signed */,
    env = process.env,
    now = () => Date.now(),
    site = 'https://www.fortwallet.app',
    fetchPage = null /* for the tests */,
    noTimers = false,
  }
) {
  const shops = factories(env.AGENTS);
  const openToAll = env.AGENTS_OPEN !== '0';
  const dayUsd = Number(env.AGENTS_FEES_PER_DAY) > 0 ? Number(env.AGENTS_FEES_PER_DAY) : 5;
  const USD =
    env.AGENTS_PRICE_USD !== undefined && env.AGENTS_PRICE_USD !== '' && Number(env.AGENTS_PRICE_USD) >= 0
      ? Number(env.AGENTS_PRICE_USD)
      : 4;
  db.exec(`CREATE TABLE IF NOT EXISTS agents ( id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, wallet_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, owner TEXT NOT NULL, number TEXT NOT NULL, address TEXT NOT NULL, kind TEXT NOT NULL, brand TEXT NOT NULL, name TEXT NOT NULL, look INTEGER NOT NULL DEFAULT 0, key TEXT NOT NULL, key_no INTEGER NOT NULL DEFAULT 1, ask_new INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT 'draft', at INTEGER NOT NULL ); CREATE INDEX IF NOT EXISTS agents_user ON agents(user_id); CREATE UNIQUE INDEX IF NOT EXISTS agents_place ON agents(address);
    CREATE TABLE IF NOT EXISTS agent_nets ( agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'sent', at INTEGER NOT NULL, PRIMARY KEY (agent_id, chain_id) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS agent_people ( agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, address TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (agent_id, address) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS agent_links ( id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, client TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL, brand TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, last_at INTEGER, uses INTEGER NOT NULL DEFAULT 0 ); CREATE INDEX IF NOT EXISTS agent_links_of ON agent_links(agent_id);
    CREATE TABLE IF NOT EXISTS agent_secrets ( mark TEXT PRIMARY KEY, link_id TEXT NOT NULL REFERENCES agent_links(id) ON DELETE CASCADE, kind TEXT NOT NULL, shut TEXT NOT NULL, until INTEGER NOT NULL, more TEXT ) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS agent_secrets_of ON agent_secrets(link_id);
    CREATE TABLE IF NOT EXISTS agent_moves ( id INTEGER PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, link_id TEXT, kind TEXT NOT NULL, state TEXT NOT NULL, chain_id INTEGER, token TEXT, symbol TEXT, decimals INTEGER, raw TEXT, usd REAL, fee TEXT, cost REAL NOT NULL DEFAULT 0, whom TEXT, whom_name TEXT, why TEXT, hash TEXT, ref TEXT, once TEXT, at INTEGER NOT NULL, done_at INTEGER ); CREATE INDEX IF NOT EXISTS agent_moves_of ON agent_moves(agent_id, id); CREATE INDEX IF NOT EXISTS agent_moves_state ON agent_moves(state);`);
  const q = {
    add: db.prepare(
      'INSERT INTO agents (id, user_id, wallet_id, owner, number, address, kind, brand, name, look, key, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    get: db.prepare('SELECT * FROM agents WHERE id = ?'),
    mine: db.prepare("SELECT * FROM agents WHERE user_id = ? AND state != 'gone' ORDER BY at"),
    live: db.prepare("SELECT COUNT(*) n FROM agents WHERE user_id = ? AND state = 'on'"),
    state: db.prepare('UPDATE agents SET state = ? WHERE id = ?'),
    name: db.prepare('UPDATE agents SET name = ?, look = ? WHERE id = ?'),
    key: db.prepare('UPDATE agents SET key = ?, key_no = ? WHERE id = ?'),
    ask: db.prepare('UPDATE agents SET ask_new = ? WHERE id = ?'),
    sweep: db.prepare("DELETE FROM agents WHERE state = 'draft' AND at < ? AND id NOT IN (SELECT agent_id FROM agent_nets)"),
    net: db.prepare('SELECT * FROM agent_nets WHERE agent_id = ? AND chain_id = ?'),
    nets: db.prepare('SELECT * FROM agent_nets WHERE agent_id = ? ORDER BY at'),
    sentNet: db.prepare(
      "INSERT INTO agent_nets (agent_id, chain_id, hash, state, at) VALUES (?, ?, ?, 'sent', ?) ON CONFLICT(agent_id, chain_id) DO UPDATE SET hash = excluded.hash, at = excluded.at WHERE state = 'sent'"
    ),
    openNet: db.prepare("UPDATE agent_nets SET state = 'open' WHERE agent_id = ? AND chain_id = ? AND state = 'sent'"),
    dropNet: db.prepare("DELETE FROM agent_nets WHERE agent_id = ? AND chain_id = ? AND state = 'sent'"),
    coming: db.prepare("SELECT * FROM agent_nets WHERE state = 'sent' ORDER BY at DESC LIMIT 40"),
    people: db.prepare('SELECT address, name FROM agent_people WHERE agent_id = ? ORDER BY name COLLATE NOCASE'),
    person: db.prepare(
      'INSERT INTO agent_people (agent_id, address, name, at) VALUES (?, ?, ?, ?) ON CONFLICT(agent_id, address) DO UPDATE SET name = excluded.name'
    ),
    noPerson: db.prepare('DELETE FROM agent_people WHERE agent_id = ? AND address = ?'),
    links: db.prepare('SELECT * FROM agent_links WHERE agent_id = ? ORDER BY at DESC'),
    link: db.prepare('SELECT * FROM agent_links WHERE id = ?'),
    seen: db.prepare('UPDATE agent_links SET last_at = ?, uses = uses + 1 WHERE id = ?'),
    unlink: db.prepare('DELETE FROM agent_links WHERE id = ? AND agent_id = ?'),
    unlinkAll: db.prepare('DELETE FROM agent_links WHERE agent_id = ?'),
    move: db.prepare(
      'INSERT INTO agent_moves (agent_id, link_id, kind, state, chain_id, token, symbol, decimals, raw, usd, fee, cost, whom, whom_name, why, hash, ref, once, at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    moves: db.prepare('SELECT * FROM agent_moves WHERE agent_id = ? ORDER BY id DESC LIMIT ?'),
    one: db.prepare('SELECT * FROM agent_moves WHERE id = ? AND agent_id = ?'),
    sent: db.prepare("SELECT * FROM agent_moves WHERE state = 'sent' ORDER BY id LIMIT 60"),
    end: db.prepare("UPDATE agent_moves SET state = ?, done_at = ?, cost = COALESCE(?, cost) WHERE id = ? AND state IN ('sent', 'open')"),
    open: db.prepare("SELECT * FROM agent_moves WHERE agent_id = ? AND kind = 'ask' AND state = 'open' ORDER BY id DESC LIMIT 20"),
    openN: db.prepare("SELECT COUNT(*) n FROM agent_moves WHERE agent_id = ? AND kind = 'ask' AND state = 'open'"),
    answer: db.prepare("UPDATE agent_moves SET state = ?, hash = COALESCE(?, hash), done_at = ? WHERE id = ? AND state = 'open'"),
    byOnce: db.prepare('SELECT * FROM agent_moves WHERE agent_id = ? AND once = ? ORDER BY id DESC LIMIT 1'),
    twin: db.prepare(
      "SELECT * FROM agent_moves WHERE agent_id = ? AND kind = 'paid' AND state IN ('sent', 'done') AND chain_id = ? AND token = ? AND raw = ? AND whom = ? AND at > ? ORDER BY id DESC LIMIT 1"
    ),
    paidTo: db.prepare(
      "SELECT COUNT(*) n FROM agent_moves WHERE agent_id = ? AND whom = ? AND state = 'done' AND kind IN ('paid', 'ask', 'order')"
    ),
    hash: db.prepare('UPDATE agent_moves SET hash = ? WHERE id = ?'),
    spent: db.prepare('SELECT COALESCE(SUM(cost), 0) usd FROM agent_moves WHERE at > ? AND cost > 0'),
    known: db.prepare('SELECT 1 FROM agent_moves m JOIN agents a ON a.id = m.agent_id WHERE a.user_id = ? AND m.hash = ? COLLATE NOCASE'),
    places: db.prepare('SELECT address, name FROM agents WHERE user_id = ?'),
    sums: db.prepare("SELECT brand, COUNT(*) n FROM agents WHERE state = 'on' GROUP BY brand ORDER BY n DESC"),
    paid: db.prepare(
      "SELECT COUNT(*) n, COALESCE(SUM(usd), 0) usd FROM agent_moves WHERE kind IN ('paid', 'web', 'order') AND state = 'done'"
    ),
    linked: db.prepare('SELECT COUNT(*) n FROM agent_links'),
  };
  const on = () =>
    Object.keys(shops)
      .map(Number)
      .filter((id) => chainById(id))
      .sort((a, b) => B.NETS.indexOf(a) - B.NETS.indexOf(b));
  const may = (account) => on().length > 0 && (openToAll || isAdmin(account));
  const rpc = (id, method, params, ms = 9000) => RPC.call(chainById(id), method, params, ms);
  const purse = { today: () => q.spent.get(now() - DAY).usd, add: () => {}, dayUsd };
  const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const userById = db.prepare('SELECT * FROM users WHERE id = ?');

  // ---------------- the moneys: the coin of the network, its dollars, and our token where it lives ----------------
  const moneys = (id) => {
    const o = ours();
    return [
      ...moneyOn(id).map((m) => ({
        token: m.token === 'native' ? COIN : getAddress(low(m.token)),
        symbol: m.symbol,
        decimals: m.decimals,
        dollar: m.token !== 'native',
      })),
      ...(o && Number(o.chainId) === Number(id) && /^0x[0-9a-f]{40}$/i.test(o.address)
        ? [{ token: getAddress(low(o.address)), symbol: o.symbol, decimals: o.decimals, ours: true }]
        : []),
    ];
  };
  const moneyAt = (id, token) => moneys(id).find((m) => same(m.token, token)) || null;
  const usdOf = async (id, m) =>
    m.dollar
      ? 1
      : m.token === COIN
        ? coinUsd(chainById(id)).catch(() => null)
        : prices(id, [m.token]).then(
            (p) => p.get(low(m.token)) || null,
            () => null
          );
  const words = (raw, m) => `${nice(BigInt(raw), m.decimals)} ${m.symbol}`;
  const dollars = (raw, m, usd) => (usd > 0 ? (Number(raw) / 10 ** m.decimals) * usd : null);

  // ---------------- what the network says of a pocket ----------------
  const kept = new Map(); /** { owner, agent, until, listed, stopped, orders, money: [{ ...money, each, day, fee, spent, held }] } */
  async function look(a, id, fresh = false) {
    const k = `${a.id}|${id}`;
    const h = kept.get(k);
    if (!fresh && h && now() - h.t < 5000) return h.v;
    const l = moneys(id);
    const r = I.decodeFunctionResult(
      'look',
      await rpc(id, 'eth_call', [{ to: a.address, data: I.encodeFunctionData('look', [l.map((m) => m.token)]) }, 'latest'])
    );
    const v = {
      owner: r.owner_,
      agent: r.agent_,
      until: Number(r.until_),
      listed: r.listed_,
      stopped: r.stopped_,
      orders: Number(r.orders_),
      money: l.map((m, i) => ({ ...m, each: r.sums[i][0], day: r.sums[i][1], fee: r.sums[i][2], spent: r.sums[i][3], held: r.sums[i][4] })),
    };
    if (kept.size > 4000) kept.clear();
    kept.set(k, { t: now(), v });
    return v;
  }
  const forget = (a) => {
    for (const id of on()) kept.delete(`${a.id}|${id}`);
  };
  /** a pocket that was just sent to the network. What counts is what the factory wrote there, never what the page said */
  async function arrive(n) {
    const a = q.get.get(n.agent_id);
    const r = await rpc(n.chain_id, 'eth_getTransactionReceipt', [n.hash]).catch(() => undefined);
    if (!a || r === undefined) return false;
    if (!r) {
      if (now() - n.at > HOUR) q.dropNet.run(a.id, n.chain_id);
      return false;
    }
    const made =
      r.status !== '0x0' &&
      (r.logs || []).some((x) => {
        if (!same(x.address, shops[n.chain_id])) return false;
        try {
          const e = I.parseLog(x);
          return !!e && e.name === 'Opened' && same(e.args.pocket, a.address) && same(e.args.owner, a.owner);
        } catch {
          return false;
        }
      });
    if (!made) {
      q.dropNet.run(a.id, n.chain_id);
      if (!q.nets.all(a.id).length) back(a);
      return false;
    }
    const s = await look(a, n.chain_id, true).catch(() => null);
    if (!s) return false;
    if (!q.openNet.run(a.id, n.chain_id).changes) return true;
    if (a.state === 'draft') {
      q.state.run('on', a.id);
      note(a, { kind: 'made', state: 'done', chain: n.chain_id, hash: n.hash });
      used(a.user_id, 'agent', a.id);
    } else note(a, { kind: 'net', state: 'done', chain: n.chain_id, hash: n.hash });
    return true;
  }
  /** it never was: what was paid beforehand is good again */ const back = (a) => {
    if (a.state === 'draft' && counter()) counter().back(a.user_id, 'agent', a.id);
  };
  function note(
    a,
    {
      kind,
      state,
      chain: id = null,
      m = null,
      raw = null,
      usd = null,
      fee = null,
      cost = 0,
      whom = null,
      whomName = null,
      why = null,
      hash = null,
      ref = null,
      once = null,
      link = null,
    }
  ) {
    return Number(
      q.move.run(
        a.id,
        link,
        kind,
        state,
        id,
        m ? m.token : null,
        m ? m.symbol : null,
        m ? m.decimals : null,
        raw === null ? null : String(raw),
        usd,
        fee === null ? null : String(fee),
        cost,
        whom ? low(whom) : null,
        whomName,
        why,
        hash,
        ref,
        once,
        now(),
        state === 'done' ? now() : null
      ).lastInsertRowid
    );
  }

  // ---------------- a payment ----------------
  /** what carrying one payment costs, and to whom the pocket pays it back: { fee, feeTo, usd, keep } in this money, or { why } */
  async function price(id, m) {
    const c = await chain.costOf(id, GAS);
    if (c.usd === null) return { why: 'busy' };
    if (c.usd > MOST_USD) return { why: 'costly' };
    const keep = BigInt(Math.round((KEEP_USD / c.coin) * 1e9)) * 1_000_000_000n;
    if (c.have < keep + GAS * c.price * 2n) return { why: 'empty' };
    if (purse.today() + c.usd > dayUsd) return { why: 'busy' };
    if (m.token === COIN) {
      const wei = (GAS * c.price * BigInt(Math.round(MARGIN * 100))) / 100n;
      return { fee: (wei / 1_000_000_000n + 1n) * 1_000_000_000n, feeTo: chain.relayer, usd: c.usd, keep };
    }
    const usd = await usdOf(id, m);
    if (!(usd > 0)) return { why: 'price' };
    const ask = Math.max(LEAST, c.usd * MARGIN) / usd;
    const to = m.dollar && payee ? await payee(id).catch(() => null) : null;
    const unit = 10 ** Math.min(m.decimals, 6);
    return {
      fee: BigInt(Math.ceil(ask * unit)) * 10n ** BigInt(Math.max(0, m.decimals - 6)),
      feeTo: to || chain.relayer,
      usd: c.usd,
      keep,
    };
  }
  const WHY = {
    busy: 'Payments cannot be carried to the network right now. Try again in a few minutes.',
    costly: 'The network is very expensive right now. Try again later.',
    empty: 'Payments cannot be carried to the network right now. Try again in a few minutes.',
    price: 'The price of this token cannot be read right now. Try again in a minute, or pay in dollars.',
    silent: 'The network does not answer right now. Nothing was paid: try again in a minute.',
  };
  const lanes = new Map();
  /** one thing at a time for each agent: two payments asked at the same moment are not allowed to pass under the same limit */ const lane =
    (id, job) => {
      const p = (lanes.get(id) || Promise.resolve()).then(job, job);
      const end = p.catch(() => {});
      lanes.set(id, end);
      end.then(() => {
        if (lanes.get(id) === end) lanes.delete(id);
      });
      return p;
    };
  const no = (why, say, more = {}) => Object.assign(new Error(say || SAY[why] || WHY[why] || SAY.NotAllowed), { why, ...more });
  const reason = (e) => {
    const d =
      e &&
      e.rpc &&
      (typeof e.rpc.data === 'string' ? e.rpc.data : e.rpc.data && (e.rpc.data.data || (e.rpc.data.originalError || {}).data));
    try {
      const x = d ? I.parseError(d) : null;
      if (x) return x.name;
    } catch {
      /* another error */
    }
    const m = /custom error '?(\w+)\(/.exec(String((e && e.rpc && e.rpc.message) || ''));
    return m ? m[1] : null;
  };
  const wait = (id, hash, ms) => chain.wait(id, hash, ms);
  /** signs with the key of the agent, brings it to the network, waits a little. call: (feeTo, fee, ref, deadline) -> { type, value, fn, args }. -> { move, state, hash } */
  async function carry(a, key, id, m, t, { type, value, fn, args }, row) {
    const ref = `0x${crypto.randomBytes(32).toString('hex')}`;
    const deadline = Math.floor(now() / 1000) + A.LIFE;
    const signer = new Wallet(key);
    if (!same(signer.address, a.key)) throw no('BadSignature');
    const said = { ...value, fee: t.fee, feeTo: t.feeTo, ref, deadline };
    const signature = await signer.signTypedData(A.domain(id, a.address), { [type]: A.TYPES[type] }, said);
    const data = I.encodeFunctionData(fn, [...args, t.fee, t.feeTo, ref, deadline, signature]);
    try {
      await rpc(id, 'eth_call', [{ from: chain.relayer, to: a.address, data }, 'latest'], 12_000);
    } catch (e) {
      const why = reason(e);
      throw no(why || (e.rpc && !e.transport ? 'TransferFailed' : 'silent'));
    }
    let move = null;
    let hash = null;
    try {
      await chain.send(
        id,
        { to: a.address, data },
        {
          maxUsd: MOST_USD,
          maxGas: GAS * 2n,
          purse,
          keep: t.keep,
          before: (h) => {
            hash = h;
            move = note(a, { ...row, state: 'sent', chain: id, m, fee: t.fee, cost: t.usd, hash: h, ref });
          },
        }
      );
    } catch (e) {
      if (move) q.end.run('gone', now(), 0, move);
      throw no(
        ['spent', 'empty'].includes(e.why)
          ? 'busy'
          : e.why === 'costly'
            ? 'costly'
            : e.why === 'silent'
              ? 'silent'
              : SAY[e.why]
                ? e.why
                : 'silent'
      );
    } finally {
      kept.delete(`${a.id}|${id}`);
    }
    const r = await wait(id, hash, 20_000);
    if (r) await settle(q.one.get(move, a.id), r);
    return { move, state: q.one.get(move, a.id).state, hash };
  }
  /** pays somebody. Everything was already understood: who, how much, in what. Refuses in words that an agent can use */
  const pay = (a, key, { id, m, to, raw, why = null, link = null, kind = 'paid', whomName = null, once = null }) =>
    lane(a.id, async () => {
      const s = await look(a, id, true).catch(() => {
        throw no('silent');
      });
      const x = s.money.find((y) => same(y.token, m.token));
      if (s.stopped) throw no('IsStopped');
      if (s.until && now() / 1000 > s.until) throw no('TooLate');
      if (!same(s.agent, a.key)) throw no('BadSignature');
      const t = await price(id, m).catch(() => ({ why: 'silent' }));
      if (t.why) throw no(t.why);
      const bad = A.wrong(x, raw, t.fee);
      if (bad)
        throw no(
          bad,
          {
            OverEach: `One payment can be ${words(x.each, m)} at most.`,
            OverDay: `Only ${words(A.now(x, t.fee), m)} can still be paid in these 24 hours (the limit is ${words(x.day, m)}, network fees included).`,
            TransferFailed: `There are only ${words(x.held, m)} in your pocket on ${chainById(id).name}, and the network fee comes out of it too.`,
            FeeTooHigh: SAY.FeeTooHigh,
          }[bad] || SAY[bad],
          { limits: x }
        );
      const usd = await usdOf(id, m);
      return carry(
        a,
        key,
        id,
        m,
        t,
        { type: 'Pay', value: { token: m.token, to, amount: raw }, fn: 'pay', args: [m.token, to, raw] },
        { kind, raw, usd: dollars(raw, m, usd), whom: to, whomName, why, link, once }
      );
    });
  /** an order of the owner: the contract holds the person, the amount and the dates, this only says "now" */
  const run = (a, key, { id, no: n, m, raw, to, why = null, whomName = null }) =>
    lane(a.id, async () => {
      const t = await price(id, m).catch(() => ({ why: 'silent' }));
      if (t.why) throw no(t.why);
      const usd = await usdOf(id, m);
      return carry(
        a,
        key,
        id,
        m,
        t,
        { type: 'Now', value: { order: n }, fn: 'run', args: [n] },
        { kind: 'order', raw, usd: dollars(raw, m, usd), whom: to, whomName, why }
      );
    });
  /** what became of a payment, and what carrying it really cost us once the pocket has paid us back */
  async function settle(v, receipt = null) {
    if (!v || v.state !== 'sent') return;
    const a = q.get.get(v.agent_id);
    const r = receipt || (await rpc(v.chain_id, 'eth_getTransactionReceipt', [v.hash]).catch(() => undefined));
    if (r === undefined) return;
    if (!r) {
      if (now() - v.at > HOUR) q.end.run('gone', now(), 0, v.id);
      return;
    }
    const ok = r.status === '0x1';
    const cost = await chain.paidFor(v.chain_id, r).catch(() => null);
    const m = v.token ? moneyAt(v.chain_id, v.token) : null;
    const fee = ok && v.fee && m ? dollars(v.fee, m, await usdOf(v.chain_id, m)) : 0;
    if (!q.end.run(ok ? 'done' : 'failed', now(), cost === null ? null : Math.max(0, cost - (fee || 0)), v.id).changes) return;
    kept.delete(`${v.agent_id}|${v.chain_id}`);
    if (!ok || !a) return;
    if (['paid', 'order', 'web'].includes(v.kind))
      await tell(
        a.user_id,
        'agent_paid',
        { agent: a.name, amount: words(v.raw, v), name: v.whom_name || short(getAddress(v.whom)) },
        `/app/agents?a=${a.id}`
      ).catch(() => {});
  }

  // ---------------- the payments that need the word of the owner ----------------
  /** the agent asks: its owner pays from the pocket with their own wallet, or says no */
  async function ask(a, { id, m, to, raw, why, link = null, whomName = null }) {
    if (q.openN.get(a.id).n >= 10) throw no('many', 'Ten requests already wait for your owner. Wait for their answers.');
    const usd = await usdOf(id, m);
    const move = note(a, { kind: 'ask', state: 'open', chain: id, m, raw, usd: dollars(raw, m, usd), whom: to, whomName, why, link });
    await tell(
      a.user_id,
      'agent_ask',
      { agent: a.name, amount: words(raw, m), name: whomName || short(getAddress(low(to))) },
      `/app/agents?a=${a.id}`
    ).catch(() => {});
    return move;
  }
  /** the owner says that they paid: the network is read, and only what it says counts */
  async function asked(a, v, hash) {
    const r = await wait(v.chain_id, hash, 25_000);
    if (!r) return 'sent';
    const ok =
      r.status === '0x1' &&
      (r.logs || []).some((x) => {
        if (!same(x.address, a.address)) return false;
        try {
          const e = I.parseLog(x);
          return !!e && e.name === 'Taken' && same(e.args.token, v.token) && same(e.args.to, v.whom) && e.args.amount === BigInt(v.raw);
        } catch {
          return false;
        }
      });
    if (ok) {
      q.answer.run('done', hash, now(), v.id);
      forget(a);
    }
    return ok ? 'done' : 'failed';
  }

  // ---------------- the questions of the pages ----------------
  const lim = { read: limiter(120, 60_000), write: limiter(60, HOUR) };
  const pass = (k, req, res) => {
    const w = rootOf(req.user);
    if (!lim[k].check(w)) {
      fail(res, 429, 'Too many requests. Wait a little, then try again.');
      return false;
    }
    lim[k].hit(w);
    res.set('Cache-Control', 'no-store');
    return true;
  };
  const find = (req, res) => {
    const a = okId(req.params.id) && q.get.get(req.params.id);
    if (!a || a.user_id !== rootOf(req.user) || a.state === 'gone') {
      fail(res, 404, 'This agent does not exist.');
      return null;
    }
    return a;
  };
  const netLine = (id) => {
    const c = chainById(id);
    return { chainId: id, name: c.name, symbol: c.symbol, explorer: c.explorer || '', factory: shops[id], money: moneys(id) };
  };
  const moveLine = (v) => ({
    id: v.id,
    kind: v.kind,
    state: v.state,
    at: v.at,
    chainId: v.chain_id,
    network: v.chain_id ? (chainById(v.chain_id) || {}).name || '' : '',
    explorer: v.chain_id ? (chainById(v.chain_id) || {}).explorer || '' : '',
    token: v.token,
    symbol: v.symbol,
    decimals: v.decimals,
    raw: v.raw,
    usd: v.usd,
    fee: v.fee,
    whom: v.whom ? getAddress(v.whom) : null,
    whomName: v.whom_name,
    why: v.why,
    hash: v.hash,
    link: v.link_id,
  });
  /** one agent, for its owner. full: with what the network says */
  async function view(a, full = false) {
    const nets = q.nets.all(a.id);
    const out = {
      id: a.id,
      name: a.name,
      kind: a.kind,
      brand: a.brand,
      look: a.look,
      state: a.state,
      owner: a.owner,
      number: a.number,
      address: a.address,
      key: a.key,
      keyNo: a.key_no,
      askNew: !!a.ask_new,
      at: a.at,
      waiting: q.open.all(a.id).map(moveLine),
      moves: q.moves
        .all(a.id, full ? 120 : 6)
        .filter((v) => v.kind !== 'ask' || v.state !== 'open')
        .map(moveLine),
      links: q.links
        .all(a.id)
        .map((l) => ({
          id: l.id,
          name: l.name,
          host: l.host,
          brand: l.brand,
          at: l.at,
          lastAt: l.last_at,
          uses: l.uses,
          old: !same(l.key, a.key),
        })),
      people: q.people.all(a.id).map((p) => ({ address: getAddress(p.address), name: p.name })),
      orders: state.ordersOf(a),
    };
    out.nets = await Promise.all(
      nets.map(async (n) => {
        const line = { ...netLine(n.chain_id), state: n.state, hash: n.hash };
        if (n.state !== 'open') return line;
        const s = await look(a, n.chain_id).catch(() => null);
        if (!s) return { ...line, silent: true };
        return {
          ...line,
          stopped: s.stopped,
          until: s.until,
          listed: s.listed,
          orders: s.orders,
          keyOk: same(s.agent, a.key),
          money: await Promise.all(
            s.money.map(async (m) => ({
              ...m,
              each: String(m.each),
              day: String(m.day),
              fee: String(m.fee),
              spent: String(m.spent),
              held: String(m.held),
              usd: await usdOf(n.chain_id, m),
              ...(full && m.dollar && a.kind === 'ai' ? { ready: await state.readyAt(a, n.chain_id, m).then(String, () => null) } : {}),
            }))
          ),
        };
      })
    );
    return out;
  }
  const state = {
    q,
    A,
    I,
    SAY,
    WHY,
    no,
    on,
    may,
    moneys,
    moneyAt,
    usdOf,
    words,
    dollars,
    look,
    pay,
    run,
    ask,
    note,
    price,
    lane,
    view,
    moveLine,
    netLine,
    names,
    tell,
    chainById,
    rpc,
    wait,
    settle,
    forget,
    kept,
    find,
    pass,
    lim,
    now,
    fail,
    needUser,
    limiter,
    db,
    log,
    env,
    site,
    short,
    newId,
    okId,
    chain,
    shops,
    userById,
    fetchPage,
    same,
    low,
    counter,
  };
  app.get('/api/agents', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const root = rootOf(req.user);
    const list = await Promise.all(q.mine.all(root).map((a) => view(a)));
    const t = counter();
    return res.json({
      on: may(req.account),
      nets: on().map(netLine),
      agents: list,
      house: state.house,
      usd: USD,
      most: MANY,
      fort: !!ours(),
      ticket: t && t.has(root, 'agent') ? (t.gift(root, 'agent') ? 'free' : 'paid') : null,
      site,
      now: now(),
    });
  });
  app.get('/api/agents/prices', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const out = {};
    await Promise.all(
      on().map(async (id) => {
        out[id] = await Promise.all(moneys(id).map(async (m) => ({ token: m.token, usd: await usdOf(id, m) })));
      })
    );
    return res.json({ prices: out });
  });
  app.get('/api/agents/:id', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const a = find(req, res);
    return a ? res.json({ agent: await view(a, true), now: now() }) : undefined;
  });
  /** the first step: a name, a place. Nothing is on the network yet. The key of the agent was made on the device of the person: only its address comes here */
  app.post('/api/agents', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const b = req.body || {};
    const root = rootOf(req.user);
    if (!may(req.account)) return fail(res, 403, 'Agents are not open yet.');
    if (!req.user.address) return fail(res, 400, 'Choose a wallet with an Ethereum-type address at the top of the page.');
    if (q.mine.all(root).filter((a) => a.state === 'on').length >= MANY) return fail(res, 400, `You can have up to ${MANY} agents.`);
    const name = tidy(b.name);
    const brand = B.byKey(b.brand);
    const number = /^\d{1,30}$/.test(String(b.number || '')) ? String(b.number) : null;
    if (!name || !brand || !number) return fail(res, 400, 'Give this agent a name.');
    const owner = getAddress(low(req.user.address));
    const address = placeOf(shops[on()[0]], owner, number);
    if (
      !same(address, b.address) ||
      !/^0x[0-9a-fA-F]{40}$/.test(String(b.key || '')) ||
      !!brand.house !== (!!state.house && same(b.key, state.house))
    )
      return fail(res, 400, 'This page is too old. Reload it and try again.');
    const t = counter();
    const id = newId();
    if (USD > 0 && t && !t.use(root, 'agent', id)) return fail(res, 402, 'Setting up an agent has to be paid first.');
    q.sweep.run(now() - 2 * DAY);
    try {
      q.add.run(
        id,
        root,
        req.user.id,
        owner,
        number,
        address,
        brand.house ? 'house' : 'ai',
        brand.key,
        name.slice(0, 32),
        Math.abs(Math.floor(Number(b.look) || 0)) % B.LOOKS,
        getAddress(low(b.key)),
        now()
      );
    } catch {
      if (t) t.back(root, 'agent', id);
      return fail(res, 409, 'This page is too old. Reload it and try again.');
    }
    log(req.user.id, 'agent_made', req);
    return res.json({ ok: true, id, address });
  });
  /** the page sent the transaction that makes its pocket on a network */
  app.post('/api/agents/:id/net', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const b = req.body || {};
    const id = Number(b.chainId);
    if (!on().includes(id) || !/^0x[0-9a-fA-F]{64}$/.test(String(b.hash || ''))) return fail(res, 400, 'Not a transaction.');
    q.sentNet.run(a.id, id, low(b.hash), now());
    await wait(id, low(b.hash), 25_000);
    const n = q.net.get(a.id, id);
    if (n && n.state === 'sent') await arrive(n).catch(() => {});
    return res.json({ agent: await view(q.get.get(a.id) || a, true) });
  });
  app.post('/api/agents/:id/name', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const name = tidy((req.body || {}).name);
    if (!name) return fail(res, 400, 'Give this agent a name.');
    q.name.run(name.slice(0, 32), Math.abs(Math.floor(Number((req.body || {}).look) || 0)) % B.LOOKS, a.id);
    return res.json({ ok: true });
  });
  app.post('/api/agents/:id/asknew', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    q.ask.run((req.body || {}).on === false ? 0 : 1, a.id);
    return res.json({ ok: true });
  });
  /** the people that the agent knows by their name */
  app.post('/api/agents/:id/people', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const b = req.body || {};
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(b.address || ''))) return fail(res, 400, 'This is not an address.');
    let at;
    try {
      at = getAddress(b.address);
    } catch {
      return fail(res, 400, 'This address has a typing mistake. Copy it again.');
    }
    if (b.gone) {
      q.noPerson.run(a.id, low(at));
      return res.json({ ok: true });
    }
    const name = tidy(b.name);
    if (!name) return fail(res, 400, 'Give this person a name.');
    const l = q.people.all(a.id);
    if (l.length >= 100) return fail(res, 400, 'This list is full.');
    if (l.some((p) => low(p.name) === low(name) && !same(p.address, at))) return fail(res, 400, 'Somebody already has this name.');
    q.person.run(a.id, low(at), name.slice(0, 40), now());
    return res.json({ ok: true });
  });
  /** another key: the page changed it on each network first. The connections made with the old one are worth nothing any more */
  app.post('/api/agents/:id/key', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const b = req.body || {};
    const n = Number(b.no);
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(b.key || '')) || n !== a.key_no + 1)
      return fail(res, 400, 'This page is too old. Reload it and try again.');
    for (const x of q.nets.all(a.id).filter((y) => y.state === 'open')) {
      const s = await look(a, x.chain_id, true).catch(() => null);
      if (!s || !same(s.agent, b.key)) return fail(res, 409, 'The new key is not on every network yet. Try again in a moment.');
    }
    q.key.run(getAddress(low(b.key)), n, a.id);
    q.unlinkAll.run(a.id);
    note(a, { kind: 'key', state: 'done' });
    log(req.user.id, 'agent_key', req);
    return res.json({ ok: true });
  });
  app.post('/api/agents/:id/unlink', needUser, (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const l = q.link.get(String((req.body || {}).link || ''));
    if (!l || !q.unlink.run(l.id, a.id).changes) return fail(res, 404, 'This connection does not exist any more.');
    note(a, { kind: 'unlinked', state: 'done', whomName: l.name });
    return res.json({ ok: true });
  });
  /** the owner did something with their own wallet: money put in, taken back, a stop. It is only written in the story of the agent: the network is read for what counts */
  const TOLD = { in: 'Money in', back: 'Money back', stop: 'Stopped', go: 'Started', limits: 'Limits' };
  app.post('/api/agents/:id/told', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const b = req.body || {};
    const id = Number(b.chainId);
    if (!Object.hasOwn(TOLD, String(b.what)) || !q.net.get(a.id, id) || !/^0x[0-9a-fA-F]{64}$/.test(String(b.hash || '')))
      return fail(res, 400, 'Not a transaction.');
    const m = b.token ? moneyAt(id, b.token) : null;
    const raw = m && /^\d{1,30}$/.test(String(b.raw || '')) ? String(b.raw) : null;
    const v = note(a, { kind: b.what, state: 'sent', chain: id, m, raw, hash: low(b.hash) });
    const r = await wait(id, low(b.hash), 25_000);
    if (r) await settle(q.one.get(v, a.id), r);
    kept.delete(`${a.id}|${id}`);
    return res.json({ ok: true, state: q.one.get(v, a.id).state });
  });
  app.post('/api/agents/:id/ask/:n', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    const v = q.one.get(Number(req.params.n), a.id);
    if (!v || v.kind !== 'ask' || v.state !== 'open') return fail(res, 409, 'This request was already answered.');
    const b = req.body || {};
    if (b.no === true) {
      q.answer.run('no', null, now(), v.id);
      return res.json({ ok: true, state: 'no' });
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(b.hash || ''))) return fail(res, 400, 'Not a transaction.');
    const s = await asked(a, v, low(b.hash));
    return res.json({ ok: s !== 'failed', state: s });
  });
  app.post('/api/agents/:id/gone', needUser, async (req, res) => {
    if (!pass('write', req, res)) return undefined;
    const a = find(req, res);
    if (!a) return undefined;
    if (a.state === 'draft') {
      back(a);
      q.state.run('gone', a.id);
      return res.json({ ok: true });
    }
    for (const n of q.nets.all(a.id).filter((x) => x.state === 'open')) {
      const s = await look(a, n.chain_id, true).catch(() => null);
      if (!s) return fail(res, 503, 'The network did not answer. Try again in a moment.');
      if (s.money.some((m) => m.held > 0n && !(m.token === COIN && m.held < 10n ** 12n)))
        return fail(res, 409, 'There is still money in its pocket. Take it back first.');
    }
    q.unlinkAll.run(a.id);
    q.state.run('gone', a.id);
    return res.json({ ok: true });
  });

  // ---------------- its island in Fort City, for its owner alone ----------------
  app.get('/api/agents/island/all', needUser, async (req, res) => {
    if (!pass('read', req, res)) return undefined;
    const l = q.mine.all(rootOf(req.user)).filter((a) => a.state === 'on');
    return res.json({
      on: on().length > 0,
      list: await Promise.all(
        l.map(async (a) => {
          const s = await Promise.all(
            q.nets
              .all(a.id)
              .filter((n) => n.state === 'open')
              .map(async (n) => {
                const v = await look(a, n.chain_id).catch(() => null);
                if (!v) return { usd: null };
                let usd = 0;
                for (const m of v.money) {
                  const p = m.held > 0n ? await usdOf(n.chain_id, m) : 0;
                  usd += p > 0 ? dollars(m.held, m, p) : 0;
                }
                return { usd, stopped: v.stopped };
              })
          );
          return {
            id: a.id,
            name: a.name,
            brand: a.brand,
            kind: a.kind,
            look: a.look,
            at: a.at,
            usd: s.some((x) => x.usd === null) ? null : s.reduce((n, x) => n + x.usd, 0),
            stopped: s.length > 0 && s.every((x) => x.stopped),
            linked: a.kind === 'house' || q.links.all(a.id).length > 0,
            waiting: q.openN.get(a.id).n,
            moves: q.moves.all(a.id, 8).map(moveLine),
          };
        })
      ),
    });
  });

  Object.assign(state, { prices, houseKey });
  require('./oauth').mountOauth(app, state);
  require('./mcp').mountMcp(app, state);
  const orders = require('./orders').mountOrders(app, state);
  let busy = false;
  async function tick() {
    if (busy || !on().length) return;
    busy = true;
    try {
      for (const n of q.coming.all()) await arrive(n).catch(() => {});
      for (const v of q.sent.all()) if (now() - v.at > 15_000) await settle(v).catch(() => {});
      await state.webTick().catch(() => {});
      await orders.tick().catch(() => {});
    } finally {
      busy = false;
    }
  }
  if (!noTimers)
    setInterval(() => {
      tick().catch((e) => console.error('agents', e.message));
    }, 5000).unref();
  return {
    on,
    may,
    tick,
    orders,
    state,
    usd: USD,
    known: (userId, hash) => !!q.known.get(names.root(userId), hash),
    places: (userId) => q.places.all(names.root(userId)).map((r) => low(r.address)),
    sums: () => ({ on: on().length, agents: q.sums.all(), links: q.linked.get().n, ...q.paid.get(), today: purse.today(), dayUsd }),
  };
}
module.exports = { mountAgents, placeOf, SAY };
