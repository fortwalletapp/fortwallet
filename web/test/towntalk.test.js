'use strict';
// The chat of the town: which words are a token (public/js/talklib.js), and the card that each one gets (lib/mentions.js)
const test = require('node:test');
const assert = require('node:assert');
const L = require('../public/js/talklib');
const { makeMentions } = require('../lib/mentions');
const FORT = '0xA56DE074df6F54BD034c5b908F320fa17F842926';
const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
const SOL = 'So11111111111111111111111111111111111111112';

test('talk: a token is a dollar sign and a name, or an address', () => {
  assert.deepEqual(L.refs('I like $fort and $BTC, not $50'), ['$fort', '$BTC']);
  assert.deepEqual(L.refs(`buy ${FORT} or ${WIF}`), [FORT, WIF]);
  assert.deepEqual(L.refs('($PEPE)'), ['$PEPE']);
  assert.deepEqual(L.refs('$fort $FORT $Fort'), ['$fort'], 'once');
  for (const t of [
    'US$ 20',
    'a$b',
    '$',
    '$1000',
    'cost: 5$',
    'abcdefghijkmnopqrstuvwxyzabcdefghijk',
    'x0xA56DE074df6F54BD034c5b908F320fa17F842926',
    `${FORT}00`,
    `0x${'a'.repeat(39)}`,
  ])
    assert.deepEqual(L.refs(t), [], t);
  assert.ok(L.isSol(WIF));
  assert.ok(L.isSol(SOL));
  assert.ok(!L.isSol('thisIsAVeryLongWordWrittenWithoutAnySpace1'));
  assert.deepEqual(L.split(`hey $fort: ${WIF}!`), [{ t: 'hey ' }, { r: '$fort' }, { t: ': ' }, { r: WIF }, { t: '!' }]);
  assert.equal(L.split('no token here').length, 1);
  assert.deepEqual(L.split(''), []);
  assert.equal(L.key(FORT), FORT.toLowerCase());
  assert.equal(L.key(WIF), WIF, 'capitals count on Solana');
  assert.equal(L.brief(FORT), '0xA56D…2926');
});

test('talk: the card of a token, and never the copy of another', async () => {
  let asked = 0;
  const line = (c, a, s, liq, usd = 1) => ({ c, a, s, n: s, usd, ch: 5, liq });
  const heads = new Map([['0xaaa1', { usd: 3, change: { h24: -2 } }]]);
  const feeds = {
    usable: (c) => c !== 99,
    head: async () => ({ name: 'Fort Wallet', usd: 0.00000837, change: { h24: 6.6 } }),
    heads: async (c, l) => new Map(l.filter((a) => heads.has(a)).map((a) => [a, heads.get(a)])),
    find: async (q) => {
      asked += 1;
      if (q === 'PEPE') return [line(1, '0xaaa2', 'PEPE2', 9e6), line(1, '0xaaa1', 'PEPE', 5e6), line(56, '0xbad', 'PEPE', 25_000)];
      if (q === 'DUST') return [line(1, '0xd', 'DUST', 900)];
      if (q === 'BTC') return [line(501, 'fake', 'BTC', 1e9)];
      if (q === FORT.toLowerCase()) throw new Error('not asked');
      if (q === WIF) return [line(501, WIF, 'WIF', 1e6)];
      return [];
    },
  };
  const m = makeMentions({
    feeds: () => feeds,
    ours: () => ({ chainId: 4663, address: FORT, symbol: 'FORT' }),
    tape: async () => new Map([['BTC', { usd: 49_459, ch: 0.9 }]]),
    keyOf: (c) => ({ 4663: 'robinhood', 1: 'ethereum', 501: 'solana' })[c] || String(c),
    nameOf: (c) => ({ 4663: 'Robinhood Chain', 1: 'Ethereum', 501: 'Solana' })[c],
  });
  const f = await m.look('$fort');
  assert.deepEqual(
    [f.k, f.s, f.usd, f.ch, f.on, f.to],
    [`4663:${FORT.toLowerCase()}`, 'FORT', 0.00000837, 6.6, 'Robinhood Chain', `/market/robinhood/${FORT.toLowerCase()}`],
    'ours first'
  );
  assert.equal((await m.look(FORT)).k, f.k, 'by its address too');
  const b = await m.look('$BTC');
  assert.deepEqual(
    [b.k, b.n, b.usd, b.to],
    ['px:BTC', 'Bitcoin', 49_459, '/perps?c=BTC'],
    'a big coin is never a token that took its name'
  );
  assert.equal((await m.look('$pepe')).a, '0xaaa1', 'the same name, letter for letter, with the most money behind it');
  assert.equal(await m.look('$DUST'), null, 'nothing behind it: no card');
  assert.equal((await m.look(WIF)).c, 501);
  assert.equal(await m.look(`0x${'1'.repeat(40)}`), null, 'the wallet of somebody');
  const n = asked;
  await m.look('$PEPE');
  assert.equal(asked, n, 'asked once');
  assert.deepEqual(await m.prices(['1:0xaaa1', 'px:BTC', '1:0xnone', '99:0x1', 'x', 'px:NO']), {
    '1:0xaaa1': [3, -2],
    'px:BTC': [49_459, 0.9],
  });
  const dead = makeMentions({
    feeds: () => ({
      find: async () => {
        throw new Error('asleep');
      },
    }),
  });
  await assert.rejects(dead.look('$PEPE'), /asleep/, 'silence is not a no');
  assert.equal(await makeMentions({}).look('$PEPE'), null);
});
