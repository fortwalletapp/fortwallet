// The second lock of the private messages: ML-KEM-1024 (FIPS 203, NIST, August 2024: the strongest of the three sizes), from @noble/post-quantum. Bundled for the browser into public/js/kem-lite.js (npm run build:kem).
// No known attack opens it, with or without a quantum computer. The quantum algorithm published on 30 November 2026 against the lattices that it stands on is far too slow for its sizes: the largest
// one leaves the most room, and a message is short. It is never used alone: whisperlib.js mixes what it gives with the ordinary lock (ECDH, P-256), so that both have to fall.
import { ml_kem1024 as K } from '@noble/post-quantum/ml-kem.js';
export const SIZE = { pub: 1568, secret: 3168, box: 1568, key: 32 };
/** a pair of keys: { pub, secret } */ export const make = () => {
  const k = K.keygen();
  return { pub: k.publicKey, secret: k.secretKey };
};
/** for whoever holds the secret of `pub`: { box, key }. The box travels, the key is 32 bytes that both sides then have. Throws when `pub` is not a key */ export const close =
  (pub) => {
    const r = K.encapsulate(pub);
    return { box: r.cipherText, key: r.sharedSecret };
  };
/** the same 32 bytes, for the holder of the secret. A box that was changed gives other bytes, never an error */ export const open = (
  box,
  secret
) => K.decapsulate(box, secret);
