'use strict';
// Bitcoin key, addresses, coin selection and signing (shared/bitcoin.js): node --test test/bitcoin.test.js
// Checked against the official BIP84 and BIP143 examples and against an independent library (@scure/btc-signer).
const test = require('node:test');
const assert = require('node:assert');
const { Mnemonic, HDNodeWallet } = require('ethers');
const btc = require('@scure/btc-signer');
const B = require('../shared/bitcoin');

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seedOf = (phrase) => Mnemonic.fromPhrase(phrase).computeSeed();

test('BIP84 official example: the 12 words give the standard bc1q address (same as BlueWallet, Sparrow, Electrum)', () => {
  const k = B.fromSeed(Buffer.from(seedOf(ABANDON).slice(2), 'hex'));
  assert.equal(k.address, 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
  assert.equal(B.toHex(k.publicKey), '0330d54fd0dd420a6e5f8d3624f5f3482cae350f79d5f0753bf5beef9c2d91af3c');
  assert.equal(B.wif(k.secret), 'KyZpNDKnfs94vbrwhJneDi77V6jF64PWPF8x5cdJb8ifgg2DUc9d'); // BIP84's published private key
  // the same key as ethers' BIP32 implementation on m/84'/0'/0'/0/0
  const w = HDNodeWallet.fromPhrase(ABANDON, undefined, "m/84'/0'/0'/0/0");
  assert.equal('0x' + B.toHex(k.secret), w.privateKey);
  for (let i = 0; i < 20; i++) {
    // random wallets agree with ethers too
    const r = HDNodeWallet.createRandom();
    const mine = B.fromSeed(Buffer.from(r.mnemonic.computeSeed().slice(2), 'hex'));
    assert.equal('0x' + B.toHex(mine.secret), HDNodeWallet.fromPhrase(r.mnemonic.phrase, undefined, "m/84'/0'/0'/0/0").privateKey);
  }
});

test('addresses: every mainnet type accepted, typos, testnet and unknown versions refused', () => {
  const ok = {
    bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu: 'p2wpkh',
    BC1QCR8TE4KR609GCAWUTMRZA0J4XV80JY8Z306FYU: 'p2wpkh',
    bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3: 'p2wsh',
    bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr: 'p2tr',
    '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2': 'p2pkh',
    '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy': 'p2sh',
  };
  for (const [a, t] of Object.entries(ok)) {
    assert.ok(B.isAddress(a), a);
    assert.equal(B.addressType(a), t);
  }
  for (const a of [
    'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyv',
    'Bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx',
    '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN3',
    'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn',
    '0x5A0b54D5dc17e0AadC383d2db43B0a0D3E029c4c',
    'bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs',
    'bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7k7grplx',
    '',
    'hello',
  ]) {
    assert.ok(!B.isAddress(a), a);
  }
  // each script matches the independent library's
  for (const a of Object.keys(ok))
    assert.equal(B.addressOfScript(B.outputScript(a)), a.toLowerCase().startsWith('bc1') ? a.toLowerCase() : a);
  for (const a of Object.keys(ok))
    assert.equal(
      B.toHex(B.outputScript(a)),
      B.toHex(btc.OutScript.encode(btc.Address().decode(a.toLowerCase().startsWith('bc1') ? a.toLowerCase() : a)))
    );
});

test('BIP143 official native P2WPKH example: same signature hash', () => {
  const inputs = [
    { txid: '9f96ade4b41d5433f4eda31e1738ec2b36f6e7d1420d94a6af99801a88f7f7ff', vout: 0, value: 625000000n, sequence: 0xffffffee },
    { txid: '8ac60eb9575db5b2d987e29f301b5b819ea83a5c6579d282d189cc04b8e151ef', vout: 1, value: 600000000n, sequence: 0xffffffff },
  ];
  const outputs = [
    { value: 112340000n, script: B.fromHex('76a9148280b37df378db99f66f85c95a783a76ac7a6d5988ac') },
    { value: 223450000n, script: B.fromHex('76a9143bde42dbee7e4dbe6a21b2d50ce2f0167faa815988ac') },
  ];
  const h = B.sighash(inputs, outputs, 1, B.fromHex('1d0f172a0ecb48aee1be1f2687d2963ae33f71a1'), { version: 1, locktime: 17 });
  assert.equal(B.toHex(h), 'c37af31116d1b27caf68aae9e3ac82f1477929014d5b917657d0eb49478cb670');
});

function reference(priv, p) {
  const pub = B.fromPrivateKey(priv).publicKey;
  const tx = new btc.Transaction({ version: 2, lockTime: 0 });
  for (const i of p.inputs)
    tx.addInput({ txid: i.txid, index: i.vout, sequence: 0xfffffffd, witnessUtxo: { script: btc.p2wpkh(pub).script, amount: i.value } });
  for (const o of p.outputs) tx.addOutput({ script: o.script, amount: o.value });
  tx.sign(priv);
  tx.finalize();
  return { hex: tx.hex, txid: tx.id, vsize: tx.vsize };
}
const rnd = (n) => {
  const b = new Uint8Array(n);
  require('node:crypto').randomFillSync(b);
  return b;
};

test('signing: byte-for-byte identical to @scure/btc-signer, for every address type and many coin sets', () => {
  const me = B.fromSeed(rnd(64));
  const dests = [
    'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3',
    'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
    '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2',
    '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy',
  ];
  for (let round = 0; round < 40; round++) {
    const utxos = Array.from({ length: 1 + (round % 6) }, () => ({
      txid: B.toHex(rnd(32)),
      vout: rnd(1)[0] % 4,
      value: 20000 + (rnd(3)[0] * 997 + rnd(3)[1]) * 50,
    }));
    const total = utxos.reduce((n, u) => n + BigInt(u.value), 0n);
    const amount = round % 5 === 4 ? 'max' : total / 3n;
    const p = B.plan({ utxos, to: dests[round % dests.length], amount, feeRate: 1 + (round % 30), change: me.address });
    const mine = B.sign(me.secret, p);
    const ref = reference(me.secret, p);
    assert.equal(mine.hex, ref.hex, `round ${round}`);
    assert.equal(mine.txid, ref.txid);
    assert.equal(mine.vsize, ref.vsize);
    // the fee we charged covers the real size at the chosen rate, and the estimate is never short
    assert.ok(p.vsize >= mine.vsize, `estimate ${p.vsize} >= real ${mine.vsize}`);
    const outSum = p.outputs.reduce((n, o) => n + o.value, 0n);
    const inSum = p.inputs.reduce((n, i) => n + i.value, 0n);
    assert.equal(inSum - outSum, p.fee);
    assert.ok(p.fee >= BigInt(Math.ceil(mine.vsize * (1 + (round % 30)))));
    assert.ok(p.outputs.every((o) => o.value >= B.DUST));
    assert.ok(B.spentOnlyBy(mine.hex, me.address));
    assert.ok(!B.spentOnlyBy(mine.hex, B.fromSeed(rnd(64)).address));
    const parsed = B.parse(mine.hex);
    assert.equal(parsed.outputs.length, p.outputs.length);
  }
});

test('coin selection: change only when worth it, max sends everything, clear refusals', () => {
  const me = B.fromSeed(rnd(64));
  const to = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
  const u = (v, i = 0) => ({ txid: 'ab'.repeat(32), vout: i, value: v });
  let p = B.plan({ utxos: [u(100000)], to, amount: 50000n, feeRate: 10, change: me.address });
  assert.equal(p.outputs.length, 2);
  assert.equal(p.amount, 50000n);
  p = B.plan({ utxos: [u(51500)], to, amount: 50000n, feeRate: 10, change: me.address }); // leftover below dust goes to the fee
  assert.equal(p.outputs.length, 1);
  assert.equal(p.fee, 1500n);
  p = B.plan({ utxos: [u(30000, 0), u(40000, 1)], to, amount: 'max', feeRate: 5, change: me.address });
  assert.equal(p.inputs.length, 2);
  assert.equal(p.outputs.length, 1);
  assert.equal(p.amount + p.fee, 70000n);
  assert.throws(() => B.plan({ utxos: [u(1000)], to, amount: 50000n, feeRate: 5, change: me.address }), /Not enough/);
  assert.throws(() => B.plan({ utxos: [u(100000)], to, amount: 100n, feeRate: 5, change: me.address }), /less than 546/);
  assert.throws(() => B.plan({ utxos: [], to, amount: 1000n, feeRate: 5, change: me.address }), /No spendable/);
  assert.throws(() => B.plan({ utxos: [u(100000)], to, amount: 1000n, feeRate: 5000, change: me.address }), /fee rate/);
  assert.throws(() =>
    B.plan({ utxos: [u(100000)], to: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', amount: 1000n, feeRate: 5, change: me.address })
  );
});

test('account proof: only the key of this address, for this account, verifies', () => {
  const k = B.fromSeed(rnd(64));
  const other = B.fromSeed(rnd(64));
  const acct = '0x5A0b54D5dc17e0AadC383d2db43B0a0D3E029c4c';
  const proof = B.signProof(k.secret, acct);
  assert.ok(B.verifyProof(k.address, acct, proof));
  assert.ok(!B.verifyProof(other.address, acct, proof));
  assert.ok(!B.verifyProof(k.address, '0x0000000000000000000000000000000000000001', proof));
  assert.ok(!B.verifyProof(k.address, acct, proof.slice(0, -2) + (proof.endsWith('00') ? '01' : '00')));
  assert.ok(!B.verifyProof(k.address, acct, 'zz'));
});

test('amounts: BTC text <-> sats', () => {
  assert.equal(B.parseBtc('0.00012345'), 12345n);
  assert.equal(B.parseBtc('1'), 100000000n);
  assert.equal(B.parseBtc('1.123456789'), null);
  assert.equal(B.parseBtc('-1'), null);
  assert.equal(B.fmtBtc(12345n), '0.00012345');
  assert.equal(B.fmtBtc(100000000n), '1');
});
