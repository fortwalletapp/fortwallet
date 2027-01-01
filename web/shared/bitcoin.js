'use strict';
// Bitcoin support shared by the browser (bundled into public/js/bitcoin-lite.js) and the server.
// Each account has a Bitcoin key derived from the same 12 words on the standard native SegWit path
// m/84'/0'/0'/0/0 (BIP84), so importing the 12 words into BlueWallet, Sparrow or Electrum shows the same
// bc1q... address. The key never leaves the browser: transactions are built and signed here (BIP143),
// the server only reads balances and relays signed transactions.
// Libraries: @noble/curves, @noble/hashes, @scure/base (audited, no dependencies).
const { secp256k1 } = require('@noble/curves/secp256k1');
const { hmac } = require('@noble/hashes/hmac');
const { sha512 } = require('@noble/hashes/sha512');
const { sha256 } = require('@noble/hashes/sha256');
const { ripemd160 } = require('@noble/hashes/ripemd160');
const { bech32, bech32m, createBase58check } = require('@scure/base');

const PATH = [0x80000000 + 84, 0x80000000, 0x80000000, 0, 0];
const N = secp256k1.CURVE.n;
const SATS = 100_000_000n;
const DUST = 546n; // we never create an output below this (the strictest standard dust limit)
const SEQUENCE = 0xfffffffd; // opt-in replace-by-fee, no time lock
const MAX_FEE_RATE = 1000; // sat/vB: anything above is refused as a mistake
const base58check = createBase58check(sha256);
const enc = new TextEncoder();

const concat = (...a) => {
  const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of a) {
    o.set(x, i);
    i += x.length;
  }
  return o;
};
const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h) => {
  if (typeof h !== 'string' || !/^([0-9a-fA-F]{2})*$/.test(h)) throw new Error('bad hex');
  return Uint8Array.from((h.match(/.{2}/g) || []).map((x) => parseInt(x, 16)));
};
const dsha = (b) => sha256(sha256(b));
const hash160 = (b) => ripemd160(sha256(b));
const u32 = (n) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, true);
  return b;
};
const u64 = (n) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
};
const varint = (n) =>
  n < 0xfd ? Uint8Array.of(n) : n <= 0xffff ? Uint8Array.of(0xfd, n & 255, n >> 8) : concat(Uint8Array.of(0xfe), u32(n));
const bigFrom = (b) => BigInt('0x' + (toHex(b) || '0'));
const bytes32 = (n) => fromHex(n.toString(16).padStart(64, '0'));

// ---------- keys ----------
// BIP32 private derivation along m/84'/0'/0'/0/0. n: the next addresses of the same words, as any wallet app counts them (an address in reserve, public/js/quantumapp.js).
function deriveKey(seed, n = 0) {
  let I = hmac(sha512, enc.encode('Bitcoin seed'), seed);
  let k = bigFrom(I.slice(0, 32));
  let chain = I.slice(32);
  if (k === 0n || k >= N) throw new Error('invalid seed');
  for (const idx of [...PATH.slice(0, 4), n]) {
    const data =
      idx >= 0x80000000 ? concat(Uint8Array.of(0), bytes32(k), u32BE(idx)) : concat(secp256k1.getPublicKey(bytes32(k), true), u32BE(idx));
    I = hmac(sha512, chain, data);
    const il = bigFrom(I.slice(0, 32));
    if (il >= N) throw new Error('invalid child key'); // probability below 2^-127
    k = (il + k) % N;
    chain = I.slice(32);
    if (k === 0n) throw new Error('invalid child key');
  }
  return bytes32(k);
}
function u32BE(n) {
  return Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
}

const addressOfPub = (pub) => bech32.encode('bc', [0, ...bech32.toWords(hash160(pub))]);
function fromPrivateKey(priv) {
  const pub = secp256k1.getPublicKey(priv, true);
  return { secret: priv, publicKey: pub, address: addressOfPub(pub) };
}
const fromSeed = (seed, n = 0) => fromPrivateKey(deriveKey(seed, n));

// ---------- addresses ----------
// The output script of a mainnet address. Throws for anything else (testnet, unknown versions, typos).
function outputScript(addr) {
  if (typeof addr !== 'string') throw new Error('not an address');
  const a = addr.trim();
  if (/^bc1/i.test(a)) {
    if (a !== a.toLowerCase() && a !== a.toUpperCase()) throw new Error('mixed case');
    const s = a.toLowerCase();
    let d;
    let m = false;
    try {
      d = bech32.decode(s, 90);
    } catch {
      d = bech32m.decode(s, 90);
      m = true;
    }
    if (d.prefix !== 'bc') throw new Error('not mainnet');
    const ver = d.words[0];
    const prog = Uint8Array.from(bech32.fromWords(d.words.slice(1)));
    if (ver === 0) {
      if (m) throw new Error('v0 must be bech32');
      if (prog.length === 20) return concat(Uint8Array.of(0x00, 0x14), prog);
      if (prog.length === 32) return concat(Uint8Array.of(0x00, 0x20), prog);
      throw new Error('bad v0 length');
    }
    if (ver === 1) {
      if (!m) throw new Error('v1 must be bech32m');
      if (prog.length !== 32) throw new Error('bad v1 length');
      return concat(Uint8Array.of(0x51, 0x20), prog);
    }
    throw new Error('unsupported witness version');
  }
  if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a)) {
    const p = base58check.decode(a);
    if (p.length !== 21) throw new Error('bad length');
    if (p[0] === 0x00) return concat(Uint8Array.of(0x76, 0xa9, 0x14), p.slice(1), Uint8Array.of(0x88, 0xac));
    if (p[0] === 0x05) return concat(Uint8Array.of(0xa9, 0x14), p.slice(1), Uint8Array.of(0x87));
    throw new Error('not mainnet');
  }
  throw new Error('not a Bitcoin address');
}
const isAddress = (a) => {
  try {
    outputScript(a);
    return true;
  } catch {
    return false;
  }
};
// the address an output pays (for the history); null for anything unusual
function addressOfScript(sc) {
  try {
    const s = sc instanceof Uint8Array ? sc : fromHex(sc);
    if (s.length === 22 && s[0] === 0x00 && s[1] === 0x14) return bech32.encode('bc', [0, ...bech32.toWords(s.slice(2))]);
    if (s.length === 34 && s[0] === 0x00 && s[1] === 0x20) return bech32.encode('bc', [0, ...bech32.toWords(s.slice(2))], 90);
    if (s.length === 34 && s[0] === 0x51 && s[1] === 0x20) return bech32m.encode('bc', [1, ...bech32m.toWords(s.slice(2))], 90);
    if (s.length === 25 && s[0] === 0x76 && s[1] === 0xa9 && s[2] === 0x14 && s[23] === 0x88 && s[24] === 0xac)
      return base58check.encode(concat(Uint8Array.of(0), s.slice(3, 23)));
    if (s.length === 23 && s[0] === 0xa9 && s[1] === 0x14 && s[22] === 0x87)
      return base58check.encode(concat(Uint8Array.of(5), s.slice(2, 22)));
  } catch {
    /* unusual script */
  }
  return null;
}
// what kind of address (for Fort Check texts)
function addressType(a) {
  const s = outputScript(a);
  if (s[0] === 0x00 && s[1] === 0x14) return 'p2wpkh';
  if (s[0] === 0x00 && s[1] === 0x20) return 'p2wsh';
  if (s[0] === 0x51) return 'p2tr';
  if (s[0] === 0x76) return 'p2pkh';
  return 'p2sh';
}

// ---------- sizes and fees ----------
const IN_VB = 68; // one P2WPKH input: 41 bytes + 108 witness bytes / 4, rounded up
const outVb = (script) => 8 + 1 + script.length;
const vsizeOf = (nIn, scripts) => Math.ceil(10.5 + nIn * IN_VB + scripts.reduce((n, s) => n + outVb(s), 0));

// Choose coins and build the outputs. utxos: [{ txid, vout, value (sats, bigint or number) }].
// amount: sats (bigint) or 'max' (everything, minus the fee). feeRate: sat/vB.
function plan({ utxos, to, amount, feeRate, change }) {
  const toScript = outputScript(to);
  const changeScript = outputScript(change);
  const rate = Number(feeRate);
  if (!(rate >= 1 && rate <= MAX_FEE_RATE)) throw new Error('fee rate out of range');
  const coins = (utxos || [])
    .map((u) => ({ txid: String(u.txid), vout: Number(u.vout), value: BigInt(u.value) }))
    .filter((u) => /^[0-9a-f]{64}$/.test(u.txid) && Number.isInteger(u.vout) && u.vout >= 0 && u.value > 0n)
    .sort((x, y) => (y.value > x.value ? 1 : y.value < x.value ? -1 : 0));
  if (!coins.length) throw new Error('No spendable bitcoin on this address.');
  const fee = (nIn, scripts) => BigInt(Math.ceil(vsizeOf(nIn, scripts) * rate));
  if (amount === 'max') {
    const total = coins.reduce((n, c) => n + c.value, 0n);
    const f = fee(coins.length, [toScript]);
    const v = total - f;
    if (v < DUST) throw new Error('The balance is too small to cover the network fee.');
    return {
      inputs: coins,
      outputs: [{ script: toScript, value: v }],
      fee: f,
      amount: v,
      change: 0n,
      vsize: vsizeOf(coins.length, [toScript]),
    };
  }
  const want = BigInt(amount);
  if (want < DUST) throw new Error(`Bitcoin cannot send less than ${DUST} sats (0.00000546 BTC).`);
  const picked = [];
  let total = 0n;
  for (const c of coins) {
    picked.push(c);
    total += c.value;
    const withChange = fee(picked.length, [toScript, changeScript]);
    if (total >= want + withChange + DUST) {
      const ch = total - want - withChange;
      return {
        inputs: picked,
        outputs: [
          { script: toScript, value: want },
          { script: changeScript, value: ch },
        ],
        fee: withChange,
        amount: want,
        change: ch,
        vsize: vsizeOf(picked.length, [toScript, changeScript]),
      };
    }
    const noChange = fee(picked.length, [toScript]);
    if (total >= want + noChange) {
      // a leftover too small for its own output is added to the fee
      return {
        inputs: picked,
        outputs: [{ script: toScript, value: want }],
        fee: total - want,
        amount: want,
        change: 0n,
        vsize: vsizeOf(picked.length, [toScript]),
      };
    }
  }
  throw new Error('Not enough bitcoin for this amount plus the network fee.');
}

// ---------- signing (BIP143, SIGHASH_ALL) ----------
const outpoint = (i) => concat(fromHex(i.txid).reverse(), u32(i.vout));
const outBytes = (o) => concat(u64(o.value), varint(o.script.length), o.script);
// version, sequences and lock time are fixed for our own transactions (2, RBF, 0); the options exist so the
// official BIP143 example can be checked in the tests.
function sighash(inputs, outputs, idx, pubHash, { version = 2, locktime = 0 } = {}) {
  const seq = (i) => u32(i.sequence ?? SEQUENCE);
  const hashPrevouts = dsha(concat(...inputs.map(outpoint)));
  const hashSequence = dsha(concat(...inputs.map(seq)));
  const hashOutputs = dsha(concat(...outputs.map(outBytes)));
  const scriptCode = concat(Uint8Array.of(0x19, 0x76, 0xa9, 0x14), pubHash, Uint8Array.of(0x88, 0xac));
  const i = inputs[idx];
  return dsha(
    concat(u32(version), hashPrevouts, hashSequence, outpoint(i), scriptCode, u64(i.value), seq(i), hashOutputs, u32(locktime), u32(1))
  );
}
function serialize(inputs, outputs, witnesses) {
  const body = [
    varint(inputs.length),
    ...inputs.map((i) => concat(outpoint(i), Uint8Array.of(0), u32(SEQUENCE))),
    varint(outputs.length),
    ...outputs.map(outBytes),
  ];
  const legacy = concat(u32(2), ...body, u32(0));
  if (!witnesses) return { legacy };
  const wit = witnesses.map((w) => concat(varint(w.length), ...w.map((x) => concat(varint(x.length), x))));
  return { legacy, full: concat(u32(2), Uint8Array.of(0, 1), ...body, ...wit, u32(0)) };
}
function sign(priv, p) {
  const pub = secp256k1.getPublicKey(priv, true);
  const h = hash160(pub);
  const witnesses = p.inputs.map((_, idx) => {
    const sig = secp256k1.sign(sighash(p.inputs, p.outputs, idx, h), priv, { lowS: true });
    return [concat(sig.toDERRawBytes(), Uint8Array.of(1)), pub];
  });
  const { legacy, full } = serialize(p.inputs, p.outputs, witnesses);
  const txid = toHex(dsha(legacy).reverse());
  const weight = legacy.length * 3 + full.length;
  return { hex: toHex(full), txid, vsize: Math.ceil(weight / 4) };
}

// ---------- reading a signed transaction (the server checks who signed before relaying) ----------
function parse(hexTx) {
  const b = fromHex(hexTx);
  let p = 0;
  const take = (n) => {
    if (p + n > b.length) throw new Error('truncated');
    const s = b.slice(p, p + n);
    p += n;
    return s;
  };
  const vi = () => {
    const x = take(1)[0];
    if (x < 0xfd) return x;
    if (x === 0xfd) {
      const s = take(2);
      return s[0] | (s[1] << 8);
    }
    if (x === 0xfe) return new DataView(take(4).buffer).getUint32(0, true);
    throw new Error('too large');
  };
  const version = new DataView(take(4).buffer).getUint32(0, true);
  let segwit = false;
  if (b[p] === 0 && b[p + 1] === 1) {
    segwit = true;
    p += 2;
  }
  const start = p;
  const nIn = vi();
  if (nIn < 1 || nIn > 500) throw new Error('bad input count');
  const inputs = [];
  for (let i = 0; i < nIn; i++) {
    const txid = toHex(take(32).reverse());
    const vout = new DataView(take(4).buffer).getUint32(0, true);
    const script = take(vi());
    take(4);
    inputs.push({ txid, vout, scriptSig: script, witness: [] });
  }
  const nOut = vi();
  if (nOut < 1 || nOut > 500) throw new Error('bad output count');
  const outputs = [];
  for (let i = 0; i < nOut; i++) {
    const value = new DataView(take(8).buffer).getBigUint64(0, true);
    outputs.push({ value, script: take(vi()) });
  }
  const end = p;
  if (segwit)
    for (const inp of inputs) {
      const n = vi();
      for (let k = 0; k < n; k++) inp.witness.push(take(vi()));
    }
  take(4);
  if (p !== b.length) throw new Error('trailing bytes');
  return {
    version,
    segwit,
    inputs,
    outputs,
    txid: toHex(dsha(concat(b.slice(0, 4), b.slice(start, end), b.slice(b.length - 4))).reverse()),
  }; // the signatures are not part of its number
}
// true when every input is spent by `address`'s own key (P2WPKH witness with that public key)
function spentOnlyBy(hexTx, address) {
  const want = outputScript(address);
  if (want[0] !== 0x00 || want[1] !== 0x14) return false;
  const tx = parse(hexTx);
  return (
    tx.segwit &&
    tx.inputs.every(
      (i) =>
        i.scriptSig.length === 0 &&
        i.witness.length === 2 &&
        i.witness[1].length === 33 &&
        toHex(hash160(i.witness[1])) === toHex(want.slice(2))
    )
  );
}

// ---------- proof that the account owns this Bitcoin key ----------
const proofText = (evmAddress) => `Fort Wallet Bitcoin key\nAccount: ${evmAddress}`;
function signProof(priv, evmAddress) {
  const s = secp256k1.sign(sha256(enc.encode(proofText(evmAddress))), priv, { lowS: true });
  return toHex(Uint8Array.of(s.recovery)) + toHex(s.toCompactRawBytes());
}
function verifyProof(address, evmAddress, proof) {
  try {
    if (typeof proof !== 'string' || !/^0[0-3][0-9a-f]{128}$/.test(proof)) return false;
    const sig = secp256k1.Signature.fromCompact(proof.slice(2)).addRecoveryBit(parseInt(proof.slice(0, 2), 16));
    const pub = sig.recoverPublicKey(sha256(enc.encode(proofText(evmAddress)))).toRawBytes(true);
    return addressOfPub(pub) === address;
  } catch {
    return false;
  }
}

// The private key in WIF (compressed), for Electrum ("p2wpkh:" + this) and other Bitcoin wallets.
const wif = (priv) => base58check.encode(concat(Uint8Array.of(0x80), priv, Uint8Array.of(0x01)));
/** The same, read back (with or without Electrum's "p2wpkh:"). Its checksum notices a typo. null when it is not a key that opens a bc1q address:
 *  the old form without compression (it starts with 5) opens other addresses only. */
function fromWif(text) {
  let b;
  try {
    b = base58check.decode(
      String(text || '')
        .trim()
        .replace(/^p2wpkh:/i, '')
    );
  } catch {
    return null;
  }
  if (b.length !== 34 || b[0] !== 0x80 || b[33] !== 0x01) return null;
  const priv = b.slice(1, 33);
  const k = bigFrom(priv);
  return k === 0n || k >= N ? null : fromPrivateKey(priv);
}

// display helpers
function fmtBtc(sats) {
  const s = BigInt(sats);
  const neg = s < 0n;
  const a = neg ? -s : s;
  const w = a / SATS;
  const f = (a % SATS).toString().padStart(8, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${w}${f ? '.' + f : ''}`;
}
function parseBtc(text) {
  const t = String(text || '')
    .trim()
    .replace(/,/g, '');
  if (!/^\d+(\.\d{1,8})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  return BigInt(w) * SATS + BigInt(f.padEnd(8, '0'));
}

module.exports = {
  wif,
  fromWif,
  addressOfScript,
  PATH,
  DUST,
  SATS,
  MAX_FEE_RATE,
  deriveKey,
  fromSeed,
  fromPrivateKey,
  addressOfPub,
  outputScript,
  isAddress,
  addressType,
  vsizeOf,
  plan,
  sign,
  sighash,
  serialize,
  parse,
  spentOnlyBy,
  proofText,
  signProof,
  verifyProof,
  fmtBtc,
  parseBtc,
  toHex,
  fromHex,
  hash160,
};
