'use strict';
// Several wallets in one account: the account's own wallet ("Main", made from its 12 words), and those its owner imports with a private key or
// with recovery words (page /app/wallets).
//   - An imported wallet is a row of its own in `users`, tied to its account by parent_id. It has its history, its gains, its permissions and its
//     requests, exactly like an account that would hold this wallet alone. It has no login, no password and no session.
//   - Its key never comes here. The browser locks it with a key made from the account's 12 words (public/js/keybox.js) and gives us the locked box:
//     only who can open the main wallet can open it. A new password changes nothing to it, and the 12 words of the account bring it back.
//   - An import proves that the key is really there (a signature for each address) and needs the password again: a stolen session cannot plant a
//     wallet, and nobody can claim the address of someone else.
// Which wallet a request is about: the one its page shows (each page says it), else the one chosen on this device, else the account's own.
const crypto = require('node:crypto');
const { recoverAddress, keccak256, toUtf8Bytes, getAddress } = require('ethers');
const SOL = require('../shared/solana');
const BTC = require('../shared/bitcoin');
const MAX = 20;
const NAME = 24;
const KINDS = { evm: ['evm'], sol: ['sol'], btc: ['btc'], words: ['evm', 'sol', 'btc'] };
const low = (a) => String(a || '').toLowerCase();
const rootOf = (u) => u.parent_id || u.id;
const REF = /^[a-z2-9]{10}$/;
const ABC = 'abcdefghijkmnpqrstuvwxyz23456789';
const newRef = () => Array.from(crypto.randomBytes(10), (b) => ABC[b % 32]).join('');
/** what the key of an imported EVM wallet signs, once, to show that it is there: the bare fingerprint of this text, that no site can ever ask a wallet for */
const proofText = (main, address) => `Fort Wallet imported wallet\nAccount: ${main}\nAddress: ${address}`;
/** a locked box, and nothing else: a key that would come here by mistake, open, is refused */
function validBox(text) {
  if (typeof text !== 'string' || text.length > 700) return false;
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return false;
  }
  const bytes = (s, n) => {
    if (typeof s !== 'string') return false;
    const b = Buffer.from(s, 'base64');
    return b.length === n && b.toString('base64') === s;
  };
  return (
    !!j &&
    typeof j === 'object' &&
    Object.keys(j).sort().join() === 'ct,iv,salt,v' &&
    j.v === 1 &&
    bytes(j.salt, 32) &&
    bytes(j.iv, 12) &&
    bytes(j.ct, 272)
  );
}
const tidy = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S}\p{Z}\u200d\ufe0f]/gu, ' ')
    .replace(/[<>\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME)
    .trim();
/** the name of a wallet, in English (the pages translate the ones nobody typed) */
const nameOf = (u) => u.label || (u.parent_id ? `Imported wallet ${u.wallet_no}` : 'Main');

/** Who is behind an address, for one person: their other wallets, then their contacts (the address book belongs to the account, whatever the wallet). */
function makeNames(db) {
  const q = {
    row: db.prepare('SELECT id, parent_id FROM users WHERE id = ?'),
    family: db.prepare(
      'SELECT id, parent_id, label, wallet_no, address, sol_address, btc_address FROM users WHERE id = ?1 OR parent_id = ?1 ORDER BY parent_id IS NOT NULL, id'
    ),
    contacts: db.prepare('SELECT address, label FROM contacts WHERE user_id = ?'),
    contact: db.prepare('SELECT label FROM contacts WHERE user_id = ? AND address = ?'),
  };
  const root = (id) => {
    const r = q.row.get(id);
    return r ? rootOf(r) : id;
  };
  const holds = (w, a) =>
    (!!w.address && low(w.address) === low(a)) || w.sol_address === a || (!!w.btc_address && low(w.btc_address) === low(a));
  const own = (id, a) => (a ? q.family.all(root(id)).find((w) => w.id !== id && holds(w, a)) || null : null);
  return {
    root,
    /** another wallet of the same person, or null */ own,
    of(id, a) {
      if (!a) return null;
      const w = own(id, a);
      if (w) return nameOf(w);
      const r = root(id);
      const c = q.contact.get(r, a) || q.contact.get(r, low(a));
      return c ? c.label : null;
    },
    all(id) {
      const r = root(id);
      const m = new Map(q.contacts.all(r).map((c) => [c.address, c.label]));
      for (const w of q.family.all(r))
        if (w.id !== id) {
          if (w.address) m.set(low(w.address), nameOf(w));
          if (w.sol_address) m.set(w.sol_address, nameOf(w));
          if (w.btc_address) m.set(w.btc_address, nameOf(w));
        }
      return m;
    },
  };
}

function makeWallets({ db, now = () => Date.now() }) {
  const q = {
    byId: db.prepare('SELECT * FROM users WHERE id = ? AND parent_id = ?'),
    byRef: db.prepare('SELECT * FROM users WHERE parent_id = ? AND wallet_ref = ?'),
    all: db.prepare('SELECT * FROM users WHERE parent_id = ? ORDER BY id'),
    add: db.prepare(`INSERT INTO users (email, auth_salt, auth_hash, address, keystore, backup_confirmed, created_at, updated_at, sol_address, btc_address, parent_id, wallet_ref, wallet_no, wallet_kind, label, reserve)
      VALUES (?, '', '', ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    label: db.prepare('UPDATE users SET label = ?, updated_at = ? WHERE id = ?'),
    del: db.prepare('DELETE FROM users WHERE id = ? AND parent_id = ?'),
    use: db.prepare('UPDATE sessions SET wallet_id = ? WHERE token_hash = ?'),
  };
  /** the row of a wallet, seen as the account it belongs to where that matters: its login, and the rights that go with it */
  const seen = (w, account) => (w ? { ...w, email: account.email } : null);
  /** the wallet of this request. asked: what the page says ('main' or a reference), undefined when it says nothing. null: it was removed meanwhile */
  function pick(account, sessionWallet, asked) {
    if (asked !== undefined) return asked === 'main' ? account : REF.test(asked) ? seen(q.byRef.get(account.id, asked), account) : null;
    return (sessionWallet && seen(q.byId.get(sessionWallet, account.id), account)) || account;
  }
  const refOf = (u) => (u.parent_id ? u.wallet_ref : 'main');
  const view = (u) => ({
    id: refOf(u),
    name: u.label || null,
    no: u.wallet_no || null,
    kind: u.parent_id ? u.wallet_kind : 'main',
    address: u.address || null,
    solAddress: u.sol_address || null,
    btcAddress: u.btc_address || null,
    at: u.created_at,
    ...(u.reserve ? { reserve: true } : {}),
  });
  const family = (account) => [account, ...q.all.all(account.id)];
  return { pick, refOf, view, family, sealed: (u) => ({ ...view(u), box: u.keystore }), q, now };
}

function mountWallets(app, { db, wallets, needUser, fail, S, log, onRemove = () => {}, now = () => Date.now() }) {
  const { q, view, refOf, family } = wallets;
  const tries = S.limiter(10, 15 * 60_000);
  /** the password again. Answers by itself when it is wrong */
  async function password(req, res) {
    const a = req.account;
    const { auth } = req.body || {};
    const k = `w:${a.id}`;
    if (!tries.check(k)) {
      fail(res, 429, 'Too many attempts. Wait 15 minutes.');
      return false;
    }
    tries.hit(k);
    if (!S.validAuth(auth) || !(await S.checkAuth(auth, a.auth_salt, a.auth_hash))) {
      log(a.id, 'wallet_password_wrong', req);
      fail(res, 400, 'Your password is wrong.');
      return false;
    } // 400: the pages of the account read 401 as "logged out"
    tries.back(k);
    return true;
  }
  const taken = (account, name, but) => family(account).some((w) => w.id !== but && low(nameOf(w)) === low(name));
  const gone = (res) => fail(res, 404, 'This wallet is not in your account any more. Reload the page.');
  const find = (account, id) =>
    (id === 'main' ? account : typeof id === 'string' && REF.test(id) ? q.byRef.get(account.id, id) : null) || null;

  // now: the wallet this request is about. chosen: the one new pages open with, on this device
  app.get('/api/wallets', needUser, (req, res) =>
    res.json({ now: refOf(req.wallet), chosen: refOf(req.chosen), max: MAX, wallets: family(req.account).map(view) })
  );

  app.post('/api/wallets/use', needUser, (req, res) => {
    const w = find(req.account, (req.body || {}).id);
    if (!w) return gone(res);
    q.use.run(w.parent_id ? w.id : null, req.tokenHash);
    return res.json({ ok: true, wallet: view(w) });
  });

  app.post('/api/wallets/import', needUser, async (req, res) => {
    const a = req.account;
    const b = req.body || {};
    const parts = Object.hasOwn(KINDS, String(b.kind)) ? KINDS[b.kind] : null;
    const bad = () => fail(res, 400, 'This wallet could not be imported. Reload the page and try again.');
    if (!parts) return bad();
    if (!(await password(req, res))) return undefined;
    const p = b.proofs && typeof b.proofs === 'object' ? b.proofs : {};
    let evm = '';
    let sol = null;
    let btc = null;
    if (parts.includes('evm')) {
      if (!S.validAddress(b.address)) return bad();
      evm = getAddress(b.address.toLowerCase());
      let who = null;
      try {
        who = recoverAddress(keccak256(toUtf8Bytes(proofText(a.address, evm))), String(p.evm || ''));
      } catch {
        /* not a signature */
      }
      if (who !== evm) return bad();
    }
    if (parts.includes('sol')) {
      sol = b.solAddress;
      if (!SOL.isAddress(sol) || !SOL.verify(sol, `Fort Wallet Solana key\nAccount: ${a.address}`, String(p.sol || ''))) return bad();
    }
    if (parts.includes('btc')) {
      btc = b.btcAddress;
      if (
        typeof btc !== 'string' ||
        !BTC.isAddress(btc) ||
        BTC.addressType(btc) !== 'p2wpkh' ||
        !BTC.verifyProof(btc, a.address, String(p.btc || ''))
      )
        return bad();
    }
    if (!validBox(b.box)) return bad();
    const mine = family(a);
    const twin = mine.find((w) => (evm && low(w.address) === low(evm)) || (sol && w.sol_address === sol) || (btc && w.btc_address === btc));
    if (twin)
      return res
        .status(409)
        .json({
          error: twin.parent_id ? 'This wallet is already in your account.' : 'This is already your main wallet.',
          wallet: view(twin),
        });
    if (mine.length > MAX) return fail(res, 400, `You can import up to ${MAX} wallets. Remove one first.`);
    const label = tidy(b.name) || null;
    if (label && taken(a, label)) return fail(res, 400, 'Another wallet already has this name.');
    let no = 1;
    while (mine.some((w) => w.wallet_no === no) || taken(a, `Imported wallet ${no}`)) no += 1; // the first number that is free
    const t = now();
    const id = Number(
      q.add.run(
        `wallet:${a.id}:${crypto.randomBytes(12).toString('hex')}`,
        evm,
        b.box,
        t,
        t,
        sol,
        btc,
        a.id,
        newRef(),
        no,
        b.kind,
        label,
        b.reserve === true && parts.length === 1 && b.kind !== 'sol'
          ? 1
          : null /* an address kept out of sight (public/js/quantumapp.js): the pages say what a signature with it does */
      ).lastInsertRowid
    );
    const w = q.byId.get(id, a.id);
    log(a.id, 'wallet_imported', req);
    if (b.use !== false) q.use.run(id, req.tokenHash);
    return res.json({ ok: true, wallet: view(w) });
  });

  app.post('/api/wallets/name', needUser, (req, res) => {
    const w = find(req.account, (req.body || {}).id);
    if (!w) return gone(res);
    const label = tidy((req.body || {}).name) || null;
    if (label && taken(req.account, label, w.id)) return fail(res, 400, 'Another wallet already has this name.');
    q.label.run(label, now(), w.id);
    return res.json({ ok: true, wallet: view({ ...w, label }) });
  });

  // Forgets the key kept here. The wallet itself, and what it holds, stay on the networks: whoever has the key can bring it back
  app.post('/api/wallets/remove', needUser, async (req, res) => {
    const a = req.account;
    const w = find(a, (req.body || {}).id);
    if (!w) return gone(res);
    if (!w.parent_id) return fail(res, 400, 'Your main wallet cannot be removed: it is your account.');
    if (!(await password(req, res))) return undefined;
    q.del.run(w.id, a.id);
    onRemove(w);
    log(a.id, 'wallet_removed', req);
    return res.json({ ok: true });
  });
  return { password };
}
module.exports = { makeWallets, mountWallets, makeNames, rootOf, nameOf, proofText, validBox, tidy, KINDS, MAX, REF };
