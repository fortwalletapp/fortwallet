'use strict';
// Gains and losses, per token, from the trades made in Fort Wallet: average purchase price, what is still held, what was sold.
// The coins used as money (network coins, dollar tokens) are not followed: spending ETH on a token is a purchase of the token.
// The amounts are first those announced by the route, then replaced by what the blockchain really moved (exact = 1).
const RPC = require('./rpc');
const { id: keccak } = require('ethers');
const TRANSFER = keccak('Transfer(address,address,uint256)');
const MONEY =
  /^(USDC|USDT|DAI|USDE|USDS|FDUSD|PYUSD|USDG|USD1|TUSD|BUSD|FRAX|USDC\.E|USDT0|USDBC|EURC|WETH|WBNB|WPOL|WMATIC|WAVAX|WSOL|ETH|BNB|POL|SOL|AVAX|HYPE|GASDAI|WXDC|WPLS)$/i;
const num = (raw, dec) => Number((BigInt(raw) * 1_000_000_000_000n) / 10n ** BigInt(dec)) / 1e12;

function mountPnl(app, { db, needUser, fail, chainFor, spot, balances, validToken, now = () => Date.now(), call = RPC.call }) {
  const q = {
    add: db.prepare(`INSERT OR IGNORE INTO trades (user_id, hash, in_chain, in_token, in_symbol, in_decimals, in_amount, in_usd, out_chain, out_token, out_symbol, out_decimals, out_amount, out_usd, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    list: db.prepare('SELECT * FROM trades WHERE user_id = ? ORDER BY at, id LIMIT 5000'),
    exact: db.prepare('UPDATE trades SET exact = ?, in_amount = ?, out_amount = ? WHERE id = ?'),
    drop: db.prepare('DELETE FROM trades WHERE id = ?'),
    todo: db.prepare('SELECT * FROM trades WHERE exact = 0 AND user_id = ? AND at > ? ORDER BY at DESC LIMIT 12'),
  };
  const side = (x) =>
    x &&
    Number.isInteger(x.chainId) &&
    typeof x.token === 'string' &&
    validToken(x.chainId, x.token) &&
    typeof x.symbol === 'string' &&
    Number.isInteger(x.decimals) &&
    x.decimals >= 0 &&
    x.decimals <= 36 &&
    /^[0-9]{1,60}$/.test(String(x.amount))
      ? {
          chain: x.chainId,
          token: x.chainId === 501 ? x.token : x.token.toLowerCase(),
          symbol: x.symbol.replace(/[\u0000-\u001f<>]/g, '').slice(0, 20),
          dec: x.decimals,
          amount: String(x.amount),
          usd: Number(x.usd) > 0 && Number(x.usd) < 1e12 ? Number(x.usd) : null,
        }
      : null;
  // the user's own trade, as signed on their device; it only feeds their own page
  function record(user, hash, trade) {
    const a = side(trade && trade.from);
    const b = side(trade && trade.to);
    if (!a || !b) return;
    q.add.run(user.id, hash, a.chain, a.token, a.symbol, a.dec, a.amount, a.usd, b.chain, b.token, b.symbol, b.dec, b.amount, b.usd, now());
  }
  // what the blockchain says really moved (tax, slippage), and trades that failed are forgotten
  async function settle(user) {
    await Promise.all(
      q.todo.all(user.id, now() - 7 * 86_400_000).map(async (t) => {
        try {
          if (t.in_chain === 501) {
            const c = chainFor(user, 501);
            const r = await call(c, 'getSignatureStatuses', [[t.hash], { searchTransactionHistory: true }], 8000);
            const s = r && r.value && r.value[0];
            if (s && s.err) q.drop.run(t.id);
            else if (s && s.confirmationStatus === 'finalized') q.exact.run(1, t.in_amount, t.out_amount, t.id);
            return;
          }
          const r = await call(chainFor(user, t.in_chain), 'eth_getTransactionReceipt', [t.hash], 8000);
          if (!r) return;
          if (r.status === '0x0') {
            q.drop.run(t.id);
            return;
          }
          const me = `0x${user.address.slice(2).toLowerCase().padStart(64, '0')}`;
          const sum = (token, i) =>
            (r.logs || [])
              .filter(
                (l) =>
                  l.address.toLowerCase() === token && l.topics[0] === TRANSFER && l.topics.length === 3 && l.topics[i].toLowerCase() === me
              )
              .reduce((n, l) => n + BigInt(l.data === '0x' ? 0 : l.data), 0n);
          const got = t.out_chain === t.in_chain ? sum(t.out_token, 2) : 0n;
          const paid = sum(t.in_token, 1);
          q.exact.run(1, paid > 0n ? String(paid) : t.in_amount, got > 0n ? String(got) : t.out_amount, t.id);
        } catch {
          /* the network did not answer: next time */
        }
      })
    );
  }
  const isMoney = (id, token, symbol) => spot.isCoin(id, token) || MONEY.test(symbol);
  function positions(user) {
    const m = new Map();
    const at = (c, token, symbol, dec) => {
      const k = `${c}|${token}`;
      if (!m.has(k))
        m.set(k, {
          chainId: c,
          token,
          symbol,
          decimals: dec,
          qty: 0,
          cost: 0,
          bought: 0,
          spent: 0,
          sold: 0,
          received: 0,
          realized: 0,
          unknown: false,
          trades: 0,
        });
      return m.get(k);
    };
    for (const t of q.list.all(user.id)) {
      // both dollar figures describe the same trade: the side that is money is the reliable one
      const inMoney = isMoney(t.in_chain, t.in_token, t.in_symbol);
      const outMoney = isMoney(t.out_chain, t.out_token, t.out_symbol);
      const usd = inMoney ? (t.in_usd ?? t.out_usd) : outMoney ? (t.out_usd ?? t.in_usd) : (t.in_usd ?? t.out_usd);
      if (!inMoney) {
        // a sale
        const p = at(t.in_chain, t.in_token, t.in_symbol, t.in_decimals);
        const n = num(t.in_amount, t.in_decimals);
        p.trades += 1;
        const known = Math.min(n, p.qty);
        if (n > 0 && known > 0) {
          // tokens that came from elsewhere have no purchase price here: left out
          const cost = (p.cost * known) / p.qty;
          const v = usd === null ? null : (usd * known) / n;
          p.qty -= known;
          p.cost -= cost;
          p.sold += known;
          if (v === null) p.unknown = true;
          else {
            p.received += v;
            p.realized += v - cost;
          }
        }
      }
      if (!outMoney) {
        const p = at(t.out_chain, t.out_token, t.out_symbol, t.out_decimals);
        const n = num(t.out_amount, t.out_decimals);
        p.trades += 1;
        p.qty += n;
        p.bought += n;
        if (usd === null) p.unknown = true;
        else {
          p.cost += usd;
          p.spent += usd;
        }
      }
    }
    return [...m.values()];
  }
  async function report(user) {
    await settle(user);
    const l = positions(user);
    const by = new Map();
    for (const p of l) by.set(p.chainId, [...(by.get(p.chainId) || []), p.token]);
    const held = await balances(user, [...by.keys()]).catch(() => new Map());
    const px = new Map();
    await Promise.all(
      [...by].map(async ([id, t]) => {
        const r = await spot.prices(id, t).catch(() => new Map());
        for (const [k, v] of r) px.set(`${id}|${k}`, v);
      })
    );
    const rows = l
      .map((p) => {
        const price = px.get(`${p.chainId}|${p.token}`) ?? null;
        const have = held.get(`${p.chainId}|${p.token}`); // sent elsewhere since: only what is still here counts
        const share = have === undefined || p.qty <= 0 ? 1 : Math.min(1, num(have, p.decimals) / p.qty);
        const qty = p.qty * share;
        const cost = p.cost * share;
        const value = price === null ? null : qty * price;
        const open = value === null || p.unknown ? null : value - cost;
        return {
          chainId: p.chainId,
          token: p.token,
          symbol: p.symbol,
          qty,
          avg: p.qty > 0 && !p.unknown ? p.cost / p.qty : null,
          cost: p.unknown ? null : cost,
          price,
          value,
          open,
          openPct: open !== null && cost > 0 ? open / cost : null,
          realized: p.unknown ? null : p.realized,
          spent: p.spent,
          received: p.received,
          trades: p.trades,
        };
      })
      .sort((a, b) => (b.value || 0) - (a.value || 0));
    const add = (k) => rows.reduce((n, r) => n + (r[k] || 0), 0);
    return { rows, open: add('open'), realized: add('realized'), incomplete: rows.some((r) => r.open === null && r.qty > 0) };
  }
  app.get('/api/pnl', needUser, async (req, res) => {
    try {
      res.json(await report(req.user));
    } catch {
      fail(res, 502, 'Could not work out your gains right now. Try again in a moment.');
    }
  });
  return { record, positions, report, settle };
}
module.exports = { mountPnl, MONEY };
