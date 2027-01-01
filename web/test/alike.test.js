'use strict';
// The copies of an address that one knows (public/js/alike.js): found with three letters at each end, never the same address, and the letters to type are those that differ
const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/js/alike');
const EMMA = '0x4d8d79a9454B9177B985aD350dB6541166fd8FB8';
const put = (head, mid, tail) => `0x${head}${mid.padEnd(40 - head.length - tail.length, '7c31e0a5')}${tail}`;
test('alike: a copy is found, the address itself never is', () => {
  const copy = put('4d8d', 'b31f0c52', '8fb8');
  assert.equal(A.find(copy, [put('aaaa', '1', 'bbbb'), EMMA]), EMMA);
  assert.equal(A.find(put('4d8', 'f00', 'fb8'), [EMMA]), EMMA, 'three letters at each end are enough');
  assert.equal(A.find(put('4d8', 'f00', 'fb9'), [EMMA]), undefined);
  assert.equal(A.find(put('4d9', 'f00', 'fb8'), [EMMA]), undefined);
  for (const x of [EMMA, EMMA.toLowerCase(), `0x${EMMA.slice(2).toUpperCase()}`])
    assert.equal(A.find(x, [EMMA]), undefined, 'the same address, whatever its capitals');
  assert.equal(A.find(copy, [null, undefined, '', EMMA]), EMMA);
});
test('alike: each kind of address as it is', () => {
  const sol = '7dHbWXmci3dT8UFYWYZweBLXgycu7Y3iL6trKn1Y7ARj';
  assert.equal(A.find(`7dH${'x'.repeat(37)}7ARj`, [sol]), sol);
  assert.equal(A.find(`7DH${'x'.repeat(37)}7ARj`, [sol]), undefined, 'on Solana a capital is another letter');
  const btc = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
  const other = `bc1q${'z'.repeat(35)}mdq`;
  assert.equal(A.find(other, [btc]), undefined, 'bc1q is the beginning of every one of them');
  assert.equal(A.find(`bc1qar0${'z'.repeat(32)}mdq`, [btc]), btc);
  assert.equal(A.find(`BC1QAR0${'Z'.repeat(32)}MDQ`, [btc]), btc);
  assert.equal(A.find(sol, [EMMA, btc]), undefined);
  assert.equal(A.find(EMMA, [sol, btc]), undefined);
});
test('alike: the group to type is one that differs, and never the two ends', () => {
  const near = `${EMMA.slice(0, 6)}1${EMMA.slice(7)}`;
  /* one letter only */ const one = A.apart(EMMA, near);
  assert.deepEqual(
    one.off.map((x, i) => (x ? i : -1)).filter((i) => i >= 0),
    [1]
  );
  assert.equal(one.at, 1);
  for (let n = 0; n < 400; n += 1) {
    const copy = put('4d8d', Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join(''), '8fb8');
    const d = A.apart(EMMA, copy);
    if (copy === EMMA.toLowerCase()) continue;
    const ask = d.to[d.at];
    assert.equal(ask.length, 4);
    assert.notEqual(ask, d.known[d.at].toLowerCase());
    assert.ok(d.at > 0 && d.at < d.to.length - 1);
    assert.equal(d.to.join(''), copy);
    assert.equal(d.known.join(''), EMMA);
  }
});
