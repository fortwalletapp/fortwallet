'use strict';
// The first seconds of a token (lib/market/bundle.js), without a network: the nodes of Robinhood Chain and of Solana are played here.
//   node --test test/bundle.test.js
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { AbiCoder } = require('ethers');
const { makeBundle, groups, level, counts, moved } = require('../lib/market/bundle');
const a = (n) => `0x${n.toString(16).padStart(40, '0')}`;
const TOK = a(0x7001);
const POOL = a(0x9001);
const DEV = a(0xde5);
const ZERO = a(0);
const many = async (l, n, f) => {
  for (const [i, x] of l.entries()) await f(x, i);
};
const coder = AbiCoder.defaultAbiCoder();

test('who is one person: the same transaction, the same payer, the same first coin, the maker', () => {
  const b = (w, n, more = {}) => ({ w, n, hash: `h${w}`, payer: null, fund: null, ...more });
  const g = (l, o) => groups(l, o).map((x) => [x.w.join(''), x.why.join(','), x.by]);
  assert.deepEqual(g([b('a', 0.1), b('b', 0.1)]), [], 'nothing ties two strangers');
  assert.deepEqual(g([b('a', 0.1, { hash: 'h' }), b('b', 0.1, { hash: 'h' }), b('c', 0.1, { hash: 'h' })]), [['abc', 'tx', null]]);
  assert.deepEqual(g([b('a', 0.1, { fund: 'F' }), b('b', 0.3, { fund: 'F' }), b('c', 0.1, { payer: 'P' }), b('d', 0.1)]), [
    ['ab', 'fund', 'F'],
  ]);
  assert.deepEqual(
    g([b('a', 0.1, { fund: 'X' }), b('b', 0.3, { fund: 'X' })], { strangers: new Set(['X']) }),
    [],
    'an exchange pays for strangers'
  );
  assert.deepEqual(
    g([b('a', 0.1, { fund: 'b' }), b('b', 0.3), b('c', 0.1, { payer: 'b' })]).map((x) => x[0]),
    ['abc'],
    'one of them paid for the two others'
  );
  assert.deepEqual(
    g([b('a', 0.1, { fund: 'M' }), b('b', 0.1)], { maker: 'M' }),
    [['a', 'maker', null]],
    'one wallet is enough when the maker is behind it'
  );
  const l = groups([b('a', 0.1, { fund: 'F' }), b('b', 0.3, { fund: 'F' })]);
  assert.equal(counts(l[0]), false, 'two wallets are not a bundle');
  assert.ok(Math.abs(l[0].share - 0.4) < 1e-9);
  const z = { n: 0, share: 0 };
  const lv = (linked, born, n = 5, share = 0) => level({ linked: { ...z, ...linked }, born: { ...z, ...born }, n, share });
  assert.equal(lv({ n: 4, share: 0.2 }), 'bundle');
  assert.equal(lv({}, { n: 4, share: 0.12 }), 'bundle');
  assert.equal(lv({ n: 3, share: 0.02 }), 'some');
  assert.equal(lv({}, { n: 3, share: 0.06 }), 'some');
  assert.equal(lv({}, { n: 2, share: 0.5 }), 'clear');
  assert.equal(lv({}, {}, 9, 0.4), 'fast');
  assert.equal(lv({}, {}, 9, 0.1), 'clear');
  const m = moved([
    { from: 'p', to: 'r', n: 5n },
    { from: 'r', to: 'w', n: 5n },
  ]);
  assert.deepEqual(m, { got: [['w', 5n]], gave: ['p'] }, 'a router in the middle keeps nothing');
});

/** rows: [second, hash, from, to, n], codes: contracts, txs: hash -> { from, nonce }, funds: wallet -> who paid it first */
function evm({ rows, codes = [POOL], txs = {}, funds = null, nonces = {}, holds = {}, now = 1_000_000_000_000 }) {
  const asked = [];
  const T0 = now - 3_600_000;
  const db = new DatabaseSync(':memory:');
  const ask = async (c, method, p) => {
    asked.push(method);
    if (method === 'eth_getCode') return codes.includes(p[0]) ? '0x60' : '0x';
    if (method === 'eth_blockNumber') return '0xfffff';
    if (method === 'eth_getTransactionByHash') {
      const r = rows.find((x) => x[1] === p[0]);
      return { from: r[3], nonce: '0x0', ...(txs[p[0]] || {}) };
    }
    if (method === 'eth_getTransactionCount') return `0x${(nonces[p[0]] || 1).toString(16)}`;
    if (p[0].data === '0x18160ddd') return `0x${(1000n * 10n ** 18n).toString(16)}`;
    const [calls] = coder.decode(['tuple(address,bool,bytes)[]'], `0x${p[0].data.slice(10)}`);
    return coder.encode(
      ['tuple(bool,bytes)[]'],
      [
        calls.map(([, , d], i) => [
          true,
          coder.encode(['uint256'], [i ? BigInt(Math.round((holds[`0x${d.slice(-40)}`] || 0) * 1e6)) * 10n ** 12n : 1000n * 10n ** 18n]),
        ]),
      ]
    );
  };
  const alchemy =
    funds &&
    (async (id, q) => {
      asked.push('alchemy');
      if (q.contractAddresses)
        return rows.map(([s, hash, from, to, n]) => ({
          from,
          to,
          hash,
          blockNum: `0x${(100 + Math.round(s * 10)).toString(16)}`,
          rawContract: { value: `0x${(BigInt(Math.round(n * 1e6)) * 10n ** 12n).toString(16)}` },
          metadata: { blockTimestamp: new Date(T0 + s * 1000).toISOString() },
        }));
      return funds[q.toAddress] ? [{ from: funds[q.toAddress] }] : [];
    });
  const B = makeBundle({
    db,
    ask,
    many,
    sol: null,
    solTx: null,
    birth: async () => ({ block: 100, maker: DEV }),
    alchemy,
    wide: () => true,
    chain: { pace: () => 100, dates: async () => {} },
    chainById: (id) => ({ id }),
    maker: async () => DEV,
    now: () => now,
  });
  return { B, asked, db, T0 };
}
const W = [1, 2, 3, 4, 5, 6, 7].map((n) => a(0xaaa0 + n));
test('Robinhood Chain: a crowd of wallets paid by one person, read once and kept', async () => {
  const rows = [
    [0, 'h0', ZERO, POOL, 1000],
    [0, 'h0', POOL, DEV, 20],
    [0, 'h1', POOL, W[0], 60],
    [0, 'h2', POOL, W[1], 50],
    [1, 'h3', POOL, W[2], 40],
    [4, 'h4', POOL, W[3], 10],
    [30, 'h5', POOL, W[4], 300],
  ];
  const w = evm({ rows, funds: { [W[0]]: W[6], [W[1]]: W[6], [W[2]]: W[6], [W[3]]: a(0xcafe) }, holds: { [W[0]]: 60, [W[1]]: 10 } });
  const r = await w.B.of(4663, TOK, null);
  assert.equal(r.state, 'ok');
  assert.equal(r.at, w.T0);
  assert.equal(r.n, 4, 'the fifth one came after the first seconds');
  assert.ok(Math.abs(r.share - 0.16) < 1e-9);
  assert.ok(Math.abs(r.dev - 0.02) < 1e-9);
  assert.deepEqual([r.linked.n, Number(r.linked.share.toFixed(6)), Number(r.linked.holds.toFixed(6))], [3, 0.15, 0.07]);
  assert.equal(r.level, 'bundle');
  assert.deepEqual(
    r.g.map((g) => [g.n, g.why, g.by]),
    [[3, ['fund'], W[6]]]
  );
  assert.deepEqual([r.born.n, Number(r.born.share.toFixed(6))], [2, 0.11]);
  assert.equal(r.paid, true);
  assert.equal(r.whole, true);
  assert.equal(r.people[0].g, 0);
  assert.equal(r.people[0].fresh, true);
  const n = w.asked.length;
  await w.B.of(4663, TOK, null);
  assert.equal(w.asked.length, n, 'nothing is asked twice');
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM market_openings').get().n, 1);
});
test('Robinhood Chain: an exchange ties nobody, a gift of the maker does, crumbs are not purchases', async () => {
  const X = a(0xe5c);
  const rows = [
    [0, 'h0', ZERO, DEV, 1000],
    [1, 'h1', DEV, W[5], 30],
    [2, 'hc', POOL, a(0xc1), 0.01],
    [2, 'hc', POOL, a(0xc2), 0.01],
    [3, 'h2', POOL, W[0], 20],
    [3, 'h3', POOL, W[1], 20],
    [4, 'h4', POOL, W[2], 20],
    [5, 'h5', W[0], W[3], 5],
  ];
  const r = await evm({ rows, funds: { [W[0]]: X, [W[1]]: X, [W[2]]: X }, nonces: { [X]: 90_000 } }).B.of(4663, TOK, null);
  assert.equal(r.n, 4);
  assert.deepEqual(
    r.g.map((g) => [g.n, g.why]),
    [[1, ['maker']]]
  );
  assert.equal(r.level, 'some');
  assert.equal(r.born.n, 0, 'the first purchase came three seconds after the birth');
  assert.equal(r.crumbs, 0, 'two are not a campaign');
  const dust = Array.from({ length: 30 }, (_, i) => [0, 'hd', POOL, a(0xd000 + i), 0.001]);
  const s = await evm({ rows: [[0, 'h0', ZERO, POOL, 1000], ...dust], funds: {} }).B.of(4663, TOK, null);
  assert.equal(s.state, 'none');
  const t = await evm({ rows: [[0, 'h0', ZERO, POOL, 1000], ...dust, [0, 'h9', POOL, W[0], 5]], funds: {} }).B.of(4663, TOK, null);
  assert.equal(t.crumbs, 30);
  assert.equal(t.n, 1);
  assert.equal(t.level, 'clear');
});
test('one transaction for five wallets, and a payer who is not among them', async () => {
  const rows = [[0, 'h0', ZERO, POOL, 1000], ...W.slice(0, 5).map((w) => [60, 'hb', POOL, w, 30])];
  const r = await evm({ rows, funds: {}, txs: { hb: { from: W[6], nonce: '0x5' } } }).B.of(4663, TOK, null);
  assert.equal(r.level, 'bundle');
  assert.deepEqual(
    r.g.map((g) => [g.n, [...g.why].sort(), g.by]),
    [[5, ['payer', 'tx'], W[6]]]
  );
  assert.equal(r.born.n, 0);
  const s = await evm({ rows, funds: {}, txs: { hb: { from: W[6], nonce: '0x2000' } } }).B.of(4663, TOK, null);
  assert.deepEqual(s.g[0].why, ['tx'], 'a robot that sends for everybody is not a payer');
  const q = await evm({ rows, txs: {} })
    .B.of(4663, TOK, null)
    .catch((e) => e.message);
  assert.ok(q, 'without a key, the node of the network is read');
});

test('Solana: the block of the birth is read whole, and the payers are followed', async () => {
  const MINT = 'Mint';
  const CURVE = 'curve';
  const now = 1_900_000_000_000;
  const T0 = now / 1000 - 600;
  const S0 = 5000;
  const db = new DatabaseSync(':memory:');
  const bal = (l) => l.map(([owner, n]) => ({ owner, mint: MINT, uiTokenAmount: { uiAmount: n } }));
  const tx = (sig, payer, got, more = {}) => ({
    transaction: { signatures: [sig], message: { accountKeys: [payer, ...(more.keys || [])] } },
    meta: {
      err: null,
      preTokenBalances: bal([[CURVE, 1000]]),
      postTokenBalances: bal([[CURVE, 1000 - got.reduce((n, [, x]) => n + x, 0)], ...got]),
      preBalances: more.pre || [10],
      postBalances: more.post || [5],
    },
  });
  const born = tx('s0', 'dev', [['dev', 10]]);
  born.meta.preTokenBalances = [];
  /* the tokens did not exist before */ const B0 = [
    born,
    tx('s1', 'w1', [['w1', 80]]),
    tx('s2', 'w2', [['w2', 70]]),
    tx('s3', 'w3', [['w3', 60]]),
  ];
  const late = {
    s4: tx('s4', 'w4', [['w4', 5]]),
    f1: tx('f1', 'boss', [], { keys: ['w1'], pre: [100, 0], post: [50, 50] }),
    f2: tx('f2', 'boss', [], { keys: ['w2'], pre: [100, 0], post: [50, 50] }),
    f3: tx('f3', 'boss', [], { keys: ['w3'], pre: [100, 0], post: [50, 50] }),
  };
  const sigs = {
    [MINT]: [
      ['s4', S0 + 20, 5],
      ['bad', S0 + 1, 0, true],
      ['s3', S0, 0],
      ['s2', S0, 0],
      ['s1', S0, 0],
      ['s0', S0, 0],
    ],
    w1: [['f1', 1, -50]],
    w2: [['f2', 1, -50]],
    w3: [['f3', 1, -50]],
    w4: Array.from({ length: 50 }, (_, i) => [`o${i}`, 1, -900]),
    boss: [['z', 1, -50]],
  };
  const sol = async (m, p) => {
    if (m === 'getTokenSupply') return { value: { uiAmount: 1000 } };
    if (m === 'getSignaturesForAddress')
      return (sigs[p[0]] || []).map(([signature, slot, s, err]) => ({ signature, slot, blockTime: T0 + s, err: err || null }));
    if (m === 'getBlock') return { transactions: p[0] === S0 ? B0 : [] };
    if (m === 'getAccountInfo') return { value: { owner: 'prog' } };
    if (m === 'getMultipleAccounts')
      return { value: p[0].map((x) => (x === 'ata-w1' ? { data: { parsed: { info: { tokenAmount: { uiAmount: 30 } } } } } : null)) };
    throw new Error(m);
  };
  const B = makeBundle({
    db,
    ask: null,
    many,
    sol,
    solTx: async (_, s) => late[s],
    birth: null,
    chainById: () => null,
    curveOf: async () => ({ at: CURVE }),
    ata: (w) => `ata-${w}`,
    onCurve: (w) => w !== CURVE,
    maker: async () => {
      throw new Error('not needed: it signed the first transaction');
    },
    now: () => now,
  });
  const r = await B.of(501, MINT, null);
  assert.equal(r.state, 'ok');
  assert.equal(r.at, T0 * 1000);
  assert.equal(r.n, 4);
  assert.deepEqual([r.born.n, Number(r.born.share.toFixed(6))], [3, 0.21]);
  assert.deepEqual(
    r.g.map((g) => [g.n, g.why, g.by]),
    [[3, ['fund'], 'boss']]
  );
  assert.equal(r.level, 'bundle');
  assert.ok(Math.abs(r.linked.holds - 0.03) < 1e-9);
  assert.ok(Math.abs(r.dev - 0.01) < 1e-9);
  assert.equal(r.whole, true);
  assert.equal(r.people.find((x) => x.w === 'w4').fresh, undefined, 'an old wallet');
  // for the lists: the first blocks only, kept apart, and replaced by the whole when somebody opens the page
  db.exec('DELETE FROM market_openings');
  B.forget();
  B.scout([{ c: 501, a: MINT }]);
  assert.equal(await B.step(), true);
  assert.deepEqual(
    [...B.flags([{ c: 501, a: MINT }]).values()].map((x) => [x.level, Number(x.share.toFixed(6))]),
    [['bundle', 0.21]]
  );
  assert.equal(JSON.parse(db.prepare('SELECT data FROM market_openings').get().data).light, true);
  assert.equal(await B.step(), false);
  B.scout([{ c: 501, a: MINT }]);
  assert.equal(await B.step(), false, 'not twice');
  assert.equal((await B.of(501, MINT, null)).linked.n, 3);
  assert.equal(JSON.parse(db.prepare('SELECT data FROM market_openings').get().data).light, undefined);
});
test('a token that only a robot buys and sells, in one go', async () => {
  const BOT = a(0xb07);
  const loops = Array.from({ length: 6 }, (_, i) => [
    [5 + i, `l${i}`, POOL, BOT, 50],
    [5 + i, `l${i}`, BOT, POOL, 50],
  ]).flat();
  const r = await evm({ rows: [[0, 'h0', ZERO, POOL, 1000], ...loops], codes: [POOL, BOT], funds: {} }).B.of(4663, TOK, null);
  assert.deepEqual(r, { state: 'none', loops: 6 });
});
test('Solana: a node that forgot the birth says nothing about it', async () => {
  const now = 1_900_000_000_000;
  const t = {
    transaction: { signatures: ['x1'], accountKeys: [{ pubkey: 'w1' }] },
    meta: {
      err: null,
      preBalances: [5],
      postBalances: [4],
      preTokenBalances: [{ owner: 'pool', mint: 'M', uiTokenAmount: { uiAmount: 900 } }],
      postTokenBalances: [
        { owner: 'pool', mint: 'M', uiTokenAmount: { uiAmount: 800 } },
        { owner: 'w1', mint: 'M', uiTokenAmount: { uiAmount: 100 } },
      ],
    },
  };
  const B = makeBundle({
    db: new DatabaseSync(':memory:'),
    ask: null,
    many,
    sol: async (m) =>
      m === 'getTokenSupply'
        ? { value: { uiAmount: 1000 } }
        : m === 'getSignaturesForAddress'
          ? [{ signature: 'x1', slot: 9, blockTime: now / 1000 - 999, err: null }]
          : m === 'getBlock'
            ? { transactions: [t] }
            : null,
    solTx: async () => t,
    birth: null,
    chainById: () => null,
    onCurve: (w) => w !== 'pool',
    maker: async () => null,
    now: () => now,
  });
  assert.deepEqual(await B.of(501, 'M', null), { state: 'far' });
});
test('what cannot be read is said, and asked again later', async () => {
  const db = new DatabaseSync(':memory:');
  let n = 0;
  let now = 1_900_000_000_000;
  const B = makeBundle({
    db,
    ask: async () => {
      n += 1;
      throw new Error('down');
    },
    many,
    birth: async () => {
      n += 1;
      throw new Error('down');
    },
    chainById: () => ({ id: 1 }),
    maker: async () => null,
    now: () => now,
  });
  assert.equal((await B.of(1, TOK, null)).state, 'unread');
  const k = n;
  assert.equal((await B.of(1, TOK, null)).state, 'unread');
  assert.equal(n, k);
  now += 3 * 60_000;
  await B.of(1, TOK, null);
  assert.ok(n > k);
  const slow = makeBundle({ db, ask: null, many, birth: () => new Promise(() => {}), chainById: () => ({ id: 1 }), now: () => now });
  const hold = setInterval(() => {}, 50);
  assert.equal((await slow.of(1, TOK, null, 20)).state, 'reading');
  clearInterval(hold);
});
