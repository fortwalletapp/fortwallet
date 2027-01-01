'use strict';
// With our fees shared (lib/rewards.js, once it is on): a friend counts once their confirmed swaps make $20 in all, and "free for good" is not given any more
// (whoever has it keeps it). Before that:
// Invites (the rules shown on /fees): a friend counts once they opened an account with the invite, created their Fort
// Vault, and made a first swap of $20 or more. After 5 friends, the Fort Wallet swap fee is 0 for good.
//   - the vault is read on the blockchain (the factory's vaultOf), never taken from the page;
//   - the swap's dollar value comes from the route this server vetted, matched to the very transaction the friend signed,
//     and it only counts once the blockchain confirmed it;
//   - an account opened from the same internet address as the person inviting is shown but does not count.
const crypto = require('node:crypto');
const NEED = 5;
const MIN_USD = 20;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes (0/O, 1/I/L)
const newCode = () => Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
const validCode = (c) => typeof c === 'string' && /^[A-HJKMNP-Z2-9]{8}$/.test(c);

function makeReferrals({ db, hasVault, confirmed, shared = () => false }) {
  const q = {
    byCode: db.prepare('SELECT id, address FROM users WHERE ref_code = ?'),
    setCode: db.prepare('UPDATE users SET ref_code = ? WHERE id = ? AND ref_code IS NULL'),
    code: db.prepare('SELECT ref_code, free_swaps_at FROM users WHERE id = ?'),
    setFree: db.prepare('UPDATE users SET free_swaps_at = ? WHERE id = ? AND free_swaps_at IS NULL'),
    add: db.prepare('INSERT OR IGNORE INTO referrals (friend_id, referrer_id, joined_at, same_place) VALUES (?, ?, ?, ?)'),
    ips: db.prepare(
      'SELECT 1 FROM sessions WHERE user_id = ? AND ip = ? UNION SELECT 1 FROM security_log WHERE user_id = ? AND ip = ? LIMIT 1'
    ),
    list: db.prepare(
      'SELECT r.*, u.address FROM referrals r JOIN users u ON u.id = r.friend_id WHERE r.referrer_id = ? ORDER BY r.joined_at DESC LIMIT 200'
    ),
    vault: db.prepare('UPDATE referrals SET vault_at = ? WHERE friend_id = ?'),
    swap: db.prepare('UPDATE referrals SET swap_at = ? WHERE friend_id = ?'),
    counted: db.prepare('UPDATE referrals SET counted_at = ? WHERE friend_id = ? AND counted_at IS NULL'),
    swaps: db.prepare('SELECT chain_id, hash, status FROM transactions WHERE user_id = ? AND usd >= ? ORDER BY created_at LIMIT 10'),
    setUsd: db.prepare('UPDATE transactions SET usd = ?, fee_usd = ? WHERE user_id = ? AND chain_id = ? AND hash = ?'),
    count: db.prepare(
      'UPDATE referrals SET swap_at = COALESCE(swap_at, ?1), counted_at = ?1 WHERE counted_at IS NULL AND same_place = 0 AND (SELECT COALESCE(SUM(t.usd), 0) FROM transactions t JOIN users u ON u.id = t.user_id WHERE (u.id = friend_id OR u.parent_id = friend_id) AND t.ok = 1 AND t.fee_usd IS NOT NULL) >= ?2'
    ),
  };
  function codeOf(userId) {
    const r = q.code.get(userId);
    if (r.ref_code) return r.ref_code;
    for (let i = 0; i < 5; i++) {
      try {
        q.setCode.run(newCode(), userId);
        break;
      } catch {
        /* taken: draw again */
      }
    }
    return q.code.get(userId).ref_code;
  }
  // at sign-up; a wrong code never blocks the account
  function join(friendId, code, ip, address) {
    const c = String(code || '')
      .trim()
      .toUpperCase();
    if (!validCode(c)) return false;
    const r = q.byCode.get(c);
    if (!r || r.id === friendId || r.address.toLowerCase() === String(address).toLowerCase()) return false;
    q.add.run(friendId, r.id, Date.now(), ip && q.ips.get(r.id, ip, r.id, ip) ? 1 : 0);
    return true;
  }
  const count = (at) => {
    if (shared()) q.count.run(at, MIN_USD);
  };
  const isFree = (userId) => !!q.code.get(userId).free_swaps_at;

  const busy = new Map();
  const last = new Map();
  async function refresh(userId) {
    if (shared()) return count(Date.now());
    if (busy.has(userId)) return busy.get(userId);
    if (Date.now() - (last.get(userId) || 0) < 60_000) return undefined; // one round of blockchain reads a minute
    if (last.size > 5000) last.clear();
    last.set(userId, Date.now());
    const job = (async () => {
      const open = q.list
        .all(userId)
        .filter((r) => !r.counted_at && !r.same_place)
        .slice(0, 25);
      await Promise.all(
        open.map(async (r) => {
          let v = r.vault_at;
          let s = r.swap_at;
          if (!s)
            for (const t of q.swaps.all(r.friend_id, MIN_USD))
              if (await confirmed(t).catch(() => false)) {
                s = Date.now();
                q.swap.run(s, r.friend_id);
                break;
              }
          if (!v && (await hasVault(r.address).catch(() => false))) {
            v = Date.now();
            q.vault.run(v, r.friend_id);
          }
          if (v && s) q.counted.run(Date.now(), r.friend_id);
        })
      );
      if (q.list.all(userId).filter((r) => r.counted_at).length >= NEED) q.setFree.run(Date.now(), userId);
    })().finally(() => busy.delete(userId));
    busy.set(userId, job);
    return job;
  }
  function status(userId) {
    const rows = q.list.all(userId);
    return {
      code: codeOf(userId),
      need: NEED,
      minUsd: MIN_USD,
      counted: rows.filter((r) => r.counted_at).length,
      free: isFree(userId),
      // friends are never named to the person who invited them: only when they joined and how far they are
      friends: rows.map((r) => ({
        joinedAt: r.joined_at,
        vault: !!r.vault_at,
        swap: !!r.swap_at,
        counted: !!r.counted_at,
        samePlace: !!r.same_place,
      })),
    };
  }
  const recordUsd = (userId, chainId, hash, usd, feeUsd = 0) => q.setUsd.run(usd, feeUsd, userId, chainId, hash);
  return { codeOf, join, isFree, count, refresh, status, recordUsd };
}

module.exports = { makeReferrals, validCode, NEED, MIN_USD };
