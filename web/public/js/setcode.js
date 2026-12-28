'use strict';
// The two things that ethers does not do for the payments by tweet "straight from my wallet" (evm/src/FortRules.sol), written once for
// the browser and for the server:
//   - a transaction of type 4 (EIP-7702): with it, someone's own address borrows the code of our contract, or gives it back. Here it can
//     only be for one address, the one that signs, on one network, once: never "for every network".
//   - the list of limits of a person, as one number (a Merkle root), and the proof that one line is in it.
(function (here, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(require('ethers'));
  else here.FWSetCode = make(here.ethers);
})(typeof window === 'undefined' ? this : window, (E) => {
  const ZERO = E.ZeroAddress;
  const num = (n) => E.toBeArray(BigInt(n));
  const big = (x) => (x === '0x' ? 0n : BigInt(x));
  const typed = (type, list) => E.concat([type, E.encodeRlp(list)]);
  const low = (a) => String(a).toLowerCase();
  const pointer = (code) => (typeof code === 'string' && /^0xef0100[0-9a-f]{40}$/i.test(code) ? E.getAddress(`0x${code.slice(8)}`) : null);
  /** what the key signs to say "on this network, my address borrows the code of `place`". The zero address: it gives it back */
  const promise = (chainId, place, nonce) => E.keccak256(typed('0x05', [num(chainId), place, num(nonce)]));
  const parts = (s) => [num(s.yParity), num(s.r), num(s.s)];

  /** Signs a transaction that also makes the signer's address borrow the code of `place`. `key`: ethers.SigningKey. Returns { raw, hash } */
  function sign(key, { chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, to, value = 0n, data = '0x', place }) {
    if (!(Number(chainId) > 0) || !E.isAddress(place) || !E.isAddress(to)) throw new Error('This transaction is not complete.');
    const own = BigInt(nonce) + 1n;
    const a = key.sign(promise(chainId, place, own)); // its own number: the one after this transaction, so it can never be used twice
    const body = [
      num(chainId),
      num(nonce),
      num(maxPriorityFeePerGas),
      num(maxFeePerGas),
      num(gasLimit),
      to,
      num(value),
      data,
      [],
      [[num(chainId), place, num(own), ...parts(a)]],
    ];
    const raw = typed('0x04', [...body, ...parts(key.sign(E.keccak256(typed('0x04', body))))]);
    return { raw, hash: E.keccak256(raw) };
  }

  /** Reads a signed transaction of type 4. Throws when it is not written in the only form that networks accept. */
  function parse(raw) {
    const t = String(raw).toLowerCase();
    if (!/^0x04([0-9a-f]{2})+$/.test(t)) throw new Error('not a transaction of type 4');
    const f = E.decodeRlp(`0x${t.slice(4)}`);
    const flat = (x) => typeof x === 'string';
    if (
      !Array.isArray(f) ||
      f.length !== 13 ||
      !Array.isArray(f[8]) ||
      f[8].length ||
      !Array.isArray(f[9]) ||
      !f.every((x, i) => i === 8 || i === 9 || flat(x)) ||
      f[5].length !== 42 ||
      !f[9].every((a) => Array.isArray(a) && a.length === 6 && a.every(flat) && a[1].length === 42)
    )
      throw new Error('not a transaction of type 4');
    const n = (x) => {
      if (x.length > 66 || /^0x00/.test(x)) throw new Error('not a transaction of type 4');
      return big(x);
    };
    const small = (x) => {
      const v = n(x);
      if (v > 9007199254740991n) throw new Error('not a transaction of type 4');
      return Number(v);
    };
    const who = (hash, y, r, s) => {
      const p = n(y);
      if (p > 1n) throw new Error('not a transaction of type 4');
      const pad = (v) => E.toBeHex(n(v), 32);
      return E.recoverAddress(hash, E.Signature.from({ r: pad(r), s: pad(s), yParity: Number(p) }));
    }; // a high "s" throws, as on the networks
    if (typed('0x04', f).toLowerCase() !== t) throw new Error('not a transaction of type 4');
    const auths = f[9].map((a) => {
      const chainId = small(a[0]);
      const nonce = small(a[2]);
      return { chainId, address: E.getAddress(a[1]), nonce, from: who(promise(chainId, a[1], nonce), a[3], a[4], a[5]) };
    });
    const out = {
      type: 4,
      chainId: small(f[0]),
      nonce: small(f[1]),
      maxPriorityFeePerGas: n(f[2]),
      maxFeePerGas: n(f[3]),
      gasLimit: n(f[4]),
      to: E.getAddress(f[5]),
      value: n(f[6]),
      data: f[7],
      auths,
      hash: E.keccak256(t),
    };
    out.from = who(E.keccak256(typed('0x04', f.slice(0, 10))), f[10], f[11], f[12]);
    return out;
  }
  /** the only shape we sign and pass on: one promise, by the sender, for this network, with the number right after the transaction */
  const own = (t) =>
    t.auths.length === 1 && low(t.auths[0].from) === low(t.from) && t.auths[0].chainId === t.chainId && t.auths[0].nonce === t.nonce + 1;

  // ---- the list of limits: [{ token, each, daily }], in its order ----
  const ABI = new E.AbiCoder();
  const leaf = (l) => E.keccak256(E.keccak256(ABI.encode(['address', 'uint128', 'uint128'], [l.token, l.each, l.daily]))); // twice: a line can never be taken for a knot of the tree
  const pair = (a, b) => E.keccak256(BigInt(a) < BigInt(b) ? E.concat([a, b]) : E.concat([b, a]));
  const up = (row) => {
    const next = [];
    for (let i = 0; i < row.length; i += 2) next.push(i + 1 < row.length ? pair(row[i], row[i + 1]) : row[i]);
    return next;
  }; // an odd one goes up alone
  function root(list) {
    if (!list.length) throw new Error('The list is empty.');
    let row = list.map(leaf);
    while (row.length > 1) row = up(row);
    return row[0];
  }
  function proof(list, i) {
    const out = [];
    let row = list.map(leaf);
    let k = i;
    while (row.length > 1) {
      if ((k ^ 1) < row.length) out.push(row[k ^ 1]);
      row = up(row);
      k >>= 1;
    }
    return out;
  }
  /** the list in a short form, 52 bytes a line, and back. Throws when it is not one */
  const pack = (list) => E.concat(list.map((l) => E.solidityPacked(['address', 'uint128', 'uint128'], [l.token, l.each, l.daily])));
  function unpack(hex) {
    const t = String(hex);
    if (!/^0x([0-9a-fA-F]{104}){1,2000}$/.test(t)) throw new Error('not a list');
    const out = [];
    for (let i = 2; i < t.length; i += 104)
      out.push({
        token: E.getAddress(`0x${t.slice(i, i + 40).toLowerCase()}`),
        each: BigInt(`0x${t.slice(i + 40, i + 72)}`),
        daily: BigInt(`0x${t.slice(i + 72, i + 104)}`),
      });
    return out;
  }

  return { ZERO, sign, parse, own, pointer, root, proof, pack, unpack };
});
