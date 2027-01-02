'use strict';
// The hands of the token bots that trade with real money: they ask the network, sign, send and wait. They know the contract of the pockets (evm/src/FortTrader.sol) and nothing of the decisions.
//   - Each bot has a small wallet of its own on each network, made from one secret of this server and the number of the bot. This wallet holds a little coin for the network fees, and each trade pays them
//     back. What it may do with the money of a pocket is written in the contract that its owner signed: buy for so much, for so much a day, and sell.
//   - Before a purchase, the contract plays it and the sale of all of it in one question to the network. A token that cannot be sold again is not bought, nor one that keeps a part that is too large.
//   - One question, then the trade leaves: a purchase is in the network about a second after the decision, except on Ethereum, where a block lasts twelve. There, it goes through a door that does not show it
//     to everybody before it is done (QUIET): programs live from buying just before the others.
//   - Every trade says the least that it accepts. The network refuses it below.
const crypto = require('node:crypto');
const { Interface, Transaction, Wallet } = require('ethers');
const P = require('../../public/js/tradepocket');
const { tuple } = require('./ways');
const I = new Interface(P.ABI);
const SEC = 1000;
const LIFE = 75;
/* seconds that a trade stays valid */ const CUT = 200n;
const hex = (n) => `0x${BigInt(n).toString(16)}`;
const low = (a) => String(a || '').toLowerCase();
const min = (a, b) => (a < b ? a : b);
const max = (a, b) => (a > b ? a : b);
const QUIET = { 1: ['https://rpc.mevblocker.io/fast', 'https://rpc.flashbots.net/fast'] };
/** how often one looks whether it is done, and how long one waits */ const PACE = { 1: [1500, 75], 8453: [450, 30], 4663: [220, 25] };
const stop = (why, more = {}) => Object.assign(new Error(why), { why, ...more });
/** the error of the contract inside what a node answers, whatever its way to say it: { name, args } or null */
function told(e) {
  const r = e && e.rpc;
  const l = r
    ? [
        r.data,
        r.data && r.data.data,
        r.data && r.data.originalError && r.data.originalError.data,
        r.data && r.data.result,
        /0x[0-9a-f]{8,}/i.exec(String(r.message || '')),
      ]
    : [];
  for (const x of l.flat()) {
    if (typeof x !== 'string' || !/^(Reverted )?0x[0-9a-f]{8}/i.test(x)) continue;
    try {
      const y = I.parseError(x.replace(/^Reverted /, ''));
      if (y) return { name: y.name, args: y.args };
    } catch {
      /* another contract's error */
    }
  }
  return null;
}

function makeHands({
  call,
  send,
  chainById,
  seed /* 32 bytes, hex */,
  now = () => Date.now(),
  log = () => {},
  quiet = QUIET,
  pace = PACE,
  fetchImpl = fetch,
  nap = (ms) =>
    new Promise((r) => {
      setTimeout(r, ms);
    }),
}) {
  const ask = (id, method, params, ms = 8000) => {
    const c = chainById(id);
    if (!c) throw stop('network');
    return call(c, method, params, ms);
  };
  /** the wallet of a bot. no: another number when its owner wants another key */ const keyOf = (bot, no = 1) =>
    new Wallet(
      `0x${crypto
        .createHmac('sha256', Buffer.from(String(seed).replace(/^0x/, ''), 'hex'))
        .update(`fort-wallet token bot|${bot}|${no}`)
        .digest('hex')}`
    );
  const read = async (id, to, fn, args = [], from = undefined, tag = 'latest') => {
    try {
      const r = await ask(id, 'eth_call', [{ ...(from ? { from } : {}), to, data: I.encodeFunctionData(fn, args) }, tag]);
      const d = I.decodeFunctionResult(fn, r);
      return d.length === 1 ? d[0] : d;
    } catch (e) {
      const t = told(e);
      if (t) throw stop(t.name, { args: t.args });
      throw e.rpc && !e.transport ? stop('refused', { detail: e.message }) : stop('silent', { detail: e.message });
    }
  };
  /** what a pocket says of itself, in a block whose number is known: an answer from before our last trade is then recognised. { owner, bot, until, stopped, each, day, fee, spent, coin, held: [..], slot } */
  async function look(id, pocket, tokens = []) {
    const slot = Number(
      await ask(id, 'eth_blockNumber', []).catch((e) => {
        throw stop('silent', { detail: e.message });
      })
    );
    const see = () => read(id, pocket, 'look', [tokens], undefined, `0x${slot.toString(16)}`);
    const r = await see().catch(async (e) => {
      if (e.why !== 'refused') throw e;
      await nap(600);
      /* this node may not have that block yet */ return see();
    });
    return {
      slot,
      owner: low(r.owner_),
      bot: low(r.bot_),
      until: Number(r.until_),
      stopped: r.stopped_,
      each: r.limits[0],
      day: r.limits[1],
      fee: r.limits[2],
      spent: r.spent_,
      coin: r.coin,
      held: [...r.held],
    };
  }
  const balance = async (id, a) => BigInt(await ask(id, 'eth_getBalance', [a, 'latest']));

  // ---------------- the price of the network, a second old at most ----------------
  const air = new Map();
  async function gas(id, tip = 1) {
    const h = air.get(id);
    let v = h && now() - h.at < 1500 ? h.v : null;
    if (!v) {
      const [b, t] = await Promise.all([
        ask(id, 'eth_getBlockByNumber', ['latest', false]),
        ask(id, 'eth_maxPriorityFeePerGas', []).catch(() => null),
      ]);
      const base = BigInt((b && b.baseFeePerGas) || 0);
      v = { base, tip: t ? BigInt(t) : 1_000_000_000n };
      air.set(id, { at: now(), v });
    }
    const extra = (v.tip * [10n, 15n, 30n][tip]) / 10n;
    return { base: v.base, tip: extra, most: v.base * 2n + extra, price: v.base + extra };
  }

  // ---------------- one trade after the other for each wallet: its transactions carry numbers that follow each other ----------------
  const lanes = new Map();
  const mine = new Map();
  const lane = (k, job) => {
    const p = (lanes.get(k) || Promise.resolve()).then(job, job);
    const end = p.catch(() => {});
    lanes.set(k, end);
    end.then(() => {
      if (lanes.get(k) === end) lanes.delete(k);
    });
    return p;
  };
  /** signs and sends. before(hash, raw) is called once it is signed, before it leaves. -> { hash, raw, nonce } */
  async function shoot(id, w, { to, data, value = 0n }, { units, g, before = () => {}, open = false /* seen by everybody at once */ }) {
    const c = chainById(id);
    const k = `${id}|${w.address}`;
    const count = Number(await ask(id, 'eth_getTransactionCount', [w.address, 'pending']));
    const m = mine.get(k);
    const nonce = m && now() - m.at < 60 * SEC && m.n > count ? m.n : count;
    const raw = await w.signTransaction({
      type: 2,
      chainId: id,
      nonce,
      to,
      data,
      value,
      gasLimit: units,
      maxFeePerGas: g.most,
      maxPriorityFeePerGas: g.tip,
    });
    const { hash } = Transaction.from(raw);
    before(hash, raw);
    mine.set(k, { n: nonce + 1, at: now() });
    const doors = open ? [] : quiet[id] || [];
    let left = false;
    for (const d of doors) {
      try {
        const r = await fetchImpl(d, {
          method: 'POST',
          signal: AbortSignal.timeout(5000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] }),
        });
        const j = await r.json();
        if (j && j.result) {
          left = true;
          break;
        }
        log('door', d, (j.error || {}).message);
      } catch (e) {
        log('door', d, e.message);
      }
    }
    if (!left) {
      try {
        await send(c, 'eth_sendRawTransaction', [raw], hash);
      } catch (e) {
        if (!e.unsure) {
          mine.delete(k);
          throw stop('refused', { hash, detail: e.message });
        }
      }
    }
    return { hash, raw, nonce, hidden: left };
  }
  /** the receipt, or null when nobody has one after that long */ async function wait(id, hash, secs = null) {
    const [each, most] = pace[id] || [1000, 40];
    const end = now() + (secs ?? most) * SEC;
    for (;;) {
      const r = await ask(id, 'eth_getTransactionReceipt', [hash], 6000).catch(() => null);
      if (r && r.blockNumber) return r;
      if (now() > end) return null;
      await nap(each);
    }
  }
  /** Is it sure that this trade did not happen, and never will? Its last second is behind the network itself, which has no receipt of it. Throws when nobody answers: silence is not a no.
   *  at: when it was signed */
  async function over(id, hash, { at }) {
    const b = await ask(id, 'eth_getBlockByNumber', ['latest', false]);
    if (!b || Number(b.timestamp) * SEC <= at + (LIFE + 30) * SEC) return false;
    return !(await ask(id, 'eth_getTransactionReceipt', [hash], 6000));
  }
  /** what a trade did, read in its receipt: { ok, token, paid or amount, got, fee, gas: what the wallet of the bot paid } */
  function result(r, pocket) {
    const spent = BigInt(r.gasUsed || 0) * BigInt(r.effectiveGasPrice || 0) + BigInt(r.l1Fee || 0);
    const ok = r.status === '0x1';
    for (const l of ok ? r.logs || [] : []) {
      if (low(l.address) !== low(pocket)) continue;
      try {
        const e = I.parseLog(l);
        if (e && e.name === 'Bought')
          return {
            ok,
            kind: 'buy',
            token: low(e.args.token),
            paid: e.args.paid,
            got: e.args.got,
            fee: e.args.fee,
            gas: spent,
            slot: Number(r.blockNumber),
          };
        if (e && e.name === 'Sold')
          return {
            ok,
            kind: 'sell',
            token: low(e.args.token),
            amount: e.args.amount,
            got: e.args.got,
            fee: e.args.fee,
            gas: spent,
            slot: Number(r.blockNumber),
          };
      } catch {
        /* another event */
      }
    }
    return { ok: false, gas: spent };
  }

  /** what the pocket gives back for the network: what this trade costs, and a part of what is missing in the wallet of the bot. have: what it holds; full: what it should hold */
  function refund(units, g, have, full, most) {
    const cost = units * g.price;
    return min(cost + cost / 8n + (have < full ? (full - have) / 3n : 0n), most);
  }
  /** how much coin the wallet of a bot needs for a trade: the network asks for the worst price before it takes the real one */ const needs =
    (units, g) => units * g.most + (units * g.most) / 20n;
  const deadline = () => Math.floor(now() / 1000) + LIFE;

  /** a purchase. ways: the candidates (ways.js); amount: coin, our part included; floor: the fewest tokens by the price of the decision; slack: how far below the answer of the network one accepts to go;
   *  lose: the most that a purchase and its sale may lose, in parts of one; feeMost: the limit of the contract. Throws { why }. -> { hash, want, loss, way, back, done: a promise of its result } */
  const buy = ({
    id,
    pocket,
    w,
    ways,
    token,
    amount,
    floor = 0n,
    slack = 0.02,
    lose = 0.15,
    tip = 1,
    feeMost,
    full = 0n,
    before = () => {},
    open = false,
  }) =>
    lane(`${id}|${w.address}`, async () => {
      const net = amount - amount / CUT;
      let pick = null;
      let bad = 'way';
      const guess = ways[0]
        ? ask(
            id,
            'eth_estimateGas',
            [{ from: w.address, to: pocket, data: I.encodeFunctionData('buy', [tuple(ways[0].way), amount, 1n, 0n, deadline()]) }],
            9000
          )
            .then(BigInt)
            .catch((e) => e)
        : null;
      const [g, have] = await Promise.all([gas(id, tip), balance(id, w.address)]).catch((e) => {
        throw stop('silent', { detail: e.message });
      });
      let detail = null;
      for (const x of ways) {
        try {
          await read(id, pocket, 'rehearse', [tuple(x.way), tuple(x.back), net], w.address);
        } catch (e) {
          if (e.why !== 'Rehearsed') detail = `${e.why} ${e.detail || ''}`;
          if (e.why === 'Rehearsed') {
            pick = { ...x, got: e.args.got, back_: e.args.back, first: x === ways[0] };
            break;
          }
          bad =
            e.why === 'silent'
              ? 'silent'
              : e.why === 'NotAllowed' || e.why === 'IsStopped' || e.why === 'TooLate'
                ? e.why
                : pick
                  ? bad
                  : 'trap';
          if (e.why === 'silent') break;
        }
      }
      if (!pick) throw stop(bad, { detail });
      const loss = 1 - Number((pick.back_ * 1_000_000n) / net) / 1e6;
      if (loss > lose) throw stop('tax', { loss });
      const least = max(floor, (pick.got * BigInt(Math.round((1 - slack) * 1e6))) / 1_000_000n);
      if (pick.got < floor || least === 0n) throw stop('slip');
      let units = pick.first ? await guess : null;
      if (!(typeof units === 'bigint')) {
        const t = units ? told(units) : null;
        if (t && t.name !== 'TransferFailed' && t.name !== 'TooLittle') throw stop(t.name);
        units = await ask(
          id,
          'eth_estimateGas',
          [{ from: w.address, to: pocket, data: I.encodeFunctionData('buy', [tuple(pick.way), amount, 1n, 0n, deadline()]) }],
          9000
        )
          .then(BigInt)
          .catch((e) => {
            const y = told(e);
            throw stop(y ? y.name : 'refused', { detail: e.message });
          });
      }
      units = (units * 13n) / 10n + 40_000n;
      if (have < needs(units, g)) throw stop('fuel', { have, need: needs(units, g) });
      const fee = refund(units, g, have, full, feeMost);
      const data = I.encodeFunctionData('buy', [tuple(pick.way), amount, least, fee, deadline()]);
      const s = await shoot(
        id,
        w,
        { to: pocket, data },
        { units, g, before: (h, r) => before(h, r, { back: pick.back }) /* how it is sold again, known even if we stop right here */, open }
      );
      log('buy', id, token, s.hash, s.hidden ? 'hidden' : 'open');
      return { ...s, want: pick.got, loss, way: pick.way, back: pick.back };
    });
  /** a sale. amount: tokens, or null for all. slack as above */
  const sell = ({ id, pocket, w, back, token, amount = null, slack = 0.05, tip = 1, feeMost, full = 0n, before, open = false }) =>
    lane(`${id}|${w.address}`, async () => {
      const n = amount === null ? (1n << 256n) - 1n : amount;
      const plain = [tuple(back), token, n, 1n, 0n, deadline()];
      const [want, units0, g, have] = await Promise.all([
        read(id, pocket, 'sell', plain, w.address),
        ask(id, 'eth_estimateGas', [{ from: w.address, to: pocket, data: I.encodeFunctionData('sell', plain) }], 9000)
          .then(BigInt)
          .catch((e) => e),
        gas(id, tip),
        balance(id, w.address),
      ]);
      if (typeof units0 !== 'bigint') {
        const t = told(units0);
        throw stop(t ? t.name : 'refused', { detail: units0.message });
      }
      const units = (units0 * 13n) / 10n + 40_000n;
      if (have < needs(units, g)) throw stop('fuel', { have, need: needs(units, g) });
      const mineNow = want - want / CUT;
      const fee = min(refund(units, g, have, full, feeMost), mineNow / 2n);
      const least = max(1n, (want * BigInt(Math.round((1 - slack) * 1e6))) / 1_000_000n);
      const s = await shoot(
        id,
        w,
        { to: pocket, data: I.encodeFunctionData('sell', [tuple(back), token, n, least, fee, deadline()]) },
        { units, g, before, open }
      );
      log('sell', id, token, s.hash);
      return { ...s, want };
    });
  /** the same signed trade again, in front of everybody: a hidden door did not carry it */ const again = (id, raw) =>
    ask(id, 'eth_sendRawTransaction', [raw]).catch(() => null);
  /** the coin that is left in the wallet of a bot, for its owner. null when it is too little to travel */
  const sweep = (id, w, to) =>
    lane(`${id}|${w.address}`, async () => {
      const [g, have] = await Promise.all([gas(id, 1), balance(id, w.address)]);
      const units = id === 4663 ? 60_000n : 21_000n;
      const keep = needs(units, g) + (id === 8453 ? 20_000_000_000n : 0n);
      if (have <= keep * 2n) return null;
      return shoot(id, w, { to, data: '0x', value: have - keep }, { units, g, open: true });
    });
  return { keyOf, look, balance, gas, buy, sell, wait, over, result, again, sweep, read, refund };
}
module.exports = { makeHands, told, QUIET, I };
