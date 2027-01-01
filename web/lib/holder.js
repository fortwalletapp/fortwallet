'use strict';
// What people who hold the platform's own token have: a lower Fort Wallet fee on swaps, in steps (TIERS), a larger part of the fees we share (lib/rewards.js),
// and locks without a price (lib/locks.js). At once: what counts is what their wallets hold at this very moment. No waiting (the owner's choice, 29 Dec 2026).
// Off until HOLDER_TOKEN=<chain id>:<token address> is set (501 for Solana), or the token of the home page is live. HOLDER_NAME is the name shown on the Fees page.
// Counted together: the main wallet, the wallets imported in the same account, the Fort Vault of each, and what they locked in our own locker, on the network
// of the token. It is read on the blockchain: nothing comes from the page, nothing to sign or to lock.
const { getAddress, parseUnits, Interface } = require('ethers');
const { isAddress: isSol } = require('../shared/solana');
const Lock = require('../public/js/locklib');

const Coin = require('./coin');
const TIERS = [
  { min: 100_000, fee: 0.004 },
  { min: 1_000_000, fee: 0.003 },
  { min: 5_000_000, fee: 0.001 },
  { min: 10_000_000, fee: 0 },
]; // "from min tokens", chosen by the owner for a supply of one billion: 0.01%, 0.1%, 0.5% and 1% of it
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);
const LOCK = new Interface(Lock.ABI);

function settings(env = process.env) {
  const c = String(env.HOLDER_TOKEN || '').trim() ? null : Coin.live();
  if (c && c.steps) return { chainId: c.chainId, address: c.address, name: `$${c.symbol}`, tiers: c.steps }; // the token of the home page, once its steps are switched on
  const m = /^(\d{1,12}):([0-9A-Za-z]{32,44})$/.exec(String(env.HOLDER_TOKEN || '').trim());
  if (!m) return null;
  const chainId = Number(m[1]);
  let address = m[2];
  try {
    if (chainId !== 501) address = getAddress(address.toLowerCase());
    else if (!isSol(address)) return null;
  } catch {
    return null;
  }
  return {
    chainId,
    address,
    name:
      String(env.HOLDER_NAME || '')
        .trim()
        .replace(/[^\w .$-]/g, '')
        .slice(0, 24) || 'Fort Wallet token',
  };
}

/** rule: settings(); chain: the network's entry; call: RPC.call; family(user): all the wallets of this person (rows of `users`); vaultOf(owner): the vault of an
 *  address on that network, or null; locksOf(addresses): [{ contract, id }], the locks of this token that belong to them (lib/locks.js), each read again here */
function makeHolder({
  rule,
  chain,
  call,
  family = (u) => [u],
  vaultOf = async () => null,
  locksOf = () => [],
  now = Date.now,
  freshMs = 30_000,
  keepMs = 3600_000,
}) {
  const off = !rule || !chain;
  const tiers = (rule && rule.tiers) || TIERS;
  const onSol = !off && rule.chainId === 501;
  const addressOf = (u) => (onSol ? u.sol_address : u.address) || null;
  const pad = (a) => a.slice(2).toLowerCase().padStart(64, '0');
  let decimals = null;
  const word = (x) => {
    if (!/^0x[0-9a-f]{64}/i.test(x)) throw new Error('not a token');
    return BigInt(x.slice(0, 66));
  };
  /** several questions: together when the network has the public tool for it, else one by one */
  async function ask(list) {
    if (list.length > 2) {
      const x = await call(
        chain,
        'eth_call',
        [
          {
            to: MULTICALL3,
            data: MC.encodeFunctionData('aggregate3', [list.map(([target, callData]) => ({ target, allowFailure: true, callData }))]),
          },
          'latest',
        ],
        9000
      );
      if (x && x !== '0x')
        return MC.decodeFunctionResult('aggregate3', x)[0].map((r) => {
          if (!r.success) throw new Error('not a token');
          return r.returnData;
        });
    }
    return Promise.all(list.map(([to, data]) => call(chain, 'eth_call', [{ to, data }, 'latest'], 6000)));
  }
  async function evm(owners) {
    // [amount in the smallest unit, decimals]
    if (decimals === null)
      decimals = Number(word(await call(chain, 'eth_call', [{ to: rule.address, data: '0x313ce567' }, 'latest'], 6000)));
    const vaults = (await Promise.all(owners.map((a) => vaultOf(a)))).filter(Boolean);
    const locks = locksOf(owners).slice(0, 60);
    const mine = new Set(owners.map((a) => a.toLowerCase()));
    const r = await ask([
      ...[...owners, ...vaults].map((a) => [rule.address, `0x70a08231${pad(a)}`]),
      ...locks.map((l) => [l.contract, LOCK.encodeFunctionData('get', [l.id])]),
    ]);
    const n = owners.length + vaults.length;
    let sum = r.slice(0, n).reduce((s, x) => s + word(x), 0n);
    for (const x of r.slice(n)) {
      const [l] = LOCK.decodeFunctionResult('get', x);
      if (l.token.toLowerCase() === rule.address.toLowerCase() && mine.has(l.to.toLowerCase())) sum += l.amount - l.claimed;
    } // it may have been claimed, or given to someone else, since we heard of it
    return [sum, decimals];
  }
  async function sol(owners) {
    let sum = 0n;
    let d = 0;
    for (const o of owners)
      for (const a of (await call(chain, 'getTokenAccountsByOwner', [o, { mint: rule.address }, { encoding: 'jsonParsed' }], 6000)).value) {
        const t = a.account.data.parsed.info.tokenAmount;
        sum += BigInt(t.amount);
        d = t.decimals;
      }
    return [sum, d];
  }
  const read = (owners) => (onSol ? sol : evm)(owners);
  const kept = new Map();
  const busy = new Map();
  const reached = ([raw, d], min) => raw > 0n && raw >= parseUnits(String(min), d); // whole numbers: no rounding
  /** what these addresses hold together, now: { v: [raw, decimals], at }. A few seconds are kept: a price is asked at each letter that is typed */
  function amount(owners, fresh = false) {
    const key = [...owners]
      .map((a) => a.toLowerCase())
      .sort()
      .join();
    const h = kept.get(key);
    if (!fresh && h && now() - h.at < freshMs) return Promise.resolve(h);
    const b = busy.get(key);
    if (b) return !fresh || now() - b.at < 400 ? b.p : b.p.catch(() => null).then(() => amount(owners, true)); // "I have just bought some": a reading that began before is not an answer
    const p = read(owners)
      .then(
        (v) => {
          const r = { v, at: now() };
          if (kept.size > 5000) kept.clear();
          kept.set(key, r);
          return r;
        },
        (e) => {
          if (!fresh && h && now() - h.at < keepMs) return h;
          throw e;
        }
      )
      .finally(() => busy.delete(key));
    busy.set(key, { p, at: now() });
    return p; // the network does not answer: what was true less than an hour ago; the fee is always shown before signing
  }
  const ownersOf = (user) => [...new Set(family(user).map(addressOf).filter(Boolean))];
  const best = (v) => {
    let i = -1;
    tiers.forEach((t, k) => {
      if (reached(v, t.min)) i = k;
    });
    return i;
  };
  /** null: nothing. Else { name, fee: the fee of the step reached } */
  async function status(user) {
    const l = off ? [] : ownersOf(user);
    if (!l.length) return null;
    let r;
    try {
      r = await amount(l);
    } catch {
      return null;
    }
    const i = best(r.v);
    return i < 0 ? null : { name: rule.name, fee: tiers[i].fee };
  }
  /** the step reached, by number (-1: none), read now. Throws when the network does not answer: money depends on it (lib/rewards.js) */
  async function level(user) {
    const l = off ? [] : ownersOf(user);
    return l.length ? best((await amount(l, true)).v) : -1;
  }
  /** do these addresses hold at least `min` tokens together, now? Throws when the network does not answer */
  async function has(owners, min, fresh = false) {
    if (off || !owners.length) return false;
    return reached((await amount(owners, fresh)).v, min);
  }
  /** what these addresses hold together, in whole tokens: a number for the eyes. Throws when the network does not answer */
  async function count(owners, fresh = false) {
    if (off || !owners.length) return 0;
    const [raw, d] = (await amount(owners, fresh)).v;
    return Number(raw / 10n ** BigInt(d));
  }
  return { rule: off ? null : rule, status, level, has, count, ownersOf: (u) => (off ? [] : ownersOf(u)), forget: () => kept.clear() };
}
module.exports = { settings, makeHolder, TIERS };
