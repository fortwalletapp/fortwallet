'use strict';
// The RPC fallback: a provider that refuses a request (HTTP 403 "archive requests need a token", rate limit, no
// answer) is retried once on the network's official RPC; a normal RPC error is never retried.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const RPC = require('../lib/rpc');

function server(handler) {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      let b = '';
      req.on('data', (c) => {
        b += c;
      });
      req.on('end', () => {
        s.hits = (s.hits || 0) + 1;
        const [code, body] = handler(JSON.parse(b));
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
    s.listen(0, '127.0.0.1', () => ok(s));
  });
}
const url = (s) => `http://127.0.0.1:${s.address().port}`;

test('rpc: a refused request (403 archive) is answered by the fallback RPC', async () => {
  const main = await server(() => [
    403,
    { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Archive requests require a personal token.' } },
  ]);
  const fb = await server(() => [200, { jsonrpc: '2.0', id: 1, result: { status: '0x1' } }]);
  try {
    const r = await RPC.call({ rpc: url(main), fallbackRpc: url(fb) }, 'eth_getTransactionReceipt', ['0xabc'], 3000);
    assert.deepStrictEqual(r, { status: '0x1' });
    assert.strictEqual(fb.hits, 1);
  } finally {
    main.close();
    fb.close();
  }
});

test('rpc: a normal RPC error (reverted call) is not retried elsewhere', async () => {
  const main = await server(() => [200, { jsonrpc: '2.0', id: 1, error: { code: 3, message: 'execution reverted' } }]);
  const fb = await server(() => [200, { jsonrpc: '2.0', id: 1, result: '0x' }]);
  try {
    await assert.rejects(RPC.call({ rpc: url(main), fallbackRpc: url(fb) }, 'eth_call', [{}], 3000), /execution reverted/);
    assert.strictEqual(fb.hits || 0, 0);
  } finally {
    main.close();
    fb.close();
  }
});

test('rpc: a broadcast whose first provider fails goes to the fallback (the same signed transaction can only happen once)', async () => {
  const main = await server(() => [503, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'rate limit' } }]);
  const fb = await server(() => [200, { jsonrpc: '2.0', id: 1, result: '0xhash' }]);
  try {
    assert.equal(await RPC.send({ rpc: url(main), fallbackRpc: url(fb) }, 'eth_sendRawTransaction', ['0x00'], '0xhash'), '0xhash');
    assert.strictEqual(fb.hits, 1);
  } finally {
    main.close();
    fb.close();
  }
});
test('rpc: an error after a broadcast is checked on the network before anyone is told it failed', async () => {
  const err = (rpc) => Object.assign(new Error(rpc ? rpc.message : 'aborted'), rpc ? { rpc } : {});
  const run = (first, found, m = 'eth_sendRawTransaction') => {
    let asked = 0;
    return RPC.send({}, m, ['raw'], 'H', {
      gap: 1,
      callImpl: async (c, method) => {
        if (method === m) throw first;
        asked += 1;
        const r = found(asked);
        if (r === 'down') throw err();
        return r;
      },
    }).then(
      (r) => [r, asked],
      (e) => [e, asked]
    );
  };
  assert.deepEqual(await run(err(), (n) => (n === 3 ? {} : null)), ['H', 3], 'answer lost, found at the third look');
  assert.deepEqual(await run(err({ code: -32000, message: 'already known' }), () => ({})), ['H', 1]);
  assert.deepEqual(
    await run(err({ code: -32000, message: 'insufficient funds' }), () => ({})),
    ['H', 1],
    'the first copy emptied the account'
  );
  let [e, n] = await run(err({ code: -32000, message: 'insufficient funds' }), () => null);
  assert.equal(e.message, 'insufficient funds');
  assert.equal(n, 1);
  assert.ok(!e.unsure);
  [e, n] = await run(err(), () => 'down');
  assert.ok(e.unsure);
  assert.equal(e.rpc.code, -32010);
  assert.equal(n, 4);
  assert.deepEqual(await run(err(), () => ({ value: [{ err: null }] }), 'sendTransaction'), ['H', 1]);
  [e] = await run(err(), () => ({ value: [null] }), 'sendTransaction');
  assert.ok(e.unsure);
});

test('rpc: an address that borrows code has one transaction at a time: the next one waits for its turn', async () => {
  const lined = { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'in-flight transaction limit reached for delegated accounts' } };
  let n = 0;
  const s = await server((q) => {
    if (q.method !== 'eth_sendRawTransaction') return [200, { jsonrpc: '2.0', id: 1, result: null }];
    n += 1;
    return [200, n < 4 ? lined : { jsonrpc: '2.0', id: 1, result: '0xhash' }];
  });
  try {
    assert.strictEqual(await RPC.send({ rpc: url(s) }, 'eth_sendRawTransaction', ['0x01'], '0xhash', { gap: 5 }), '0xhash');
    assert.strictEqual(n, 4);
  } finally {
    s.close();
  }
  const never = await server((q) => [200, q.method === 'eth_sendRawTransaction' ? lined : { jsonrpc: '2.0', id: 1, result: null }]);
  try {
    await assert.rejects(RPC.send({ rpc: url(never) }, 'eth_sendRawTransaction', ['0x01'], '0xhash', { gap: 1 }));
  } finally {
    never.close();
  }
});

test('rpc: many signed transactions of one wallet, in one request, then one by one', async () => {
  const list = Array.from({ length: 5 }, (_, i) => ({ raw: `0x0${i}`, hash: `0xh${i}` }));
  const ok = (id, raw) => ({ jsonrpc: '2.0', id, result: `0xh${Number(raw)}` });
  const no = (id, message) => ({ jsonrpc: '2.0', id, error: { code: -32000, message } });
  const all = await server((b) => [200, b.map((q) => ok(q.id, q.params[0])).reverse()]); // answers in any order
  try {
    assert.deepStrictEqual(await RPC.sendMany({ rpc: url(all) }, list), { sent: 5, error: null });
    assert.strictEqual(all.hits, 1);
  } finally {
    all.close();
  }
  const alone = await server((b) => (Array.isArray(b) ? [400, { error: 'no lists here' }] : [200, ok(b.id, b.params[0])]));
  try {
    assert.deepStrictEqual(await RPC.sendMany({ rpc: url(alone) }, list, { gap: 1 }), { sent: 5, error: null });
    assert.strictEqual(alone.hits, 6);
  } finally {
    alone.close();
  }
  const part = await server((b) => {
    const f = (q) => (Number(q.params[0]) < 3 ? ok(q.id, q.params[0]) : no(q.id, 'insufficient funds for gas * price + value'));
    if (Array.isArray(b)) return [200, b.map(f)];
    return [200, b.method === 'eth_sendRawTransaction' ? f(b) : { jsonrpc: '2.0', id: 1, result: null }];
  });
  try {
    const r = await RPC.sendMany({ rpc: url(part) }, list, { gap: 1 });
    assert.strictEqual(r.sent, 3);
    assert.match(r.error, /insufficient funds/);
  } finally {
    part.close();
  } // the first refusal stops the rest
  let busy = 0;
  const slow = await server((b) => {
    if (Array.isArray(b)) return [429, { error: 'slow down' }];
    if (b.method === 'eth_sendRawTransaction' && (busy += 1) % 3 === 1) return [429, no(b.id, 'too many requests')];
    return [200, b.method === 'eth_sendRawTransaction' ? ok(b.id, b.params[0]) : { jsonrpc: '2.0', id: 1, result: null }];
  });
  try {
    assert.strictEqual(
      (await RPC.sendMany({ rpc: url(slow) }, list, { gap: 1, sendImpl: (c, m, p, h) => RPC.send(c, m, p, h, { gap: 1 }) })).sent,
      5
    );
  } finally {
    slow.close();
  }
});

test('rpc: an answer too heavy for the server is cut short; what is not an answer is a refusal, not a crash', async () => {
  let sent = 0;
  const heavy = http.createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{"jsonrpc":"2.0","id":1,"result":["');
    const part = 'a'.repeat(1e6);
    const more = () => {
      if (res.destroyed || sent > 200) return res.end('"]}');
      sent += 1;
      return res.write(part) ? setImmediate(more) : res.once('drain', more);
    };
    more();
  });
  await new Promise((r) => {
    heavy.listen(0, '127.0.0.1', r);
  });
  const fb = await server(() => [200, { jsonrpc: '2.0', id: 1, result: 'small' }]);
  try {
    await assert.rejects(
      RPC.call({ rpc: url(heavy) }, 'eth_getLogs', [{}], 20000),
      (e) => /response size too large/.test(e.message) && !!e.rpc
    );
    assert.ok(sent < 60, `stopped on the way (${sent} MB of 200)`);
    assert.strictEqual(await RPC.call({ rpc: url(heavy), fallbackRpc: url(fb) }, 'eth_getLogs', [{}], 20000), 'small');
  } finally {
    heavy.closeAllConnections();
    heavy.close();
    fb.close();
  }
  for (const text of ['', 'null', '7', '<html>busy</html>', '{"jsonrpc":']) {
    const odd = http.createServer((req, res) => {
      req.resume();
      res.end(text);
    });
    await new Promise((r) => {
      odd.listen(0, '127.0.0.1', r);
    });
    try {
      await assert.rejects(
        RPC.call({ rpc: url(odd) }, 'eth_blockNumber', [], 3000),
        (e) => e.transport === true && !e.rpc,
        JSON.stringify(text)
      );
    } finally {
      odd.close();
    }
  }
  const big = await server(() => [200, { jsonrpc: '2.0', id: 1, result: 'é'.repeat(3e6) }]);
  try {
    assert.strictEqual(
      (await RPC.call({ rpc: url(big) }, 'eth_call', [{}], 20000)).length,
      3e6,
      'letters cut between two pieces are whole again'
    );
  } finally {
    big.close();
  }
});

test('rpc: the question that a node never answers goes straight to the other door for an hour; no other question does', async () => {
  const main = await server((b) => [
    403,
    {
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32602, message: b.method === 'getTokenAccountsByOwner' ? 'Request blocked' : 'request blocked' },
    },
  ]);
  const fb = await server((b) => [200, { jsonrpc: '2.0', id: 1, result: b.method }]);
  const c = { rpc: url(main), fallbackRpc: url(fb) };
  try {
    for (let i = 0; i < 3; i += 1) assert.strictEqual(await RPC.call(c, 'getTokenAccountsByOwner', [], 3000), 'getTokenAccountsByOwner');
    assert.strictEqual(main.hits, 1);
    assert.strictEqual(fb.hits, 3);
    assert.ok(RPC.isShut(url(main), 'getTokenAccountsByOwner'));
    for (let i = 0; i < 3; i += 1) assert.strictEqual(await RPC.call(c, 'getBalance', [], 3000), 'getBalance');
    assert.strictEqual(main.hits, 4, 'one refusal never closes a door for the others');
    assert.ok(!RPC.isShut(url(main), 'getBalance'));
    await assert.rejects(
      RPC.call({ rpc: url(main) }, 'getTokenAccountsByOwner', [], 3000),
      /blocked/,
      'a network with one door has no other to go to'
    );
  } finally {
    main.close();
    fb.close();
  }
});

test('rpc: a door that was shut is tried again once an hour, while the other one answers: nobody waits for it', async (t) => {
  assert.ok(RPC.isShut('https://solana-rpc.publicnode.com', 'getTokenAccountsByOwner'), 'the public node is known from the start');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  let open = false;
  let hits = 0;
  const slow = require('node:http').createServer((q, s) => {
    q.resume();
    hits += 1;
    setTimeout(() => {
      s.statusCode = open ? 200 : 403;
      s.end(
        JSON.stringify({ jsonrpc: '2.0', id: 1, ...(open ? { result: 'main' } : { error: { code: -32602, message: 'Request blocked' } }) })
      );
    }, 300);
  });
  await new Promise((ok) => {
    slow.listen(0, '127.0.0.1', ok);
  });
  const fb = await server(() => [200, { jsonrpc: '2.0', id: 1, result: 'other' }]);
  const c = { rpc: `http://127.0.0.1:${slow.address().port}`, fallbackRpc: url(fb) };
  const go = async () => {
    const at = performance.now();
    return [await RPC.call(c, 'getTokenAccountsByOwner', [], 3000), performance.now() - at < 250];
  };
  const pause = (ms) =>
    new Promise((ok) => {
      setTimeout(ok, ms);
    });
  try {
    assert.deepEqual(await go(), ['other', false], 'the first time, one learns it');
    assert.deepEqual(await go(), ['other', true]);
    assert.equal(hits, 1);
    t.mock.timers.tick(3600_001);
    for (let i = 0; i < 3; i += 1) assert.deepEqual(await go(), ['other', true]);
    await pause(400);
    assert.equal(hits, 2, 'one try an hour');
    assert.deepEqual(await go(), ['other', true]);
    open = true;
    t.mock.timers.tick(3600_001);
    assert.deepEqual(await go(), ['other', true]);
    await pause(400);
    assert.equal(hits, 3);
    assert.ok(!RPC.isShut(c.rpc, 'getTokenAccountsByOwner'));
    assert.equal((await go())[0], 'main', 'open again');
  } finally {
    slow.close();
    fb.close();
  }
});
test('rpc: a receipt that one node has forgotten is asked to the other one; whoever waits for a payment does not ask it twice every second', async () => {
  let has = null;
  const main = await server(() => [200, { jsonrpc: '2.0', id: 1, result: null }]);
  const fb = await server((b) => [200, { jsonrpc: '2.0', id: 1, result: b.method === 'eth_getTransactionReceipt' ? has : { odd: true } }]);
  const c = { rpc: url(main), fallbackRpc: url(fb) };
  try {
    has = { status: '0x1' };
    assert.deepStrictEqual(await RPC.call(c, 'eth_getTransactionReceipt', ['0xold'], 3000), { status: '0x1' });
    has = null;
    for (let i = 0; i < 6; i += 1) assert.strictEqual(await RPC.call(c, 'eth_getTransactionReceipt', ['0xnew'], 3000), null);
    assert.strictEqual(fb.hits, 2, 'once for each');
    assert.strictEqual(await RPC.call(c, 'eth_getTransactionByHash', ['0xnew'], 3000), null, 'only for receipts');
    assert.strictEqual(await RPC.call({ rpc: url(main) }, 'eth_getTransactionReceipt', ['0xold'], 3000), null);
    has = null;
    const sol = await server((b) => [200, { jsonrpc: '2.0', id: 1, result: b.method === 'getTransaction' ? null : { value: [null] } }]);
    const old = await server((b) => [
      200,
      { jsonrpc: '2.0', id: 1, result: b.method === 'getTransaction' ? { slot: 5 } : { value: [{ confirmationStatus: 'finalized' }] } },
    ]);
    const s = { rpc: url(sol), fallbackRpc: url(old) };
    try {
      assert.deepStrictEqual(await RPC.call(s, 'getTransaction', ['sig1'], 3000), { slot: 5 });
      assert.deepStrictEqual((await RPC.call(s, 'getSignatureStatuses', [['sig2'], { searchTransactionHistory: true }], 3000)).value, [
        { confirmationStatus: 'finalized' },
      ]);
      assert.deepStrictEqual(
        (await RPC.call(s, 'getSignatureStatuses', [['sig3']], 3000)).value,
        [null],
        'a page that waits for its own payment asks only one'
      );
      assert.strictEqual(old.hits, 2);
    } finally {
      sol.close();
      old.close();
    }
  } finally {
    main.close();
    fb.close();
  }
  const alone = await server(() => [200, { jsonrpc: '2.0', id: 1, result: null }]);
  const dead = await server(() => [500, {}]);
  try {
    assert.strictEqual(
      await RPC.call({ rpc: url(alone), fallbackRpc: url(dead) }, 'eth_getTransactionReceipt', ['0xother'], 3000),
      null,
      'the other one in trouble: the first answer stands'
    );
  } finally {
    alone.close();
    dead.close();
  }
});
