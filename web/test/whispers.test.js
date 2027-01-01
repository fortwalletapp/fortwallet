'use strict';
// Private messages (lib/whispers.js, public/js/whisperlib.js): sealed for the devices of two people, and carried by a server that cannot open them
const test = require('node:test');
const assert = require('node:assert');
const W = require('../public/js/whisperlib');
const { okSeal, okKey, okKem, FIRST } = require('../lib/whispers');
const { open: openDb } = require('../lib/db');
const { mountWhispers } = require('../lib/whispers');

test('whispers: only the devices that it was closed for open an envelope', async () => {
  const [a, b, c] = await Promise.all([W.make(), W.make(), W.make()]);
  assert.ok(okKey(a.pub));
  const thread = 'AAAABBBBCCCCDDDD';
  const keys = [
    { id: 'aaaaaaaaaaaaaaaa', pub: a.pub },
    { id: 'bbbbbbbbbbbbbbbb', pub: b.pub },
  ];
  const x = await W.seal('Hello Emma, 你好 🎆', { thread, from: 'aaaaaaaaaaaaaaaa', keys });
  assert.ok(okSeal(JSON.parse(JSON.stringify(x))), 'the server takes it');
  assert.ok(!JSON.stringify(x).includes('Emma'));
  for (const [id, d] of [
    ['aaaaaaaaaaaaaaaa', a],
    ['bbbbbbbbbbbbbbbb', b],
  ])
    assert.deepEqual(await W.open(x, { thread, id, pair: d.pair }), { t: 'Hello Emma, 你好 🎆', d: 'aaaaaaaaaaaaaaaa' });
  assert.equal(await W.open(x, { thread, id: 'cccccccccccccccc', pair: c.pair }), null, 'not for this device');
  await assert.rejects(
    W.open({ ...x, k: { cccccccccccccccc: x.k.bbbbbbbbbbbbbbbb } }, { thread, id: 'cccccccccccccccc', pair: c.pair }),
    'another key opens nothing'
  );
  await assert.rejects(W.open(x, { thread: 'ANOTHERTHREAD000', id: 'bbbbbbbbbbbbbbbb', pair: b.pair }), 'nor in another conversation');
  const t = Buffer.from(x.c, 'base64url');
  t[5] ^= 1;
  await assert.rejects(
    W.open({ ...x, c: t.toString('base64url') }, { thread, id: 'bbbbbbbbbbbbbbbb', pair: b.pair }),
    'nor when one bit was changed'
  );
  const len = async (s) => (await W.seal(s, { thread, from: 'aaaaaaaaaaaaaaaa', keys })).c.length;
  assert.equal(await len('hi'), await len('a little longer than hi'), 'its length says nothing');
  assert.ok((await len('x'.repeat(500))) < 7000);
  assert.ok(okSeal(await W.seal('🎆'.repeat(250), { thread, from: 'aaaaaaaaaaaaaaaa', keys })));
  await assert.rejects(globalThis.crypto.subtle.exportKey('pkcs8', a.pair.privateKey), 'the browser never gives the secret key');
  for (const bad of [
    null,
    {},
    { ...x, v: 2 },
    { ...x, e: 'x' },
    { ...x, n: 'short' },
    { ...x, c: '<script>' },
    { ...x, k: {} },
    { ...x, k: [] },
    { ...x, k: { a: 'b' } },
    { ...x, k: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`aaaaaaaaaaaaaa${10 + i}`, x.k.aaaaaaaaaaaaaaaa])) },
  ])
    assert.ok(!okSeal(bad));
});

test('whispers: two locks, and both are needed', async () => {
  const [a, b, c] = await Promise.all([W.make(), W.make(), W.make()]);
  const A1 = 'aaaaaaaaaaaaaaaa';
  const B1 = 'bbbbbbbbbbbbbbbb';
  const thread = 'AAAABBBBCCCCDDDD';
  assert.ok(okKem(a.kem) && !okKem(a.pub) && !okKem(`${a.kem}A`));
  const keys = [
    { id: A1, pub: a.pub, kem: a.kem },
    { id: B1, pub: b.pub, kem: b.kem, theirs: true },
  ];
  const x = JSON.parse(JSON.stringify(await W.seal('Hello Emma 🎆', { thread, from: A1, keys })));
  assert.equal(x.v, 2);
  assert.ok(okSeal(x));
  assert.ok(JSON.stringify(x).length < 9000);
  for (const [id, d] of [
    [A1, a],
    [B1, b],
  ])
    assert.deepEqual(await W.open(x, { thread, id, ...d }), { t: 'Hello Emma 🎆', d: A1 });
  // each lock alone is not enough: the device with a wrong second secret, then with a wrong first one
  await assert.rejects(W.open(x, { thread, id: B1, ...b, kemBox: c.kemBox }), 'the first lock alone');
  await assert.rejects(W.open(x, { thread, id: B1, ...b, pair: c.pair }), 'the second lock alone');
  assert.equal(await W.open(x, { thread, id: B1, pair: b.pair, pub: b.pub }), null, 'a device without a second lock');
  assert.equal(await W.open(x, { thread, id: 'cccccccccccccccc', ...c }), null);
  // nothing can be swapped on the way
  const q = Buffer.from(x.q[B1], 'base64url');
  q[900] ^= 1;
  await assert.rejects(W.open({ ...x, q: { ...x.q, [B1]: q.toString('base64url') } }, { thread, id: B1, ...b }));
  await assert.rejects(W.open({ ...x, q: { [A1]: x.q[B1], [B1]: x.q[A1] } }, { thread, id: B1, ...b }));
  await assert.rejects(W.open({ ...x, e: c.pub }, { thread, id: B1, ...b }));
  await assert.rejects(W.open({ ...x, v: 1 }, { thread, id: B1, ...b }), 'nor made older');
  await assert.rejects(W.open(x, { thread, id: B1, ...b, kem: c.kem }));
  for (const bad of [
    { ...x, q: undefined },
    { ...x, v: 1 },
    { ...x, q: { [A1]: x.q[A1] } },
    { ...x, q: { [A1]: x.q[A1], [B1]: 'x' } },
    { ...x, q: [] },
    { ...x, v: 3 },
  ])
    assert.ok(!okSeal(bad));
  await assert.rejects(globalThis.crypto.subtle.exportKey('raw', a.kemBox.lock), 'the key that keeps the second secret is never given');
  assert.ok(!Buffer.from(a.kemBox.shut).equals(Buffer.alloc(a.kemBox.shut.length)));
});
test('whispers: devices of before, and devices of now', async () => {
  const old = async () => {
    const v = await W.make();
    return { pair: v.pair, pub: v.pub };
  };
  const [a, b, bOld, aOld] = await Promise.all([W.make(), W.make(), old(), old()]);
  const thread = 'AAAABBBBCCCCDDDD';
  const id = (k) => k.repeat(16);
  // the other person has not come back: the first lock alone, and everybody can read
  const one = await W.seal('gm', {
    thread,
    from: id('a'),
    keys: [
      { id: id('a'), pub: a.pub, kem: a.kem },
      { id: id('c'), pub: bOld.pub, kem: null, theirs: true },
    ],
  });
  assert.equal(one.v, 1);
  assert.ok(okSeal(one));
  assert.equal((await W.open(one, { thread, id: id('c'), ...bOld })).t, 'gm');
  assert.equal((await W.open(one, { thread, id: id('a'), ...a })).t, 'gm', 'a new device still reads the old way');
  // as soon as one of their devices has both, nothing weaker is made, not even for the older ones
  const two = await W.seal('gm', {
    thread,
    from: id('a'),
    keys: [
      { id: id('a'), pub: a.pub, kem: a.kem },
      { id: id('d'), pub: aOld.pub, kem: null },
      { id: id('b'), pub: b.pub, kem: b.kem, theirs: true },
      { id: id('c'), pub: bOld.pub, kem: null, theirs: true },
    ],
  });
  assert.equal(two.v, 2);
  assert.deepEqual(Object.keys(two.k).sort(), [id('a'), id('b')]);
  assert.equal(await W.open(two, { thread, id: id('c'), ...bOld }), null);
  assert.ok(okSeal(two));
  const ten = await W.seal('🎆'.repeat(250), {
    thread,
    from: id('a'),
    keys: Array.from({ length: 10 }, (_, i) => ({ id: id(String(i)), pub: b.pub, kem: b.kem, theirs: i > 4 })),
  });
  assert.ok(okSeal(ten));
  assert.ok(JSON.stringify(ten).length < 32_000, String(JSON.stringify(ten).length));
  const r = room();
  const k1 = (await r.call(1, 'POST', '/api/whispers/key', { pub: a.pub })).body.id;
  assert.equal((await r.call(1, 'POST', '/api/whispers/key', { pub: a.pub, kem: 'short' })).status, 400);
  assert.equal(
    (await r.call(1, 'POST', '/api/whispers/key', { pub: a.pub, kem: a.kem })).body.id,
    k1,
    'the same device, with its second lock'
  );
  const k2 = (await r.call(2, 'POST', '/api/whispers/key', { pub: b.pub, kem: b.kem })).body.id;
  const t = (await r.call(1, 'POST', '/api/whispers/open', { rider: 'r2' })).body;
  const v = (await r.call(1, 'GET', `/api/whispers/${t.id}`)).body;
  assert.deepEqual([v.keys.mine[0].kem, v.keys.theirs[0].kem], [a.kem, b.kem]);
  const seal = await W.seal('hello', {
    thread: t.id,
    from: k1,
    keys: [...v.keys.mine, ...v.keys.theirs.map((d) => ({ ...d, theirs: true }))],
  });
  assert.equal(seal.v, 2);
  assert.equal((await r.call(1, 'POST', `/api/whispers/${t.id}`, { seal })).status, 200);
  const got = (await r.call(2, 'GET', `/api/whispers/${t.id}`)).body.list[0].seal;
  assert.deepEqual(await W.open(got, { thread: t.id, id: k2, ...b }), { t: 'hello', d: k1 });
});

/** the server alone, with three people: 1 and 2 ride, 3 wrote in the chat */
function room() {
  const db = openDb(':memory:');
  for (let i = 1; i <= 4; i += 1)
    db.prepare(
      "INSERT INTO users (id, email, auth_salt, auth_hash, address, keystore, created_at, updated_at) VALUES (?, ?, '', '', ?, '{}', 1, 1)"
    ).run(i, `p${i}@example.com`, `0x${String(i).repeat(40)}`);
  const routes = new Map();
  const app = { get: (p, ...f) => routes.set(`GET ${p}`, f), post: (p, ...f) => routes.set(`POST ${p}`, f) };
  const told = [];
  const muted = new Map();
  let t = 1_800_000_000_000;
  const limiter = () => ({ check: () => true, hit() {} });
  const chat = {
    ready: (id) => id !== 4,
    nick: (id) => ['', 'Alex', 'Emma', 'Louis'][id] || null,
    muted: (id) => (muted.get(id) > t ? muted.get(id) : 0),
    authorOf: (n) => (n === 77 ? 3 : null),
    mute: (id, till) => muted.set(id, till),
  };
  const riding = new Set([1, 2]);
  const town = { look: (id) => ({ who: 'm07', rider: riding.has(id) ? `r${id}` : null }), rootOf: (r) => ({ r1: 1, r2: 2 })[r] || null };
  mountWhispers(app, {
    db,
    needUser: (req, res, next) => next(),
    fail: (res, status, error) => {
      res.status = status;
      res.body = { error };
      return res;
    },
    limiter,
    chat: () => chat,
    town: () => town,
    badgeOf: () => 2,
    tell: async (...a) => {
      told.push(a);
    },
    now: () => t,
  });
  const call = async (me, method, path, body) => {
    const [p, qs] = path.split('?');
    let f = routes.get(`${method} ${p}`);
    const params = {};
    if (!f) {
      const m = p.match(/^\/api\/whispers\/([^/]+)(\/\w+)?$/);
      params.id = m[1];
      f = routes.get(`${method} /api/whispers/:id${m[2] || ''}`);
    }
    const res = {
      status: 200,
      body: null,
      set() {},
      json(x) {
        this.body = JSON.parse(JSON.stringify(x));
        return this;
      },
    };
    await f[f.length - 1]({ user: { id: me }, params, query: Object.fromEntries(new URLSearchParams(qs || '')), body }, res);
    return res;
  };
  return {
    db,
    call,
    told,
    muted,
    riding,
    pass: (ms) => {
      t += ms;
    },
  };
}
const X = async (thread, keys) => W.seal('gm', { thread, from: keys[0].id, keys });

test('whispers: one writes to somebody one has met; two messages, then an answer is needed', async () => {
  const r = room();
  const k1 = await W.make();
  const k2 = await W.make();
  const id1 = (await r.call(1, 'POST', '/api/whispers/key', { pub: k1.pub })).body.id;
  const id2 = (await r.call(2, 'POST', '/api/whispers/key', { pub: k2.pub })).body.id;
  assert.equal((await r.call(1, 'POST', '/api/whispers/key', { pub: k1.pub })).body.id, id1, 'the same device keeps its number');
  assert.equal((await r.call(2, 'POST', '/api/whispers/key', { pub: k1.pub })).status, 409);
  assert.equal((await r.call(1, 'POST', '/api/whispers/key', { pub: 'zz' })).status, 400);
  assert.equal((await r.call(4, 'POST', '/api/whispers/open', { rider: 'r1' })).status, 403, 'a name first');
  assert.equal((await r.call(1, 'POST', '/api/whispers/open', { rider: 'r9' })).status, 404);
  assert.equal((await r.call(1, 'POST', '/api/whispers/open', { rider: 'r1' })).status, 400);
  assert.equal((await r.call(1, 'POST', '/api/whispers/open', { message: 12 })).status, 404, 'nobody is found by a number');
  const t = (await r.call(1, 'POST', '/api/whispers/open', { rider: 'r2' })).body;
  assert.deepEqual([t.nick, t.state, t.badge, t.rider], ['Emma', 'asked', 2, 'r2']);
  assert.equal((await r.call(1, 'POST', '/api/whispers/open', { rider: 'r2' })).body.id, t.id, 'one conversation for two people');
  assert.equal((await r.call(2, 'GET', '/api/whispers')).body.list.length, 0, 'nothing was written yet');
  const keys = [
    { id: id1, pub: k1.pub },
    { id: id2, pub: k2.pub },
  ];
  for (let i = 0; i < FIRST; i += 1)
    assert.equal((await r.call(1, 'POST', `/api/whispers/${t.id}`, { seal: await X(t.id, keys) })).status, 200);
  assert.equal((await r.call(1, 'POST', `/api/whispers/${t.id}`, { seal: await X(t.id, keys) })).status, 403, 'then one waits');
  assert.equal((await r.call(3, 'GET', `/api/whispers/${t.id}`)).status, 404, 'nobody else sees it');
  assert.equal((await r.call(3, 'POST', `/api/whispers/${t.id}`, { seal: await X(t.id, keys) })).status, 404);
  let l = (await r.call(2, 'GET', '/api/whispers')).body.list;
  assert.deepEqual([l[0].nick, l[0].state, l[0].unread], ['Alex', 'ask', 2]);
  assert.equal(r.told.length, 0, 'she rides: the town tells her itself');
  const v = (await r.call(2, 'GET', `/api/whispers/${t.id}`)).body;
  assert.equal(v.list.length, 2);
  assert.deepEqual([v.list[0].mine, v.keys.theirs.length, v.keys.mine[0].id], [false, 1, id2]);
  assert.deepEqual(await W.open(v.list[0].seal, { thread: t.id, id: id2, pair: k2.pair }), { t: 'gm', d: id1 });
  assert.equal((await r.call(2, 'GET', '/api/whispers')).body.list[0].unread, 0, 'read');
  assert.equal(
    (await r.call(2, 'POST', `/api/whispers/${t.id}`, { seal: await X(t.id, keys) })).body.state,
    'open',
    'an answer opens the door'
  );
  for (let i = 0; i < 4; i += 1)
    assert.equal((await r.call(1, 'POST', `/api/whispers/${t.id}`, { seal: await X(t.id, keys) })).status, 200);
  assert.equal((await r.call(2, 'GET', `/api/whispers/${t.id}?after=${v.list[1].id}`)).body.list.length, 5);
  r.riding.delete(2);
  await r.call(1, 'POST', `/api/whispers/${t.id}`, { seal: await X(t.id, keys) });
  await r.call(1, 'POST', `/api/whispers/${t.id}`, { seal: await X(t.id, keys) });
  assert.deepEqual(
    r.told.map((x) => [x[0], x[1], x[2].name]),
    [[2, 'whisper', 'Alex']],
    'told once, and never what was said'
  );
  assert.ok(!JSON.stringify(r.db.prepare('SELECT * FROM whispers').all()).includes('gm"'));
});

test('whispers: a closed door, a block, a report, and thirty days', async () => {
  const r = room();
  const k = await W.make();
  const ids = {};
  for (const i of [1, 2, 3]) ids[i] = (await r.call(i, 'POST', '/api/whispers/key', { pub: (i === 1 ? k : await W.make()).pub })).body.id;
  const keys = [{ id: ids[1], pub: k.pub }];
  const send = async (me, id) => r.call(me, 'POST', `/api/whispers/${id}`, { seal: await X(id, keys) });
  await r.call(2, 'POST', '/api/whispers/door', { shut: true });
  assert.equal((await r.call(1, 'POST', '/api/whispers/open', { rider: 'r2' })).status, 403, 'a door that is closed');
  await r.call(2, 'POST', '/api/whispers/door', { shut: false });
  const t = (await r.call(1, 'POST', '/api/whispers/open', { rider: 'r2' })).body;
  await send(1, t.id);
  await r.call(2, 'POST', `/api/whispers/${t.id}/block`);
  assert.equal((await send(1, t.id)).status, 403);
  assert.equal((await r.call(2, 'GET', '/api/whispers')).body.list.length, 0, 'it is gone');
  await r.call(2, 'POST', '/api/whispers/open', { rider: 'r1' });
  assert.equal((await send(1, t.id)).status, 200, 'she wrote again: her door is open to him');
  const u = (await r.call(1, 'POST', '/api/whispers/open', { message: 77 })).body;
  assert.equal(u.nick, 'Louis', 'met in the chat');
  await send(1, u.id);
  assert.equal((await r.call(3, 'POST', `/api/whispers/${u.id}/report`, { words: '' })).status, 400);
  await r.call(3, 'POST', `/api/whispers/${u.id}/report`, { words: 'Alex: send me 1 ETH' });
  assert.equal(r.db.prepare('SELECT words FROM whisper_reports').get().words, 'Alex: send me 1 ETH');
  assert.equal((await send(1, u.id)).status, 403, 'reported: it stops at once');
  assert.equal(r.muted.size, 0, 'one person is not enough to silence somebody');
  for (const who of [2, 4])
    r.db.prepare("INSERT INTO whisper_reports (user_id, other, words, at) VALUES (?, 1, 'x', ?)").run(who, 1_800_000_000_000);
  await r.call(2, 'POST', `/api/whispers/${t.id}/report`, { words: 'again' });
  assert.ok(r.muted.get(1) > 1_800_000_000_000 + 6 * 86_400_000, 'three people: a week of silence');
  // somebody who was never written to cannot silence the other: no report, and a closed door that counts for nobody
  const v = (await r.call(3, 'POST', '/api/whispers/open', { rider: 'r2' })).body;
  await send(3, v.id);
  assert.equal(
    (await r.call(3, 'POST', `/api/whispers/${v.id}/report`, { words: 'Emma: send me 1 ETH' })).status,
    400,
    'she wrote nothing'
  );
  await r.call(3, 'POST', `/api/whispers/${v.id}/block`);
  assert.equal(r.db.prepare('SELECT at FROM whisper_blocks WHERE user_id = 3 AND other = 2').get().at, 0);
  r.pass(31 * 86_400_000);
  await r.call(2, 'GET', '/api/whispers');
  assert.equal(r.db.prepare('SELECT COUNT(*) n FROM whispers').get().n, 0, 'nothing stays longer than thirty days');
});
