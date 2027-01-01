'use strict';
// The seal of the private messages (lib/whispers.js keeps the envelopes, public/js/world/talk.js writes and reads them). Everything here is done by the browser itself (Web Crypto):
//   - a device has one pair of keys (ECDH, P-256) that its browser makes and keeps: the secret one can be used, never read, not even by this page;
//   - each message has a key of its own (AES-256, GCM), used once. That key is closed once for each device of the two people, with a second pair made for this message and thrown away;
//   - what is sealed says which device wrote it, and is tied to its conversation: an envelope moved elsewhere does not open. Its length is rounded, so that it says nothing.
//   - since 1 January 2027 that key is closed with two locks at once: the one above, and ML-KEM-1024 (kem-lite.js), made against quantum computers. Both have to fall before a word is read, today
//     or in twenty years by somebody who kept a copy. A device that has not come back since then only has the first lock: nothing is sealed for it as long as its owner has a newer one.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWWhisper = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const KEM = () => (typeof module === 'object' && module.exports ? require('./kem-lite.js') : globalThis.FWKem) || null;
  const S = globalThis.crypto && globalThis.crypto.subtle;
  const EC = { name: 'ECDH', namedCurve: 'P-256' };
  const ROUND = 128;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const b64 = (u) => {
    let s = '';
    for (const b of new Uint8Array(u)) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const unb64 = (t) => Uint8Array.from(atob(String(t).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
  const place = (thread) => enc.encode(`fort-wallet whisper v1|${thread}`);
  /** the second pair of this device. Its secret is bytes that a library has to read: it is kept closed by a key that the browser never gives */
  async function second() {
    const K = KEM();
    if (!K) return {};
    const k = K.make();
    const lock = await S.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = random(12);
    const shut = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv }, lock, k.secret));
    k.secret.fill(0);
    return { kem: b64(k.pub), kemBox: { lock, iv, shut } };
  }
  const secretOf = async (v) => new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: v.iv }, v.lock, v.shut));
  /** { pair, pub, kem, kemBox }: the keys of this device */ async function make() {
    const pair = await S.generateKey(EC, false, ['deriveBits']);
    return { pair, pub: b64(await S.exportKey('raw', pair.publicKey)), ...(await second()) };
  }
  async function closer(secret, pub, salt, device, how) {
    const k = await S.importKey('raw', unb64(pub), EC, false, []);
    const bits = await S.deriveBits({ name: 'ECDH', public: k }, secret, 256);
    const h = await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return S.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(`fort-wallet whisper v1|${device}`) },
      h,
      { name: 'AES-GCM', length: 256 },
      false,
      [how]
    );
  }
  /** the closing key of the two locks together. What both sides saw (the pair of this message, the keys of the device, the box) is part of it: nothing can be swapped on the way */
  async function both(secret, pub, kem, key2, salt, device, seen) {
    const bits = new Uint8Array(
      await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', unb64(pub), EC, false, []) }, secret, 256)
    );
    const all = new Uint8Array(64);
    all.set(bits);
    all.set(key2, 32);
    const mark = b64(await S.digest('SHA-256', enc.encode([seen.e, seen.pub, kem, seen.box].join('|'))));
    const h = await S.importKey('raw', all, 'HKDF', false, ['deriveKey']);
    bits.fill(0);
    all.fill(0);
    return S.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(`fort-wallet whisper v2|${device}|${mark}`) },
      h,
      { name: 'AES-GCM', length: 256 },
      false,
      [seen.how]
    );
  }
  const ZERO = new Uint8Array(12); /* each closing key is used once: it comes from a pair made for one message */
  /** words -> an envelope that the devices of `keys` ([{ id, pub, kem, theirs }]) can open. theirs: a device of the other person */
  async function seal(words, { thread, from, keys }) {
    const said = JSON.stringify({ t: String(words), d: from });
    const bare = enc.encode(said).length + 9;
    /* ,"p":"" and one more letter at least */ const body = enc.encode(`${said.slice(0, -1)},"p":"${'.'.repeat(ROUND - (bare % ROUND))}"}`);
    const n = random(12);
    const key = random(32);
    const own = await S.generateKey(EC, false, ['deriveBits']);
    const c = await S.encrypt(
      { name: 'AES-GCM', iv: n, additionalData: place(thread) },
      await S.importKey('raw', key, 'AES-GCM', false, ['encrypt']),
      body
    );
    const e = b64(await S.exportKey('raw', own.publicKey));
    const k = {};
    const K = KEM();
    const two = K ? keys.filter((d) => d.kem) : [];
    /* the other person has no second lock yet: the first one alone, as before. Said by `v` */ if (!two.some((d) => d.theirs)) {
      for (const d of keys)
        k[d.id] = b64(await S.encrypt({ name: 'AES-GCM', iv: ZERO }, await closer(own.privateKey, d.pub, n, d.id, 'encrypt'), key));
      key.fill(0);
      return { v: 1, e, n: b64(n), c: b64(c), k };
    }
    const q = {};
    for (const d of two) {
      const r = K.close(unb64(d.kem));
      q[d.id] = b64(r.box);
      k[d.id] = b64(
        await S.encrypt(
          { name: 'AES-GCM', iv: ZERO },
          await both(own.privateKey, d.pub, d.kem, r.key, n, d.id, { e, pub: d.pub, box: q[d.id], how: 'encrypt' }),
          key
        )
      );
      r.key.fill(0);
    }
    key.fill(0);
    return { v: 2, e, n: b64(n), c: b64(c), k, q };
  }
  /** an envelope -> { t: the words, d: the device that wrote them }, or null when it was not closed for this device */
  async function open(x, { thread, id, pair, pub, kem, kemBox }) {
    if (!x || (x.v !== 1 && x.v !== 2) || !x.k || !x.k[id]) return null;
    const n = unb64(x.n);
    let way;
    if (x.v === 1) way = await closer(pair.privateKey, x.e, n, id, 'decrypt');
    else {
      const K = KEM();
      if (!K || !kemBox || !x.q || !x.q[id]) return null;
      const secret = await secretOf(kemBox);
      const two = K.open(unb64(x.q[id]), secret);
      secret.fill(0);
      way = await both(pair.privateKey, x.e, kem, two, n, id, { e: x.e, pub, box: x.q[id], how: 'decrypt' });
      two.fill(0);
    }
    const key = await S.decrypt({ name: 'AES-GCM', iv: ZERO }, way, unb64(x.k[id]));
    const body = await S.decrypt(
      { name: 'AES-GCM', iv: n, additionalData: place(thread) },
      await S.importKey('raw', key, 'AES-GCM', false, ['decrypt']),
      unb64(x.c)
    );
    const { t, d } = JSON.parse(dec.decode(body));
    return { t: String(t), d: String(d) };
  }

  // ---------------- where the browser keeps the pair: its own store, one for each account that uses this device ----------------
  const store = () =>
    new Promise((ok, no) => {
      const r = indexedDB.open('fw-whispers', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('keys');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  const does = async (mode, f) => {
    const db = await store();
    try {
      return await new Promise((ok, no) => {
        const t = db.transaction('keys', mode);
        const r = f(t.objectStore('keys'));
        t.oncomplete = () => ok(r.result);
        t.onerror = t.onabort = () => no(t.error);
      });
    } finally {
      db.close();
    }
  };
  /** the keys of this device for this account: made the first time */ async function mine(account) {
    const had = await does('readonly', (s) => s.get(account));
    if (had && had.pair && had.pub) {
      if (had.kem || !KEM()) return had;
      /* a device of before: it receives its second lock, and keeps the first */ const more = { ...had, ...(await second()) };
      await does('readwrite', (s) => s.put(more, account));
      return more;
    }
    const v = await make();
    await does('readwrite', (s) => s.put(v, account));
    return v;
  }
  return { can: () => !!S && typeof indexedDB !== 'undefined', make, seal, open, mine, b64, unb64 };
});
