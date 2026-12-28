'use strict';
// Lower Fort Wallet fee on swaps for people who hold the platform's own token, in steps (TIERS), once they have held it for 24 hours.
// Off until HOLDER_TOKEN=<chain id>:<token address> is set (501 for Solana). HOLDER_NAME is the name shown on the Fees page.
// The balance is read on the blockchain at the account's own public address, and in its Fort Vault on the same network: nothing comes
// from the page, nothing to sign or to lock.
// 24 hours: for each step we keep the moment since which every reading was high enough. One reading below it starts that step again.
// Readings: each time a price is asked, and for everybody about every half hour at a moment nobody can guess (sweep).
const { getAddress, parseUnits, Interface } = require('ethers');
const { isAddress: isSol, tokenAccountOf } = require('../shared/solana');

const Coin = require('./coin');
const TIERS = [
  { min: 100_000, fee: 0.004 },
  { min: 1_000_000, fee: 0.003 },
  { min: 5_000_000, fee: 0.001 },
  { min: 10_000_000, fee: 0 },
]; // "from min tokens", chosen by the owner for a supply of one billion: 0.01%, 0.1%, 0.5% and 1% of it
const HOLD_MS = 24 * 3600_000;
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);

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

/** Where the "since" moments are kept: the database, so that a restart does not start the 24 hours again. Another token starts from nothing. */
function dbStore(db, rule) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS holder_since (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, token TEXT NOT NULL, since TEXT NOT NULL, at INTEGER NOT NULL)'
  );
  const key = `${rule.chainId}:${rule.address}${rule.tiers ? `:${rule.tiers.map((t) => t.min).join('-')}` : ''}`;
  /* other steps are other 24 hours */ db.prepare('DELETE FROM holder_since WHERE token <> ?').run(key);
  const get = db.prepare('SELECT since, at FROM holder_since WHERE user_id = ?');
  const del = db.prepare('DELETE FROM holder_since WHERE user_id = ?');
  const all = db.prepare('SELECT user_id FROM holder_since');
  const set = db.prepare(
    'INSERT INTO holder_since (user_id, token, since, at) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?) ON CONFLICT(user_id) DO UPDATE SET since = excluded.since, at = excluded.at'
  );
  return {
    get: (id) => {
      const r = get.get(id);
      return r ? { since: JSON.parse(r.since), at: r.at } : null;
    },
    set: (id, r) => (r.since.some((x) => x !== null) ? set.run(id, key, JSON.stringify(r.since), r.at, id) : del.run(id)),
    ids: () => all.all().map((r) => r.user_id),
  };
}
const memoryStore = () => {
  const m = new Map();
  return { get: (id) => m.get(id) || null, set: (id, r) => m.set(id, r), ids: () => [...m.keys()] };
};

/** rule: settings(); chain: the network's entry; call: RPC.call; vaultOf(owner): the account's vault on that network, or null; users(): every account. */
function makeHolder({
  rule,
  chain,
  call,
  vaultOf = async () => null,
  store = memoryStore(),
  users = () => [],
  now = Date.now,
  freshMs = 30_000,
  keepMs = 3600_000,
}) {
  if (!rule || !chain) return { rule: null, status: async () => null, sweep: async () => 0, start: () => {}, stop: () => {} };
  const tiers = rule.tiers || TIERS;
  const onSol = rule.chainId === 501;
  const ownerOf = (u) => (onSol ? u.sol_address : u.address);
  const pad = (a) => a.slice(2).toLowerCase().padStart(64, '0');
  let decimals = null;
  const word = (x) => {
    if (!/^0x[0-9a-f]{64}/i.test(x)) throw new Error('not a token');
    return BigInt(x.slice(0, 66));
  };
  const read = async (data) => word(await call(chain, 'eth_call', [{ to: rule.address, data }, 'latest'], 6000));
  const evm = async (owner) => {
    // [amount in the smallest unit, decimals]
    if (decimals === null) decimals = Number(await read('0x313ce567'));
    let sum = await read('0x70a08231' + pad(owner));
    const v = await vaultOf(owner);
    if (v) sum += await read('0x70a08231' + pad(v));
    return [sum, decimals];
  };
  const sol = async (owner) => {
    const l = (await call(chain, 'getTokenAccountsByOwner', [owner, { mint: rule.address }, { encoding: 'jsonParsed' }], 6000)).value;
    let sum = 0n;
    let d = 0;
    for (const a of l) {
      const t = a.account.data.parsed.info.tokenAmount;
      sum += BigInt(t.amount);
      d = t.decimals;
    }
    return [sum, d];
  };
  const reached = ([raw, d]) => tiers.map((t) => raw > 0n && raw >= parseUnits(String(t.min), d)); // whole numbers: no rounding
  const busy = new Map();
  function look(user) {
    // reads the balance now and writes down what it changes
    if (!busy.has(user.id))
      busy.set(
        user.id,
        (onSol ? sol : evm)(ownerOf(user))
          .then((b) => {
            const old = store.get(user.id);
            const at = now();
            const r = { since: reached(b).map((ok, i) => (ok ? ((old && old.since[i]) ?? at) : null)), at };
            store.set(user.id, r);
            return r;
          })
          .finally(() => busy.delete(user.id))
      );
    return busy.get(user.id);
  }
  const quick = new Map(); // answers of the last 30 seconds, people without any token included
  /** null: no token. Else { name, fee: the lower fee already earned (or null), next: { fee, at } the better one under way (or null) } */
  async function status(user) {
    if (!ownerOf(user)) return null;
    let r = quick.get(user.id);
    if (!r || now() - r.at >= freshMs) {
      try {
        r = await look(user);
        if (quick.size > 5000) quick.clear();
        quick.set(user.id, r);
      } catch {
        r = store.get(user.id);
        if (!r || now() - r.at >= keepMs) return null;
      } // the network does not answer: what was true less than an hour ago; the fee is always shown before signing
    }
    let fee = null;
    let next = null;
    r.since.forEach((s, i) => {
      if (s === null) return;
      if (now() - s >= HOLD_MS) {
        fee = tiers[i].fee;
        next = null;
      } else if (!next || tiers[i].fee < next.fee) {
        if (!next || s + HOLD_MS <= next.at) next = { fee: tiers[i].fee, at: s + HOLD_MS };
      }
    });
    return fee === null && !next ? null : { name: rule.name, fee, next };
  }

  // ---- everybody, about every half hour: the 24 hours start without opening the site, and nobody can lend tokens for the time of a check ----
  let program = null;
  async function maybe(list) {
    // the accounts of this list that have some of the token, read in groups
    if (onSol) {
      if (!program) program = (await call(chain, 'getAccountInfo', [rule.address, { encoding: 'base64' }], 8000)).value.owner;
      const v = (
        await call(
          chain,
          'getMultipleAccounts',
          [
            list.map((u) => tokenAccountOf(u.sol_address, rule.address, program)),
            { encoding: 'base64', dataSlice: { offset: 64, length: 8 } },
          ],
          10_000
        )
      ).value;
      return list.filter((u, i) => v[i] && Buffer.from(v[i].data[0], 'base64').some((b) => b));
    }
    const data = MC.encodeFunctionData('aggregate3', [
      list.map((u) => ({ target: rule.address, allowFailure: true, callData: '0x70a08231' + pad(u.address) })),
    ]);
    const [res] = MC.decodeFunctionResult('aggregate3', await call(chain, 'eth_call', [{ to: MULTICALL3, data }, 'latest'], 10_000));
    return list.filter((u, i) => res[i].success && res[i].returnData.length === 66 && BigInt(res[i].returnData) > 0n);
  }
  let sweeping = false;
  async function sweep() {
    if (sweeping) return 0;
    sweeping = true;
    let n = 0;
    try {
      const list = users().filter(ownerOf);
      const known = new Set(store.ids());
      const todo = list.filter((u) => known.has(u.id));
      const rest = list.filter((u) => !known.has(u.id));
      for (let i = 0; i < rest.length; i += 100) {
        try {
          todo.push(...(await maybe(rest.slice(i, i + 100))));
        } catch {
          /* the network does not answer: next time */
        }
      }
      for (const u of todo) {
        try {
          await look(u);
          n += 1;
        } catch {
          /* next time */
        }
      }
    } finally {
      sweeping = false;
    }
    return n;
  }
  let stopped = false;
  function start() {
    const again = () => {
      setTimeout(
        async () => {
          if (stopped) return;
          await sweep().catch(() => {});
          again();
        },
        (20 + Math.random() * 20) * 60_000
      ).unref();
    };
    setTimeout(() => {
      if (stopped) return;
      sweep().catch(() => {});
      again();
    }, 15_000).unref();
  }
  return {
    rule,
    status,
    sweep,
    start,
    stop: () => {
      stopped = true;
    },
  };
}
module.exports = { settings, makeHolder, dbStore, TIERS, HOLD_MS };
