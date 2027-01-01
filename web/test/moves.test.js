'use strict';
// The history (lib/moves.js, lib/history.js) on networks played in memory, with the refusals real nodes have: node --test test/moves.test.js
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { Interface, AbiCoder, zeroPadValue } = require('ethers');
const { open } = require('../lib/db');
const S = require('../lib/security');
const { makeMoves, clean } = require('../lib/moves');
const H = require('../lib/history');
const SOL = require('../shared/solana');
const T = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
  'function getEthBalance(address) view returns (uint256)',
]);
const A = (n) => `0x${n.toString(16).padStart(2, '0').repeat(20)}`;
const ME = A(0x11);
const PAUL = A(0x22);
const SHOP = A(0x33);
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const FAKE = A(0xfa);
const ROUTER = A(0x99);
const E = 10n ** 18n;
const refuse = (message, code = -32602) =>
  Object.assign(new Error(message), { rpc: { message, code }, transport: /archive|token|rate|limit/i.test(message) });

/** a network in memory: blocks one second apart, balances at each block, and nodes that refuse what the real ones refuse */
function network(o = {}) {
  const n = { blocks: [], bal: new Map(), t0: 1_790_000_000, now: 0, calls: {}, ...o };
  const at = (a, b) => {
    const l = n.bal.get(a.toLowerCase()) || [];
    let v = 0n;
    for (const [x, y] of l) if (x <= b) v = y;
    return v;
  };
  n.mine = (k = 1) => {
    for (let i = 0; i < k; i += 1) n.blocks.push({ txs: [], logs: [] });
  };
  n.mine(1);
  n.head = () => n.blocks.length - 1;
  n.of = (a) => at(a, n.head());
  const set = (a, v) => {
    const k = a.toLowerCase();
    n.bal.set(k, [...(n.bal.get(k) || []), [n.head(), v]]);
  };
  let s = 0;
  /** one transaction in a new block. move: coin moved by a contract, outside of the value; logs: [token, from, to, raw] */
  n.tx = ({ from, to, value = 0n, fee = 1000n, input = '0x', logs = [], inner = [], ok = true, same = false }) => {
    if (!same) n.mine(1);
    const b = n.blocks[n.head()];
    s += 1;
    const hash = `0x${s.toString(16).padStart(64, 'a')}`;
    b.txs.push({
      hash,
      from,
      to,
      value: `0x${value.toString(16)}`,
      input,
      r: { status: ok ? '0x1' : '0x0', gasUsed: `0x${fee.toString(16)}`, effectiveGasPrice: '0x1', l1Fee: '0x0' },
    });
    set(from, n.of(from) - fee - (ok ? value : 0n));
    if (ok && value && to) set(to, n.of(to) + value);
    if (ok) for (const [who, d] of inner) set(who, n.of(who) + d);
    if (ok)
      logs.forEach(([token, f, t, raw, more]) =>
        b.logs.push({
          address: token,
          topics: [T, zeroPadValue(f, 32), zeroPadValue(t, 32), ...(more || [])],
          data: `0x${raw.toString(16).padStart(64, '0')}`,
          transactionHash: hash,
          logIndex: `0x${b.logs.length.toString(16)}`,
          blockNumber: `0x${n.head().toString(16)}`,
        })
      );
    return hash;
  };
  n.give = (a, v) => set(a, v);
  const time = (b) => n.t0 + b;
  const H16 = (x) => `0x${x.toString(16)}`;
  n.call = async (c, method, p) => {
    n.calls[method] = (n.calls[method] || 0) + 1;
    const door = c.rpc;
    if (n.down || (n.downDoor && n.downDoor === door)) throw Object.assign(new Error('fetch failed'), { transport: true });
    if (method === 'eth_blockNumber') return H16(n.head());
    if (method === 'eth_getLogs') {
      const [f] = p;
      const from = Number(f.fromBlock);
      const to = Number(f.toBlock);
      if (n.range && to - from >= n.range) throw refuse(`query spans ${to - from} blocks, but only ${n.range} are allowed`);
      if (!f.address && n.named)
        throw refuse('Please specify an address in your request or, to remove restrictions, order a dedicated full node');
      if (f.address && f.address.length > 10) throw refuse('A maximum of 10 addresses is allowed.');
      if (to > n.head()) throw refuse('block range extends beyond current head block');
      if (n.logsKeep && from < n.head() - n.logsKeep)
        throw refuse('Archive requests require a personal token. Get one at: https://www.allnodes.com/publicnode', -32000);
      if (n.most && f.topics.length && n.blocks.slice(from, to + 1).reduce((k, b) => k + b.logs.length, 0) > n.most)
        throw refuse(`query exceeds max results ${n.most}, retry with the range ${from}-${from + 3}`);
      const set2 = f.address && new Set(f.address.map((a) => a.toLowerCase()));
      const out = [];
      for (let i = from; i <= to; i += 1)
        for (const l of n.blocks[i].logs)
          if (
            (!set2 || set2.has(l.address.toLowerCase())) &&
            f.topics.every(
              (t, k) =>
                t === null ||
                (Array.isArray(t) ? t.map((x) => x.toLowerCase()).includes((l.topics[k] || '').toLowerCase()) : t === l.topics[k])
            )
          )
            out.push(l);
      return out;
    }
    if (method === 'eth_getBlockByNumber') {
      const b = p[0] === 'latest' ? n.head() : Number(p[0]);
      if (!n.blocks[b]) return null;
      return {
        number: H16(b),
        timestamp: H16(time(b)),
        transactions: p[1] ? n.blocks[b].txs.map(({ r, ...x }) => x) : n.blocks[b].txs.map((x) => x.hash),
      };
    }
    if (method === 'eth_getTransactionReceipt') {
      for (const [i, b] of n.blocks.entries()) {
        const x = b.txs.find((y) => y.hash === p[0]);
        if (x) return { ...x.r, blockNumber: H16(i) };
      }
      return null;
    }
    const tag = p[1];
    const b = tag === 'latest' ? n.head() : Number(tag);
    if (n.keep && b < n.head() - n.keep) throw refuse('historical state 09 is not available');
    if (method === 'eth_getBalance') return H16(at(p[0], b));
    if (method === 'eth_getTransactionCount')
      return H16(n.blocks.slice(0, b + 1).reduce((k, x) => k + x.txs.filter((y) => y.from.toLowerCase() === p[0].toLowerCase()).length, 0));
    if (method === 'eth_call') {
      if (p[0].data === '0x95d89b41')
        return AbiCoder.defaultAbiCoder().encode(['string'], [n.symbol || '=HYPERLINK("http://evil","USDC")']);
      if (p[0].data === '0x313ce567') return zeroPadValue('0x12', 32);
      if (n.single) throw refuse('execution reverted');
      const [l] = MC.decodeFunctionData('aggregate3', p[0].data);
      return MC.encodeFunctionResult('aggregate3', [
        l.map((x) => [
          true,
          zeroPadValue(`0x${at(MC.decodeFunctionData('getEthBalance', x.callData)[0], b).toString(16).padStart(64, '0')}`, 32),
        ]),
      ]);
    }
    throw refuse(`method ${method}`);
  };
  return n;
}
function desk(n, over = {}) {
  const db = open(':memory:');
  const clock = {
    get t() {
      return (n.t0 + n.head()) * 1000 + n.now;
    },
  };
  const add = (address, more = {}) => {
    const id = Number(
      db
        .prepare(
          'INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, sol_address, btc_address) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)'
        )
        .run(`u${Math.random()}@x.io`, 's', 'h', address, '{}', more.at ?? clock.t, more.sol || null, more.btc || null).lastInsertRowid
    );
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  };
  const chain = {
    id: 8453,
    name: 'Base',
    symbol: 'ETH',
    rpc: 'a',
    fallbackRpc: n.two ? 'b' : undefined,
    explorer: 'https://basescan.org',
    tokens: [{ symbol: 'USDC', address: USDC, decimals: 6 }],
  };
  const got = [];
  const asked = [];
  const M = makeMoves({
    db,
    RPC: n,
    nets: (users) => [{ c: chain, users }],
    priceNow: async (c, t) => {
      asked.push(t);
      return t === 'native' ? 3000 : null;
    },
    dayPrice: async () => 2500,
    onIn: async (u, m) => {
      got.push([u.id, m.dir, String(m.raw), m.symbol, m.who]);
    },
    now: () => clock.t,
    safe: { 8453: 0 },
    gap: 0,
    beat: 0,
    ...over,
  });
  const rows = (u) => db.prepare('SELECT * FROM moves WHERE user_id = ? ORDER BY at, id').all(u.id);
  const sent = (u, hash, o = {}) =>
    db
      .prepare(
        'INSERT INTO transactions (user_id, chain_id, hash, recipient, token, amount, kind, status, created_at) VALUES (?, 8453, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(u.id, hash, o.to || SHOP, o.token || null, String(o.amount ?? 1), o.kind || 'native', o.status || 'pending', clock.t);
  return { db, M, add, rows, got, asked, chain, sent, clock, n };
}
const lines = (r) => r.map((m) => `${m.dir} ${H.plain(m.raw, m.decimals)} ${m.symbol} ${m.who || '-'} ${m.known ? '' : 'hidden'}`.trim());

test('received and sent, to the last unit: tokens, coin, a contract that pays, a swap, a failed one, the fees', async () => {
  const n = network();
  n.mine(50);
  const d = desk(n);
  const u = d.add(ME);
  await d.M.round(true);
  assert.equal(d.rows(u).length, 0);
  n.give(PAUL, 100n * E);
  n.give(ROUTER, 100n * E);
  n.mine(3);
  n.tx({ from: PAUL, to: ME, value: 2n * E });
  n.mine(4);
  n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 20_000_000n]] });
  await d.M.round(true);
  assert.deepEqual(lines(d.rows(u)), [`in 2 ETH ${PAUL}`, `in 20 USDC ${PAUL}`]);
  assert.deepEqual(
    d.rows(u).map((m) => m.usd),
    [6000, 20]
  );
  assert.deepEqual(
    d.got.map((g) => [g[2], g[3]]).sort(),
    [
      ['2000000000000000000', 'ETH'],
      ['20000000', 'USDC'],
    ].sort()
  );
  // this person pays a shop, then swaps USDC for ETH: the ETH comes from a contract, no line says it
  n.mine(2);
  const h1 = n.tx({ from: ME, to: SHOP, value: E / 2n, fee: 21000n });
  d.sent(u, h1);
  const h2 = n.tx({
    from: ME,
    to: ROUTER,
    input: '0x1234',
    fee: 90000n,
    logs: [[USDC, ME, ROUTER, 5_000_000n]],
    inner: [
      [ROUTER, -E / 100n],
      [ME, E / 100n],
    ],
  });
  d.sent(u, h2, { kind: 'trade', to: '5 USDC to 0.01 ETH' });
  const h3 = n.tx({ from: ME, to: ROUTER, input: '0x12', value: E, fee: 50000n, ok: false });
  d.sent(u, h3, { kind: 'contract', to: ROUTER });
  await d.M.round(true);
  assert.deepEqual(lines(d.rows(u)).slice(2).sort(), [`out 0.5 ETH ${SHOP}`, `out 5 USDC ${ROUTER}`, 'in 0.01 ETH -'].sort());
  assert.equal(d.rows(u).find((m) => m.hash === h2 && m.dir === 'in').raw, String(E / 100n), 'exact, the fee is not taken from it');
  assert.deepEqual(
    d.db
      .prepare('SELECT hash, raw FROM move_fees ORDER BY raw')
      .all()
      .map((r) => [r.hash, r.raw]),
    [
      [h1, '21000'],
      [h3, '50000'],
      [h2, '90000'],
    ]
  );
  assert.deepEqual(
    d.db
      .prepare('SELECT hash, status FROM transactions ORDER BY id')
      .all()
      .map((r) => r.status),
    ['confirmed', 'confirmed', 'failed']
  );
  assert.equal(d.got.length, 2, 'what comes back from one\'s own swap is not "money received"');
  // a bridge arrives: a contract called by a stranger pays; and two things in the same block
  const b = n.tx({
    from: SHOP,
    to: ROUTER,
    input: `0xabcdef${ME.slice(2).padStart(64, '0')}`,
    inner: [
      [ROUTER, -3n * E],
      [ME, 3n * E],
    ],
  });
  n.tx({ from: PAUL, to: ME, value: 7n, same: true });
  n.tx({ from: ME, to: PAUL, value: E, fee: 11n, same: true });
  await d.M.round(true);
  const last = d.rows(u).slice(-3);
  assert.deepEqual(
    last.map((m) => [m.dir, m.raw, m.known]).sort(),
    [
      ['in', '7', 0],
      ['in', String(3n * E), 1],
      ['out', String(E), 1],
    ].sort()
  );
  assert.equal(
    BigInt(
      d
        .rows(u)
        .filter((m) => m.token === 'native')
        .reduce((s, m) => s + (m.dir === 'in' ? 1n : -1n) * BigInt(m.raw), 0n)
    ) -
      21000n -
      90000n -
      50000n -
      11n,
    n.of(ME),
    'the lines add up to the balance'
  );
  void b;
  const calls = { ...n.calls };
  const before = d.rows(u).length;
  await d.M.round(true);
  assert.equal(d.rows(u).length, before);
  assert.equal(n.calls.eth_getLogs - calls.eth_getLogs, 0, 'no new block: nothing is asked twice');
});

test('traps planted in histories: false tokens, amounts of zero, dust, collectibles; nothing of it is shown as money', async () => {
  const n = network();
  n.mine(20);
  const d = desk(n);
  const u = d.add(ME);
  await d.M.round(true);
  const twin = `0x22${'0'.repeat(34)}2222`; // starts and ends like Paul's address
  n.tx({
    from: twin,
    to: FAKE,
    logs: [
      [FAKE, twin, ME, 5000n * E],
      [FAKE, ME, twin, 5000n * E],
      [USDC, ME, twin, 0n],
      [USDC, twin, ME, 3000n],
      [USDC, PAUL, ME, 1n, [zeroPadValue('0x07', 32)]],
    ],
  });
  n.give(twin, E);
  n.tx({ from: twin, to: ME, value: 1_000_000n });
  await d.M.round(true);
  const r = d.rows(u);
  assert.equal(r.length, 4);
  assert.ok(
    r.every((m) => !m.known),
    'all of it is kept apart'
  );
  assert.ok(!r.some((m) => m.raw === '0' || (m.symbol === 'USDC' && m.raw === '1')));
  assert.equal(d.got.length, 0);
  assert.equal(r.find((m) => m.token === FAKE).symbol, 'HYPERLINKhttpevi', 'the name a stranger chose is cleaned');
  assert.equal(clean('<img src=x>'), 'img srcx');
  assert.equal(clean('\u202eCDSU'), 'CDSU');
  assert.equal(clean('USD₮0'), 'USD0');
  // from someone of the address book, a small amount is what it says; a token this person bought themselves is not bait
  d.db.prepare('INSERT INTO contacts (user_id, address, label) VALUES (?, ?, ?)').run(u.id, PAUL, 'Paul');
  n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 3000n]] });
  const h = n.tx({ from: ME, to: ROUTER, input: '0x01', logs: [[FAKE, ROUTER, ME, 9n * E]], fee: 0n });
  d.sent(u, h, { kind: 'trade' });
  await d.M.round(true);
  assert.deepEqual(
    d
      .rows(u)
      .slice(-2)
      .map((m) => m.known),
    [1, 1]
  );
  // five cents are more than dust: they stay apart all the same when they come from a copy of somebody one knows, or pays; a real sum is money, whoever sends it
  const told = d.got.length;
  const shop2 = `0x333${'0'.repeat(34)}333`;
  const near = `0x222${'0'.repeat(33)}2222`;
  d.db
    .prepare("INSERT INTO transactions (user_id, chain_id, hash, recipient, kind, created_at) VALUES (?, 8453, ?, ?, 'send', 1)")
    .run(u.id, `0x${'5'.repeat(64)}`, SHOP);
  n.tx({ from: near, to: USDC, logs: [[USDC, near, ME, 50_000n]] });
  n.tx({ from: shop2, to: USDC, logs: [[USDC, shop2, ME, 60_000n]] });
  await d.M.round(true);
  assert.deepEqual(
    d
      .rows(u)
      .slice(-2)
      .map((m) => [m.raw, m.known]),
    [
      ['50000', 0],
      ['60000', 0],
    ]
  );
  assert.equal(d.got.length, told, 'nobody is told');
  n.tx({ from: near, to: USDC, logs: [[USDC, near, ME, 25_000_000n]] });
  n.tx({ from: A(0x44), to: USDC, logs: [[USDC, A(0x44), ME, 50_000n]] });
  await d.M.round(true);
  assert.deepEqual(
    d
      .rows(u)
      .slice(-2)
      .map((m) => m.known),
    [1, 1]
  );
  // a contract that calls itself USDC, bought by mistake: its name says what we know
  n.symbol = 'USDС';
  const other = A(0xfb);
  const h2 = n.tx({ from: ME, to: ROUTER, input: '0x01', logs: [[other, ROUTER, ME, 9n * E]], fee: 0n });
  d.sent(u, h2, { kind: 'trade' });
  await d.M.round(true);
  assert.deepEqual([d.rows(u).at(-1).symbol, d.rows(u).at(-1).usd], ['USDС (unverified)', null]);
});

test('nodes that refuse: only named tokens, few blocks at a time, no past, silence for an hour', async () => {
  for (const o of [{ named: true }, { range: 60 }, { named: true, range: 90, two: true }, { single: true }]) {
    // each network ends with the same history
    const n = network(o);
    n.mine(20);
    const d = desk(n);
    const u = d.add(ME);
    await d.M.round(true);
    n.give(PAUL, E);
    n.tx({ from: PAUL, to: ME, value: (5n * E) / 100n });
    n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 7_000_000n]] });
    n.mine(300);
    for (let i = 0; i < 6; i += 1) await d.M.round(true);
    assert.deepEqual(lines(d.rows(u)), [`in 0.05 ETH ${PAUL}`, `in 7 USDC ${PAUL}`], JSON.stringify(o));
  }
  // a token nobody named: found once it shows up in a wallet, with its past hours
  {
    const n = network({ named: true });
    n.mine(20);
    const other = A(0x77);
    let held = [];
    const d = desk(n, { held: () => held, facts: async (id, a) => (a === other ? { symbol: 'PEPE', decimals: 18 } : null) });
    const u = d.add(ME);
    await d.M.round(true);
    n.tx({ from: PAUL, to: other, logs: [[other, PAUL, ME, 4n * E]] });
    await d.M.round(true);
    assert.equal(d.rows(u).length, 0);
    held = [other];
    n.mine(2);
    await d.M.round(true);
    assert.deepEqual(lines(d.rows(u)), [`in 4 PEPE ${PAUL}`]);
  }
  // the network forgot the past: the sum is written, and said to be a sum
  {
    const n = network({ keep: 30 });
    n.mine(100);
    const d = desk(n);
    const u = d.add(ME);
    await d.M.round(true);
    n.give(PAUL, 9n * E);
    n.tx({ from: PAUL, to: ME, value: E });
    n.mine(200);
    n.tx({ from: PAUL, to: ME, value: E });
    await d.M.round(true);
    const r = d.rows(u);
    assert.equal(r.length, 1);
    assert.equal(r[0].pos, 'c-about');
    assert.equal(r[0].raw, String(2n * E));
    n.tx({ from: PAUL, to: ME, value: E });
    await d.M.round(true);
    assert.equal(d.rows(u)[1].pos, 'c-in');
  }
  // busy while the past was being read: nothing is guessed, it is read later
  {
    const n = network();
    n.mine(20);
    const d = desk(n);
    const u = d.add(ME);
    await d.M.round(true);
    n.give(PAUL, 9n * E);
    n.tx({ from: PAUL, to: ME, value: E });
    n.mine(8);
    const call = n.call;
    let k = 0;
    n.call = (c, m, p) => {
      if (m === 'eth_getBalance') {
        k += 1;
        if (k === 2) throw refuse('internal error', -32603);
      }
      return call(c, m, p);
    };
    await d.M.round(true);
    assert.equal(d.rows(u).length, 0);
    n.mine(1);
    await d.M.round(true);
    assert.deepEqual(
      d.rows(u).map((m) => m.pos),
      ['c-in']
    );
  }
  // "too many requests": a minute of rest for that node, the other one answers meanwhile
  {
    const n = network({ two: true });
    n.mine(20);
    const d = desk(n);
    const u = d.add(ME);
    await d.M.round(true);
    const call = n.call;
    let first = 0;
    n.call = (c, m, p) => {
      if (c.rpc === 'a') {
        first += 1;
        throw refuse('Too Many Requests', 429);
      }
      return call(c, m, p);
    };
    n.give(PAUL, 9n * E);
    n.tx({ from: PAUL, to: ME, value: E });
    await d.M.round(true);
    assert.equal(d.rows(u).length, 1);
    assert.equal(first, 1, 'asked once, then left alone');
    n.now += 61_000;
    n.mine(1);
    await d.M.round(true);
    assert.equal(first, 2);
  }
  // silent: nothing is lost if it comes back; after 45 minutes the hole is said
  {
    const n = network();
    n.mine(20);
    const d = desk(n);
    const u = d.add(ME);
    await d.M.round(true);
    n.give(PAUL, 9n * E);
    n.tx({ from: PAUL, to: ME, value: E });
    n.down = true;
    await d.M.round(true);
    n.down = false;
    await d.M.round(true);
    assert.equal(d.rows(u).length, 1);
    const call = n.call;
    n.call = (c, m, p) => {
      if (m === 'eth_getLogs') throw refuse('internal error', -32603);
      return call(c, m, p);
    };
    n.mine(5);
    await d.M.round(true);
    n.now += 46 * 60_000;
    await d.M.round(true);
    n.call = call;
    const st = d.M.state(8453);
    assert.equal(JSON.parse(st.holes).length, 1);
    assert.equal(st.block, n.head());
    n.tx({ from: PAUL, to: ME, value: E });
    await d.M.round(true);
    assert.equal(d.rows(u).length, 2);
  }
});

test('a new account: its first money is seen even if it comes within seconds; an old one starts with its own past; others stay out', async () => {
  const n = network();
  n.mine(4000);
  n.give(PAUL, 50n * E);
  const old = desk(n);
  const a = old.add(ME, { at: (n.t0 + 1000) * 1000 }); // opened long ago, before this history existed
  n.tx({ from: PAUL, to: ME, value: E });
  n.mine(500);
  n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 1_000_000n]] });
  n.mine(3000);
  const s0 = n.head();
  await old.M.round(true);
  await old.M.round(true);
  assert.deepEqual(lines(old.rows(a)), [`in 1 ETH ${PAUL}`, `in 1 USDC ${PAUL}`], 'the days since the account was opened are read once');
  assert.equal(old.M.state(8453).block, s0);
  assert.equal(old.got.length, 2);
  const you = A(0x44);
  n.mine(10);
  await old.M.round(true);
  const b = old.add(you);
  n.tx({ from: PAUL, to: you, value: 3n * E });
  n.mine(1);
  await old.M.round(true);
  assert.deepEqual(lines(old.rows(b)), [`in 3 ETH ${PAUL}`]);
  assert.equal(old.rows(a).length, 2);
  const twin = old.add(ME);
  n.tx({ from: PAUL, to: ME, value: E });
  await old.M.round(true);
  assert.equal(old.rows(a).length, 3);
  assert.equal(old.rows(twin).length, 1, 'two accounts with the same words both see it');
  // money that came and went back out while nobody looked: the balance is the same, the history is not
  {
    const z = A(0x55);
    const w = network();
    w.mine(50);
    const d = desk(w);
    w.give(z, 0n);
    w.give(PAUL, 9n * E);
    const u = d.add(z);
    await d.M.round(true);
    w.tx({ from: PAUL, to: z, value: E + 21000n });
    w.mine(900);
    w.tx({ from: z, to: SHOP, value: E, fee: 21000n });
    w.mine(900);
    assert.equal(w.of(z), 0n);
    await d.M.round(true);
    assert.deepEqual(
      d.rows(u).map((m) => [m.dir, m.raw]),
      [
        ['in', String(E + 21000n)],
        ['out', String(E)],
      ]
    );
  }
  // another program sends the exact fee, the tokens leave, and the coin ends as it was: all of it is there
  {
    const z = A(0x77);
    const w = network();
    w.mine(50);
    const d = desk(w);
    w.give(PAUL, 9n * E);
    w.give(z, 500n);
    w.mine(5);
    const u = d.add(z);
    await d.M.round(true);
    w.mine(5);
    w.tx({ from: PAUL, to: z, value: 2000000000000n });
    w.mine(5);
    w.tx({ from: z, to: USDC, fee: 2000000000000n, input: '0x01', logs: [[USDC, z, SHOP, 5_000_000n]] });
    w.mine(5);
    assert.equal(w.of(z), 500n);
    await d.M.round(true);
    assert.deepEqual(
      d
        .rows(u)
        .map((m) => [m.dir, m.symbol, m.raw])
        .sort(),
      [
        ['in', 'ETH', '2000000000000'],
        ['out', 'USDC', '5000000'],
      ]
    );
    assert.equal(d.db.prepare('SELECT raw FROM move_fees').get().raw, '2000000000000');
  }
  // the node is busy at the very moment someone new is looked at, twice: nothing of their first minutes is lost. And when one door is busy while the other forgets the past, the past is asked again
  for (const o of [{}, { two: true }]) {
    const w = network(o);
    w.mine(50);
    const d = desk(w);
    w.give(PAUL, 9n * E);
    d.add(SHOP);
    await d.M.round(true);
    w.mine(5);
    const z = A(0x66);
    const u = d.add(z);
    w.tx({ from: PAUL, to: z, value: E });
    w.mine(30);
    const real = w.call;
    let busy = 0;
    w.call = async (c, m, p, ms) => {
      if (/getBalance|getTransactionCount/.test(m) && p[1] !== 'latest' && Number(p[1]) < w.head()) {
        if (o.two && c.rpc === 'a') throw refuse('Archive requests require a personal token', -32000);
        if (busy < 4) {
          busy += 1;
          throw refuse('Too Many Requests', -32005);
        }
      }
      return real(c, m, p, ms);
    };
    await d.M.round(true);
    assert.equal(d.rows(u).length, 0);
    w.now += 61_000;
    w.mine(3);
    await d.M.round(true);
    w.now += 61_000;
    w.mine(3);
    await d.M.round(true);
    w.now += 61_000;
    w.mine(3);
    await d.M.round(true);
    assert.deepEqual(lines(d.rows(u)), [`in 1 ETH ${PAUL}`], JSON.stringify(o));
  }
  old.db.prepare('DELETE FROM users WHERE id = ?').run(a.id);
  for (const t of ['moves', 'move_fees', 'follow_coins', 'follow_wallets'])
    assert.equal(old.db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE user_id = ?`).get(a.id).n, 0, `${t}: an account deleted leaves nothing`);
});

test('Solana: a payment, a token and the deposit that opens its account, a swap, dust; read once, oldest first', async () => {
  const kp = SOL.fromSeed(Buffer.alloc(64, 7));
  const pal = SOL.fromSeed(Buffer.alloc(64, 9)).address;
  const me = kp.address;
  const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const ata = SOL.tokenAccountOf(me, MINT, SOL.TOKEN_PROGRAM);
  const palAta = SOL.tokenAccountOf(pal, MINT, SOL.TOKEN_PROGRAM);
  const G = 1_000_000_000;
  const tok = (i, owner, amount, mint = MINT) => ({ accountIndex: i, mint, owner, uiTokenAmount: { decimals: 6, amount: String(amount) } });
  const txs = {
    s1: {
      kind: 1,
      blockTime: 1_790_000_100,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5 * G, 0],
        postBalances: [3 * G - 5000, 2 * G],
        preTokenBalances: [],
        postTokenBalances: [],
      },
      transaction: { message: { accountKeys: [{ pubkey: pal }, { pubkey: me }] } },
    },
    s2: {
      blockTime: 1_790_000_200,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [2 * G, 2039280, 0, 1],
        postBalances: [2 * G - 5000 - 2039280, 2039280, 2039280, 1],
        preTokenBalances: [tok(1, me, 9_000_000)],
        postTokenBalances: [tok(1, me, 4_000_000), tok(2, pal, 5_000_000)],
      },
      transaction: { message: { accountKeys: [{ pubkey: me }, { pubkey: ata }, { pubkey: palAta }, { pubkey: MINT }] } },
    },
    s3: {
      blockTime: 1_790_000_300,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [G, 2039280, 50 * G, 2039280],
        postBalances: [G - 5000 - 1_000_000, 2039280, 50 * G + 1_000_000, 2039280],
        preTokenBalances: [tok(1, me, 4_000_000), tok(3, pal, 9_000_000)],
        postTokenBalances: [tok(1, me, 4_100_000), tok(3, pal, 8_900_000)],
      },
      transaction: { message: { accountKeys: [{ pubkey: me }, { pubkey: ata }, { pubkey: pal }, { pubkey: palAta }] } },
    },
    s4: {
      blockTime: 1_790_000_400,
      meta: { err: null, fee: 5000, preBalances: [G, G], postBalances: [G - 5001, G + 1], preTokenBalances: [], postTokenBalances: [] },
      transaction: { message: { accountKeys: [{ pubkey: pal }, { pubkey: me }] } },
    },
    s5: {
      blockTime: 1_790_000_500,
      meta: { err: { X: 1 }, fee: 5000, preBalances: [G, 1], postBalances: [G - 5000, 1], preTokenBalances: [], postTokenBalances: [] },
      transaction: { message: { accountKeys: [{ pubkey: me }, { pubkey: pal }] } },
    },
  };
  const order = ['s1', 's2', 's3', 's4', 's5'];
  let shown = 4;
  let asked = 0;
  const list = (until) => {
    const l = order
      .slice(0, shown)
      .reverse()
      .map((x) => ({ signature: x, slot: order.indexOf(x), blockTime: txs[x].blockTime }));
    const i = l.findIndex((x) => x.signature === until);
    return i < 0 ? l : l.slice(0, i);
  };
  const RPC = {
    call: async (c, m, p) => {
      if (m === 'getTokenAccountsByOwner') return { value: p[1].programId === SOL.TOKEN_PROGRAM ? [{ pubkey: ata }] : [] };
      if (m === 'getSignaturesForAddress')
        return p[0] === ata ? list(p[1].until).filter((x) => ['s2', 's3'].includes(x.signature)) : list(p[1].until);
      if (m === 'getTransaction') {
        asked += 1;
        if ((txs[p[0]].kind || 0) > p[1].maxSupportedTransactionVersion)
          throw refuse(
            `Transaction version (${txs[p[0]].kind}) is not supported by the requesting client. Please try the request again with the following configuration parameter: "maxSupportedTransactionVersion": ${txs[p[0]].kind}`,
            -32015
          );
        if (txs[p[0]].hide) throw refuse('Internal error', -32603);
        return txs[p[0]];
      }
      if (m === 'getMultipleAccounts') return { value: p[0].map(() => ({ lamports: shown, data: ['A'.repeat(200)] })) };
      throw new Error(m);
    },
  };
  const db = open(':memory:');
  const id = Number(
    db
      .prepare(
        "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, sol_address) VALUES ('a@x.io', 's', 'h', ?, '{}', 1, 1, ?)"
      )
      .run(ME, me).lastInsertRowid
  );
  let time = 1_790_000_600_000;
  const got = [];
  const M = makeMoves({
    db,
    RPC,
    nets: () => [],
    beat: 0,
    solana: { id: 501, name: 'Solana', symbol: 'SOL', rpc: 's', tokens: [{ symbol: 'USDC', mint: MINT, decimals: 6 }] },
    priceNow: async () => 100,
    onIn: async (u, m) => {
      got.push(m.symbol);
    },
    now: () => time,
  });
  await M.round(true);
  const rows = () => db.prepare('SELECT * FROM moves WHERE user_id = ? ORDER BY at, id').all(id);
  assert.deepEqual(
    rows().map((m) => `${m.hash} ${m.dir} ${H.plain(m.raw, m.decimals)} ${m.symbol} ${m.known}`),
    ['s1 in 2 SOL 1', 's2 out 5 USDC 1', 's3 in 0.1 USDC 1', 's3 out 0.001 SOL 1', 's4 in 0.000000001 SOL 0']
  );
  assert.equal(rows()[1].who, pal);
  assert.equal(rows()[0].who, pal);
  assert.deepEqual(
    db
      .prepare('SELECT hash, raw FROM move_fees ORDER BY hash')
      .all()
      .map((r) => [r.hash, r.raw]),
    [
      ['s2', String(5000 + 2039280)],
      ['s3', '5000'],
    ],
    'opening the account of someone is a cost, said as such'
  );
  assert.deepEqual(got, ['SOL']);
  assert.equal(asked, 4);
  time += 60_000;
  await M.round(true);
  assert.equal(asked, 4, 'nothing changed: nothing is read');
  shown = 5;
  await M.round(true);
  assert.equal(asked, 5);
  assert.equal(rows().length, 5, 'a failed one moves nothing');
  await M.wallet(M.user(id), 'sol');
  assert.equal(asked, 5);
});

test('Solana: kinds of transactions to come, and one that no node shows: the rest is still read', async () => {
  const kp = SOL.fromSeed(Buffer.alloc(64, 7));
  const pal = SOL.fromSeed(Buffer.alloc(64, 9)).address;
  const me = kp.address;
  const G = 1_000_000_000;
  const pay = (time, sol, more = {}) => ({
    blockTime: time,
    meta: {
      err: null,
      fee: 5000,
      preBalances: [50 * G, 0],
      postBalances: [50 * G - sol * G - 5000, sol * G],
      preTokenBalances: [],
      postTokenBalances: [],
    },
    transaction: { message: { accountKeys: [{ pubkey: pal }, { pubkey: me }] } },
    ...more,
  });
  const txs = { a: pay(1_790_000_100, 1), b: pay(1_790_000_200, 2, { hide: true }), c: pay(1_790_000_300, 3, { kind: 7 }) };
  const order = ['a', 'b', 'c'];
  const asked = [];
  const RPC = {
    call: async (c, m, p) => {
      if (m === 'getTokenAccountsByOwner') return { value: [] };
      if (m === 'getSignaturesForAddress') {
        const l = [...order].reverse().map((x) => ({ signature: x, slot: order.indexOf(x), blockTime: txs[x].blockTime }));
        const i = l.findIndex((x) => x.signature === p[1].until);
        return i < 0 ? l : l.slice(0, i);
      }
      if (m === 'getTransaction') {
        asked.push(p[1].maxSupportedTransactionVersion);
        const x = txs[p[0]];
        if ((x.kind || 0) > p[1].maxSupportedTransactionVersion)
          throw refuse(`Transaction version (${x.kind}) is not supported by the requesting client. Please try the request again`, -32015);
        if (x.hide) throw refuse('Internal error', -32603);
        return x;
      }
      throw new Error(m);
    },
  };
  const db = open(':memory:');
  const id = Number(
    db
      .prepare(
        "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, sol_address) VALUES ('a@x.io', 's', 'h', ?, '{}', 1, 1, ?)"
      )
      .run(ME, me).lastInsertRowid
  );
  let time = 1_790_000_600_000;
  const M = makeMoves({
    db,
    RPC,
    nets: () => [],
    beat: 0,
    solana: { id: 501, name: 'Solana', symbol: 'SOL', rpc: 's', tokens: [] },
    priceNow: async () => 100,
    dayPrice: async () => 100,
    now: () => time,
  });
  const u = M.user(id);
  const rows = () =>
    db
      .prepare('SELECT hash FROM moves WHERE user_id = ? ORDER BY at')
      .all(id)
      .map((r) => r.hash);
  await M.wallet(u, 'sol', true);
  assert.ok(asked.includes(7), 'the kind that the node names is asked for');
  assert.deepEqual(rows(), ['a', 'c'], 'what can be read is written at once');
  let n = asked.length;
  time += 40_000;
  await M.wallet(u, 'sol', true);
  assert.equal(asked.length, n + 1, 'only the missing one, at each look for five minutes');
  time += 6 * 60_000;
  await M.wallet(u, 'sol', true);
  n = asked.length;
  time += 60_000;
  await M.wallet(u, 'sol', true);
  assert.equal(asked.length, n, 'then every ten minutes');
  assert.deepEqual(M.missed(id), []);
  // a day later nobody shows it: left out, and said. A payment that a node shows a moment late is there at the next look, by itself, also after a restart
  time += 25 * 3600_000;
  await M.wallet(u, 'sol', true);
  assert.deepEqual(rows(), ['a', 'c']);
  assert.match(M.faults.get(501).why, /left out b/, 'the admin can see it');
  assert.deepEqual(M.missed(id), [[1_790_000_140_000, 1_790_000_260_000, 501]]);
  n = asked.length;
  time += 3600_000;
  await M.wallet(u, 'sol', true);
  assert.equal(asked.length, n, 'never asked again');
  txs.d = pay(Math.floor(time / 1000), 4, { hide: true });
  order.push('d');
  await M.wallet(u, 'sol', true);
  assert.equal(rows().length, 2);
  txs.d.hide = false;
  const M2 = makeMoves({
    db,
    RPC,
    nets: () => [],
    beat: 0,
    solana: { id: 501, name: 'Solana', symbol: 'SOL', rpc: 's', tokens: [] },
    priceNow: async () => 100,
    dayPrice: async () => 100,
    now: () => time,
  });
  time += 40_000;
  await M2.round(true);
  assert.deepEqual(rows(), ['a', 'c', 'd']);
  // the node in trouble for all of them: nothing is marked as read
  for (let k = 0; k < 12; k += 1) {
    txs[`e${k}`] = pay(Math.floor(time / 1000) + k, 1, { hide: true });
    order.push(`e${k}`);
  }
  time += 60_000;
  await assert.rejects(M2.wallet(u, 'sol', true));
  for (let k = 0; k < 12; k += 1) txs[`e${k}`].hide = false;
  time += 60_000;
  await M2.round(true);
  await M2.wallet(u, 'sol', true);
  assert.equal(rows().length, 15);
});

test('Bitcoin: seen before its first confirmation, then confirmed; one that was replaced disappears', async () => {
  const me = 'bc1qmine';
  const x = (txid, ins, outs, fee, time) => ({
    txid,
    fee,
    vin: ins.map(([a, v]) => ({ prevout: { scriptpubkey_address: a, value: v } })),
    vout: outs.map(([a, v]) => ({ scriptpubkey_address: a, value: v })),
    status: time ? { confirmed: true, block_time: time } : { confirmed: false },
  });
  const h = (c) => c.repeat(64);
  let list = [
    x(
      h('a'),
      [['bc1qpaul', 60_000]],
      [
        [me, 50_000],
        ['bc1qpaul', 9_000],
      ],
      1000,
      0
    ),
    x(h('b'), [['bc1qeve', 9000]], [[me, 8000]], 1000, 0),
  ];
  const db = open(':memory:');
  const id = Number(
    db
      .prepare(
        "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, btc_address) VALUES ('a@x.io', 's', 'h', ?, '{}', 1, 1, ?)"
      )
      .run(ME, me).lastInsertRowid
  );
  let time = 1_790_000_000_000;
  const got = [];
  const M = makeMoves({
    db,
    RPC: {},
    nets: () => [],
    bitcoin: { id: 20000000000001, name: 'Bitcoin', symbol: 'BTC' },
    btcApi: { txs: async () => list },
    priceNow: async () => 50_000,
    onIn: async (u, m) => {
      got.push([String(m.raw), m.ok]);
    },
    now: () => time,
  });
  await M.round(true);
  const rows = () =>
    db
      .prepare('SELECT hash, dir, raw, ok, at FROM moves WHERE user_id = ? ORDER BY hash')
      .all(id)
      .map((r) => [r.hash[0], r.dir, r.raw, r.ok]);
  assert.deepEqual(rows(), [
    ['a', 'in', '50000', 0],
    ['b', 'in', '8000', 0],
  ]);
  assert.deepEqual(
    got.map((g) => g[1]),
    [false, false]
  );
  time += 11 * 60_000;
  list = [
    x(
      h('c'),
      [[me, 50_000]],
      [
        ['bc1qshop', 30_000],
        [me, 19_500],
      ],
      500,
      1_790_000_500
    ),
    x(
      h('a'),
      [['bc1qpaul', 60_000]],
      [
        [me, 50_000],
        ['bc1qpaul', 9_000],
      ],
      1000,
      1_790_000_400
    ),
  ];
  await M.round(true);
  assert.deepEqual(rows(), [
    ['a', 'in', '50000', 1],
    ['c', 'out', '30000', 1],
  ]);
  assert.equal(got.length, 2, 'told once');
  assert.equal(db.prepare('SELECT raw FROM move_fees').get().raw, '500');
  assert.equal(db.prepare("SELECT at FROM moves WHERE hash LIKE 'a%'").get().at, 1_790_000_400_000, 'the time of the network');
  time += 60_000;
  list = [
    x(
      h('d'),
      [
        [me, 19_500],
        ['bc1qother', 900_000],
      ],
      [['bc1qshop', 910_000]],
      9500,
      1_790_000_600
    ),
    ...list,
  ];
  await M.wallet(M.user(id), 'btc', true);
  assert.deepEqual(
    rows().at(-1),
    ['d', 'out', '19500', 1],
    'paid together with another address: what left this one, without a fee nobody can share out'
  );
  assert.equal(db.prepare('SELECT COUNT(*) n FROM move_fees').get().n, 1);
});

test("the page and the file: names, dollars, searches, pages, only one's own; a formula hidden in a name stays text", async (t) => {
  const n = network({ symbol: 'EVIL' });
  n.mine(20);
  const d = desk(n);
  const u = d.add(ME);
  const v = d.add(PAUL);
  await d.M.round(true);
  n.give(PAUL, 50n * E);
  for (let i = 0; i < 70; i += 1) n.tx({ from: PAUL, to: ME, value: E / 100n, same: i % 3 === 1 });
  const h = n.tx({ from: ME, to: USDC, input: '0x01', fee: 21000n, logs: [[USDC, ME, SHOP, 12_500_000n]] });
  d.sent(u, h, { kind: 'token', token: USDC, amount: 12_500_000n });
  n.tx({ from: SHOP, to: FAKE, logs: [[FAKE, SHOP, ME, E]] });
  await d.M.round(true);
  await d.M.round(true);
  d.db.prepare('INSERT INTO contacts (user_id, address, label) VALUES (?, ?, ?)').run(u.id, SHOP, '=cmd|"/C calc"!A0');
  d.db.prepare('INSERT INTO contacts (user_id, address, label) VALUES (?, ?, ?)').run(u.id, PAUL, 'Paul');
  const pend = `0x${'e'.repeat(64)}`;
  d.sent(u, pend, { kind: 'native', amount: E, to: SHOP });
  const app = express();
  app.use(express.json());
  const me = { u };
  const need = (req, res, next) => {
    req.user = me.u;
    next();
  };
  H.mountHistory(app, {
    db: d.db,
    needUser: need,
    fail: (r, s, m) => r.status(s).json({ error: m }),
    limiter: S.limiter,
    moves: d.M,
    chains: [d.chain],
    chainFor: () => d.chain,
    now: () => d.clock.t,
  });
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  t.after(() => srv.close());
  const get = async (p) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`);
    const x = await r.text();
    return p.includes('file') ? { r, x } : JSON.parse(x);
  };
  const seen = [];
  let next = '';
  let pages = 0;
  do {
    const r = await get(`/api/history?limit=20${next ? `&before=${encodeURIComponent(next)}` : ''}`);
    seen.push(...r.entries);
    next = r.next;
    pages += 1;
  } while (next && pages < 20);
  assert.equal(seen.length, 72, 'every operation once, also those of the same second');
  assert.equal(new Set(seen.map((e) => e.key)).size, 72);
  assert.equal(seen[0].status, 'pending');
  assert.ok(seen.every((e, i) => !i || e.at <= seen[i - 1].at));
  const first = await get('/api/history?limit=5');
  assert.equal(first.hidden, 1);
  const out = first.entries.find((e) => e.hash === h);
  assert.deepEqual(
    [out.kind, out.moves[0].amount, out.moves[0].symbol, out.usd, out.who.kind, out.fee.amount],
    ['out', '12.5', 'USDC', 12.5, 'contact', '0.000000000000021']
  );
  assert.equal((await get('/api/history?kind=in&q=paul&limit=50')).entries.length, 50);
  assert.equal((await get('/api/history?kind=out')).entries.length, 2);
  assert.equal((await get('/api/history?q=nothing')).entries.length, 0);
  assert.equal((await get('/api/history?hidden=1&limit=50')).entries.filter((e) => e.hidden).length, 1);
  assert.equal((await get('/api/history?before=1;DROP&limit=999')).entries.length, 50);
  me.u = v;
  const his = await get('/api/history?limit=50');
  assert.ok(his.entries.every((e) => e.kind === 'out'));
  me.u = u;
  const year = new Date(d.clock.t).getUTCFullYear();
  const f = await get(`/api/history/file?year=${year}`);
  assert.equal(f.r.headers.get('content-disposition'), `attachment; filename="fort-wallet-${year}.csv"`);
  const l = f.x.trim().split('\r\n');
  assert.equal(l.length, 72, 'a title and 71 operations: what is not confirmed is not written');
  const row = l.find((x) => x.includes(h));
  assert.match(row, /"Sent",12\.5,"USDC",,"",0\.000000000000021,"ETH",12\.50,0\.00,"Base","'=cmd\|""\/C calc""!A0"/);
  assert.ok(!f.x.includes('EVIL'));
  const eu = await get(`/api/history/file?year=${year}&format=european`);
  assert.match(eu.x, /"Sent";12,5;"USDC"/);
  assert.equal((await get('/api/history/file?year=abc')).r.status, 400);
  assert.equal((await get('/api/history/file?year=2019')).x.trim().split('\r\n').length, 1);
});
test('the price of a past day is asked once, and never invented', async () => {
  const db = open(':memory:');
  let n = 0;
  let up = true;
  const f = async (u) => {
    n += 1;
    assert.match(u, /^https:\/\/api\.coinbase\.com\/v2\/prices\/ETH-USD\/spot\?date=2026-12-20$/);
    return { ok: up, json: async () => (up ? { data: { amount: '1562.99' } } : {}) };
  };
  const at = Date.UTC(2026, 11, 20, 15);
  const day = H.makeDayPrice({ db, fetchImpl: f, now: () => at + 86_400_000 });
  assert.deepEqual(await Promise.all([day('ETH', at), day('ETH', at + 1000)]), [1562.99, 1562.99]);
  assert.equal(await day('ETH', at), 1562.99);
  assert.equal(n, 1);
  assert.equal(await day('EVIL', at), null);
  assert.equal(await day('ETH', NaN), null);
  db.exec('DELETE FROM day_prices');
  up = false;
  assert.equal(await day('ETH', at), null);
  assert.equal(await day('ETH', at), null);
  assert.equal(n, 2);
});
test('thousands of false lines sent for a few cents: the real money is still read, few are kept, nobody is asked their price', async () => {
  const n = network();
  n.mine(20);
  const d = desk(n);
  const u = d.add(ME);
  const other = d.add(PAUL);
  await d.M.round(true);
  const calls = n.calls.eth_call || 0;
  const bait = Array.from({ length: 60 }, (_, i) => `0x${(0xee0000 + i).toString(16).padStart(40, '0')}`);
  n.tx({ from: SHOP, to: FAKE, logs: Array.from({ length: 6000 }, (_, i) => [bait[i % bait.length], SHOP, ME, BigInt(i + 1) * E]) });
  const pay = n.tx({
    from: SHOP,
    to: USDC,
    logs: [
      [USDC, SHOP, ME, 25_000_000n],
      [USDC, SHOP, PAUL, 7_000_000n],
    ],
  });
  const own = n.tx({ from: ME, to: ROUTER, input: '0x01', logs: [[bait[59], ROUTER, ME, 9n * E]], fee: 0n });
  d.sent(u, own, { kind: 'trade' });
  let longest = 0;
  let last = Date.now();
  const beat = setInterval(() => {
    longest = Math.max(longest, Date.now() - last);
    last = Date.now();
  }, 5);
  await d.M.round(true);
  clearInterval(beat);
  const rows = d.rows(u);
  assert.equal(rows.filter((m) => !m.known).length, 300, 'a bounded number is kept');
  assert.ok(
    rows.some((m) => m.hash === pay && m.known && m.raw === '25000000'),
    'the real payment is there'
  );
  assert.ok(
    rows.some((m) => m.hash === own && m.known),
    'and what this person did themselves'
  );
  assert.equal(d.rows(other).filter((m) => m.known).length, 1, 'and the others are read as usual');
  assert.ok((n.calls.eth_call || 0) - calls < 200, `the nodes are left alone (${(n.calls.eth_call || 0) - calls})`);
  assert.ok(longest < 700, `the site keeps answering (${longest} ms)`);
  assert.equal(d.got.length, 2, 'one message each, for the real money');
  assert.ok(
    d.asked.every((t) => !bait.slice(0, 59).includes(t)),
    'no price is asked for them'
  );
  await d.M.round(true);
  assert.equal(d.rows(u).filter((m) => !m.known).length, 300);
});

test('an account opened with the address of an exchange: left aside, for longer each time; the others are read as if it were not there', async () => {
  const n = network({ most: 400 });
  n.mine(20);
  const d = desk(n);
  const big = d.add(SHOP);
  const u = d.add(ME);
  await d.M.round(true);
  n.give(PAUL, 900n * E);
  const rush = (k) => {
    for (let i = 0; i < k; i += 1) n.tx({ from: PAUL, to: USDC, logs: Array.from({ length: 100 }, () => [USDC, PAUL, SHOP, 5_000_000n]) });
  };
  rush(15);
  n.tx({ from: PAUL, to: ME, value: E });
  n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 9_000_000n]] });
  n.mine(5);
  for (let i = 0; i < 5; i += 1) await d.M.round(true);
  assert.deepEqual(lines(d.rows(u)), [`in 1 ETH ${PAUL}`, `in 9 USDC ${PAUL}`]);
  assert.equal(d.rows(big).length, 1000, 'no more than a day of a very active person');
  const [g] = d.M.missed(big.id);
  assert.equal(g[2], 0);
  assert.ok(g[1] - d.clock.t > 59 * 60_000 && g[1] - d.clock.t <= 60 * 60_000, 'an hour');
  assert.equal(d.M.aside(), 1);
  assert.deepEqual(d.M.missed(u.id), []);
  {
    const w = network();
    w.mine(20);
    const x = desk(w);
    x.add(SHOP);
    x.add(ME);
    await x.M.round(true);
    const k = w.calls.eth_getBlockByNumber || 0;
    for (let i = 0; i < 40; i += 1) w.tx({ from: PAUL, to: USDC, logs: Array.from({ length: 100 }, () => [USDC, PAUL, SHOP, 5_000_000n]) });
    await x.M.round(true);
    assert.equal(x.M.aside(), 1);
    assert.ok(
      w.calls.eth_getBlockByNumber - k < 16,
      `the time of what is left aside is not asked (${w.calls.eth_getBlockByNumber - k} for 40 blocks)`
    );
  }
  rush(12);
  n.tx({ from: PAUL, to: ME, value: E });
  await d.M.round(true);
  assert.equal(d.rows(big).length, 1000, 'nothing is read during that hour');
  assert.equal(d.rows(u).length, 3);
  // its hour is over: read again, from now and not from where it was left; still a crowd: two hours, then four
  const calls = () => (n.calls.eth_getBalance || 0) + (n.calls.eth_getTransactionCount || 0);
  n.now += 61 * 60_000;
  n.tx({ from: PAUL, to: SHOP, value: 3n * E });
  await d.M.round(true);
  assert.equal(d.M.aside(), 0);
  n.tx({ from: PAUL, to: SHOP, value: 2n * E });
  await d.M.round(true);
  assert.deepEqual(lines(d.rows(big)).slice(1000), [`in 3 ETH ${PAUL}`, `in 2 ETH ${PAUL}`]);
  for (const hours of [2, 4]) {
    const k = calls();
    rush(12);
    await d.M.round(true);
    assert.equal(d.M.aside(), 1);
    const l = d.M.missed(big.id).at(-1);
    assert.ok(l[1] - d.clock.t > (hours - 0.1) * 3600_000 && l[1] - d.clock.t <= hours * 3600_000, `${hours} hours`);
    assert.ok(calls() - k < 20, 'and it costs little');
    n.now += hours * 3600_000 + 1000;
    await d.M.round(true);
    assert.equal(d.M.aside(), 0);
  }
  assert.equal(d.M.missed(big.id).length, 1, 'said in one line');
  assert.equal(d.db.prepare('SELECT COUNT(*) n FROM follow_busy').get().n, 1);
  {
    const again = makeMoves({ db: d.db, RPC: n, nets: () => [], now: () => d.clock.t });
    assert.equal(again.missed(big.id).length, 1, 'still known after a restart');
  }
  // alone on the server, it does not hold anything either; and an account deleted meanwhile breaks nothing
  {
    const w = network();
    w.mine(20);
    const x = desk(w);
    const only = x.add(SHOP);
    await x.M.round(true);
    for (let i = 0; i < 12; i += 1) w.tx({ from: PAUL, to: USDC, logs: Array.from({ length: 100 }, () => [USDC, PAUL, SHOP, 5_000_000n]) });
    await x.M.round(true);
    assert.equal(x.M.aside(), 1);
    w.mine(50);
    await x.M.round(true);
    assert.equal(x.M.state(8453).block, w.head());
    x.db.prepare('DELETE FROM users WHERE id = ?').run(only.id);
    w.now += 2 * 3600_000;
    await x.M.round(true);
    assert.equal(x.M.missed(only.id).length, 1);
    assert.equal(x.db.prepare('SELECT COUNT(*) n FROM follow_busy').get().n, 0);
  }
});

test('one unit sent at every block for a few cents: the reading is not held, a real payment in the middle is still written, and it is said', async () => {
  const n = network();
  n.mine(20);
  n.give(PAUL, 900n * E);
  n.give(SHOP, E);
  const d = desk(n);
  const u = d.add(ME);
  const v = d.add(A(0x44));
  await d.M.round(true);
  const spam = (k) => {
    for (let i = 0; i < k; i += 1) n.tx({ from: SHOP, to: ME, value: 1n });
  };
  const calls = () => (n.calls.eth_getBalance || 0) + (n.calls.eth_getTransactionCount || 0);
  spam(100);
  n.tx({ from: PAUL, to: ME, value: E });
  spam(100);
  n.tx({ from: PAUL, to: A(0x44), value: 2n * E });
  await d.M.round(true);
  assert.deepEqual(lines(d.rows(v)), [`in 2 ETH ${PAUL}`]);
  assert.deepEqual(
    d.rows(u).map((m) => [m.pos, m.raw, m.known]),
    [['c-about', String(E + 200n), 1]]
  );
  assert.deepEqual(
    d.M.missed(u.id).map((g) => g[2]),
    [8453]
  );
  for (let i = 0; i < 5; i += 1) {
    const k = calls();
    spam(80);
    await d.M.round(true);
    assert.ok(calls() - k < 6, `it goes on: it costs nothing more (${calls() - k})`);
  }
  assert.equal(d.rows(u).filter((m) => m.known).length, 1);
  assert.equal(d.M.missed(u.id).length, 1);
  assert.equal(d.M.aside(), 0);
  n.now += 11 * 60_000;
  n.tx({ from: PAUL, to: ME, value: E });
  await d.M.round(true);
  assert.deepEqual([d.rows(u).at(-1).pos, d.rows(u).at(-1).who], ['c-in', PAUL], 'over: each movement again');
});

test('a network that forgets within the hour, a node one block late, and forty-five people paid at once', async () => {
  {
    const n = network({ named: true, logsKeep: 3000, keep: 200 });
    n.mine(20_000);
    n.give(PAUL, 900n * E);
    const d = desk(n);
    const u = d.add(ME, { at: (n.t0 + 2000) * 1000 });
    n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 1_000_000n]] });
    n.mine(9000);
    n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 2_000_000n]] });
    n.mine(500);
    await d.M.round(true); // opened five hours before: read at once from where the network still knows
    assert.deepEqual(lines(d.rows(u)), [`in 2 USDC ${PAUL}`]);
    const [h] = JSON.parse(d.M.state(8453).holes);
    assert.equal(h[0], u.created_at);
    assert.ok(h[1] <= d.clock.t - 500_000 && h[1] >= d.clock.t - 3000_000, 'what is missing is said, to the block');
    assert.deepEqual(
      d.M.missed(u.id).map((g) => [g[0], g[2]]),
      [[u.created_at, 8453]],
      'and the coin, of which it knows even less'
    );
    n.tx({ from: PAUL, to: ME, value: E });
    await d.M.round(true);
    assert.equal(d.rows(u).length, 2);
  }
  {
    const n = network();
    n.mine(20);
    const d = desk(n);
    const u = d.add(ME);
    await d.M.round(true);
    n.give(PAUL, 9n * E);
    n.mine(300);
    n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 1_000_000n]] });
    const call = n.call;
    n.call = (c, m, p) => {
      if (m === 'eth_getLogs') throw refuse('block not available');
      return call(c, m, p);
    };
    await d.M.round(true);
    n.call = call;
    await d.M.round(true);
    assert.equal(d.rows(u).length, 1, 'nothing is given up for a moment of trouble');
    assert.equal(JSON.parse(d.M.state(8453).holes).length, 0);
  }
  for (const o of [{}, { single: true }]) {
    const n = network(o);
    n.mine(20);
    n.give(PAUL, 900n * E);
    const d = desk(n);
    const all = Array.from({ length: 95 }, (_, i) => d.add(`0x${(0xabc000 + i).toString(16).padStart(40, '0')}`));
    await d.M.round(true);
    await d.M.round(true);
    await d.M.round(true);
    for (let r = 0; r < 4; r += 1) {
      for (const u of all.slice(0, 45)) n.tx({ from: PAUL, to: u.address, value: E / 100n });
      if (r === 0) n.tx({ from: PAUL, to: all[94].address, value: E });
      await d.M.round(true);
    }
    assert.deepEqual(lines(d.rows(all[94])), [`in 1 ETH ${PAUL}`], 'the last one is not always the last');
    for (let i = 0; i < 4; i += 1) {
      n.mine(1);
      await d.M.round(true);
    }
    assert.deepEqual([...new Set(all.slice(0, 45).map((u) => d.rows(u).length))], [4]);
  }
});

test('a past that takes several looks to read, with a node that is often tired: nothing is lost, its questions stay as wide, and what nobody could read is said in few words', async (t) => {
  // the first payment came just after the account was opened; the reading reaches today only at the fifth look
  {
    const n = network({ range: 60 });
    n.mine(2000);
    n.give(PAUL, 900n * E);
    const d = desk(n);
    const u = d.add(ME, { at: (n.t0 + 2000) * 1000 });
    n.mine(100);
    n.tx({ from: PAUL, to: ME, value: E });
    n.mine(4000);
    let looks = 0;
    while (looks < 20 && (!d.M.state(8453) || d.M.state(8453).block < n.head())) {
      looks += 1;
      await d.M.round(true);
    }
    assert.ok(looks > 2, `${looks} looks`);
    assert.deepEqual(lines(d.rows(u)), [`in 1 ETH ${PAUL}`], 'the coin of the first day too');
    assert.deepEqual(d.M.missed(u.id), []);
    assert.deepEqual(JSON.parse(d.M.state(8453).holes), []);
  }
  // one question in twelve is refused: "too many requests" is not "too many blocks"
  {
    const n = network();
    n.mine(50_000);
    n.give(PAUL, 900n * E);
    const d = desk(n);
    const u = d.add(ME, { at: (n.t0 + 2000) * 1000 });
    n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 1_000_000n]] });
    const call = n.call;
    let k = 0;
    n.call = (c, m, p) => {
      k += 1;
      if (k % 12 === 0) throw refuse('Too Many Requests', 429);
      return call(c, m, p);
    };
    let looks = 0;
    while (looks < 40 && (!d.M.state(8453) || d.M.state(8453).block < n.head())) {
      looks += 1;
      await d.M.round(true);
      n.now += 40_000;
    }
    assert.ok(looks < 8, `${looks} looks`);
    assert.ok(n.calls.eth_getLogs < 40, `${n.calls.eth_getLogs} questions for 48,000 blocks`);
    assert.deepEqual(lines(d.rows(u)), [`in 1 USDC ${PAUL}`]);
  }
  // a node a few blocks late, or in trouble: asked again, and the questions stay as wide
  for (const trouble of ['block range extends beyond current head block', 'internal error']) {
    const n = network({ named: true });
    n.mine(200);
    n.give(PAUL, 900n * E);
    const d = desk(n);
    const u = d.add(ME);
    await d.M.round(true);
    const call = n.call;
    for (let i = 0; i < 6; i += 1) {
      n.tx({ from: PAUL, to: USDC, logs: [[USDC, PAUL, ME, 1_000_000n]] });
      n.mine(300);
      n.call = (c, m, p) => {
        if (m === 'eth_getLogs') throw refuse(trouble);
        return call(c, m, p);
      };
      await d.M.round(true);
      n.call = call;
    }
    const k = n.calls.eth_getLogs;
    await d.M.round(true);
    assert.ok(n.calls.eth_getLogs - k <= 6, `${n.calls.eth_getLogs - k} questions`);
    assert.equal(d.rows(u).length, 6);
    assert.deepEqual(JSON.parse(d.M.state(8453).holes), []);
  }
  // where only named tokens are answered: someone who follows two hundred tokens does not push out the one of another person
  {
    const n = network({ named: true });
    n.mine(20);
    const PEPE = A(0x77);
    const d = desk(n, { facts: async (id, a) => (a === PEPE ? { symbol: 'PEPE', decimals: 18 } : null) });
    const u = d.add(ME);
    const v = d.add(SHOP);
    const w = d.db.prepare('INSERT INTO watched_tokens (user_id, chain_id, token, symbol, decimals) VALUES (?, 8453, ?, ?, 18)');
    w.run(u.id, PEPE, 'PEPE');
    for (let i = 0; i < 200; i += 1) w.run(v.id, `0x${(0xddd000 + i).toString(16).padStart(40, '0')}`, `T${i}`);
    await d.M.round(true);
    n.tx({ from: PAUL, to: PEPE, logs: [[PEPE, PAUL, ME, 4n * E]] });
    await d.M.round(true);
    assert.deepEqual(lines(d.rows(u)), [`in 4 PEPE ${PAUL}`]);
  }
  // on the page: a network that could not be read is one sentence, and networks that miss the same hours are together
  const n = network();
  n.mine(20);
  const d = desk(n);
  const u = d.add(ME, { at: 1000 });
  const app = express();
  const T0 = d.clock.t;
  const H1 = 3600_000;
  const names = { 1: 'Ethereum', 56: 'BNB Chain', 8453: 'Base' };
  let missed = [
    [T0 - 50 * H1, T0, 56],
    [T0 - 50 * H1, T0 - 60_000, 1],
    [T0 - 50 * H1 + 5000, T0 - 90_000, 8453],
    [T0 - 9 * H1, T0 + H1, 0],
    [1, 900, 1],
  ];
  d.db.prepare('INSERT INTO follow_nets (chain_id, block, at, holes) VALUES (56, 1, 1, ?)').run(JSON.stringify([[T0 - 50 * H1, T0 - H1]]));
  H.mountHistory(app, {
    db: d.db,
    needUser: (req, res, next) => {
      req.user = u;
      next();
    },
    fail: (r, s, m) => r.status(s).json({ error: m }),
    limiter: S.limiter,
    moves: { ...d.M, missed: () => missed, left: () => 12 },
    chains: [d.chain],
    chainFor: (x, id) => ({ id, name: names[id], symbol: 'ETH', explorer: '' }),
    now: () => d.clock.t,
  });
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  t.after(() => srv.close());
  const get = async () => (await fetch(`http://127.0.0.1:${srv.address().port}/api/history`)).json();
  let r = await get();
  assert.deepEqual(r.behind, [], 'only the networks of the wallet');
  assert.equal(r.older, 12);
  assert.deepEqual([r.since, r.opened], [1000, 1000]);
  assert.deepEqual(r.holes, [{ network: 'BNB Chain', from: T0 - 50 * H1, to: T0 }]);
  assert.deepEqual(r.gaps, [
    { from: T0 - 50 * H1, to: T0 - 60_000, networks: ['Ethereum', 'Base'] },
    { from: T0 - 9 * H1, to: T0 + H1, networks: null },
  ]);
  missed = [];
  d.db.prepare('INSERT INTO follow_nets (chain_id, block, at, holes, start) VALUES (8453, 1, ?, NULL, ?)').run(T0 - H1, T0 - 9 * H1);
  r = await get();
  assert.deepEqual(r.gaps, []);
  assert.deepEqual(r.behind, [{ network: 'Base', at: T0 - H1 }], 'not read up to now: it is said');
  assert.deepEqual([r.since, r.opened], [T0 - 9 * H1, 1000], 'the list starts where the reading started');
});

test('receipts that free nodes no longer keep, and one person whose reading fails: nobody else waits', async () => {
  const setup = (o) => {
    const n = network(o);
    n.mine(3000);
    n.give(PAUL, 900n * E);
    n.give(ME, 5n * E);
    n.give(ROUTER, 50n * E);
    n.mine(500);
    return n;
  };
  // days ago: 0.5 ETH sent, a failed one, a swap that gives ETH back, 1 ETH received. The first door says "nothing" for all these receipts, the second one has them
  const past = (n, d, u) => {
    const h1 = n.tx({ from: ME, to: SHOP, value: E / 2n, fee: 21000n });
    d.sent(u, h1);
    n.mine(5);
    const h2 = n.tx({ from: ME, to: ROUTER, value: E, input: '0x12', fee: 50000n, ok: false });
    n.mine(5);
    const h3 = n.tx({
      from: ME,
      to: ROUTER,
      input: '0x34',
      fee: 90000n,
      logs: [[USDC, ME, ROUTER, 5_000_000n]],
      inner: [
        [ROUTER, -E / 100n],
        [ME, E / 100n],
      ],
    });
    n.mine(5);
    const h4 = n.tx({ from: PAUL, to: ME, value: E });
    n.mine(2000);
    return [h1, h2, h3, h4];
  };
  const forget = (n, who) => {
    const call = n.call;
    n.call = async (c, m, p) => (m === 'eth_getTransactionReceipt' && who(c) ? null : call(c, m, p));
  };
  {
    const n = setup({ two: true });
    const d = desk(n);
    const u = d.add(ME, { at: (n.t0 + 3400) * 1000 });
    const [h1, h2, h3] = past(n, d, u);
    forget(n, (c) => c.rpc === 'a');
    await d.M.round(true);
    assert.deepEqual(lines(d.rows(u)).sort(), [`in 1 ETH ${PAUL}`, 'in 0.01 ETH -', `out 0.5 ETH ${SHOP}`, `out 5 USDC ${ROUTER}`].sort());
    assert.deepEqual(
      d.db
        .prepare('SELECT hash, raw FROM move_fees ORDER BY raw')
        .all()
        .map((r) => [r.hash, r.raw]),
      [
        [h1, '21000'],
        [h2, '50000'],
        [h3, '90000'],
      ]
    );
    assert.deepEqual(d.M.faults.size, 0);
  }
  // nobody has them any more: the balances still tell the amounts, the fees of plain payments, and that the second one failed
  {
    const n = setup({});
    const d = desk(n);
    const u = d.add(ME, { at: (n.t0 + 3400) * 1000 });
    const [h1, h2, h3] = past(n, d, u);
    forget(n, () => true);
    await d.M.round(true);
    assert.deepEqual(
      d
        .rows(u)
        .map((m) => [m.dir, m.raw, m.hash === h1, m.hash === h3])
        .sort(),
      [
        ['in', String(E), false, false],
        ['in', String(E / 100n - 90000n), false, true],
        ['out', String(E / 2n), true, false],
        ['out', '5000000', false, true],
      ].sort()
    );
    assert.deepEqual(
      d.db
        .prepare('SELECT hash, raw FROM move_fees ORDER BY raw')
        .all()
        .map((r) => [r.hash, r.raw]),
      [
        [h1, '21000'],
        [h2, '50000'],
      ]
    );
    assert.equal(d.M.faults.size, 0);
    const k = n.calls.eth_getBalance;
    await d.M.round(true);
    assert.equal(n.calls.eth_getBalance, k, 'read once');
    assert.deepEqual(d.M.missed(u.id), []);
  }
  // a receipt that is not there yet is waited for; one that never comes holds only its owner, and only for a time
  {
    const n = setup({});
    const d = desk(n);
    const u = d.add(ME);
    const v = d.add(SHOP);
    await d.M.round(true);
    const call = n.call;
    let hide = null;
    n.call = async (c, m, p) => {
      if (m === 'eth_getTransactionReceipt' && p[0] === hide) throw refuse('internal error', -32603);
      return call(c, m, p);
    };
    n.tx({ from: PAUL, to: ME, value: 2n * E });
    hide = n.tx({ from: PAUL, to: ME, value: E });
    n.tx({ from: PAUL, to: ME, value: 3n * E });
    n.tx({ from: PAUL, to: SHOP, value: E });
    await d.M.round(true);
    assert.deepEqual(lines(d.rows(v)), [`in 1 ETH ${PAUL}`], 'the others are read');
    assert.deepEqual(lines(d.rows(u)), [`in 2 ETH ${PAUL}`]);
    assert.match(d.M.faults.get(8453).why, /internal error/);
    const h = hide;
    hide = null;
    n.mine(1);
    await d.M.round(true);
    assert.deepEqual(lines(d.rows(u)).sort(), [`in 1 ETH ${PAUL}`, `in 2 ETH ${PAUL}`, `in 3 ETH ${PAUL}`]);
    assert.equal(d.M.faults.size, 0);
    void h;
    hide = n.tx({ from: PAUL, to: ME, value: 4n * E });
    n.tx({ from: PAUL, to: ME, value: 5n * E });
    await d.M.round(true);
    assert.equal(d.rows(u).length, 3);
    n.now += 46 * 60_000;
    n.mine(1);
    await d.M.round(true);
    assert.deepEqual(
      d
        .rows(u)
        .slice(3)
        .map((m) => [m.pos, m.raw])
        .sort(),
      [
        ['c-about', String(4n * E)],
        ['c-in', String(5n * E)],
      ]
    );
    assert.deepEqual(
      d.M.missed(u.id).map((g) => g[2]),
      [8453]
    );
    assert.equal(
      d.rows(u).reduce((x, m) => x + BigInt(m.raw), 5n * E),
      n.of(ME),
      'the lines add up to the balance'
    );
    n.tx({ from: PAUL, to: ME, value: E });
    await d.M.round(true);
    assert.equal(d.rows(u).length, 6);
  }
});

test('Solana: a node that forgets after two days and says "none", another one that is often tired: every operation once, the oldest first, and nothing done twice', async () => {
  const kp = SOL.fromSeed(Buffer.alloc(64, 7));
  const pal = SOL.fromSeed(Buffer.alloc(64, 9)).address;
  const me = kp.address;
  const G = 1_000_000_000;
  const N = 150;
  const T0 = 1_790_000_000;
  const order = Array.from({ length: N }, (_, i) => `sig${String(i).padStart(4, '0')}`);
  const tx = (i) => ({
    blockTime: T0 + i * 3600,
    slot: i,
    meta: {
      err: null,
      fee: 5000,
      preBalances: [900 * G, 0],
      postBalances: [900 * G - (i + 1) * 1e6 - 5000, (i + 1) * 1e6],
      preTokenBalances: [],
      postTokenBalances: [],
    },
    transaction: { message: { accountKeys: [{ pubkey: pal }, { pubkey: me }] } },
  });
  let time = (T0 + N * 3600) * 1000;
  const asked = {};
  const got = {};
  let k = 0;
  let tired = 9;
  let blocked = 0;
  const RPC = {
    call: async (c, m, p) => {
      const short = c.rpc === 'short';
      asked[`${c.rpc} ${m}`] = (asked[`${c.rpc} ${m}`] || 0) + 1;
      k += 1;
      if (!short && tired && k % tired === 0) throw refuse('Too many requests for a specific RPC call', 429);
      const first = short ? N - 48 : 0;
      if (m === 'getTokenAccountsByOwner') {
        if (short) {
          blocked += 1;
          throw refuse('Request blocked');
        }
        return { value: [] };
      }
      if (m === 'getMultipleAccounts')
        return { value: p[0].map((a, i) => (i ? null : { lamports: 5 * G + order.length, data: ['', 'base64'] })) };
      if (m === 'getSignaturesForAddress') {
        let l = order
          .map((x, i) => ({ signature: x, slot: i, blockTime: T0 + i * 3600 }))
          .filter((x) => x.slot >= first)
          .reverse();
        const u = l.findIndex((x) => x.signature === p[1].until);
        if (u >= 0) l = l.slice(0, u);
        const b = l.findIndex((x) => x.signature === p[1].before);
        if (b >= 0) l = l.slice(b + 1);
        return l.slice(0, p[1].limit);
      }
      if (m === 'getTransaction') {
        const i = order.indexOf(p[0]);
        if (i < first) return null;
        got[p[0]] = (got[p[0]] || 0) + 1;
        return tx(i);
      }
      throw new Error(m);
    },
  };
  const db = open(':memory:');
  const id = Number(
    db
      .prepare(
        "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, sol_address) VALUES ('a@x.io', 's', 'h', ?, '{}', 1, 1, ?)"
      )
      .run(ME, me).lastInsertRowid
  );
  const solana = { id: 501, name: 'Solana', symbol: 'SOL', rpc: 'short', fallbackRpc: 'long', tokens: [] };
  const make = () =>
    makeMoves({ db, RPC, nets: () => [], beat: 0, gap: 0, solana, priceNow: async () => 100, dayPrice: async () => 100, now: () => time });
  const rows = () =>
    db
      .prepare('SELECT hash FROM moves WHERE user_id = ? ORDER BY at')
      .all(id)
      .map((r) => r.hash);
  let M = make();
  let seen = 0;
  let looks = 0;
  while (rows().length < N && looks < 60) {
    looks += 1;
    await M.round(true);
    const r = rows();
    const sure = Math.max(0, r.length - 3);
    assert.deepEqual(r.slice(0, sure), order.slice(0, sure), 'no hole while it is being read, except among the last four, asked together');
    assert.ok(r.length >= seen);
    seen = r.length;
    time += 61_000;
    if (looks === 6) M = make(); /* a restart in the middle */
  }
  assert.equal(rows().length, N, `${looks} looks`);
  assert.ok(Object.values(got).reduce((x, y) => x + y, 0) < N + 4 * looks, 'what is done is not asked again');
  for (let i = 0; i < 4; i += 1) {
    time += 61_000;
    await M.round(true);
  }
  const n = asked['short getSignaturesForAddress'];
  time += 61_000;
  await M.round(true);
  assert.equal(asked['short getSignaturesForAddress'], n, 'finished: nothing more is asked');
  void blocked;
  // a payment arrives while every node is tired: it is read later, even if nothing else ever moves
  order.push('new');
  tired = 1;
  const real = RPC.call;
  RPC.call = async (c, m, p) => {
    if (m !== 'getMultipleAccounts') throw refuse('Too many requests', 429);
    return real(c, m, p);
  };
  await M.round(true);
  assert.equal(rows().length, N);
  RPC.call = real;
  tired = 0;
  time += 61_000;
  await M.round(true);
  assert.equal(rows().length, N + 1);
  assert.equal(rows().at(-1), 'new');
});

test('Solana: an old wallet brought here: what comes now is there at once, its old life follows, the newest first, and the others do not wait', async () => {
  const kp = SOL.fromSeed(Buffer.alloc(64, 7));
  const pal = SOL.fromSeed(Buffer.alloc(64, 9)).address;
  const me = kp.address;
  const other = SOL.fromSeed(Buffer.alloc(64, 5)).address;
  const G = 1_000_000_000;
  const T0 = 1_790_000_000;
  const lives = {
    [me]: Array.from({ length: 130 }, (_, i) => ({ id: `old${String(i).padStart(3, '0')}`, t: T0 + i * 86_400 })),
    [other]: [],
  };
  const opened = (T0 + 130 * 86_400) * 1000;
  let time = opened;
  const got = {};
  let slow = 0;
  const RPC = {
    call: async (c, m, p) => {
      if (m === 'getTokenAccountsByOwner') return { value: [] };
      if (m === 'getMultipleAccounts')
        return { value: p[0].map((a) => (lives[a] ? { lamports: 5 * G + lives[a].length, data: ['', 'base64'] } : null)) };
      if (m === 'getSignaturesForAddress') {
        got.lists = (got.lists || 0) + 1;
        let l = lives[p[0]].map((x, i) => ({ signature: x.id, slot: i, blockTime: x.t })).reverse();
        const u = l.findIndex((x) => x.signature === p[1].until);
        if (u >= 0) l = l.slice(0, u);
        const b = l.findIndex((x) => x.signature === p[1].before);
        if (b >= 0) l = l.slice(b + 1);
        return l.slice(0, p[1].limit);
      }
      if (m === 'getTransaction') {
        got[p[0]] = (got[p[0]] || 0) + 1;
        time += slow;
        const [who, l] = Object.entries(lives).find(([, x]) => x.some((y) => y.id === p[0]));
        const x = l.find((y) => y.id === p[0]);
        return {
          blockTime: x.t,
          meta: {
            err: null,
            fee: 5000,
            preBalances: [900 * G, 0],
            postBalances: [899 * G - 5000, G],
            preTokenBalances: [],
            postTokenBalances: [],
          },
          transaction: { message: { accountKeys: [{ pubkey: pal }, { pubkey: who }] } },
        };
      }
      throw new Error(m);
    },
  };
  const db = open(':memory:');
  const add = (a, k) =>
    Number(
      db
        .prepare(
          "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at, sol_address) VALUES (?, 's', 'h', ?, '{}', ?, 1, ?)"
        )
        .run(`${k}@x.io`, A(k), opened, a).lastInsertRowid
    );
  const id = add(me, 0x11);
  const id2 = add(other, 0x22);
  const told = [];
  const make = () =>
    makeMoves({
      db,
      RPC,
      nets: () => [],
      beat: 0,
      gap: 0,
      solana: { id: 501, name: 'Solana', symbol: 'SOL', rpc: 's', tokens: [] },
      priceNow: async () => 100,
      dayPrice: async () => 100,
      onIn: async (u, m) => {
        told.push([u.id, m.hash]);
      },
      now: () => time,
    });
  let M = make();
  const rows = (x) =>
    db
      .prepare('SELECT hash FROM moves WHERE user_id = ? ORDER BY id')
      .all(x)
      .map((r) => r.hash);
  lives[me].push({ id: 'new1', t: opened / 1000 + 5 });
  time += 20_000;
  slow = 1000;
  /* each answer takes a second */ await M.round(true);
  const first = rows(id);
  assert.equal(first[0], 'new1');
  assert.deepEqual(told, [[id, 'new1']]);
  assert.ok(first.length >= 20 && first.length <= 32, `${first.length} in half a minute`);
  assert.ok(M.left(id) > 95);
  assert.deepEqual(
    [...first.slice(1)].sort().reverse(),
    Array.from({ length: first.length - 1 }, (_, i) => `old${String(129 - i).padStart(3, '0')}`),
    'the newest first'
  );
  lives[me].push({ id: 'new2', t: Math.floor(time / 1000) });
  lives[other].push({ id: 'hers', t: Math.floor(time / 1000) });
  M = make();
  /* a restart in the middle */ await M.round(true);
  await M.round(true);
  const l = rows(id);
  assert.ok(l.indexOf('new2') > 0 && l.indexOf('new2') < 60, 'a payment that comes meanwhile does not wait for the end');
  assert.deepEqual(rows(id2), ['hers']);
  assert.ok(told.some(([, h]) => h === 'new2'));
  for (let i = 0; i < 12 && M.left(id); i += 1) await M.round(true);
  assert.equal(M.left(id), 0);
  assert.equal(rows(id).length, 132);
  assert.ok(
    Object.entries(got).every(([k, n]) => k === 'lists' || n === 1),
    'each one asked once'
  );
  const n = got.lists;
  await M.round(true);
  await M.round(true);
  assert.equal(got.lists, n, 'finished: nothing more is asked');
});
