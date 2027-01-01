'use strict';
// One door to Alchemy for the whole site. Its free plan gives 30 million units a month and answers 300 of them a second: what comes faster is refused (first refusals on 1 January 2027, a few hours after
// the search for bundles began to ask who paid each wallet). Here each question takes its turn just below that pace: it waits a moment instead of being refused, and nobody has to pay for a larger plan.
//   - It is a `fetch` like the other one. An address that is not Alchemy's goes straight through.
//   - Refused all the same (another program uses the same key): everybody waits a second, and the question is asked again.
// ALCHEMY_RATE in web/.env: the units a second of the plan of the owner, when it is another one.
const HOST = /^https:\/\/(?:[a-z0-9-]+\.)?g\.alchemy\.com\//i;
/** what a question costs, from their price list. What it does not name costs the middle of it */
const COST = {
  eth_chainId: 0,
  eth_blockNumber: 10,
  eth_getBalance: 20,
  eth_getCode: 20,
  eth_getTransactionCount: 20,
  eth_getTransactionByHash: 20,
  eth_getTransactionReceipt: 20,
  eth_getBlockByNumber: 20,
  eth_gasPrice: 20,
  eth_call: 26,
  eth_getLogs: 60,
  alchemy_getTokenBalances: 20,
  alchemy_getAssetTransfers: 120,
  getTransaction: 40,
  getSignaturesForAddress: 40,
  getTokenAccountsByOwner: 10,
  getTokenLargestAccounts: 20,
};
const MIDDLE = 30;
const DATA = 60; /* one page of their list of transfers, which has a count of its own */
function costOf(url, body) {
  if (/\/data\/v\d\//.test(url)) return DATA;
  let j = null;
  try {
    j = JSON.parse(body);
  } catch {
    return MIDDLE;
  }
  return [j].flat().reduce((n, x) => n + ((x && COST[x.method]) ?? MIDDLE), 0);
}

function makeDoor({
  fetchImpl = (...a) => fetch(...a),
  rate = 250,
  now = () => Date.now(),
  later = (f, ms) => {
    const t = setTimeout(f, ms);
    if (t.unref) t.unref();
    return t;
  },
  most = 600,
} = {}) {
  let left = rate;
  let at = now();
  const line = [];
  let set = false;
  const sums = { asked: 0, units: 0, waited: 0, refused: 0 };
  function go() {
    set = false;
    const t = now();
    left = Math.min(rate, left + (Math.max(0, t - at) / 1000) * rate);
    at = t;
    while (line.length) {
      const need = Math.min(line[0].cost, rate);
      if (left < need) {
        set = true;
        later(go, Math.ceil(((need - left) / rate) * 1000) + 1);
        return;
      }
      const x = line.shift();
      left -= x.cost;
      sums.units += x.cost;
      if (t > x.at + 5) sums.waited += 1;
      x.ok();
    }
  }
  /** resolves when it is the turn of a question of this cost */
  const turn = (cost) =>
    new Promise((ok, no) => {
      if (line.length >= most) {
        no(new Error('too many questions wait for Alchemy'));
        return;
      }
      line.push({ cost, ok, at: now() });
      if (!set) go();
    });
  async function door(url, init = {}) {
    if (!HOST.test(String(url))) return fetchImpl(url, init);
    const cost = costOf(String(url), init.body);
    sums.asked += 1;
    for (let k = 0; ; k += 1) {
      await turn(cost);
      const r = await fetchImpl(url, init);
      if (r.status !== 429) return r;
      sums.refused += 1;
      left = Math.min(left, 0) - rate;
      /* a second of silence for everybody */ if (k >= 2) return r;
    }
  }
  return Object.assign(door, { sums: () => ({ ...sums, waiting: line.length, rate }) });
}
const asked = Number(process.env.ALCHEMY_RATE);
const door = makeDoor({ rate: asked >= 50 && asked <= 100_000 ? asked : 250 });
module.exports = { makeDoor, costOf, HOST, door };
