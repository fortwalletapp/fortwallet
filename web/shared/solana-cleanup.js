'use strict';
// "Clean up" on Solana (/app/cleanup): the SOL that sleeps in token accounts goes back to its owner. On Solana, each token someone holds has an account of its own,
// and this account keeps a deposit in SOL. The network asks for a smaller deposit than the one paid by older accounts (SIMD-0437), and gives everything back when an
// account closes. Used by the server (lib/cleanup.js), by the page (bundled into public/js/solana-lite.js) and by the tests. Nothing here signs or sends anything by itself.
//
// Four instructions of the two token programs, and nothing else. Whatever comes out goes to the wallet that signs:
//   38     WithdrawExcessLamports: what is above today's deposit comes back. The account stays, its tokens do not move
//   9      CloseAccount: an empty account disappears, its whole deposit comes back
//   15     BurnChecked: tokens are destroyed for good, the only way to empty an account that nobody wants to buy
//   26, 4  HarvestWithheldTokensToMint (Token-2022): a tax kept in the account goes back to its token. Without it, such an account cannot close
const X = require('./solana-xpay');
const { TOKEN, word, concat } = X;
const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const NONE = '1'.repeat(32);
const FULL = 1232;
const CRUMB = 5000n; // the most bytes that a transaction can have; below this excess, in lamports, an account is not worth its place in one
const W = (k) => [k, false, true];
const S = (k) => [k, true, false];
const PRICE = 40_000; // what is offered for each unit of work, in millionths of a lamport: as in the shared pockets
// the work of each instruction, [classic program, Token-2022], with room to spare (measured: 276, 120, 126 for the classic one, up to about 6,000 for the other)
const WORK = { 38: [900, 5000], 9: [900, 9000], 15: [900, 9000], 26: [0, 12_000] };

/** one line of getTokenAccountsByOwner (jsonParsed), as we need it. null: a form that we do not know */
function read({ pubkey, account }) {
  const p = account && account.data && account.data.parsed;
  if (!p || p.type !== 'account' || !p.info || !p.info.tokenAmount || ![TOKEN, TOKEN22].includes(account.owner)) return null;
  const i = p.info;
  const more = Array.isArray(i.extensions) ? i.extensions : [];
  const tax = more.find((x) => x && x.extension === 'transferFeeAmount');
  return {
    address: pubkey,
    program: account.owner,
    lamports: BigInt(account.lamports),
    size: Number(account.space ?? account.data.space ?? 165),
    mint: i.mint,
    owner: i.owner,
    amount: BigInt(i.tokenAmount.amount),
    decimals: Number(i.tokenAmount.decimals),
    frozen: i.state === 'frozen',
    native: i.isNative === true,
    closer: i.closeAuthority || null,
    tax: !!(tax && tax.state && Number(tax.state.withheldAmount) > 0),
  };
}
/** What can be done with an account. least: the deposit that the network asks today for its size.
 *  kind: 'wsol' (wrapped SOL), 'empty', 'piece' (one single thing, most often a picture), 'held' (tokens inside).
 *  extra: the SOL above today's deposit. whole: what comes back when it closes. shut: why it cannot close: 'closer' (someone else has that right), 'frozen' (its tokens cannot be burned), or null */
function sort(a, least) {
  const kind = a.native ? 'wsol' : a.amount === 0n ? 'empty' : a.decimals === 0 && a.amount === 1n ? 'piece' : 'held';
  const low = BigInt(least);
  return {
    ...a,
    kind,
    extra: !a.native && a.lamports > low + CRUMB ? a.lamports - low : 0n,
    whole: a.lamports,
    shut: a.closer && a.closer !== a.owner ? 'closer' : a.frozen && a.amount > 0n && !a.native ? 'frozen' : null,
  };
}

// ---------------------------------------------------------------- what is signed. An item: { what: 'extra' | 'close' | 'burn', a: an account }
const back = (what, a) => ({ program: a.program, keys: [W(a.address), W(a.owner), S(a.owner)], data: Uint8Array.of(what) });
function steps({ what, a }) {
  if (what === 'extra') return [back(38, a)];
  if (what !== 'close' && what !== 'burn') throw new Error('unknown step');
  return [
    ...(what === 'burn'
      ? [
          {
            program: a.program,
            keys: [W(a.address), W(a.mint), S(a.owner)],
            data: concat(Uint8Array.of(15), word(a.amount), Uint8Array.of(a.decimals)),
          },
        ]
      : []),
    ...(a.tax ? [{ program: TOKEN22, keys: [W(a.mint), W(a.address)], data: Uint8Array.of(26, 4) }] : []),
    back(9, a),
  ];
}
/** the SOL that an item gives back */
const gives = ({ what, a }) => (what === 'extra' ? a.extra : a.whole);
const work = (ixs) => ixs.reduce((n, i) => n + WORK[i.data[0]][i.program === TOKEN22 ? 1 : 0], 1500);
/** the instructions of a lot, with the price offered to the network */
function plan(items) {
  const ixs = items.flatMap(steps);
  return [...X.budget({ units: work(ixs), price: PRICE }), ...ixs];
}
/** what the network takes for a lot, in lamports: one signature, and the price of the work */
const cost = (items) => 5000n + (BigInt(work(items.flatMap(steps))) * BigInt(PRICE) + 999_999n) / 1_000_000n;
const message = (me, items, blockhash) => X.compile({ payer: me, ixs: plan(items), blockhash });
/** cuts a list into transactions, each as full as it can be. An account is only named once: everything about it is in the same one */
function lots(me, items) {
  const out = [];
  let now = [];
  const fits = (l) => 65 + message(me, l, NONE).bytes.length <= FULL;
  for (const i of items) {
    if (now.length && !fits([...now, i])) {
      out.push(now);
      now = [];
    }
    now.push(i);
  }
  if (now.length) out.push(now);
  return out;
}
/** signed by the wallet itself, which pays the network: { base64, signature } */
function sign(secret, me, items, blockhash) {
  if (X.addressOf(secret) !== me) throw new Error('another key');
  const m = message(me, items, blockhash);
  return X.assemble(m, { [me]: X.signWith(secret, m.bytes) });
}

/** Is this transaction a clean up and nothing else, where everything goes back to the one who signs? null: it is not. Else { owner, extra: [accounts], closed: [accounts], burned: [{ account, mint, amount }] }.
 *  Asked by the page before it signs, and by the server before it carries the transaction to the network */
function decode(b64) {
  let t;
  try {
    t = X.open(b64);
  } catch {
    return null;
  }
  if (t.signers.length !== 1) return null;
  const [me] = t.signers;
  const out = { owner: me, extra: [], closed: [], burned: [] };
  let units = 0;
  let price = 0n;
  for (const { program, keys: k, data: d } of t.ixs) {
    if (program === X.BUDGET) {
      const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      if (k.length) return null;
      if (d[0] === 2 && d.length === 5) units = v.getUint32(1, true);
      else if (d[0] === 3 && d.length === 9) price = v.getBigUint64(1, true);
      else return null;
      continue;
    }
    if (program !== TOKEN && program !== TOKEN22) return null;
    if ((d[0] === 38 || d[0] === 9) && d.length === 1) {
      if (k.length !== 3 || k[0] === me || k[1] !== me || k[2] !== me) return null;
      (d[0] === 38 ? out.extra : out.closed).push(k[0]);
    } else if (d[0] === 15 && d.length === 10) {
      if (k.length !== 3 || k[2] !== me) return null;
      out.burned.push({
        account: k[0],
        mint: k[1],
        amount: new DataView(d.buffer, d.byteOffset, d.byteLength).getBigUint64(1, true).toString(),
      });
    } else if (!(program === TOKEN22 && d.length === 2 && d[0] === 26 && d[1] === 4 && k.length === 2)) return null;
  }
  if (!out.extra.length && !out.closed.length) return null;
  if (out.burned.some((b) => !out.closed.includes(b.account))) return null;
  if (BigInt(units) * price > 2_000_000_000_000n) return null; // more than 0.002 SOL offered to the network: not ours
  return out;
}

/** Tries a lot on the network before it is signed, and compares: does this wallet really get what the page says, and do the accounts that stay keep their tokens?
 *  rpc(method, params) asks the network. { ok: true, back: what arrives once the network fee is paid } or { ok: false, why: 'refused' | 'other' | 'silent', item: the one that the network refuses, or null } */
async function rehearse({ me, items, blockhash, rpc }) {
  const b64 = X.assemble(message(me, items, blockhash), {}).base64;
  const seen = decode(b64);
  if (!seen || seen.owner !== me) return { ok: false, why: 'other', item: null };
  const sure = { commitment: 'confirmed' };
  const before = BigInt((await rpc('getBalance', [me, sure])).value);
  const watch = [me, ...items.map((i) => i.a.address)];
  const r = (
    (await rpc('simulateTransaction', [
      b64,
      { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, ...sure, accounts: { encoding: 'base64', addresses: watch } },
    ])) || {}
  ).value;
  if (!r) return { ok: false, why: 'silent', item: null };
  if (r.err) {
    // which one? the instruction it names belongs to one item (the first two are the price of the work)
    const at = r.err.InstructionError ? Number(r.err.InstructionError[0]) - 2 : -1;
    let n = 0;
    for (const i of items) {
      n += steps(i).length;
      if (at >= 0 && at < n) return { ok: false, why: 'refused', item: i };
    }
    return { ok: false, why: JSON.stringify(r.err).includes('Fund') || before < cost(items) ? 'poor' : 'refused', item: null };
  }
  if (!Array.isArray(r.accounts) || r.accounts.length !== watch.length || !r.accounts[0]) return { ok: false, why: 'silent', item: null };
  const now = r.accounts
    .slice(1)
    .map((v) =>
      v && Number(v.lamports) > 0 && v.data && v.data[0]
        ? { lamports: BigInt(v.lamports), t: X.reading.token(X.base64.decode(v.data[0])) }
        : null
    );
  for (const [k, i] of items.entries()) {
    const v = now[k];
    if (i.what === 'extra' ? !v || !v.t || v.t.owner !== me || v.t.mint !== i.a.mint || v.t.amount < i.a.amount : v)
      return { ok: false, why: 'other', item: i };
  }
  const want = items.reduce((n, i) => n + gives(i), 0n) - cost(items);
  if (want <= 0n) return { ok: false, why: 'other', item: null };
  const after = BigInt(r.accounts[0].lamports);
  let low = before;
  if (after < low + want) {
    const again = BigInt((await rpc('getBalance', [me, sure])).value);
    if (again < low) low = again;
  } // a wallet that spends at this very moment (a program): its balance is read again
  return after < low + want ? { ok: false, why: 'other', item: null } : { ok: true, back: want };
}
module.exports = { TOKEN, TOKEN22, PRICE, WORK, FULL, read, sort, steps, gives, cost, plan, lots, message, sign, decode, rehearse };
