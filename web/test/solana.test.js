'use strict';
// Checks our small Solana module against the reference libraries (test-only dependencies).
const test = require('node:test');
const assert = require('node:assert');
const { Mnemonic, Wallet } = require('ethers');
const { derivePath } = require('ed25519-hd-key');
const web3 = require('@solana/web3.js');
const SOL = require('../shared/solana');

test('dedicated Solana key = the address Phantom derives from the same 12 words', () => {
  for (let i = 0; i < 5; i++) {
    const phrase = Wallet.createRandom().mnemonic.phrase;
    const seedHex = Mnemonic.fromPhrase(phrase).computeSeed().slice(2);
    const ref = web3.Keypair.fromSeed(derivePath("m/44'/501'/0'/0'", seedHex).key);
    const ours = SOL.fromSeed(seedHex);
    assert.equal(ours.address, ref.publicKey.toBase58());
    assert.equal(ours.exportKey(), require('@scure/base').base58.encode(ref.secretKey));
  }
});

test('the Solana key is separate from the Ethereum key', () => {
  const w = Wallet.createRandom();
  const sol = SOL.fromSeed(Mnemonic.fromPhrase(w.mnemonic.phrase).computeSeed());
  assert.notEqual(Buffer.from(sol.secret).toString('hex'), w.privateKey.slice(2));
});

test('SOL transfer message is byte-identical to @solana/web3.js', () => {
  const a = web3.Keypair.generate();
  const b = web3.Keypair.generate();
  const blockhash = web3.Keypair.generate().publicKey.toBase58();
  const lamports = 123456789n;
  const tx = new web3.Transaction({ feePayer: a.publicKey, recentBlockhash: blockhash }).add(
    web3.SystemProgram.transfer({ fromPubkey: a.publicKey, toPubkey: b.publicKey, lamports })
  );
  const ref = tx.serializeMessage();
  const ours = SOL.transferMessage({ from: a.publicKey.toBase58(), to: b.publicKey.toBase58(), lamports, blockhash });
  assert.deepEqual(Buffer.from(ours), ref);
  // and the signed transaction matches too
  tx.sign(a);
  const signed = SOL.signTransfer(a.secretKey.slice(0, 32), {
    from: a.publicKey.toBase58(),
    to: b.publicKey.toBase58(),
    lamports,
    blockhash,
  });
  assert.equal(signed.base64, tx.serialize().toString('base64'));
});

test('decode: signer, recipient, amount, and a tampered signature is caught', () => {
  const w = Wallet.createRandom();
  const k = SOL.fromSeed(Mnemonic.fromPhrase(w.mnemonic.phrase).computeSeed());
  const to = web3.Keypair.generate().publicKey.toBase58();
  const blockhash = web3.Keypair.generate().publicKey.toBase58();
  const s = SOL.signTransfer(k.secret, { from: k.address, to, lamports: 5000000n, blockhash });
  const d = SOL.decodeTx(s.base64);
  assert.equal(d.signer, k.address);
  assert.equal(d.recipient, to);
  assert.equal(d.lamports, '5000000');
  assert.ok(d.valid);
  const raw = Buffer.from(s.base64, 'base64');
  raw[10] ^= 1;
  assert.equal(SOL.decodeTx(raw.toString('base64')).valid, false);
});

test('ownership proof', () => {
  const k = SOL.fromSeed(Mnemonic.fromPhrase(Wallet.createRandom().mnemonic.phrase).computeSeed());
  const sig = SOL.sign(k.secret, 'hello');
  assert.ok(SOL.verify(k.address, 'hello', sig));
  assert.ok(!SOL.verify(k.address, 'hellp', sig));
  assert.ok(SOL.isAddress(k.address));
  assert.ok(!SOL.isAddress('0x1234'));
});

test('signs a v0 (versioned) transaction exactly like @solana/web3.js, and decodes it', () => {
  const k = SOL.fromSeed(Mnemonic.fromPhrase(Wallet.createRandom().mnemonic.phrase).computeSeed());
  const payer = new web3.PublicKey(k.address);
  const msg = new web3.TransactionMessage({
    payerKey: payer,
    recentBlockhash: web3.Keypair.generate().publicKey.toBase58(),
    instructions: [web3.SystemProgram.transfer({ fromPubkey: payer, toPubkey: web3.Keypair.generate().publicKey, lamports: 42 })],
  }).compileToV0Message();
  const unsigned = new web3.VersionedTransaction(msg);
  const b64 = Buffer.from(unsigned.serialize()).toString('base64');
  const ours = SOL.signPrepared(k.secret, b64, k.address);
  const ref = new web3.VersionedTransaction(msg);
  ref.sign([web3.Keypair.fromSecretKey(require('@scure/base').base58.decode(k.exportKey()))]);
  assert.equal(ours, Buffer.from(ref.serialize()).toString('base64'));
  const d = SOL.decodeTx(ours);
  assert.ok(d.valid && d.versioned && d.signer === k.address);
  assert.throws(() => SOL.signPrepared(k.secret, b64, web3.Keypair.generate().publicKey.toBase58()), /not for your Solana wallet/);
});

test('token transfer: the accounts and rights are the ones @solana/web3.js reads back, and only our own shape is recognised', () => {
  const a = web3.Keypair.generate();
  const b = web3.Keypair.generate();
  const mint = web3.Keypair.generate().publicKey;
  const src = web3.Keypair.generate().publicKey;
  const S = (k) => k.toBase58();
  const secret = a.secretKey.slice(0, 32);
  const ATA = new web3.PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
  for (const program of [SOL.TOKEN_PROGRAM, SOL.TOKEN_2022]) {
    const dest = web3.PublicKey.findProgramAddressSync(
      [b.publicKey.toBuffer(), new web3.PublicKey(program).toBuffer(), mint.toBuffer()],
      ATA
    )[0];
    assert.equal(SOL.tokenAccountOf(S(b.publicKey), S(mint), program), S(dest));
    const p = {
      from: S(a.publicKey),
      to: S(b.publicKey),
      mint: S(mint),
      program,
      source: S(src),
      decimals: 6,
      amount: 12_345_678_901n,
      blockhash: S(web3.Keypair.generate().publicKey),
    };
    const x = SOL.signToken(secret, p);
    const tx = web3.Transaction.from(Buffer.from(x.base64, 'base64'));
    assert.ok(tx.verifySignatures());
    const [open, move] = tx.instructions;
    assert.deepEqual(
      open.keys.map((k) => S(k.pubkey)),
      [a.publicKey, dest, b.publicKey, mint, web3.SystemProgram.programId].map(S).concat(program)
    );
    assert.deepEqual(
      move.keys.map((k) => [S(k.pubkey), k.isSigner, k.isWritable]),
      [
        [S(src), false, true],
        [S(mint), false, false],
        [S(dest), false, true],
        [S(a.publicKey), true, true],
      ]
    );
    assert.equal(move.data[0], 12);
    assert.equal(move.data.readBigUInt64LE(1), 12_345_678_901n);
    assert.equal(move.data[9], 6);
    assert.equal(S(move.programId), program);
    const d = SOL.decodeTx(x.base64);
    assert.deepEqual([d.valid, d.kind, d.recipient, d.token, d.amount], [true, 'token', S(b.publicKey), S(mint), '12345678901']);
    const msg = Buffer.from(x.message);
    const at = msg.indexOf(dest.toBuffer());
    web3.Keypair.generate().publicKey.toBuffer().copy(msg, at);
    const forged = Buffer.concat([Buffer.from([1]), Buffer.alloc(64), msg]).toString('base64');
    assert.equal(SOL.decodeTx(forged).kind, 'other', 'another account than the recipient shown');
  }
  assert.throws(() =>
    SOL.tokenMessage({
      from: S(a.publicKey),
      to: S(a.publicKey),
      mint: S(mint),
      program: SOL.TOKEN_PROGRAM,
      source: S(src),
      decimals: 6,
      amount: 1n,
      blockhash: S(mint),
    })
  );
  assert.ok(SOL.isWallet(S(a.publicKey)));
  assert.ok(!SOL.isWallet(SOL.tokenAccountOf(S(b.publicKey), S(mint), SOL.TOKEN_PROGRAM)));
});
test('inspectSwap: a swap prepared by someone else is compared with the wallet before and after', async () => {
  const kp = web3.Keypair.generate();
  const me = kp.publicKey.toBase58();
  const K = () => web3.Keypair.generate().publicKey;
  const USDC = K().toBase58();
  const JUP = K().toBase58();
  const SYS = '1'.repeat(32);
  const thief = K();
  const TP = SOL.TOKEN_PROGRAM;
  const usdcAcc = SOL.tokenAccountOf(me, USDC, TP);
  const jupAcc = SOL.tokenAccountOf(me, JUP, TP);
  const prog = K();
  const tx = (ixs, payer = kp) => {
    const t = new web3.Transaction({ feePayer: payer.publicKey, recentBlockhash: K().toBase58() });
    t.add(...ixs);
    return t.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  };
  const swap = new web3.TransactionInstruction({
    programId: prog,
    data: Buffer.from([1]),
    keys: [me, usdcAcc, jupAcc].map((k, i) => ({ pubkey: new web3.PublicKey(k), isSigner: !i, isWritable: true })),
  });
  const acc = ({ mint, owner = me, amount, delegate = null, closer = null }) => {
    const b = Buffer.alloc(165);
    new web3.PublicKey(mint).toBuffer().copy(b, 0);
    new web3.PublicKey(owner).toBuffer().copy(b, 32);
    b.writeBigUInt64LE(BigInt(amount), 64);
    if (delegate) {
      b.writeUInt32LE(1, 72);
      delegate.toBuffer().copy(b, 76);
      b.writeBigUInt64LE(5n, 121);
    }
    if (closer) {
      b.writeUInt32LE(1, 129);
      closer.toBuffer().copy(b, 133);
    }
    b[108] = 1;
    return { data: [b.toString('base64'), 'base64'], owner: TP, lamports: 2039280 };
  };
  const run = async (after = {}, want = {}, b64 = tx([swap])) =>
    SOL.inspectSwap({
      b64,
      me,
      from: USDC,
      to: JUP,
      amount: 100n,
      min: 50n,
      ...want,
      rpc: async (m, p) => {
        if (m === 'getBalance') return { value: 1e9 };
        if (m === 'getTokenAccountsByOwner')
          return {
            value:
              p[1].programId === TP
                ? [
                    [usdcAcc, USDC, 1000],
                    [jupAcc, JUP, 10],
                  ].map(([pubkey, mint, amount]) => ({
                    pubkey,
                    account: { data: { parsed: { info: { mint, owner: me, tokenAmount: { amount: String(amount) } } } } },
                  }))
                : [],
          };
        const a = p[1].accounts.addresses;
        assert.equal(a[0], me);
        return {
          value: {
            err: after.err === undefined ? null : after.err,
            accounts: a.map((x) =>
              x === me
                ? { owner: after.sysOwner || SYS, lamports: after.sol ?? 999_990_000, data: ['', 'base64'] }
                : x === usdcAcc
                  ? acc({ mint: USDC, amount: 900, ...after.usdc })
                  : x === jupAcc
                    ? acc({ mint: JUP, amount: 70, ...after.jup })
                    : null
            ),
          },
        };
      },
    });
  assert.deepEqual(await run(), []);
  for (const [what, a, w, re] of [
    ['takes more', { usdc: { amount: 899 } }, {}, /more than the amount/],
    ['drains another token', { jup: { amount: 0 } }, { to: null }, /another token/],
    ['drains SOL', { sol: 100_000_000 }, {}, /also takes SOL/],
    ['nothing arrives', { jup: { amount: 20 } }, {}, /does not arrive/],
    ['a right is given', { usdc: { delegate: thief } }, {}, /a right/],
    ['a right to close', { jup: { closer: thief } }, {}, /a right/],
    ['account given away', { usdc: { owner: thief.toBase58() } }, {}, /someone else/],
    ['wallet reassigned', { sysOwner: prog.toBase58() }, {}, /controls your account/],
    ['fails', { err: { x: 1 } }, {}, /would fail/],
  ])
    assert.match((await run(a, w)).join('; ') || 'accepted', re, what);
  const appr = new web3.TransactionInstruction({
    programId: new web3.PublicKey(TP),
    data: Buffer.concat([Buffer.from([4]), Buffer.alloc(8, 255)]),
    keys: [
      { pubkey: new web3.PublicKey(usdcAcc), isSigner: false, isWritable: true },
      { pubkey: thief, isSigner: false, isWritable: false },
      { pubkey: kp.publicKey, isSigner: true, isWritable: false },
    ],
  });
  assert.match((await run({}, {}, tx([swap, appr]))).join(), /a right/);
  assert.match(
    (await run({}, {}, tx([web3.SystemProgram.assign({ accountPubkey: kp.publicKey, programId: prog }), swap]))).join(),
    /controls/
  );
  assert.match((await run({}, {}, tx([swap], web3.Keypair.generate()))).join(), /your wallet alone/);
});
