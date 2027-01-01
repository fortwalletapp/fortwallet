'use strict';
// Several wallets in one account (lib/wallets.js, public/js/keybox.js): node --test test/wallets.test.js
process.env.KEYSTORE_MIN_SCRYPT_N = process.env.KEYSTORE_MIN_SCRYPT_N || '1024';
process.env.FW_TEST_KEYSTORES = '1';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ethers = require('ethers');
const { createApp } = require('../server');
const SOL = require('../shared/solana');
const BTC = require('../shared/bitcoin');
const BOX = require('../public/js/keybox');
const L = require('../lib/wallets');
const { open } = require('../lib/db');
const { Wallet, encryptKeystoreJson, keccak256, toUtf8Bytes, Transaction } = ethers;
const libs = { ethers, FWSol: SOL, FWBtc: BTC };
const low = (x) => String(x).toLowerCase();
const seal = (w, pw) =>
  encryptKeystoreJson(
    { address: w.address, privateKey: w.privateKey, mnemonic: { entropy: w.mnemonic.entropy, path: w.path, locale: 'en' } },
    pw,
    { scrypt: { N: 1024 } }
  );
const authOf = (pw) => keccak256(toUtf8Bytes(`login ${pw}`)).slice(2); // stands for the browser's PBKDF2

/** a network that takes any transaction */
function node() {
  const sent = [];
  const bal = new Map();
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => {
      b += d;
    });
    req.on('end', () => {
      const { id, method, params } = JSON.parse(b);
      let result = null;
      if (method === 'eth_blockNumber') result = '0x10';
      else if (method === 'eth_chainId') result = '0x7a69';
      else if (method === 'eth_getBalance') result = `0x${(bal.get(low(params[0])) || 0n).toString(16)}`;
      else if (method === 'eth_call') result = '0x';
      else if (method === 'eth_getCode') result = '0x';
      else if (method === 'eth_sendRawTransaction') {
        sent.push(params[0]);
        result = Transaction.from(params[0]).hash;
      } else if (method === 'getBalance') result = { value: Number(bal.get(params[0]) || 0n) };
      else if (method === 'getTokenAccountsByOwner') result = { value: [] };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  });
  return new Promise((ok) => {
    srv.listen(0, '127.0.0.1', () => ok({ sent, bal, url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() }));
  });
}
async function start(opts = {}) {
  const net = await node();
  const chain = {
    id: 31337,
    key: 'local',
    name: 'Local',
    short: 'L',
    symbol: 'ETH',
    priceId: null,
    rpc: net.url,
    explorer: 'https://x.test',
    tokens: [],
  };
  const app = createApp({
    dev: true,
    dbFile: ':memory:',
    chains: [chain],
    solana: { id: 501, key: 'solana', name: 'Solana', symbol: 'SOL', rpc: net.url, explorer: 'https://s.test', tokens: [] },
    stocksEnabled: false,
    noTimers: true,
    pace: [100000, 100000],
    ...opts,
  });
  const srv = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const db = app.locals.db;
  const call = async (cookie, method, p, body, wallet) => {
    const r = await fetch(base + p, {
      method,
      redirect: 'manual',
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        Origin: base,
        ...(wallet ? { 'X-Fort-Wallet': wallet } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let j = text;
    try {
      j = JSON.parse(text);
    } catch {
      /* a page */
    }
    return { status: r.status, body: j, text, headers: r.headers };
  };
  /** a person: their main wallet, their password, and what their browser does */
  async function person(email, pw = 'a long test password') {
    const main = Wallet.createRandom();
    const k = SOL.fromSeed(main.mnemonic.computeSeed());
    const b = BTC.fromSeed(ethers.getBytes(main.mnemonic.computeSeed()));
    const r = await call(null, 'POST', '/api/signup', {
      email,
      auth: authOf(pw),
      address: main.address,
      keystore: await seal(main, pw),
      solAddress: k.address,
      solProof: SOL.sign(k.secret, `Fort Wallet Solana key\nAccount: ${main.address}`),
      btcAddress: b.address,
      btcProof: BTC.signProof(b.secret, main.address),
    });
    assert.equal(r.status, 200, r.text);
    const me = { email, pw, main, cookie: r.headers.get('set-cookie').split(';')[0] };
    me.get = (p, wallet) => call(me.cookie, 'GET', p, null, wallet);
    me.post = (p, body, wallet) => call(me.cookie, 'POST', p, body, wallet);
    me.login = async (x = me.pw) => {
      const l = await call(null, 'POST', '/api/login', { email, auth: authOf(x) });
      return {
        ...me,
        cookie: (l.headers.get('set-cookie') || '').split(';')[0],
        status: l.status,
        get: (p, w) => call((l.headers.get('set-cookie') || '').split(';')[0], 'GET', p, null, w),
        post: (p, body, w) => call((l.headers.get('set-cookie') || '').split(';')[0], 'POST', p, body, w),
      };
    };
    me.pack = async (text, over = {}) => {
      const w = BOX.read(text, libs);
      const box = await BOX.seal(main.mnemonic.computeSeed(), w.secret, { ...w, main: main.address });
      return {
        auth: authOf(me.pw),
        kind: w.kind,
        address: w.address || undefined,
        solAddress: w.solAddress || undefined,
        btcAddress: w.btcAddress || undefined,
        proofs: w.proofs(main.address),
        box,
        ...over,
      };
    };
    me.bring = async (text, over) => {
      const x = await me.post('/api/wallets/import', await me.pack(text, over));
      return x.status === 200 ? x.body.wallet : x;
    };
    /** what a page does to sign: opens the main wallet with the password, then the box */
    me.unlock = async (id, x = me.pw) => {
      const r2 = await me.get('/api/wallet/keystore', id);
      const m = await Wallet.fromEncryptedJson(r2.body.keystore, x);
      return r2.body.wallet ? BOX.unlock(m.mnemonic.computeSeed(), { ...r2.body.wallet, main: r2.body.address }, libs) : m;
    };
    return me;
  }
  return {
    app,
    db,
    base,
    net,
    call,
    person,
    close: () => {
      srv.close();
      net.close();
    },
  };
}
const other = () => {
  const w = Wallet.createRandom();
  const s = w.mnemonic.computeSeed();
  const k = SOL.fromSeed(s);
  const b = BTC.fromSeed(ethers.getBytes(s));
  return {
    w,
    evm: w.privateKey,
    sol: k.exportKey(),
    btc: BTC.wif(b.secret),
    words: w.mnemonic.phrase,
    address: w.address,
    solAddress: k.address,
    btcAddress: b.address,
  };
};

test('what someone pastes: every way other wallets show a key, and plain words for what is not one', () => {
  const o = other();
  const k = SOL.fromSecret(o.sol);
  const list = JSON.stringify([...k.secret, ...k.publicKey]);
  const read = (t) => {
    const r = BOX.read(t, libs);
    return [r.kind, r.address, r.solAddress, r.btcAddress];
  };
  for (const t of [o.evm, o.evm.slice(2), o.evm.toUpperCase().replace('0X', '0x'), `  "${o.evm}"\n`, o.evm.replace(/(.{8})/g, '$1 ')])
    assert.deepEqual(read(t), ['evm', o.address, null, null], t);
  for (const t of [o.sol, list, list.replace(/,/g, ', '), Buffer.concat([k.secret, k.publicKey]).toString('hex')])
    assert.deepEqual(read(t), ['sol', null, o.solAddress, null], t);
  for (const t of [o.btc, `p2wpkh:${o.btc}`]) assert.deepEqual(read(t), ['btc', null, null, o.btcAddress]);
  for (const t of [
    o.words,
    o.words.toUpperCase(),
    o.words.split(' ').join('\n'),
    o.words
      .split(' ')
      .map((w, i) => `${i + 1}. ${w}`)
      .join('  '),
  ])
    assert.deepEqual(read(t), ['words', o.address, o.solAddress, o.btcAddress], t);
  const twenty = ethers.Mnemonic.fromEntropy(ethers.randomBytes(32)).phrase;
  assert.equal(read(twenty)[1], Wallet.fromPhrase(twenty).address, '24 words');
  const no = (t, re) =>
    assert.throws(
      () => BOX.read(t, libs),
      (e) => re.test(e.message) && !e.message.includes(o.evm.slice(2)),
      t
    );
  no('', /Paste/);
  for (const a of [o.address, o.solAddress, o.btcAddress]) no(a, /This is an address, not a key/);
  no(o.evm.slice(0, -1), /64 characters/);
  no(`0x${'0'.repeat(64)}`, /not a valid private key/);
  no(`0x${'f'.repeat(64)}`, /not a valid private key/);
  no(o.sol.slice(1), /cannot|Fort Wallet can read/);
  no(`${o.btc.slice(0, -1)}${o.btc.at(-1) === 'a' ? 'b' : 'a'}`, /Fort Wallet can read/);
  no('5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ', /old form/);
  no('one two three four five', /You typed 5 words/);
  no(`${o.words.split(' ').slice(0, 11).join(' ')} zebraa`, /not valid recovery words/);
  no('{"version":3,"crypto":{"ciphertext":"00"}}', /keystore file/);
  no('hello', /Fort Wallet can read/);
  no(list.replace(/\d+\]$/, `${k.publicKey.at(-1) ? 0 : 1}]`), /not a valid Solana key file/);
});

test('a locked key opens for its account, its kind and its addresses only', async () => {
  const main = Wallet.createRandom();
  const seed = main.mnemonic.computeSeed();
  const o = other();
  const w = { ...BOX.read(o.evm, libs), main: main.address };
  const a = await BOX.seal(seed, w.secret, w);
  const b = await BOX.seal(seed, w.secret, w);
  assert.notEqual(a, b, 'never twice the same');
  assert.ok(L.validBox(a));
  assert.ok(!a.includes(o.evm.slice(2, 20)));
  assert.equal((await BOX.unlock(seed, { ...w, box: a }, libs)).privateKey, o.evm);
  const long = { ...BOX.read(ethers.Mnemonic.fromEntropy(ethers.randomBytes(32)).phrase, libs), main: main.address };
  assert.equal((await BOX.seal(seed, long.secret, long)).length, a.length, 'the size says nothing of what is inside');
  const shut = (f, why) => assert.rejects(f, /could not be opened/, why);
  const j = JSON.parse(a);
  const bent = (k) => {
    const x = Buffer.from(j[k], 'base64');
    x[1] ^= 1;
    return JSON.stringify({ ...j, [k]: x.toString('base64') });
  };
  await shut(BOX.unlock(Wallet.createRandom().mnemonic.computeSeed(), { ...w, box: a }, libs), 'other words');
  await shut(BOX.unlock(seed, { ...w, main: o.address, box: a }, libs), 'moved to another account');
  await shut(BOX.unlock(seed, { ...w, address: main.address, box: a }, libs), 'shown as another address');
  await shut(BOX.unlock(seed, { ...w, kind: 'words', box: a }, libs), 'another kind');
  for (const k of ['salt', 'iv', 'ct']) await shut(BOX.unlock(seed, { ...w, box: bent(k) }, libs), k);
  // the server takes a locked box, and nothing that looks like an open key
  for (const x of [
    o.evm,
    JSON.stringify({ key: o.evm }),
    JSON.stringify({ ...j, key: 1 }),
    JSON.stringify({ ...j, ct: Buffer.from(o.evm).toString('base64') }),
    JSON.stringify({ ...j, v: 2 }),
    JSON.stringify({ v: 1, salt: j.salt, iv: j.iv }),
    `${a} `.repeat(3),
    '[]',
    'null',
    null,
    {},
  ])
    assert.ok(!L.validBox(x), String(x).slice(0, 40));
});

test('import: the password, a proof for each address, a locked box, once each, twenty at most', async (t) => {
  const s = await start();
  t.after(s.close);
  const me = await s.person('ann@example.com');
  const o = other();
  const good = await me.pack(o.evm);
  const go = (x) => me.post('/api/wallets/import', x);
  assert.equal((await s.call(null, 'GET', '/api/wallets')).status, 401);
  assert.equal((await s.call(me.cookie, 'POST', '/api/wallets/import', good)).status, 200);
  await me.post('/api/wallets/remove', { id: (await me.get('/api/wallets')).body.wallets[1].id, auth: authOf(me.pw) });
  const bad = [
    [{ auth: authOf('wrong') }, 400, /password is wrong/],
    [{ auth: undefined }, 400, /password/],
    [{ kind: 'main' }, 400],
    [{ kind: 'constructor' }, 400],
    [{ kind: 'sol' }, 400],
    [{ kind: 'words' }, 400],
    [{ proofs: {} }, 400],
    [{ proofs: undefined }, 400],
    [{ proofs: BOX.read(o.evm, libs).proofs(o.address) }, 400],
    [{ address: other().address }, 400],
    [{ address: 'x' }, 400],
    [{ box: o.evm }, 400],
    [{ box: undefined }, 400],
  ];
  for (const [x, code, re] of bad) {
    const r = await go({ ...good, ...x });
    assert.equal(r.status, code, JSON.stringify(x));
    if (re) assert.match(r.body.error, re);
  }
  assert.equal((await me.get('/api/wallets')).body.wallets.length, 1, 'nothing was kept');
  const eve = await s.person('eve@example.com'); // someone else's proof, for the same wallet
  assert.equal(
    (await eve.post('/api/wallets/import', { ...good, auth: authOf(eve.pw) })).status,
    400,
    'a proof made for one account is worth nothing in another one'
  );
  assert.equal(
    (await go({ ...good, proofs: { evm: new Wallet(o.evm).signMessageSync(L.proofText(me.main.address, o.address)) } })).status,
    400,
    'a message signed for a site is not a proof'
  );
  const r = await go({ ...good, name: '  My <b>bot</b>\u202e  ' });
  assert.equal(r.status, 200);
  assert.equal(r.body.wallet.name, 'My b bot /b'.length ? r.body.wallet.name : '');
  assert.ok(!/[<>\u202e]/.test(r.body.wallet.name));
  assert.equal(r.body.wallet.address, o.address);
  assert.equal(r.body.wallet.solAddress, null);
  assert.ok(!('box' in r.body.wallet));
  const again = await go(await me.pack(o.words));
  assert.equal(again.status, 409, 'the same wallet, by its words');
  assert.match(again.body.error, /already in your account/);
  assert.match((await go(await me.pack(me.main.privateKey))).body.error, /already your main wallet/);
  assert.match((await go(await me.pack(me.main.mnemonic.phrase))).body.error, /already your main wallet/);
  assert.match((await go(await me.pack(SOL.fromSeed(me.main.mnemonic.computeSeed()).exportKey()))).body.error, /already your main wallet/);
  assert.match((await go({ ...(await me.pack(other().evm)), name: r.body.wallet.name.toUpperCase() })).body.error, /already has this name/);
  assert.match((await go({ ...(await me.pack(other().evm)), name: 'main' })).body.error, /already has this name/);
  for (let i = 0; i < 19; i += 1) assert.equal((await me.bring(other().evm)).status, undefined);
  assert.match((await go(await me.pack(other().evm))).body.error, /up to 20 wallets/);
  assert.equal((await me.get('/api/wallets')).body.wallets.length, 21);
  for (let i = 0; i < 12; i += 1) await go({ ...good, auth: authOf('wrong') });
  assert.equal((await go({ ...good })).status, 429, 'the password cannot be guessed here');
});

test("names: numbers by default, a name of one's own, never twice the same", async (t) => {
  const s = await start();
  t.after(s.close);
  const me = await s.person('ann@example.com');
  const a = await me.bring(other().evm);
  const b = await me.bring(other().sol);
  const c = await me.bring(other().btc);
  assert.deepEqual(
    [a, b, c].map((w) => [w.no, w.name, w.kind]),
    [
      [1, null, 'evm'],
      [2, null, 'sol'],
      [3, null, 'btc'],
    ]
  );
  const name = (id, x) => me.post('/api/wallets/name', { id, name: x });
  assert.equal((await name(b.id, 'Trench bot')).body.wallet.name, 'Trench bot');
  assert.equal((await name(a.id, 'trench BOT')).status, 400);
  assert.equal((await name(a.id, 'Imported wallet 3')).status, 400);
  assert.equal((await name(a.id, 'MAIN')).status, 400);
  assert.equal((await name('main', 'Savings')).body.wallet.name, 'Savings');
  assert.equal((await name(a.id, 'Main')).status, 200, 'free once the main one has another name');
  assert.equal((await name('main', '')).status, 200);
  assert.equal((await name(b.id, '')).body.wallet.name, null);
  assert.equal((await name(b.id, 'x'.repeat(80))).body.wallet.name.length, 24);
  assert.equal((await name('nothere123', 'x')).status, 404);
  assert.equal((await name(b.id, { a: 1 })).status, 200);
  await me.post('/api/wallets/remove', { id: a.id, auth: authOf(me.pw) });
  assert.equal((await me.bring(other().evm)).no, 1, 'the first free number');
  assert.notEqual((await me.get('/api/wallets')).body.wallets.find((w) => w.no === 1).id, a.id, 'but never the same reference');
});

test('the wallet of a request: the one the page shows, else the one chosen on this device; never the wallet of someone else', async (t) => {
  const s = await start();
  t.after(s.close);
  const me = await s.person('ann@example.com');
  const eve = await s.person('eve@example.com');
  const o = other();
  const a = await me.bring(o.evm, { use: false });
  const z = await eve.bring(other().evm);
  assert.equal((await me.get('/api/me')).body.address, me.main.address, 'use: false leaves the choice as it was');
  assert.equal((await me.post('/api/wallets/use', { id: a.id })).status, 200);
  const x = (await me.get('/api/me')).body;
  assert.equal(x.address, o.address);
  assert.equal(x.solAddress, null);
  assert.equal(x.btcAddress, null);
  assert.equal(x.email, 'ann@example.com');
  assert.equal(x.main, me.main.address);
  assert.equal(x.wallet.id, a.id);
  assert.equal((await me.get('/api/me', 'main')).body.address, me.main.address);
  assert.equal((await me.get('/api/me?wallet=main')).body.address, me.main.address);
  assert.equal((await me.get('/api/me', a.id)).body.address, o.address);
  const l = (await me.get('/api/wallets', 'main')).body;
  assert.equal(l.now, 'main');
  assert.equal(l.chosen, a.id);
  for (const id of [z.id, 'nothere123', '1', 'Main', '../x', "' OR 1=1"]) {
    assert.equal((await me.get('/api/me', id)).status, 409, id);
    assert.equal((await me.post('/api/wallets/use', { id })).status, 404);
    assert.equal((await me.post('/api/wallets/remove', { id, auth: authOf(me.pw) })).status, 404);
  }
  assert.equal((await me.get(`/api/me?wallet=${z.id}`)).status, 409);
  const second = await me.login();
  assert.equal((await second.get('/api/me')).body.address, me.main.address, 'the choice is the one of a device');
  // the pages say which wallet they show, and nothing more of it
  const p = (await me.get('/app')).text;
  assert.ok(p.includes(`<html data-wallet="${a.id}"`));
  assert.ok(!p.includes(o.address) && !p.includes(me.main.address) && !p.includes('ann@example.com'));
  assert.ok((await me.get('/app/export?w=main')).text.includes('data-wallet="main"'));
  assert.ok((await me.get(`/app?w=${z.id}`)).text.includes(`data-wallet="${a.id}"`), 'an unknown one in a link changes nothing');
  assert.ok((await me.get('/app/settings')).text.includes('data-wallet="main"'));
  assert.ok(!(await me.get('/')).text.includes('data-wallet'));
  assert.ok(!(await s.call(null, 'GET', '/login')).text.includes('data-wallet'));
});

test("each wallet has its own operations and its own requests; contacts, networks, alerts and the chat are the person's", async (t) => {
  const s = await start();
  t.after(s.close);
  const me = await s.person('ann@example.com');
  const o = other();
  const a = await me.bring(o.evm);
  const to = other().address;
  const send = (w, wallet, nonce = 0) =>
    w
      .signTransaction({ chainId: 31337, to, value: 5n, nonce, gasLimit: 21000n, gasPrice: 1n, type: 0 })
      .then((raw) => me.post('/api/rpc/31337', { jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] }, wallet));
  assert.ok((await send(new Wallet(o.evm), a.id)).body.result);
  assert.ok((await send(me.main, 'main')).body.result);
  assert.ok((await send(me.main, a.id, 1)).body.result, 'signed by another wallet of the same person (an open page, the extension)');
  assert.match((await send(Wallet.createRandom(), a.id)).body.error.message, /not signed by your wallet/);
  assert.equal((await me.get('/api/transactions', a.id)).body.transactions.length, 1);
  assert.equal((await me.get('/api/transactions', 'main')).body.transactions.length, 2, 'written down where it was signed');
  assert.equal((await me.get('/api/history', a.id)).body.entries.length, 1);
  const e = (await me.get('/api/history', 'main')).body;
  assert.equal(e.entries.length, 2);
  await me.post('/api/contacts', { address: to, label: 'Bob' }, a.id);
  for (const w of [a.id, 'main']) {
    const b = (await me.get('/api/address-book', w)).body;
    assert.deepEqual(
      b.contacts.map((c) => c.label),
      ['Bob']
    );
    assert.deepEqual(b.recipients.map(low), [low(to)]);
    assert.deepEqual(
      b.own.map((x) => x.id),
      [w === 'main' ? a.id : 'main']
    );
  }
  assert.equal((await me.get('/api/history', a.id)).body.entries[0].who.name, 'Bob');
  // money between two wallets of the same person is named after them
  const raw = await me.main.signTransaction({
    chainId: 31337,
    to: o.address,
    value: 9n,
    nonce: 7,
    gasLimit: 21000n,
    gasPrice: 1n,
    type: 0,
  });
  await me.post('/api/rpc/31337', { jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] }, 'main');
  assert.equal((await me.get('/api/history?q=imported', 'main')).body.entries[0].who.name, 'Imported wallet 1');
  await me.post('/api/networks', { chainId: 43114 }, a.id);
  for (const w of [a.id, 'main']) assert.ok((await me.get('/api/chains', w)).body.chains.some((c) => c.id === 43114));
  assert.equal((await me.post('/api/chat/nickname', { nickname: 'annie', rules: true }, a.id)).status, 200);
  assert.equal((await me.get('/api/chat/me', 'main')).body.nickname, 'annie');
  const ask = await me.post('/api/asks', { unit: 'ETH', amount: '1', name: 'Ann' }, a.id);
  assert.equal(ask.status, 200, ask.text);
  assert.equal((await me.get('/api/asks', 'main')).body.asks.length, 0);
  const pub = (await s.call(null, 'GET', `/api/ask/${ask.body.ask.id}`)).body;
  assert.ok(pub.ways.length && pub.ways.every((w) => w.to === o.address), 'the money goes to the wallet that asked');
  assert.equal((await me.get(`/api/ask/${ask.body.ask.id}`, 'main')).body.mine, true);
  // what arrives on an imported wallet is said to its person, with its name
  const alerts = s.db.prepare('SELECT user_id, code FROM notices').all();
  assert.equal(alerts.length, 0);
  const id = s.db.prepare('SELECT id FROM users WHERE wallet_ref = ?').get(a.id).id;
  await s.app.locals.moves;
  const { textOf } = require('../lib/alerts');
  assert.equal(
    textOf('en', 'got', { amount: '5 USDC', network: 'Base', wallet: { label: null, no: 2 } }),
    'Imported wallet 2: You received 5 USDC on Base.'
  );
  assert.equal(
    textOf('en', 'got', { amount: '5 USDC', network: 'Base', wallet: { label: 'Bot', no: 2 } }),
    'Bot: You received 5 USDC on Base.'
  );
  assert.ok(id);
});

test('a Solana or a Bitcoin key: its own networks only, and no page that would need another address', async (t) => {
  const s = await start({ tradeEnabled: true });
  t.after(s.close);
  const me = await s.person('ann@example.com');
  const o = other();
  s.net.bal.set(o.solAddress, 3_000_000_000n);
  const a = await me.bring(o.sol);
  const b = await me.bring(other().btc);
  const w = await me.bring(other().words);
  const p = (await me.get('/api/portfolio', a.id)).body;
  assert.equal(p.address, null);
  assert.equal(p.solAddress, o.solAddress);
  assert.deepEqual(
    p.chains.map((c) => c.chainId),
    [501]
  );
  assert.equal(p.chains[0].assets[0].balance, '3000000000');
  assert.ok((await me.get('/api/portfolio', w.id)).body.chains.some((c) => c.chainId === 31337));
  const h = async (u, id) => /<h1>Choose another wallet<\/h1>/.test((await me.get(`${u}?w=${id}`)).text);
  for (const u of ['/app/vault', '/app/permissions', '/app/connect', '/app/gas']) {
    assert.ok(await h(u, a.id), u);
    assert.ok(await h(u, b.id), u);
    assert.ok(!(await h(u, w.id)), u);
    assert.ok(!(await h(u, 'main')), u);
  }
  assert.ok(!(await h('/app/trade', a.id)));
  assert.ok(await h('/app/trade', b.id));
  for (const u of ['/app', '/app/send', '/app/receive', '/app/history', '/app/emergency', '/app/settings'])
    assert.ok(!(await h(u, a.id)), u);
  for (const [m, u, body, code] of [
    ['get', '/api/permissions', null, 200],
    ['get', '/api/history', null, 200],
    ['get', '/api/pnl', null, 200],
    ['get', '/api/asks', null, 200],
    ['get', '/api/trade/config', null, 200],
    ['get', '/api/vault/31337', null, 404],
    ['post', '/api/tokens', { chainId: 31337, address: other().address }, 400],
    ['post', '/api/gasless', { chainId: 31337 }, 400],
    [
      'get',
      `/api/trade/quote?fromChain=31337&toChain=31337&fromAmount=5&fromToken=${other().address}&toToken=${other().address}`,
      null,
      400,
    ],
  ])
    for (const id of [a.id, b.id]) {
      const r = await (m === 'get' ? me.get(u, id) : me.post(u, body, id));
      assert.equal(r.status, code, `${u} ${r.text.slice(0, 120)}`);
    }
  assert.deepEqual((await me.get('/api/asks', a.id)).body.units.sort(), ['SOL']);
});

test('an imported wallet is not an account: no login, no recovery, no rights of its own', async (t) => {
  const s = await start();
  t.after(s.close);
  const boss = await s.person('ann@example.com');
  const o = other();
  await boss.bring(o.words);
  const row = s.db.prepare('SELECT * FROM users WHERE parent_id IS NOT NULL').get();
  for (const email of [row.email, `${row.email}@x.io`, o.address])
    for (const auth of [authOf(boss.pw), '', '00'.repeat(32)])
      assert.ok([400, 401, 429].includes((await s.call(null, 'POST', '/api/login', { email, auth })).status));
  assert.equal((await s.call(null, 'POST', '/api/recover/challenge', { email: row.email })).status, 400);
  assert.equal((await s.call(null, 'POST', '/api/signup', { email: row.email, auth: authOf('x') })).status, 400);
  const c = (await s.call(null, 'POST', '/api/recover/challenge', { email: 'ann@example.com' })).body;
  const sig = o.w.signingKey.sign(keccak256(toUtf8Bytes(c.message))).serialized;
  assert.equal(
    (
      await s.call(null, 'POST', '/api/recover', {
        nonce: c.nonce,
        signature: sig,
        newAuth: authOf('new'),
        keystore: await seal(o.w, 'new'),
      })
    ).status,
    400,
    'the words of an imported wallet do not open the account'
  );
  assert.equal(row.auth_hash, '');
  assert.equal(row.auth_salt, '');
  assert.match(row.email, /^wallet:/);
});

test('the key never leaves the browser: not in what is sent, not in the database', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-w-'));
  const file = path.join(dir, 'a.db');
  const s = await start({ dbFile: file });
  t.after(() => {
    s.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const me = await s.person('ann@example.com');
  const os2 = [other(), other(), other(), other()];
  const said = [];
  for (const [i, k] of ['evm', 'sol', 'btc', 'words'].entries()) {
    const x = await me.pack(os2[i][k]);
    said.push(JSON.stringify(x));
    assert.equal((await me.post('/api/wallets/import', x)).status, 200);
  }
  for (const u of ['/api/wallets', '/api/me', '/api/wallet/keystore?all=1', '/app/wallets', '/app/export'])
    said.push((await me.get(u)).text);
  s.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const disk = Buffer.concat(
    fs
      .readdirSync(dir)
      .filter((f) => /a\.db/.test(f))
      .map((f) => fs.readFileSync(path.join(dir, f)))
  );
  const all = Buffer.concat([disk, Buffer.from(said.join('\n'))]);
  for (const o of os2) {
    const raws = [
      o.evm.slice(2),
      o.sol,
      o.btc,
      o.words,
      o.words.split(' ').slice(3, 7).join(' '),
      Buffer.from(o.evm.slice(2), 'hex'),
      Buffer.from(o.evm.slice(2)).toString('base64').slice(0, 40),
      Buffer.from(o.evm.slice(2), 'hex').toString('base64').slice(0, 40),
      Buffer.from(SOL.fromSecret(o.sol).secret),
    ];
    for (const r of raws) assert.ok(!all.includes(r), 'an open key was found');
  }
  assert.ok(all.includes(os2[0].address), 'the public address is there: the search works');
  assert.ok(!(await me.get('/api/wallets')).text.includes('"box"'));
  assert.ok(!(await me.get('/api/me')).text.includes('box'));
  const k = (await me.get('/api/wallet/keystore')).body;
  assert.equal(k.wallet.kind, 'words');
  assert.equal((await me.get('/api/wallet/keystore', 'main')).body.wallet, null);
  assert.equal((await me.get('/api/wallet/keystore?all=1', 'main')).body.wallets.length, 4);
});

test('a new password, and an account recovered with its 12 words: the imported wallets still open', async (t) => {
  const s = await start();
  t.after(s.close);
  const me = await s.person('ann@example.com');
  const o = other();
  const a = await me.bring(o.evm);
  const z = other();
  const b = await me.bring(z.sol);
  assert.equal((await me.unlock(a.id)).privateKey, o.evm);
  assert.equal((await me.unlock(b.id)).sol.address, z.solAddress);
  const next = 'another long password';
  const m = await me.unlock('main');
  assert.equal(
    (await me.post('/api/password', { auth: authOf(me.pw), newAuth: authOf(next), keystore: await seal(m, next) }, a.id)).status,
    200,
    'asked from the page of an imported wallet too'
  );
  assert.equal((await me.unlock(a.id, next)).privateKey, o.evm);
  await assert.rejects(me.unlock(a.id, me.pw), /incorrect password/i);
  assert.equal((await me.login()).status, 401);
  assert.equal((await me.login(next)).status, 200);
  const c = (await s.call(null, 'POST', '/api/recover/challenge', { email: me.email })).body;
  const last = 'a third long password';
  const r = await s.call(null, 'POST', '/api/recover', {
    nonce: c.nonce,
    signature: me.main.signingKey.sign(keccak256(toUtf8Bytes(c.message))).serialized,
    newAuth: authOf(last),
    keystore: await seal(me.main, last),
  });
  assert.equal(r.status, 200);
  me.cookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await me.get('/api/me')).body.wallet.id, 'main');
  assert.equal((await me.get('/api/wallets')).body.wallets.length, 3);
  assert.equal((await me.unlock(a.id, last)).privateKey, o.evm);
  assert.equal((await me.unlock(b.id, last)).sol.address, z.solAddress);
});

test('removing a wallet: the password, never the main one, everything of it goes, and every device falls back on the main one', async (t) => {
  const s = await start();
  t.after(s.close);
  const me = await s.person('ann@example.com');
  const o = other();
  const a = await me.bring(o.evm);
  const phone = await me.login();
  await phone.post('/api/wallets/use', { id: a.id });
  await me.post('/api/asks', { unit: 'ETH', amount: '1', name: 'Ann' }, a.id);
  const rm = (id, pw = me.pw) => me.post('/api/wallets/remove', { id, auth: authOf(pw) });
  assert.equal((await rm(a.id, 'wrong')).status, 400);
  assert.equal((await rm('main')).status, 400);
  assert.equal((await me.get('/api/wallets')).body.wallets.length, 2);
  assert.equal((await rm(a.id)).status, 200);
  for (const x of [me, phone]) assert.equal((await x.get('/api/me')).body.address, me.main.address);
  assert.equal((await me.get('/api/me', a.id)).status, 409, 'a page still open on it is told to load again');
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM asks').get().n, 0);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM users').get().n, 1);
  assert.equal((await rm(a.id)).status, 404);
  const back = await me.bring(o.evm);
  assert.equal(back.address, o.address, 'it can come back with its key');
  assert.equal((await me.post('/api/account/delete', { auth: authOf(me.pw) }, back.id)).status, 200);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM users').get().n, 0, 'the account goes with its wallets');
  assert.equal((await phone.get('/api/me')).status, 401);
  const log = (await (await s.person('zoe@example.com')).get('/api/activity')).body.events.map((e) => e.event);
  assert.deepEqual(log, ['account_created']);
});

test('a database made before this: the columns are added, nobody loses anything', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-old-'));
  const file = path.join(dir, 'a.db');
  let db = open(file);
  db.exec('PRAGMA foreign_keys = OFF; DROP INDEX users_wallet; ALTER TABLE sessions DROP COLUMN wallet_id');
  for (const c of ['wallet_ref', 'wallet_no', 'wallet_kind', 'label']) db.exec(`ALTER TABLE users DROP COLUMN ${c}`);
  db.exec('CREATE TABLE users2 AS SELECT * FROM users');
  db.exec(
    "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at) VALUES ('old@example.com', 's', 'h', '0xabc', '{}', 1, 1)"
  );
  db.exec("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ('t', 1, 1, 9999999999999)");
  db.close();
  db = open(file);
  const cols = db
    .prepare('PRAGMA table_info(users)')
    .all()
    .map((c) => c.name);
  for (const c of ['parent_id', 'wallet_ref', 'wallet_no', 'wallet_kind', 'label']) assert.ok(cols.includes(c), c);
  assert.equal(db.prepare('SELECT email FROM users WHERE parent_id IS NULL').get().email, 'old@example.com');
  assert.equal(db.prepare('SELECT wallet_id FROM sessions').get().wallet_id, null);
  db.close();
  db = open(file);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
