'use strict';
// The keys of the wallets someone imports. They are read, and locked, on this device: the server only ever gets the locked box (lib/wallets.js).
// The lock is made from the 12 words of the account's own wallet: HKDF-SHA256 of their seed with a salt for each box, then AES-256-GCM. So
//   - whoever opens the main wallet (with the password, or with the 12 words) opens the others too, and nobody else can;
//   - a new password changes nothing here, and an account recovered with its 12 words finds its imported wallets again;
//   - a box says whose it is and which addresses it opens: moved to another account, or put in the place of another one, it stays shut.
// Used by the pages, by the browser extension and by the tests.
(function (root, make) {
  const x = make();
  if (typeof module === 'object' && module.exports) module.exports = x;
  else root.FWBox = x;
})(typeof self !== 'undefined' ? self : this, () => {
  const LABEL = 'fort-wallet imported wallet v1';
  const SIZE = 256;
  const enc = new TextEncoder();
  const low = (a) => String(a || '').toLowerCase();
  const bytes = (hex) => Uint8Array.from(String(hex).replace(/^0x/, '').match(/.{2}/g), (x) => parseInt(x, 16));
  const b64 = (u8) => btoa(String.fromCharCode(...u8));
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const about = (w) => enc.encode([LABEL, low(w.main), w.kind, low(w.address), w.solAddress || '', w.btcAddress || ''].join('|'));
  async function key(seed, salt, use) {
    const base = await crypto.subtle.importKey('raw', bytes(seed), 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(LABEL) },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      [use]
    );
  }
  /** seed: the seed of the account's 12 words. w: { main, kind, address, solAddress, btcAddress }. Always the same size, whatever is inside */
  async function seal(seed, secret, w) {
    const text = enc.encode(secret);
    if (!text.length || text.length >= SIZE) throw new Error('This key is too long.');
    const full = new Uint8Array(SIZE);
    full.set(text);
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: about(w) }, await key(seed, salt, 'encrypt'), full)
    );
    full.fill(0);
    text.fill(0);
    return JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) });
  }
  async function open(seed, box, w) {
    let full;
    try {
      const j = JSON.parse(box);
      if (j.v !== 1) throw new Error('version');
      full = new Uint8Array(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: unb64(j.iv), additionalData: about(w) },
          await key(seed, unb64(j.salt), 'decrypt'),
          unb64(j.ct)
        )
      );
    } catch {
      throw new Error('This wallet could not be opened. Nothing was signed.');
    }
    const end = full.indexOf(0);
    const secret = new TextDecoder().decode(full.slice(0, end < 0 ? SIZE : end));
    full.fill(0);
    return secret;
  }
  /** what signs: an ethers wallet for an EVM key and for recovery words, and for the others an object with their only key (sol or btc) */
  function signer(kind, secret, { ethers, FWSol, FWBtc }) {
    if (kind === 'evm') return new ethers.Wallet(secret);
    if (kind === 'words') return ethers.Wallet.fromPhrase(secret);
    const k = kind === 'sol' ? FWSol.fromSecret(secret) : FWBtc.fromWif(secret);
    if (!k) throw new Error('This wallet could not be opened. Nothing was signed.');
    return { address: null, [kind]: k };
  }
  /** the Solana or the Bitcoin key of an opened wallet: its own, or the one that its recovery words give. null when it has none */
  const solOf = (w, { FWSol }) => w.sol || (w.mnemonic ? FWSol.fromSeed(w.mnemonic.computeSeed()) : null);
  const btcOf = (w, { FWBtc }) => w.btc || (w.mnemonic ? FWBtc.fromSeed(bytes(w.mnemonic.computeSeed())) : null);
  /** opens the box of a wallet and checks that it holds the addresses that were shown. libs without FWSol and FWBtc (the extension): the EVM key only */
  async function unlock(seed, w, libs) {
    const x = signer(w.kind, await open(seed, w.box, w), libs);
    const same =
      (!w.address || low(x.address) === low(w.address)) &&
      (!w.solAddress || !libs.FWSol || (solOf(x, libs) || {}).address === w.solAddress) &&
      (!w.btcAddress || !libs.FWBtc || (btcOf(x, libs) || {}).address === w.btcAddress);
    if (!same) throw new Error('This wallet could not be opened. Nothing was signed.');
    return x;
  }

  const proofText = (main, address) => `Fort Wallet imported wallet\nAccount: ${main}\nAddress: ${address}`; // the same as lib/wallets.js
  const ADDRESS =
    'This is an address, not a key. An address receives money, its private key moves it. The app where this wallet lives can show you the key.';
  /** What someone pasted: { kind, secret, address, solAddress, btcAddress, proofs(main) }, or a sentence that says what is wrong. Nothing here is sent anywhere. */
  function read(text, libs) {
    const { ethers, FWSol, FWBtc } = libs;
    const t = String(text ?? '')
      .normalize('NFKC')
      .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
      .trim()
      .replace(/^["'`]+|["'`,;]+$/g, '')
      .trim();
    const no = (m) => {
      throw new Error(m);
    };
    if (!t) no('Paste a private key, or the recovery words of a wallet.');
    const make = (kind, secret) => {
      const w = signer(kind, secret, libs);
      const sol = kind === 'evm' || kind === 'btc' ? null : solOf(w, libs);
      const btc = kind === 'evm' || kind === 'sol' ? null : btcOf(w, libs);
      const address = w.address || null;
      return {
        kind,
        secret,
        address,
        solAddress: sol ? sol.address : null,
        btcAddress: btc ? btc.address : null, // main: the address of the account's own wallet. A signature for each address: the key is really here
        proofs: (main) => ({
          ...(address ? { evm: w.signingKey.sign(ethers.keccak256(ethers.toUtf8Bytes(proofText(main, address)))).serialized } : {}),
          ...(sol ? { sol: FWSol.sign(sol.secret, `Fort Wallet Solana key\nAccount: ${main}`) } : {}),
          ...(btc ? { btc: FWBtc.signProof(btc.secret, main) } : {}),
        }),
      };
    };
    if (/^\{[\s\S]*"(crypto|Crypto|ciphertext)"/.test(t))
      no('This is a keystore file. Open it in its own app, and paste the private key it shows.');
    const hex = t.replace(/\s+/g, '').replace(/^0x/i, ''); // some apps show a key in several groups
    if (/^[0-9a-f]+$/i.test(hex) && hex.length >= 30) {
      if (hex.length === 40) no(ADDRESS);
      if (hex.length === 128) {
        const b = bytes(hex);
        if (FWSol.fromSecret(JSON.stringify([...b]))) return make('sol', JSON.stringify([...b]));
      }
      if (hex.length !== 64) no(`A private key has 64 characters after 0x. This one has ${hex.length}.`);
      try {
        return make('evm', `0x${hex.toLowerCase()}`);
      } catch {
        no('This is not a valid private key.');
      }
    }
    if (/^\[[\d\s,]+\]$/.test(t))
      return FWSol.fromSecret(t)
        ? make('sol', FWSol.fromSecret(t).exportKey())
        : no('This is not a valid Solana key file. Check that nothing is missing at its beginning or its end.');
    const words = t
      .toLowerCase()
      .replace(/\d+[.):]/g, ' ')
      .split(/[\s,;]+/)
      .filter(Boolean); // "1. apple 2. tree" is understood too
    if (words.length > 3) {
      if (![12, 15, 18, 21, 24].includes(words.length)) no(`You typed ${words.length} words. A wallet has 12, 15, 18, 21 or 24 of them.`);
      const phrase = words.join(' ');
      if (!ethers.Mnemonic.isValidMnemonic(phrase)) no('These are not valid recovery words. Check the spelling and the order.');
      return make('words', phrase);
    }
    if (FWSol.isAddress(t) || FWBtc.isAddress(t)) no(ADDRESS);
    if (FWSol.fromSecret(t)) return make('sol', FWSol.fromSecret(t).exportKey());
    if (FWBtc.fromWif(t)) return make('btc', FWBtc.wif(FWBtc.fromWif(t).secret));
    if (/^[xyz]prv/i.test(t)) no('This is the key of a whole account (xprv). Paste its recovery words, or the private key of one address.');
    if (/^6P[1-9A-HJ-NP-Za-km-z]{56}$/.test(t))
      no('This key is itself locked with a password. Unlock it in the app that made it, then paste the key it shows.');
    if (/^5[1-9A-HJ-NP-Za-km-z]{50}$/.test(t))
      no(
        'This old form of Bitcoin key (it starts with 5) opens addresses that Fort Wallet does not use. Move its bitcoin with the app where it is.'
      );
    return no('This is not a key that Fort Wallet can read. Check that nothing is missing at its beginning or its end.');
  }
  return { seal, open, unlock, signer, solOf, btcOf, read, proofText };
});
