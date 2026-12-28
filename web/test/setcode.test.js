'use strict';
// Transactions of type 4 (EIP-7702) and lists of limits: web/public/js/setcode.js, compared with Foundry's own tools where they are there.
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const {
  SigningKey,
  computeAddress,
  Wallet,
  Transaction,
  keccak256,
  ZeroAddress,
  getAddress,
  concat,
  encodeRlp,
  decodeRlp,
  toBeArray,
  toBeHex,
} = require('ethers');
const S = require('../public/js/setcode');
const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const key = new SigningKey(KEY);
const me = computeAddress(KEY);
const HUB = '0xF62849F9A0B5Bf2913b396098F7c7019b51A820a';
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const cast = (...a) => {
  try {
    return execFileSync('cast', a, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, PATH: `${process.env.HOME}/.foundry/bin:${process.env.PATH}` },
    }).trim();
  } catch {
    return null;
  }
};
const has = cast('--version');
const base = {
  chainId: 4663,
  nonce: 7,
  maxPriorityFeePerGas: 0n,
  maxFeePerGas: 60_000_000n,
  gasLimit: 250_000n,
  to: HUB,
  value: 0n,
  data: '0x07da68f5',
  place: HUB,
};

test('signs, reads back, and Foundry reads the same', () => {
  for (const t of [
    base,
    { ...base, nonce: 0, place: ZeroAddress },
    { ...base, chainId: 1, nonce: 300, value: 5n, data: `0x${'ab'.repeat(300)}` },
  ]) {
    const { raw, hash } = S.sign(key, t);
    const r = S.parse(raw);
    assert.equal(r.from, me);
    assert.equal(r.hash, hash);
    assert.equal(r.to, HUB);
    assert.equal(r.chainId, t.chainId);
    assert.equal(r.nonce, t.nonce);
    assert.equal(r.gasLimit, t.gasLimit);
    assert.equal(r.maxFeePerGas, t.maxFeePerGas);
    assert.equal(r.value, t.value);
    assert.equal(r.data, t.data);
    assert.deepEqual(r.auths, [{ chainId: t.chainId, address: t.place, nonce: t.nonce + 1, from: me }]);
    assert.ok(S.own(r));
    if (has) {
      const j = JSON.parse(cast('decode-transaction', '--json', raw));
      assert.equal(getAddress(j.signer), me);
      assert.equal(j.hash, hash);
      assert.equal(Number(j.type), 4);
      assert.equal(getAddress(j.authorizationList[0].address), t.place);
      assert.equal(Number(j.authorizationList[0].nonce), t.nonce + 1);
      assert.equal(Number(j.authorizationList[0].chainId), t.chainId);
    }
  }
});
test('the promise is the one that Foundry signs', { skip: !has }, () => {
  const a = decodeRlp(cast('wallet', 'sign-auth', HUB, '--private-key', KEY, '--chain', '8453', '--nonce', '12'));
  const mine = decodeRlp(`0x${S.sign(key, { ...base, chainId: 8453, nonce: 11 }).raw.slice(4)}`)[9][0];
  assert.deepEqual(mine, a);
});
test('refuses what networks refuse, or what is not ours', () => {
  const { raw } = S.sign(key, base);
  const f = decodeRlp(`0x${raw.slice(4)}`);
  const make = (g) => {
    const x = JSON.parse(JSON.stringify(f));
    g(x);
    return concat(['0x04', encodeRlp(x)]);
  };
  assert.equal(S.parse(make(() => {})).from, me);
  for (const bad of [
    '0x',
    '0x04',
    '0x02c0',
    raw.slice(0, -2),
    `${raw}00`,
    make((x) => {
      x[1] = '0x0007';
    }),
    make((x) => {
      x[5] = '0x';
    }),
    make((x) => {
      x[8] = [[HUB, []]];
    }),
    make((x) => {
      x.pop();
    }),
    make((x) => {
      x[12] = toBeHex(N - BigInt(x[12]), 32);
      x[10] = x[10] === '0x' ? '0x01' : '0x';
    }),
    make((x) => {
      x[9][0][3] = '0x02';
    }),
    make((x) => {
      x[0] = '0xffffffffffffffffff';
    }),
    make((x) => {
      x[9] = [['0x01']];
    }),
  ])
    assert.throws(() => S.parse(bad), undefined, String(bad).slice(0, 40));
  // someone else's promise, a promise for every network, or for later: read, but never ours
  const other = decodeRlp(`0x${S.sign(new SigningKey(Wallet.createRandom().privateKey), base).raw.slice(4)}`)[9][0];
  const resign = (auths) => {
    const x = JSON.parse(JSON.stringify(f));
    x[9] = auths;
    const body = x.slice(0, 10);
    const s = key.sign(keccak256(concat(['0x04', encodeRlp(body)])));
    return S.parse(concat(['0x04', encodeRlp([...body, toBeArray(s.yParity), toBeArray(s.r), toBeArray(s.s)])]));
  };
  const promise = (chainId, nonce) => {
    const s = key.sign(keccak256(concat(['0x05', encodeRlp([toBeArray(chainId), HUB, toBeArray(nonce)])])));
    return [toBeArray(chainId), HUB, toBeArray(nonce), toBeArray(s.yParity), toBeArray(s.r), toBeArray(s.s)];
  };
  assert.ok(S.own(resign([promise(4663, 8)])));
  for (const l of [[other], [promise(0, 8)], [promise(4663, 9)], [promise(4663, 8), promise(4663, 8)], []])
    assert.equal(S.own(resign(l)), false);
  assert.throws(() => S.sign(key, { ...base, chainId: 0 }));
  assert.throws(() => S.sign(key, { ...base, place: 'x' }));
  assert.throws(() => Transaction.from(raw), /type|unsupported/i); // the day ethers reads them, this file can shrink
});
test('an address that borrows code is recognised', () => {
  assert.equal(S.pointer(`0xef0100${HUB.slice(2).toLowerCase()}`), HUB);
  for (const c of ['0x', '0xef0100', `0xef0100${HUB.slice(2)}00`, `0x60${HUB.slice(2)}`, null]) assert.equal(S.pointer(c), null);
});
test('lists: every line has its proof, in any size, as the contract works it out', () => {
  const line = (i) => ({
    token: getAddress(toBeHex(BigInt(keccak256(toBeHex(i + 1, 32))) >> 96n, 20)),
    each: BigInt(i + 1) * 10n ** 18n,
    daily: BigInt(i + 5) * 10n ** 18n,
  });
  const up = (h, p) => keccak256(BigInt(h) < BigInt(p) ? concat([h, p]) : concat([p, h]));
  for (const n of [1, 2, 3, 5, 8, 17, 224]) {
    const l = Array.from({ length: n }, (_, i) => line(i));
    const r = S.root(l);
    for (const i of new Set([0, 1, n >> 1, n - 2, n - 1].filter((x) => x >= 0 && x < n))) {
      const p = S.proof(l, i);
      assert.ok(p.length <= Math.ceil(Math.log2(n || 1)));
      assert.equal(p.reduce(up, S.root([l[i]])), r);
      if (n > 1) assert.notEqual(p.reduce(up, S.root([{ ...l[i], each: l[i].each + 1n }])), r);
    }
    assert.deepEqual(S.unpack(S.pack(l)), l);
    assert.equal((S.pack(l).length - 2) / 2, n * 52);
  }
  assert.throws(() => S.root([]));
  for (const b of ['0x', '0x00', `0x${'zz'.repeat(52)}`, `0x${'00'.repeat(53)}`]) assert.throws(() => S.unpack(b));
});
