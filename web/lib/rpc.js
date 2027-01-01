'use strict';
// JSON-RPC helpers used by the server (portfolio, receipts) and by the browser proxy (/api/rpc/:chainId).
const { Transaction, Interface } = require('ethers');
const { door, HOST } = require('./alchemy');

// Only these methods may pass through the proxy: reads, fee data, simulation, and broadcasting a
// transaction that the user's own wallet signed (checked below). Nothing that signs or administers.
const ALLOWED = new Set([
  'eth_chainId',
  'net_version',
  'eth_blockNumber',
  'eth_getBalance',
  'eth_getCode',
  'eth_call',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
  'eth_feeHistory',
  'eth_getTransactionCount',
  'eth_getBlockByNumber',
  'eth_sendRawTransaction',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
]);

/** The places where a contract that can be changed writes the address of its real code: EIP-1967, its beacon, EIP-1822, ZeppelinOS. Fort Check asks for them, and nothing else of a contract's memory */
const CODE_SLOTS = new Set([
  '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
  '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50',
  '0xc5f16f0fcc639fa48a6947836d9850f504798523bf8c9a3a87d5876cf622bcf7',
  '0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3',
]);
const allowed = (b) =>
  ALLOWED.has(b.method) || (b.method === 'eth_getStorageAt' && CODE_SLOTS.has(String((b.params || [])[1]).toLowerCase()));

const SOL_ALLOWED = new Set([
  'getBalance',
  'getLatestBlockhash',
  'getAccountInfo',
  'getMultipleAccounts',
  'simulateTransaction',
  'sendTransaction',
  'getSignatureStatuses',
  'getMinimumBalanceForRentExemption',
  'getFeeForMessage',
  'getTokenAccountsByOwner',
]);

// No answer needs more than this (bytes). The movements of an exchange's address weigh 17 MB for one day of Ethereum: a few of those at once would fill the memory of the server
const HEAVY = 24e6;
const LOGS = 8e6;
async function bodyOf(res, most) {
  if (!res.body || typeof res.body[Symbol.asyncIterator] !== 'function') return res.text();
  const parts = [];
  let size = 0;
  for await (const p of res.body) {
    size += p.length;
    if (size > most)
      throw Object.assign(new Error('response size too large'), {
        rpc: { code: -32005, message: 'response size too large' },
        transport: true,
      });
    parts.push(p);
  }
  return Buffer.concat(parts).toString('utf8');
}

async function callUrl(url, method, params, timeoutMs, guarded) {
  // an address typed by a user is never fetched directly: lib/saferpc.js refuses private networks
  if (guarded) return require('./saferpc').call(url, method, params, timeoutMs);
  const ask = HOST.test(url) ? door : fetch; /* Alchemy has one line for the whole site */
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await ask(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    let j;
    try {
      j = JSON.parse(await bodyOf(res, method === 'eth_getLogs' ? LOGS : HEAVY));
      if (!j || typeof j !== 'object') throw new Error('not an answer');
    } catch (x) {
      if (x.rpc || x.name === 'AbortError') throw x;
      const e = new Error(`RPC HTTP ${res.status}`);
      e.transport = true;
      e.status = res.status;
      throw e;
    }
    if (j.error) {
      const e = new Error(j.error.message || 'RPC error');
      e.rpc = j.error;
      e.status = res.status;
      // the provider refused the request itself (rate limit, "archive requests need a token"...): try another provider
      e.transport = res.status >= 400 || /archive|token|rate|limit|unauthori|forbidden/i.test(j.error.message || '');
      throw e;
    }
    return j.result;
  } finally {
    clearTimeout(t);
  }
}

// The list of someone's tokens on Solana: publicnode refuses this question, and only says so after three seconds ("Request blocked"). The other door is then asked at once. Every hour the first one is tried
// again behind the scenes, while the other one answers: nobody waits those three seconds, not even the first member after a restart (this public node is known from the start).
// Only for this question: a refusal provoked by one person must never close a door for the others.
const KINDS = new Set(['getTokenAccountsByOwner']);
const SHUT = /request blocked|indexed requests require/i;
const shut = new Map([['https://solana-rpc.publicnode.com|getTokenAccountsByOwner', 0]]);
const HOUR = 3600_000;
const isShut = (url, method) => shut.has(`${url}|${method}`);
/** once an hour, whether a door that was shut has opened again */ function again(url, method, params) {
  const k = `${url}|${method}`;
  if (shut.get(k) > Date.now()) return;
  shut.set(k, Date.now() + HOUR);
  callUrl(url, method, params, 15_000).then(
    () => {
      shut.delete(k);
    },
    () => {}
  );
}

// Free nodes forget: publicnode knows no receipt of Ethereum after a few days, nothing of Solana after about two (26 December 2026). They then answer "nothing",
// exactly as for a transaction that is still waiting. The other node is asked before that is believed, at most every 30 seconds for the same transaction: whoever
// waits for a payment asks every few seconds.
const NOTHING = {
  eth_getTransactionReceipt: (r) => r === null,
  getTransaction: (r) => r === null,
  getSignatureStatuses: (r, p) =>
    !!(p[1] && p[1].searchTransactionHistory) && !!r && Array.isArray(r.value) && r.value.every((x) => x === null),
};
const twice = new Map();
async function second(chain, method, params, timeoutMs) {
  const k = `${chain.fallbackRpc}|${params[0]}`;
  if ((twice.get(k) || 0) > Date.now() - 30_000) return null;
  if (twice.size > 2000) twice.clear();
  twice.set(k, Date.now());
  try {
    return (await callUrl(chain.fallbackRpc, method, params, Math.min(timeoutMs, 8000))) ?? null;
  } catch {
    return null;
  }
}

// A network's official RPC is used as a fallback when the main one does not answer or refuses the request
// (never for a normal RPC error such as a reverted call, which would only repeat itself).
async function call(chain, method, params = [], timeoutMs = 8000) {
  const other = chain.fallbackRpc && chain.fallbackRpc !== chain.rpc;
  if (other && isShut(chain.rpc, method)) {
    again(chain.rpc, method, params);
    return callUrl(chain.fallbackRpc, method, params, timeoutMs);
  }
  try {
    const r = await callUrl(chain.rpc, method, params, timeoutMs, chain.custom);
    return other && NOTHING[method] && NOTHING[method](r, params) ? ((await second(chain, method, params, timeoutMs)) ?? r) : r;
  } catch (e) {
    if (!chain.custom && e.rpc && KINDS.has(method) && SHUT.test(e.rpc.message || ''))
      shut.set(`${chain.rpc}|${method}`, Date.now() + HOUR);
    const retry = other && (e.transport || e.name === 'AbortError' || !e.rpc);
    if (!retry) throw e;
    return callUrl(chain.fallbackRpc, method, params, timeoutMs); // also for a signed transaction: the same one can only happen once
  }
}

/** An address that borrows code (EIP-7702) can only have one transaction waiting, on most networks: the next one is refused until the first is in a block. */
const LINED = /in-?flight transaction limit|delegated account|authority (already )?reserved/i;
/** Sends a signed transaction. When the answer is lost or says "already known", asks the network whether it has it, so that nobody is
 *  told "error" for a transaction that left (and signs a second one). Throws `unsure` when nobody knows. */
async function send(chain, method, params, hash, { timeoutMs = 20000, gap = 1200, callImpl = call } = {}) {
  const sol = method === 'sendTransaction';
  let e;
  try {
    return await callImpl(chain, method, params, timeoutMs);
  } catch (x) {
    e = x;
  }
  for (let i = 0; !sol && i < 12 && e.rpc && LINED.test(e.rpc.message || ''); i += 1) {
    await new Promise((r) => {
      setTimeout(r, i < 5 ? gap : gap * 2.5);
    });
    try {
      return await callImpl(chain, method, params, timeoutMs);
    } catch (x) {
      e = x;
    }
  } // its turn comes within seconds
  const text = String((e.rpc && e.rpc.message) || '');
  const maybe = !e.rpc || e.transport || /already|known|nonce too low|processed|timeout|timed out/i.test(text);
  for (let i = 0; i < (maybe ? 4 : 1); i += 1) {
    // even a clear refusal is checked once: a second copy is refused because the first one left
    try {
      const r = sol
        ? await callImpl(chain, 'getSignatureStatuses', [[hash]], 6000)
        : await callImpl(chain, 'eth_getTransactionByHash', [hash], 6000);
      if (sol ? r && r.value && r.value[0] : r) return hash;
    } catch {
      /* ask again */
    }
    if (maybe && i < 3)
      await new Promise((r) => {
        setTimeout(r, gap);
      });
  }
  if (!maybe || (e.rpc && !e.transport && !/timeout|timed out/i.test(text))) throw e; // refused for a clear reason, and the network does not have it
  throw Object.assign(new Error('unsure'), {
    rpc: { code: -32010, message: 'The network did not confirm that it received this transaction.' },
    unsure: true,
  });
}

/** Sends signed transactions of one wallet, in their order, in one request when the network's server takes it. Returns how many left:
 *  the first refusal stops the rest, because the next ones cannot leave before it. `list`: [{ raw, hash }] */
async function sendMany(chain, list, { timeoutMs = 25000, gap = 1500, sendImpl = send, fetchImpl = fetch } = {}) {
  let done = 0;
  if (list.length > 1 && !chain.custom) {
    try {
      const r = await fetchImpl(chain.rpc, {
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(list.map((t, id) => ({ jsonrpc: '2.0', id, method: 'eth_sendRawTransaction', params: [t.raw] }))),
      });
      const j = await r.json();
      if (Array.isArray(j)) {
        const by = new Map(j.map((x) => [x.id, x]));
        while (done < list.length && (by.get(done) || {}).result) done += 1;
      }
    } catch {
      /* one by one, below */
    }
  }
  for (let tries = 0; done < list.length;) {
    // what did not leave with the others, or whose answer was lost: send() asks the network whether it has it
    try {
      await sendImpl(chain, 'eth_sendRawTransaction', [list[done].raw], list[done].hash);
      done += 1;
      tries = 0;
    } catch (e) {
      if (tries < 4 && (e.transport || e.unsure || /too many|rate/i.test(e.message || ''))) {
        /* the same signed transaction again: it can only happen once */ tries += 1;
        await new Promise((y) => {
          setTimeout(y, gap * tries);
        });
        continue;
      }
      return { sent: done, error: (e.rpc && e.rpc.message) || e.message };
    }
  }
  return { sent: done, error: null };
}

let kinds = 1; // the newest kind of Solana transaction there is (0 since 2022, 1 since 2026: nearly half of them on 26 December 2026). Raised by itself the day another one appears
/** One Solana transaction, of whatever kind: a node refuses to show a kind that the question does not name. ask(method, params) puts the question */
async function solTx(ask, signature) {
  const get = () =>
    ask('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: kinds, commitment: 'confirmed' }]);
  try {
    return await get();
  } catch (e) {
    const m = /transaction version \((\d+)\) is not supported/i.exec(String((e.rpc && e.rpc.message) || e.message));
    if (!m || !(Number(m[1]) > kinds) || Number(m[1]) > 100) throw e;
    kinds = Number(m[1]);
    return get();
  }
}

const ERC20 = new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
]);
const balanceOfData = (owner) => ERC20.encodeFunctionData('balanceOf', [owner]);

// Reads a signed raw transaction: who signed it, which chain, and what it does (native or ERC-20 transfer).
function decodeRaw(raw) {
  const tx = Transaction.from(raw);
  const out = {
    maxFee: (BigInt(tx.gasLimit) * BigInt(tx.maxFeePerGas ?? tx.gasPrice ?? 0)).toString(),
    from: tx.from,
    chainId: Number(tx.chainId),
    nonce: tx.nonce,
    hash: tx.hash,
    to: tx.to,
    value: tx.value.toString(),
    data: tx.data,
    kind: 'native',
    token: null,
    recipient: tx.to,
    amount: tx.value.toString(),
  };
  if (tx.data && tx.data !== '0x') {
    out.kind = 'contract';
    out.selector = tx.data.slice(0, 10).toLowerCase();
    try {
      const d = ERC20.decodeFunctionData('transfer', tx.data);
      out.kind = 'token';
      out.token = tx.to;
      out.recipient = d[0];
      out.amount = d[1].toString();
    } catch {
      /* another contract call */
    }
  }
  return out;
}

module.exports = { isShut, solTx, send, sendMany, ALLOWED, allowed, SOL_ALLOWED, call, balanceOfData, decodeRaw };
