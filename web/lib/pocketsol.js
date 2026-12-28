'use strict';
// The shared pockets on Solana (solana/pocket/src/lib.rs), for lib/pockets.js: the same questions as on the other networks, asked to Solana.
//   - A pocket is an account of its own. Closed by its owner, it is gone; the same owner can open another one at the same address. So what is read there counts only
//     if it is the pocket that this site knows: opened at the same moment, with the same list.
//   - To take money, a wallet signs a whole transaction that our little wallet pays. It is built here again and compared byte for byte before we sign too.
//   - What we pay for the network comes back to us in the same transaction, in SOL, out of what the owner set aside for that wallet. The program itself counts what it
//     costs to open a token account, so nobody can make us pay for theirs.
const X = require('../shared/solana-xpay');
const K = require('../shared/solana-pocket');
const { isAddress } = require('./xpay/solana');
const SOL = 501;
const UNITS = 90_000;
const { PRICE } = K;
const COST = 10_000n + BigInt((UNITS * PRICE) / 1e6);
const MARGIN = 13n;
const KEEP = 3_000_000n;
const AT_ONCE = 5;
const MINUTES = 2 * 60_000; // two signatures and the work, in lamports; what is asked above, in tenths; SOL kept for the payments by tweet; wallets served in one go
const FEE = (COST * MARGIN) / 10n;
const mintOf = (token) => (token === 'native' ? X.SYSTEM : token);
const nameOf = (mint) => (mint === X.SYSTEM ? 'native' : mint);

function makePocketsSol({ net, program, payTo, sol, coinUsd, now = () => Date.now() }) {
  if (!net || !program || !isAddress(program) || !payTo || !isAddress(payTo) || !sol) return null;
  const usdc = (net.tokens || []).find((t) => t.symbol === 'USDC');
  const money = [
    { token: 'native', symbol: net.symbol, decimals: 9 },
    ...(usdc ? [{ token: usdc.mint, symbol: 'USDC', decimals: 6 }] : []),
  ];
  const SURE = { commitment: 'confirmed' };

  let queue = null; /** a page with several pockets asks one question to the network, not one for each */
  const many = (list) =>
    new Promise((ok, no) => {
      if (!queue) {
        queue = [];
        setImmediate(async () => {
          const all = queue;
          queue = null;
          try {
            const r = await sol.many(all.flatMap((x) => x.list));
            let i = 0;
            for (const x of all) {
              x.ok(r.slice(i, i + x.list.length));
              i += x.list.length;
            }
          } catch (e) {
            for (const x of all) x.no(e);
          }
        });
      }
      queue.push({ list, ok, no });
    });
  /** the account of a pocket, the money it holds, and which wallets of its list have no account for that money yet */
  async function account(address, token, list) {
    const mint = mintOf(token);
    const coin = token === 'native';
    const [a, s, ...theirs] = await many([address, ...(coin ? [] : [X.ataOf(address, mint), ...list.map((w) => X.ataOf(w, mint))])]);
    const p = a && a.owner === program ? K.read(a.data) : null;
    if (!p) return null;
    const floor = await sol.rent(K.size(p.wallets.length));
    const free = a.lamports > floor ? a.lamports - floor : 0n;
    const t = s && s.owner === X.TOKEN ? X.reading.token(s.data) : null;
    return {
      p,
      held: coin ? free : t && t.mint === mint ? t.amount : 0n,
      purse: free,
      bare: new Set(coin ? [] : list.filter((w, i) => !theirs[i])),
    };
  }
  const sameList = (l, p) =>
    l.length === p.wallets.length && l.every((w) => p.wallets.some((x) => x.address === w.wallet && String(x.most) === w.most));
  /** { held, wallets, closed } of a pocket that we know (row, and its list as [{ wallet, most }]) */
  async function look(row, list) {
    const r = await account(
      row.address,
      row.token,
      list.map((w) => w.wallet)
    );
    const mine = r && r.p.owner === row.owner && nameOf(r.p.mint) === row.token && r.p.since === row.born && sameList(list, r.p);
    if (!mine) {
      if (!r && now() - row.at < 20_000) throw new Error('not there yet');
      /* a node a little behind the others */ return {
        held: 0n,
        closed: true,
        wallets: new Map(list.map((w) => [w.wallet, { most: BigInt(w.most), taken: 0n, fees: 0n, count: 0n, extra: 0n }])),
      };
    }
    const open = r.bare.size ? await sol.rent(X.sizes.token) : 0n;
    return {
      held: r.held,
      purse: r.purse,
      wallets: new Map(
        r.p.wallets.map((w) => [
          w.address,
          { most: w.most, taken: w.taken, fees: w.fees, count: 0n, extra: r.bare.has(w.address) ? open : 0n },
        ])
      ),
    };
  }

  /** A pocket that was just sent to the network. 'wait': nothing sure yet. null: refused, or not something that this page makes. Else what is written there */
  async function arrive(row) {
    const t = await sol
      .rpc('getTransaction', [row.hash, { encoding: 'json', maxSupportedTransactionVersion: 1, ...SURE }], 12_000)
      .catch(() => undefined);
    if (!t) return t === undefined ? 'silent' : 'wait';
    if (!t.transaction || !t.meta) return 'silent';
    if (t.meta.err) return null;
    const m = t.transaction.message;
    const more = t.meta.loadedAddresses || {};
    const keys = [...m.accountKeys, ...(more.writable || []), ...(more.readonly || [])];
    const all = m.instructions.map((ix) => ({
      program: keys[ix.programIdIndex],
      keys: ix.accounts.map((i) => keys[i]),
      data: X.raw(ix.data),
    }));
    const opens = all.filter((ix) => ix.program === program && ix.data[0] === 0);
    if (opens.length !== 1 || opens[0].keys[0] !== row.owner) return null;
    const [, address, mint] = opens[0].keys;
    const token = nameOf(mint);
    if (!money.some((x) => x.token === token)) return null;
    const d = opens[0].data;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const u = (i) => v.getBigUint64(1 + i * 8, true);
    const n = Number(u(3));
    if (n > K.LIST) return null;
    const wallets = Array.from({ length: n }, (_, k) => ({
      address: X.b58(d.slice(33 + k * 40, 65 + k * 40)),
      most: v.getBigUint64(65 + k * 40, true),
    }));
    // the price: an ordinary transfer of tokens of this very transaction, from its owner to the wallet that sells pockets
    let paid = row.pay_raw === null;
    if (!paid && usdc && row.pay_token === usdc.mint) {
      const till = X.ataOf(row.pay_to, usdc.mint);
      let sum = 0n;
      for (const ix of all)
        if (
          ix.program === X.TOKEN &&
          ix.data[0] === 3 &&
          ix.data.length === 9 &&
          ix.keys[1] === till &&
          ix.keys[2] === row.owner &&
          ix.keys[0] !== till
        )
          sum += new DataView(ix.data.buffer, ix.data.byteOffset, 9).getBigUint64(1, true);
      paid = sum >= BigInt(row.pay_raw);
    }
    const [a] = await sol.many([address]).catch(() => [undefined]);
    if (a === undefined) return 'silent';
    const p = a && a.owner === program ? K.read(a.data) : null;
    if (!p && now() - row.at < MINUTES) return 'wait'; // a node a little behind the others
    return { address, token, backFrom: Number(u(1)), feeMost: u(2), wallets, paid, born: p ? p.since : 0 };
  }

  /** what one request costs, and what the pocket pays back: { fee, feeTo, usd, coin }, or { why } */
  async function price(purse) {
    const [have, coin] = await Promise.all([sol.balance(SOL, 'native', sol.relayer), coinUsd(net)]);
    if (!coin) return { why: 'busy' };
    const usd = (Number(COST) / 1e9) * coin;
    if (have < KEEP + 1_700_000n) return { why: 'empty' };
    if (purse.today() + usd > purse.dayUsd) return { why: 'busy' };
    return { fee: FEE, feeTo: sol.relayer, usd, coin };
  }
  const blockhash = async () => (await sol.rpc('getLatestBlockhash', [SURE])).value.blockhash;
  /** what the form needs: lamports set aside for each wallet (eight requests, and opening its token account once), and the deposit that keeps the pocket open, which comes back when it closes */
  async function terms(token) {
    const [coin, r0, r1, t] = await Promise.all([coinUsd(net), sol.rent(K.size(0)), sol.rent(K.size(1)), sol.rent(X.sizes.token)]);
    const each = 8n * FEE + (token === 'native' ? 0n : t);
    const cut = 10_000n;
    return {
      feeMost: String(((each + cut - 1n) / cut) * cut),
      feeUsd: coin,
      one: (Number(COST) / 1e9) * coin,
      usd: token === 'native' ? coin : 1,
      deposit: { base: String(r0 + (token === 'native' ? 0n : t)), each: String(r1 - r0) },
    };
  }
  /** Is this exactly the transaction that this page makes for this request? */
  const exact = (row, o) =>
    K.isExactly(
      o.tx,
      sol.relayer,
      K.taking(program, {
        payer: sol.relayer,
        wallet: o.wallet,
        pocket: row.address,
        mint: mintOf(row.token),
        amount: o.amount,
        fee: o.fee,
        units: UNITS,
      })
    ) &&
    (() => {
      const t = X.open(o.tx);
      return X.verify(o.wallet, t.bytes, t.sigs[o.wallet]);
    })();
  const carry = (tx, usd, o) => sol.carry(tx, usd, { keep: KEEP, ...o });
  /** 'done', 'failed', or null while nobody knows */
  async function fate(hash) {
    const r = await sol.rpc('getSignatureStatuses', [[hash], { searchTransactionHistory: true }], 8000).catch(() => null);
    const v = r && r.value && r.value[0];
    return !v ? null : v.err ? 'failed' : v.confirmationStatus === 'processed' ? null : 'done';
  }
  return {
    id: SOL,
    net,
    program,
    payTo,
    money,
    look,
    arrive,
    price,
    terms,
    blockhash,
    exact,
    carry,
    fate,
    AT_ONCE,
    isAddress,
    LIST: K.LIST,
  };
}
module.exports = { makePocketsSol, SOL, FEE, COST };
