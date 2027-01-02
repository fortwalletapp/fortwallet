'use strict';
// Everything a wallet holds on one network, not just the native coin and USDC.
// EVM: the native balance, then balanceOf for every token we know of on that network (the route service's
// token list without the tokens it flags, our own USDC list, and the tokens this user bought), read in batches
// through Multicall3, the same contract at the same address on every network we support.
// Solana: one read per token program returns every token account the wallet has.
// The tokens that arrived at this address and that no list knows (lib/arrivals.js) are read too, and marked `found`: nobody checked them.
// Prices come from the route service's list. A token with no known price is never counted in the total.
// The lists hold 18,000 tokens on seven networks. With the general encoder of ethers, one wallet took four seconds of the processor, and on 31 December 2026 a few members at the same time were enough to
// stop the whole site. A long list is now asked in a light way (lib/balances.js), and the questions to Multicall3 are written and read by hand (ask, answers). Between two whole readings, only what the
// wallet holds is read (pick; server.js, holdingsRow).
const { Interface } = require('ethers');
const Light = require('./balances');

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const ERC20 = new Interface(['function balanceOf(address) view returns (uint256)']);
const BATCH = 400;
const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SPL_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const NATIVE_EVM = '0x0000000000000000000000000000000000000000';
const STABLE = new Set(['USDC', 'USDT']); // our fixed list's dollar tokens
const low = (a) => String(a || '').toLowerCase();
const good = (a) => /^0x[0-9a-f]{40}$/i.test(a);

const w32 = (n) => n.toString(16).padStart(64, '0');
const PAD = '0'.repeat(24);
const NONE = '0'.repeat(64);
const HEAD = `${w32(1)}${w32(96)}${w32(36)}70a08231`; // it may fail | where the call begins | its length | balanceOf(address)
/** aggregate3([{ token, true, balanceOf(owner) }, ...]): what Multicall3 is asked. addresses: in small letters, with their 0x */
function ask(addresses, owner) {
  const n = addresses.length;
  const who = `${PAD}${low(owner).slice(2)}${'0'.repeat(56)}`;
  let at = '';
  for (let i = 0; i < n; i += 1) at += w32(n * 32 + i * 192);
  let all = '';
  for (const a of addresses) all += `${PAD}${a.slice(2)}${HEAD}${who}`;
  return `0x82ad56cb${w32(32)}${w32(n)}${at}${all}`;
}
/** what it answers: for each one, its balance, or null when the token did not answer. Throws when this is not the answer to n questions */
function answers(raw, n) {
  const s = String(raw);
  const word = (b) => s.slice(2 + b * 2, 66 + b * 2);
  const num = (b) => {
    const v = parseInt(word(b), 16);
    if (!Number.isSafeInteger(v)) throw new Error('not an answer of Multicall3');
    return v;
  };
  const top = num(0);
  if (num(top) !== n) throw new Error('not the answer to these questions');
  const from = top + 32;
  const out = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const t = from + num(from + i * 32);
    const b = t + num(t + 32);
    const v = num(t) === 1 && num(b) >= 32 ? word(b + 32) : '';
    out[i] = v.length !== 64 ? null : v === NONE ? 0n : BigInt(`0x${v}`);
  }
  return out;
}
/** for one list: its tokens by address, those that may be looked at, and the light questions about them. Worked out once, as long as the list is the same */
const lists = new WeakMap();
function known(list) {
  let p = lists.get(list);
  if (!p) {
    const ok = list.filter((t) => t.verificationStatus !== 'flagged' && good(t.address) && low(t.address) !== NATIVE_EVM);
    p = { by: new Map(list.map((t) => [low(t.address), t])), ok, rows: ok.length > BATCH ? Light.rows(ok) : [] };
    lists.set(list, p);
  }
  return p;
}
/** the nodes that never answered a light question, and until when they are asked in the usual way. One that is only busy, or silent, is not one of them: it must not be asked five times more */ const heavy =
  new Map();
const HEAVY = 10 * 60_000;
/** those that did: a refusal then concerns one wallet (it holds more tokens than one answer can carry), and changes nothing for the others */ const fine =
  new Set();
const busy = (e) =>
  e.name === 'AbortError' ||
  e.status === 429 ||
  e.status >= 500 ||
  (!e.rpc && !e.status) ||
  /too many|rate.?limit|usage limit|quota|capacity|timed? ?out/i.test(e.message || '');

// One retry with a longer wait: public endpoints sometimes drop a request (this is what showed Polygon as
// "unreachable" on 19 Dec 2026).
async function retry(fn) {
  try {
    return await fn(8000);
  } catch {
    return fn(15000);
  }
}

/** pick: a set of addresses. With it, of all the tokens of the list only these ones are read. held: what the wallet had at the last look: asked by name, even when the whole list is */
async function evm(chain, owner, { call, list = [], extra = [], scan = [], found = [], max = Infinity, pick = null, held = null }) {
  // the coin is asked at the same time as the tokens; without it there is no answer at all, and one stops asking
  let gone = false;
  const coin = retry((ms) => call(chain, 'eth_getBalance', [owner, 'latest'], ms));
  coin.catch(() => {
    gone = true;
  });
  // on a few networks (Celo) the coin is also a token contract: the same money, so it is counted once, as the coin
  const alias = chain.nativeAlias ? chain.nativeAlias.toLowerCase() : null;
  const twin = chain.twin ? chain.twin.toLowerCase() : null; // Metis: a token contract that shows the coin again; it is not used to trade
  const { by: inList, ok, rows } = known(list);
  const nat = inList.get(NATIVE_EVM) || (alias ? inList.get(alias) : null);
  // tokens to look at: our own list first (always shown), then the user's bought tokens, then the route list
  const seen = new Set();
  const tokens = [];
  const add = (t, own) => {
    const k = low(t.address);
    if (k === NATIVE_EVM || k === alias || k === twin || seen.has(k) || !good(k)) return false;
    seen.add(k);
    tokens.push({ ...t, known: own, k });
    return true;
  };
  (chain.tokens || []).forEach((t) => add({ ...t, priceUSD: STABLE.has(t.symbol) ? 1 : null }, true));
  // a bought token takes its name and price from the list when the list has it
  extra.forEach((t) => add({ ...t, ...(inList.get(low(t.address)) || {}) }, true));
  // other official tokens to look at (Robinhood Stock Tokens): shown only when held, read one by one if needed
  scan.forEach((t) => add({ ...t, probe: scan.length <= 25 }, false));
  const light = !pick && rows.length > 0 && max >= ok.length && !(heavy.get(chain.rpc) > Date.now()); // the whole list in a few light questions
  for (const a of pick || held || []) {
    const t = inList.get(a);
    if (t && t.verificationStatus !== 'flagged') add(t, false);
  }
  if (!pick && !light) ok.slice(0, max).forEach((t) => add(t, false));
  // what arrived here and is on no list; one that the list knows takes its name and its price from it, and one that the list calls dangerous stays out
  found.forEach((t) => {
    const l = inList.get(low(t.address));
    if (!l) add({ ...t, found: true, probe: true }, false);
    else if (l.verificationStatus !== 'flagged') add(l, false);
  });
  let partial = false;
  const balances = new Map();
  const read = async (part) => {
    try {
      const raw = await retry((ms) =>
        call(
          chain,
          'eth_call',
          [
            {
              to: chain.multicall || MULTICALL3,
              data: ask(
                part.map((t) => t.k),
                owner
              ),
            },
            'latest',
          ],
          ms
        )
      );
      answers(raw, part.length).forEach((b, j) => {
        if (b !== null) balances.set(part[j].k, b);
      });
    } catch {
      // no Multicall3 (a local test chain) or the endpoint refused the batch: read our own tokens one by one
      for (const t of part.filter((x) => x.known || x.probe)) {
        try {
          const b = await retry((ms) =>
            call(chain, 'eth_call', [{ to: t.address, data: ERC20.encodeFunctionData('balanceOf', [owner]) }, 'latest'], ms)
          );
          balances.set(t.k, BigInt(b === '0x' ? 0 : b));
        } catch {
          partial = true;
        }
      }
      if (part.some((x) => !x.known && !x.probe)) partial = true;
    }
  };
  const refused = []; // what a node does not answer lightly: asked again in the usual way
  const readLight = async (row) => {
    let raw = null;
    try {
      raw = await retry((ms) => call(chain, 'eth_call', [{ data: Light.ask(owner, row) }, 'latest'], ms));
    } catch (e) {
      if (busy(e)) {
        partial = true;
        return;
      }
    }
    let got;
    try {
      got = Light.read(raw, row.list.length);
    } catch {
      refused.push(...row.list);
      if (!fine.has(chain.rpc)) {
        if (heavy.size > 500) heavy.clear();
        heavy.set(chain.rpc, Date.now() + HEAVY);
      }
      return;
    }
    if (fine.size > 500) fine.clear();
    fine.add(chain.rpc);
    for (const [i, b] of got) if (add(row.list[i], false)) balances.set(low(row.list[i].address), b);
  };
  const cut = (l) => {
    const out = [];
    for (let i = 0; i < l.length; i += BATCH) {
      const part = l.slice(i, i + BATCH);
      out.push(() => read(part));
    }
    return out;
  };
  const run = async (work) => {
    const lane = async () => {
      while (work.length && !gone) await work.shift()();
    };
    await Promise.all([lane(), lane(), lane()]);
  }; // three questions on their way at the same time
  await Promise.all([coin, run([...cut(tokens), ...(light ? rows.map((r) => () => readLight(r)) : [])])]);
  if (refused.length) {
    const from = tokens.length;
    refused.forEach((t) => add(t, false));
    await run(cut(tokens.slice(from)));
  }
  const assets = [
    {
      symbol: chain.symbol,
      name: chain.symbol,
      token: null,
      decimals: 18,
      balance: BigInt(await coin).toString(),
      price: nat && nat.priceUSD ? Number(nat.priceUSD) : null,
      known: true,
    },
  ];
  for (const t of tokens) {
    const b = balances.get(t.k);
    if (b === undefined || (b === 0n && !t.known)) continue;
    assets.push({
      symbol: t.symbol,
      name: t.name || t.symbol,
      token: t.address,
      decimals: t.decimals,
      balance: b.toString(),
      price: t.priceUSD ? Number(t.priceUSD) : null,
      known: t.known,
      ...(t.found ? { found: true } : {}),
      ...(t.mine ? { mine: true } : {}),
    });
  }
  // the tokens that count (ours, those of the network, those that were here at the last look) and did not answer: they have not left, nobody knows
  const before = new Set([...(pick || []), ...(held || [])]);
  const missed = tokens.filter((t) => !balances.has(t.k) && (t.known || before.has(t.k))).map((t) => t.k);
  return { assets, partial, missed };
}

async function sol(chain, owner, { call, list = [], extra = [], names = new Map() }) {
  const b = await retry((ms) => call(chain, 'getBalance', [owner, { commitment: 'confirmed' }], ms));
  const nat = list.find((t) => t.address === '11111111111111111111111111111111');
  const assets = [
    {
      symbol: 'SOL',
      name: 'Solana',
      token: null,
      decimals: 9,
      balance: String(b.value),
      price: nat && nat.priceUSD ? Number(nat.priceUSD) : null,
      known: true,
    },
  ];
  const byMint = new Map(list.map((t) => [t.address, t]));
  const mine = new Map(extra.map((t) => [t.address, t]));
  (chain.tokens || []).forEach((t) => {
    if (!byMint.has(t.mint))
      byMint.set(t.mint, { address: t.mint, symbol: t.symbol, decimals: t.decimals, priceUSD: t.symbol === 'USDC' ? 1 : null });
  });
  const sums = new Map();
  let partial = false;
  for (const programId of [SPL, SPL_2022]) {
    try {
      const r = await retry((ms) =>
        call(chain, 'getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }], ms)
      );
      for (const a of r.value || []) {
        const info = a.account.data.parsed.info;
        const m = info.mint;
        const prev = sums.get(m) || { amount: 0n, decimals: info.tokenAmount.decimals };
        prev.amount += BigInt(info.tokenAmount.amount);
        sums.set(m, prev);
      }
    } catch {
      partial = true;
    }
  }
  for (const [mint, s] of sums) {
    if (s.amount === 0n) continue;
    const t = byMint.get(mint);
    const own = mine.get(mint);
    const n = t || own || names.get(mint);
    assets.push({
      symbol: n && n.symbol ? n.symbol : 'Unknown token',
      name: n ? n.name || n.symbol : mint,
      token: mint,
      decimals: s.decimals,
      balance: s.amount.toString(),
      price: t && t.priceUSD ? Number(t.priceUSD) : null,
      known: !!own || (chain.tokens || []).some((x) => x.mint === mint),
      ...(own ? { mine: true } : t ? {} : { found: true }),
    });
  }
  return { assets, partial };
}

module.exports = { evm, sol, MULTICALL3 };
