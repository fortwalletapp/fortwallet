'use strict';
// "Is the public key of this wallet already visible?" (/quantum). Nothing known today goes from a public key to its private key. The day something does, a large quantum computer or a discovery in
// the mathematics of elliptic curves, it will start from the public key. So what counts is whether that key can already be read on a blockchain:
//   - Ethereum and its family: an address is a fingerprint of the key. The key itself is in the first signature that leaves it, on any of these networks, for ever and for all of them;
//   - Bitcoin: the same for bc1q, 1 and 3 (the key appears when coins leave). A bc1p address contains its key;
//   - Solana: the address is the key.
//   The coins mined in 2009 and 2010 were paid to the key itself, not to an address: the public indexes keep them apart, and we cannot tie them to an address that begins with 1. The page says it.
// What it cannot see, and the page says so: a key shown without a transaction of its own (a permission or a gasless payment signed for somebody else), and the networks that are not ours.
// The address comes in the body of the request (never in a log of addresses visited), its answer stays a few minutes in memory, and nothing is written.
const { getAddress } = require('ethers');
const MIN = 60_000;
const KEEP = 10 * MIN;
const SHORT = MIN; /* a key that is not visible can become so at any moment */
const FIRST =
  '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'; /* the first address of Bitcoin: everybody tries it, and its key is in the first block */
const lent = (code) =>
  typeof code === 'string' &&
  /^0xef0100[0-9a-f]{40}$/i.test(
    code
  ); /* EIP-7702: an ordinary wallet that borrows code. It signed for that, and its key is in the signature */

function makeQuantum({ chains, call, btc = () => null, sol = () => null, now = () => Date.now(), slow = 9000 }) {
  const kept = new Map();
  const keep = (k, v) => {
    if (kept.size > 2000) kept.clear();
    kept.set(k, { at: now(), v });
    return v;
  };
  const had = (k) => {
    const x = kept.get(k);
    return x && now() - x.at < (x.v.state === 'hidden' ? SHORT : KEEP) ? x.v : null;
  };
  async function evm(a) {
    const address = getAddress(a.toLowerCase());
    const list = chains();
    const k = `evm|${address}`;
    const old = had(k);
    if (old) return old;
    const got = await Promise.all(
      list.map(async (c) => {
        try {
          const [n, code] = await Promise.all([
            call(c, 'eth_getTransactionCount', [address, 'latest'], slow),
            call(c, 'eth_getCode', [address, 'latest'], slow),
          ]);
          return { c, n: Number(BigInt(n)), code: code || '0x' };
        } catch {
          return { c, off: true };
        }
      })
    );
    const read = got.filter((x) => !x.off);
    if (!read.length) throw new Error('no answer');
    const code = (x) => x.code !== '0x' && !lent(x.code);
    const signed = read.filter((x) => !code(x) && (x.n > 0 || lent(x.code)));
    const v = {
      kind: 'evm',
      address,
      state: signed.length ? 'shown' : read.some(code) ? 'contract' : read.length < list.length ? 'unsure' : 'hidden',
      /* unsure: nothing found, and a network has not answered */ signed: signed.reduce((s, x) => s + x.n, 0),
      nets: read.map((x) => ({ id: x.c.id, name: x.c.name, n: code(x) ? 0 : x.n, ...(lent(x.code) ? { lent: true } : {}) })),
      unread: got.filter((x) => x.off).map((x) => x.c.name),
    };
    return v.unread.length ? v : keep(k, v); // a network that did not answer: the next person asks again
  }
  async function coin(a) {
    const B = btc();
    const type = B.type(a);
    if (a === FIRST) return { kind: 'btc', address: a, type, state: 'shown', signed: 0, first: true };
    if (type === 'p2tr') return { kind: 'btc', address: a, type, state: 'always', signed: 0 };
    const k = `btc|${a}`;
    const old = had(k);
    if (old) return old;
    const s = await B.seen(a);
    return keep(k, { kind: 'btc', address: a, type, state: s.spent > 0 ? 'shown' : 'hidden', signed: s.spent });
  }
  /** an address -> { kind, address, state: 'shown' | 'hidden' | 'unsure' | 'always' | 'contract' | 'program' | 'early', ... }, or null when it is no address that we know */
  async function look(text) {
    const a = String(text || '').trim();
    const [B, S] = [btc(), sol()];
    if (/^0x[0-9a-fA-F]{40}$/.test(a)) return evm(a);
    if (B && /^bc1z[02-9ac-hj-np-z]{6,86}$/i.test(a))
      return {
        kind: 'btc',
        address: a.toLowerCase(),
        state: 'early',
        signed: 0,
      }; /* BIP 360, a draft: until the network knows them, anybody can take what such an address receives */
    if (B && B.is(a)) return coin(/^bc1/i.test(a) ? a.toLowerCase() : a);
    if (S && S.is(a)) return { kind: 'sol', address: a, state: S.key(a) ? 'always' : 'program', signed: 0 };
    return null;
  }
  return { look };
}

/** has this wallet already signed something here? On Ethereum and its family, a payment without gas or an order on Hyperliquid is sent by somebody else: the networks count nothing, and the key is out all
 *  the same. And what just left is known here before the networks say it. w: its row in `users`; kind: 'evm' or 'btc'. sol, btc: the numbers of the two networks that have another kind of key */
function makeSigned(db, { sol = null, btc = null } = {}) {
  const ids = [sol, btc].map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const not = ids.join(',') || '-1';
  const has = new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((t) => t.name)
  );
  const any = (l) => {
    const parts = l.filter(([t]) => has.has(t)).map(([t, where]) => `EXISTS(SELECT 1 FROM ${t} WHERE ${where})`);
    return db.prepare(`SELECT ${parts.join(' OR ') || '0'} AS yes, ?1 AS a, ?2 AS b`);
  };
  const q = {
    evm: any([
      ['gasless', 'user_id = ?1'],
      ['transactions', `user_id = ?1 AND chain_id NOT IN (${not})`],
      ['trades', `user_id = ?1 AND in_chain NOT IN (${not})`],
      ['perp_agents', 'lower(address) = ?2'],
    ]),
    btc: any(btc ? [['transactions', `user_id = ?1 AND chain_id = ${Number(btc)}`]] : []),
  };
  return (w, kind = 'evm') => !!q[kind].get(w.id, String(w.address || '').toLowerCase()).yes;
}

function mountQuantum(app, { fail, limiter, quantum, place, needAccount, family = () => [], view = (x) => x, signed = () => false }) {
  const lim = limiter(20, MIN);
  const own = limiter(8, MIN);
  const DOWN = 'The networks did not answer. Try again in a minute.';
  app.post('/api/quantum', async (req, res) => {
    const who = place(req);
    if (!lim.check(who)) return fail(res, 429, 'Too many checks. Wait a minute.');
    lim.hit(who);
    res.set('Cache-Control', 'no-store');
    let v;
    try {
      v = await quantum.look((req.body || {}).address);
    } catch {
      return fail(res, 502, DOWN);
    }
    if (!v) return fail(res, 400, 'This is not an address of Ethereum, Solana or Bitcoin. Check that you copied all of it.');
    return res.json(v);
  });
  /** the wallets of somebody who is logged in. What they paid from here without a transaction of their own (gasless) showed their key too, and only we know it */
  app.get('/api/quantum/mine', needAccount, async (req, res) => {
    const me = req.account.id;
    if (!own.check(me)) return fail(res, 429, 'Too many checks. Wait a minute.');
    own.hit(me);
    res.set('Cache-Control', 'no-store');
    const l = family(req.account);
    const out = [];
    for (let i = 0; i < l.length; i += 4)
      out.push(
        ...(await Promise.all(
          l.slice(i, i + 4).map(async (w) => {
            const x = view(w);
            const one = async (a) => {
              if (!a) return null;
              try {
                return await quantum.look(a);
              } catch {
                return { address: a, state: 'unread' };
              }
            };
            const told = await Promise.all([one(x.address), one(x.solAddress), one(x.btcAddress)]);
            const mine = (v, kind) =>
              v && (v.state === 'hidden' || v.state === 'unsure') && signed(w, kind) ? { ...v, state: 'shown', quiet: true } : v;
            /* a copy: the answer that is kept serves everybody, and must not say what we know of a member */ const [evm, sol, btc] = [
              mine(told[0], 'evm'),
              told[1],
              mine(told[2], 'btc'),
            ];
            return { id: x.id, name: x.name, kind: x.kind, main: x.id === 'main', evm, sol, btc };
          })
        ))
      );
    return res.json({ wallets: out });
  });
}
module.exports = { makeQuantum, makeSigned, mountQuantum };
