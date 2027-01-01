'use strict';
// Token permissions: who may move a user's tokens, and how much is still allowed right now.
// Every transaction relayed by Fort Wallet (website and extension) is read when it goes out; an approval is remembered
// (network, token, spender). The page then asks the blockchain what is STILL allowed. Public nodes no longer serve a
// wallet's whole history: those given with another wallet app come from a public list, on five networks (lib/score.js), and the page says so.
const { Interface } = require('ethers');
const I = new Interface([
  'function approve(address spender, uint256 amount)',
  'function increaseAllowance(address spender, uint256 amount)',
  'function setApprovalForAll(address spender, bool on)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function isApprovedForAll(address owner, address spender) view returns (bool)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
]);
const NAMES = { '0x000000000022d473030f116ddee9f6b43ac78ba3': 'Uniswap Permit2' };

/** What a transaction's data allows: { spender, nft } or null. */
function readApproval(data) {
  if (typeof data !== 'string' || data.length < 10) return null;
  try {
    const t = I.parseTransaction({ data });
    if (!t || !['approve', 'increaseAllowance', 'setApprovalForAll'].includes(t.name)) return null;
    return { spender: t.args[0].toLowerCase(), nft: t.name === 'setApprovalForAll' };
  } catch {
    return null;
  }
}

function mountPermissions(
  app,
  { db, needUser, fail, limiter, RPC, chainFor, exchangeContracts, nameFor = () => null, tweets = () => [], elsewhere = async () => [] }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS permissions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, token TEXT NOT NULL, spender TEXT NOT NULL,
    nft INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (user_id, chain_id, token, spender, nft))`);
  const cols = new Set(
    db
      .prepare('PRAGMA table_info(transactions)')
      .all()
      .map((c) => c.name)
  );
  if (!cols.has('perm_read')) db.exec('ALTER TABLE transactions ADD COLUMN perm_read INTEGER NOT NULL DEFAULT 0');
  const q = {
    add: db.prepare(
      'INSERT INTO permissions (user_id, chain_id, token, spender, nft, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at'
    ),
    known: db.prepare('SELECT 1 FROM permissions WHERE user_id = ? AND chain_id = ? AND token = ? AND spender = ?'),
    list: db.prepare('SELECT * FROM permissions WHERE user_id = ? ORDER BY at DESC LIMIT 150'),
    old: db.prepare(
      "SELECT id, chain_id, hash, created_at FROM transactions WHERE user_id = ? AND kind = 'contract' AND perm_read = 0 ORDER BY id DESC LIMIT 40"
    ),
    seen: db.prepare('UPDATE transactions SET perm_read = 1 WHERE id = ?'),
    seenHash: db.prepare('UPDATE transactions SET perm_read = 1 WHERE user_id = ? AND chain_id = ? AND hash = ?'),
  };
  // called for each transaction the server relays
  function record(userId, chainId, tx) {
    const a = readApproval(tx.data);
    if (a && tx.to) q.add.run(userId, chainId, tx.to.toLowerCase(), a.spender, a.nft ? 1 : 0, Date.now());
    q.seenHash.run(userId, chainId, tx.hash);
  }
  // transactions sent before this page existed: read once from the blockchain
  async function catchUp(user) {
    await Promise.all(
      q.old.all(user.id).map(async (t) => {
        const c = chainFor(user, t.chain_id);
        if (!c) return;
        try {
          const tx = await RPC.call(c, 'eth_getTransactionByHash', [t.hash], 8000);
          if (!tx) return;
          const a = readApproval(tx.input);
          if (a && tx.to) q.add.run(user.id, t.chain_id, tx.to.toLowerCase(), a.spender, a.nft ? 1 : 0, t.created_at);
          q.seen.run(t.id);
        } catch {
          /* next time */
        }
      })
    );
  }
  const limit = limiter(20, 5 * 60_000);
  app.get('/api/permissions', needUser, async (req, res) => {
    const u = req.user;
    if (!u.address) return res.json({ permissions: [], unread: [], tweets: [] });
    /* an imported Solana or Bitcoin key */ if (!limit.check(u.id)) return fail(res, 429, 'Too many requests. Wait a few minutes.');
    limit.hit(u.id);
    // the ones given with another wallet app: the public list that /score reads, where it exists. Only for an ordinary load, never in the way of it
    const others = (async () => {
      for (const p of await elsewhere(u.address))
        if (!q.known.get(u.id, p.chainId, p.token, p.spender)) q.add.run(u.id, p.chainId, p.token, p.spender, 0, p.at || Date.now());
    })().catch(() => {});
    await Promise.race([Promise.all([catchUp(u), others]), new Promise((ok) => setTimeout(ok, 9000))]);
    const unread = new Set();
    const rows = await Promise.all(
      q.list.all(u.id).map(async (p) => {
        const c = chainFor(u, p.chain_id);
        if (!c) return null;
        const read = async (fn, args = []) =>
          I.decodeFunctionResult(
            fn,
            await RPC.call(c, 'eth_call', [{ to: p.token, data: I.encodeFunctionData(fn, args) }, 'latest'], 8000)
          )[0];
        let left;
        try {
          left = p.nft
            ? (await read('isApprovedForAll', [u.address, p.spender]))
              ? 1n
              : 0n
            : BigInt(await read('allowance', [u.address, p.spender]));
        } catch {
          unread.add(c.name);
          return null;
        }
        if (left === 0n) return null;
        const [symbol, decimals, balance] = await Promise.all([
          read('symbol').catch(() => null),
          p.nft ? null : read('decimals').catch(() => null),
          read('balanceOf', [u.address]).catch(() => null),
        ]);
        return {
          chainId: p.chain_id,
          token: p.token,
          spender: p.spender,
          nft: !!p.nft,
          at: p.at,
          name: exchangeContracts(p.chain_id).has(p.spender)
            ? 'LI.FI (Fort Wallet swaps)'
            : NAMES[p.spender] || nameFor(p.chain_id, p.spender),
          symbol: symbol
            ? String(symbol)
                .replace(/[^\x20-\x7e]/g, '')
                .slice(0, 20)
            : null,
          decimals: decimals === null ? null : Number(decimals),
          amount: left.toString(),
          unlimited: p.nft ? true : left >= 2n ** 128n,
          balance: balance === null ? null : balance.toString(),
        };
      })
    );
    return res.json({
      permissions: rows.filter(Boolean).sort((a, b) => Number(b.unlimited) - Number(a.unlimited) || b.at - a.at),
      unread: [...unread],
      tweets: tweets(u),
    }); // where posts of this person can pay without asking (lib/xpay/all.js)
  });
  return { record };
}
module.exports = { mountPermissions, readApproval };
