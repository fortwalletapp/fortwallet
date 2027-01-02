'use strict';
// Solana support shared by the browser (bundled into public/js/solana-lite.js) and the server.
// Each account has a DEDICATED Solana key: an ed25519 key pair, separate from the Ethereum key,
// derived from the same 12 words on Phantom's standard path m/44'/501'/0'/0' (SLIP-0010).
// So one paper backup restores both, and importing the 12 words into Phantom shows the same address.
// Libraries: @noble/curves, @noble/hashes, @scure/base (audited, no dependencies).
const { ed25519 } = require('@noble/curves/ed25519');
const { hmac } = require('@noble/hashes/hmac');
const { sha512 } = require('@noble/hashes/sha512');
const { sha256 } = require('@noble/hashes/sha256');
const { base58, base64 } = require('@scure/base');

const cleanup = require('./solana-cleanup');

const PATH = [44, 501, 0, 0]; // all hardened
const SYSTEM_PROGRAM = new Uint8Array(32); // 11111111111111111111111111111111
const LAMPORTS_PER_SOL = 1_000_000_000n;

const enc = new TextEncoder();
const hexToBytes = (h) =>
  Uint8Array.from(
    h
      .replace(/^0x/, '')
      .match(/.{2}/g)
      .map((b) => parseInt(b, 16))
  );
const concat = (...a) => {
  const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of a) {
    o.set(x, i);
    i += x.length;
  }
  return o;
};

// SLIP-0010 ed25519 derivation (hardened only).
function deriveKey(seed) {
  let I = hmac(sha512, enc.encode('ed25519 seed'), seed);
  let key = I.slice(0, 32);
  let chain = I.slice(32);
  for (const idx of PATH) {
    const n = (idx | 0x80000000) >>> 0;
    const data = concat(new Uint8Array([0]), key, new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]));
    I = hmac(sha512, chain, data);
    key = I.slice(0, 32);
    chain = I.slice(32);
  }
  return key;
}

function keyOf(secret) {
  const pub = ed25519.getPublicKey(secret);
  return {
    secret,
    publicKey: pub,
    address: base58.encode(pub),
    // Phantom / Solflare "private key" format: base58 of the 64-byte secret+public key.
    exportKey: () => base58.encode(concat(secret, pub)),
  };
}
// seed: the BIP-39 seed (64 bytes or hex), as ethers' Mnemonic.computeSeed() returns it.
const fromSeed = (seed) => keyOf(deriveKey(typeof seed === 'string' ? hexToBytes(seed) : seed));
/** A private key as other wallets give it: base58 of 64 bytes (Phantom, Solflare, Backpack), or the 64 numbers of a key file (Solana's own tools).
 *  Its second half is the address: it must be the one of the first half, so a character lost on the way is noticed. null when it is not such a key. */
function fromSecret(text) {
  const t = String(text || '').trim();
  let b;
  try {
    b = /^\[[\d\s,]+\]$/.test(t)
      ? Uint8Array.from(JSON.parse(t), (n) => {
          if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error('not a byte');
          return n;
        })
      : base58.decode(t);
  } catch {
    return null;
  }
  if (b.length !== 64) return null;
  const k = keyOf(b.slice(0, 32));
  return base58.encode(b.slice(32)) === k.address ? k : null;
}

function isAddress(a) {
  try {
    return typeof a === 'string' && base58.decode(a).length === 32;
  } catch {
    return false;
  }
}

// Ownership proof: signature of a text message with the Solana key.
const sign = (secret, text) => base58.encode(ed25519.sign(enc.encode(text), secret));
function verify(address, text, sigB58) {
  try {
    return ed25519.verify(base58.decode(sigB58), enc.encode(text), base58.decode(address));
  } catch {
    return false;
  }
}

// ---- legacy transaction: one SOL transfer (System Program, instruction 2) ----
const shortvec = (n) => {
  const o = [];
  let v = n;
  for (;;) {
    let b = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      o.push(b);
      break;
    }
    o.push(b | 0x80);
  }
  return new Uint8Array(o);
};
function u64le(x) {
  const o = new Uint8Array(8);
  let v = BigInt(x);
  for (let i = 0; i < 8; i++) {
    o[i] = Number(v & 255n);
    v >>= 8n;
  }
  return o;
}

function transferMessage({ from, to, lamports, blockhash }) {
  const keys = [base58.decode(from), base58.decode(to), SYSTEM_PROGRAM];
  const header = new Uint8Array([1, 0, 1]); // 1 signer, 0 read-only signed, 1 read-only unsigned (the program)
  const data = concat(new Uint8Array([2, 0, 0, 0]), u64le(lamports));
  const ix = concat(new Uint8Array([2]), shortvec(2), new Uint8Array([0, 1]), shortvec(data.length), data);
  return concat(header, shortvec(3), ...keys, base58.decode(blockhash), shortvec(1), ix);
}

function signTransfer(secret, params) {
  const msg = transferMessage(params);
  const sig = ed25519.sign(msg, secret);
  return { base64: base64.encode(concat(shortvec(1), sig, msg)), signature: base58.encode(sig), message: msg };
}

// ---- legacy transaction: one token transfer (SPL Token or Token-2022) ----
// Two instructions: open the recipient's token account if it does not exist yet (Associated Token Account program,
// "create idempotent"), then TransferChecked, which the network refuses if the token or its decimals are not the ones shown.
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const isWallet = (a) => {
  try {
    ed25519.ExtendedPoint.fromHex(base58.decode(a));
    return true;
  } catch {
    return false;
  }
}; // a real key pair, not a program's address
function tokenAccountOf(owner, mint, program) {
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(
      concat(
        base58.decode(owner),
        base58.decode(program),
        base58.decode(mint),
        new Uint8Array([bump]),
        base58.decode(ATA_PROGRAM),
        enc.encode('ProgramDerivedAddress')
      )
    );
    const a = base58.encode(h);
    if (!isWallet(a)) return a;
  }
  throw new Error('no token account');
}
function tokenMessage({ from, to, mint, program, source, decimals, amount, blockhash }) {
  if (program !== TOKEN_PROGRAM && program !== TOKEN_2022) throw new Error('unknown token program');
  const dest = tokenAccountOf(to, mint, program);
  if (dest === source || to === from) throw new Error('same account');
  //          0     1       2     3   4     5               6        7
  const keys = [from, source, dest, to, mint, '1'.repeat(32), program, ATA_PROGRAM].map((k) => base58.decode(k));
  const header = new Uint8Array([1, 0, 5]); // 1 signer; the last 5 accounts are only read
  const open = concat(new Uint8Array([7]), shortvec(6), new Uint8Array([0, 2, 3, 4, 5, 6]), shortvec(1), new Uint8Array([1]));
  const data = concat(new Uint8Array([12]), u64le(amount), new Uint8Array([decimals]));
  const move = concat(new Uint8Array([6]), shortvec(4), new Uint8Array([1, 4, 2, 0]), shortvec(data.length), data);
  return concat(header, shortvec(keys.length), ...keys, base58.decode(blockhash), shortvec(2), open, move);
}
function signToken(secret, params) {
  const msg = tokenMessage(params);
  const sig = ed25519.sign(msg, secret);
  return { base64: base64.encode(concat(shortvec(1), sig, msg)), signature: base58.encode(sig), message: msg };
}

function readShortvec(b, i) {
  let n = 0;
  let s = 0;
  for (;;) {
    const x = b[i++];
    n |= (x & 0x7f) << s;
    if (!(x & 0x80)) break;
    s += 7;
  }
  return [n, i];
}

// Splits a serialized transaction (legacy or v0) into signatures and message, and reads the static keys.
function parseTx(bytes) {
  let [nSig, i] = readShortvec(bytes, 0);
  const sigStart = i;
  i += nSig * 64;
  const msg = bytes.slice(i);
  const versioned = (msg[0] & 0x80) !== 0;
  let j = versioned ? 1 : 0; // v0 messages start with a version byte
  const header = msg.slice(j, j + 3);
  j += 3;
  let nKeys;
  [nKeys, j] = readShortvec(msg, j);
  const keys = [];
  for (let k = 0; k < nKeys; k++) {
    keys.push(msg.slice(j, j + 32));
    j += 32;
  }
  j += 32; // recent blockhash
  let nIx;
  [nIx, j] = readShortvec(msg, j);
  const ixs = [];
  for (let k = 0; k < nIx; k++) {
    const prog = msg[j++];
    let na;
    [na, j] = readShortvec(msg, j);
    const accs = Array.from(msg.slice(j, j + na));
    j += na;
    let nd;
    [nd, j] = readShortvec(msg, j);
    const data = msg.slice(j, j + nd);
    j += nd;
    ixs.push({ prog, accs, data });
  }
  const luts = []; // address tables of a v0 message: accounts named by their position in a table kept on the blockchain
  if (versioned) {
    let n;
    [n, j] = readShortvec(msg, j);
    for (let k = 0; k < n; k++) {
      const key = msg.slice(j, j + 32);
      j += 32;
      const at = [];
      for (let r = 0; r < 2; r++) {
        let c;
        [c, j] = readShortvec(msg, j);
        at.push(...msg.slice(j, j + c));
        j += c;
      }
      luts.push({ key, at });
    }
  }
  return { nSig, sigStart, msg, versioned, header, keys, ixs, luts };
}

// Reads a signed transaction: the fee payer (first signer), its signature, and whether it is a plain
// SOL transfer (then: recipient and amount). The first signature is checked against the message.
function decodeTx(b64) {
  const b = base64.decode(b64);
  const t = parseTx(b);
  if (t.nSig < 1) throw new Error('unsigned');
  const sig0 = b.slice(t.sigStart, t.sigStart + 64);
  const signer = base58.encode(t.keys[0]);
  const valid = t.header[0] === t.nSig && ed25519.verify(sig0, t.msg, t.keys[0]);
  const out = { signer, signature: base58.encode(sig0), valid, versioned: t.versioned, kind: 'other', recipient: null, lamports: null };
  const ix = t.ixs[0];
  if (!t.versioned && t.ixs.length === 1 && t.keys[ix.prog].every((x) => x === 0) && ix.data[0] === 2 && ix.data.length === 12) {
    let v = 0n;
    for (let k = 11; k >= 4; k--) v = (v << 8n) | BigInt(ix.data[k]);
    out.kind = 'native';
    out.recipient = base58.encode(t.keys[ix.accs[1]]);
    out.lamports = v.toString();
  }
  // our own token transfer: exactly the two instructions of tokenMessage, and the money goes to the account of that recipient
  if (!t.versioned && t.ixs.length === 2) {
    const [a, m] = t.ixs;
    const K = (i) => base58.encode(t.keys[i]);
    const prog = K(m.prog);
    if (
      K(a.prog) === ATA_PROGRAM &&
      a.accs.length === 6 &&
      a.data.length === 1 &&
      a.data[0] === 1 &&
      [TOKEN_PROGRAM, TOKEN_2022].includes(prog) &&
      m.accs.length === 4 &&
      m.data.length === 10 &&
      m.data[0] === 12
    ) {
      const to = K(a.accs[2]);
      const mint = K(m.accs[1]);
      if (
        K(a.accs[3]) === mint &&
        K(m.accs[3]) === signer &&
        K(m.accs[2]) === K(a.accs[1]) &&
        tokenAccountOf(to, mint, prog) === K(m.accs[2])
      ) {
        let v = 0n;
        for (let k = 8; k >= 1; k--) v = (v << 8n) | BigInt(m.data[k]);
        Object.assign(out, { kind: 'token', recipient: to, token: mint, amount: v.toString() });
      }
    }
  }
  if (out.kind === 'other' && !t.versioned && cleanup.decode(b64)) out.kind = 'cleanup'; // deposits of token accounts that come back to this wallet, and nothing else (solana-cleanup.js)
  return out;
}

// Signs a transaction built by someone else (e.g. a swap route), only if our key is its fee payer
// and the only required signer. Returns the signed transaction in base64.
function signPrepared(secret, b64, expectedAddress) {
  const b = base64.decode(b64);
  const t = parseTx(b);
  if (base58.encode(t.keys[0]) !== expectedAddress) throw new Error('This transaction is not for your Solana wallet.');
  if (t.header[0] !== 1 || t.nSig !== 1) throw new Error('This transaction needs other signers. Refused.');
  const out = b.slice();
  out.set(ed25519.sign(t.msg, secret), t.sigStart);
  return base64.encode(out);
}

// ---- what a swap prepared by someone else really does to THIS wallet ----
// The route service writes the Solana transaction; we only sign it. So before signing, the network runs it and we compare the wallet
// before and after: only the token paid may go down, by no more than the amount on the screen, what is bought must arrive, and
// nobody may get a right over an account. Returns [] when all is well, or the reasons to refuse. `rpc(method, params)` reads the network.
const WSOL = 'So11111111111111111111111111111111111111112';
const SYSTEM = '1'.repeat(32);
const SOL_EXTRA = 30_000_000n; // network fees, tips and account deposits: 0.03 SOL at most
const le64 = (b, i) => {
  let v = 0n;
  for (let k = 7; k >= 0; k--) v = (v << 8n) | BigInt(b[i + k]);
  return v;
};
const le32 = (b, i) => b[i] + b[i + 1] * 256 + b[i + 2] * 65536 + b[i + 3] * 16777216;
const readAccount = (b) => ({
  mint: base58.encode(b.slice(0, 32)),
  owner: base58.encode(b.slice(32, 64)),
  amount: le64(b, 64),
  delegate: le32(b, 72) ? base58.encode(b.slice(76, 108)) : null,
  delegated: le64(b, 121),
  closer: le32(b, 129) ? base58.encode(b.slice(133, 165)) : null,
});
async function inspectSwap({ b64, me, from, to = null, amount, min = 0n, rpc }) {
  const bad = [];
  const t = parseTx(base64.decode(b64));
  const name = t.keys.map((k) => base58.encode(k));
  if (name[0] !== me || t.header[0] !== 1) return ['it is not made for your wallet alone'];
  for (const ix of t.ixs) {
    // rights that outlive the trade, or a transaction that could be sent much later
    const p = name[ix.prog];
    const d = ix.data;
    if ((p === TOKEN_PROGRAM || p === TOKEN_2022) && [4, 6, 13].includes(d[0]))
      bad.push('it gives someone a right over one of your token accounts');
    if (p === SYSTEM && [1, 4, 7, 10].includes(d[0])) bad.push('it changes who controls your account, or could be sent much later');
  }
  if (bad.length) return bad;
  for (const l of t.luts) {
    const v = (await rpc('getAccountInfo', [base58.encode(l.key), { encoding: 'base64' }])).value;
    if (!v) return ['one of its address tables cannot be read'];
    const b = base64.decode(v.data[0]);
    for (const i of l.at) name.push(base58.encode(b.slice(56 + i * 32, 88 + i * 32)));
  }
  const used = new Set(name);
  const before = new Map();
  const sol0 = BigInt((await rpc('getBalance', [me, { commitment: 'confirmed' }])).value);
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022])
    for (const a of (await rpc('getTokenAccountsByOwner', [me, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]))
      .value) {
      const x = a.account.data.parsed.info;
      if (used.has(a.pubkey))
        before.set(a.pubkey, {
          mint: x.mint,
          owner: x.owner,
          amount: BigInt(x.tokenAmount.amount),
          delegate: x.delegate || null,
          delegated: BigInt((x.delegatedAmount || {}).amount || 0),
          closer: x.closeAuthority || null,
        });
    }
  const arrive = to && to !== SYSTEM ? [TOKEN_PROGRAM, TOKEN_2022].map((p) => tokenAccountOf(me, to, p)) : [];
  const watch = [me, ...new Set([...before.keys(), ...arrive].filter((a) => used.has(a)))];
  const r = (
    await rpc('simulateTransaction', [
      b64,
      {
        encoding: 'base64',
        sigVerify: false,
        replaceRecentBlockhash: true,
        commitment: 'confirmed',
        accounts: { encoding: 'base64', addresses: watch },
      },
    ])
  ).value;
  if (!r || r.err !== null) return ['the network says it would fail'];
  if (!Array.isArray(r.accounts) || r.accounts.length !== watch.length || !r.accounts[0])
    return ['the network did not say what it changes'];
  if (r.accounts[0].owner !== SYSTEM || (r.accounts[0].data && r.accounts[0].data[0])) return ['it changes who controls your account'];
  const isSol = from === SYSTEM || from === WSOL;
  let sol = BigInt(r.accounts[0].lamports) - sol0;
  const moved = new Map();
  watch.slice(1).forEach((a, i) => {
    const old = before.get(a);
    const v = r.accounts[i + 1];
    const gone = !v || !v.data || !v.data[0] || base64.decode(v.data[0]).length < 165;
    const now = gone ? null : readAccount(base64.decode(v.data[0]));
    if (now && now.owner !== me) bad.push('it gives one of your token accounts to someone else');
    if (now && now.delegate && now.delegated > 0n && (!old || old.delegate !== now.delegate || now.delegated > old.delegated))
      bad.push('it gives someone a right over one of your token accounts');
    if (now && now.closer && (!old || old.closer !== now.closer)) bad.push('it gives someone a right over one of your token accounts');
    const mint = (old || now || {}).mint;
    if (mint) moved.set(mint, (moved.get(mint) || 0n) + (now ? now.amount : 0n) - (old ? old.amount : 0n));
  });
  sol += moved.get(WSOL) || 0n;
  moved.delete(WSOL); // wrapped SOL is SOL
  for (const [mint, d] of moved)
    if (d < 0n && -d > (mint === from ? BigInt(amount) : 0n))
      bad.push(
        mint === from
          ? 'it takes more than the amount shown'
          : `it also takes another token from your wallet (${mint.slice(0, 4)}…${mint.slice(-4)})`
      );
  if (-sol > (isSol ? BigInt(amount) : 0n) + SOL_EXTRA)
    bad.push(isSol ? 'it takes more than the amount shown' : 'it also takes SOL from your wallet');
  if (to) {
    const got = to === SYSTEM || to === WSOL ? sol + SOL_EXTRA : moved.get(to) || 0n;
    if (got < BigInt(min)) bad.push('what you buy does not arrive in your wallet');
  }
  return [...new Set(bad)];
}

module.exports = {
  xpay: require('./solana-xpay'),
  pocket: require('./solana-pocket'),
  trader: require('./solana-trader'),
  cleanup,
  inspectSwap,
  WSOL,
  TOKEN_PROGRAM,
  TOKEN_2022,
  isWallet,
  tokenAccountOf,
  tokenMessage,
  signToken,
  fromSeed,
  fromSecret,
  isAddress,
  sign,
  verify,
  transferMessage,
  signTransfer,
  decodeTx,
  signPrepared,
  LAMPORTS_PER_SOL,
  base58,
};
