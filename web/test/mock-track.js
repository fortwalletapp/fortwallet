'use strict';
// Plays the public sources of the wallet tracker (lib/track.js): the transfers of a wallet on several networks, the price of the coins hour by hour, and Solana. The amounts are
// chosen, so that the tests know every result in advance.   node test/mock-track.js <port>
const http = require('node:http');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const A = '0x1111111111111111111111111111111111111111';
const BUSY = '0x2222222222222222222222222222222222222222';
const EMPTY = '0x3333333333333333333333333333333333333333';
const POOR = '0x4444444444444444444444444444444444444444';
const ARB = '0x5555555555555555555555555555555555555555';
const POOL = '0x9999999999999999999999999999999999999999';
const USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const T = (n) => `0x${String(n).repeat(40).slice(0, 40)}`;
let n = 0;
const hash = () => `0x${(n += 1).toString(16).padStart(64, 'a')}`;
const hex = (x, dec) =>
  `0x${BigInt(Math.round(x * 1e6)).toString(16)}`.replace(/^0x/, '') &&
  `0x${((BigInt(Math.round(x * 1e6)) * 10n ** BigInt(dec)) / 1_000_000n).toString(16)}`;
/** one transaction: moves = [[+ or - quantity, token or null for the coin, symbol, decimals]] */
function tx(network, ago, moves, who = A) {
  const h = hash();
  const at = new Date(Date.now() - ago).toISOString();
  return moves.map(([q, token, asset, dec = 18], i) => ({
    network,
    category: token ? 'erc20' : q > 0 ? 'internal' : 'external',
    blockNum: '0x1',
    blockTimestamp: at,
    hash: h,
    from: q > 0 ? POOL : who,
    to: q > 0 ? who : POOL,
    ...(token ? { contractAddress: token } : {}),
    uniqueId: `${h}:${i}`,
    fungible: { rawValue: hex(Math.abs(q), dec), value: Math.abs(q), decimals: dec, asset },
  }));
}
function book() {
  const R = 'robinhood-mainnet';
  const B = 'base-mainnet';
  return [
    ...tx(R, 6 * DAY, [
      [-100, USDG, 'USDG', 6],
      [1000, T('a1'), 'MOON'],
    ]),
    ...tx(R, 5 * DAY, [
      [-500, T('a1'), 'MOON'],
      [0.1, null, 'ETH'],
    ]), // 100 $ in, half sold for 0.1 ETH (200 $), 500 left at 0.4 $ = 200 $: +300 $
    ...tx(R, 4 * DAY, [
      [-0.05, null, 'ETH'],
      [2000, T('b2'), 'RUG'],
    ]), // 100 $ in, worth nothing now: -100 $
    ...tx(B, 3 * DAY, [
      [-50, USDC, 'USDC', 6],
      [50, T('c3'), 'visit claim-now.xyz'],
    ]), // 50 $ in, 60 $ now: +10 $
    ...tx(B, 2 * DAY, [[777, T('d4'), 'GIFT']]),
    ...tx(B, 1.5 * DAY, [
      [-777, T('d4'), 'GIFT'],
      [300, USDC, 'USDC', 6],
    ]), // a gift, sold for 300 $: said apart
    ...tx(B, 0.5 * DAY, [
      [-20, USDC, 'USDC', 6],
      [10, T('e5'), 'USDT'],
    ]), // a copy of a famous name, 20 $ in, 21 $ now
    ...tx(R, 20 * DAY, [
      [-40, USDG, 'USDG', 6],
      [10, T('f6'), 'OLD'],
    ]),
    ...tx(R, 19 * DAY, [
      [-10, T('f6'), 'OLD'],
      [90, USDG, 'USDG', 6],
    ]), // only with 30 days: +50 $
    ...tx(R, 1 * DAY, [
      [-0.2, null, 'ETH'],
      [400, USDG, 'USDG', 6],
    ]), // one money for another: not a trade
  ];
}
const PRICES = { [T('a1')]: [0.4, 1e7], [T('c3')]: [1.2, 1e9], [T('d4')]: [0.1, 1e6], [T('e5')]: [2.1, 1e9], [T('f6')]: [9, 1e6] };
// on Arbitrum, the source does not tell the coins that a contract gives: a sale looks like tokens that leave for nothing. Its node says the rest: 0.08 ETH came back for the first one, nothing for the second one (a transfer to a friend)
const arb = [
  ...tx(
    'arb-mainnet',
    3 * DAY,
    [
      [-0.05, null, 'ETH'],
      [100, T('a7'), 'ARBY'],
    ],
    ARB
  ),
  ...tx('arb-mainnet', 2 * DAY, [[-60, T('a7'), 'ARBY']], ARB),
  ...tx('arb-mainnet', 1 * DAY, [[-40, T('a7'), 'ARBY']], ARB),
].map((t, i) => ({ ...t, blockNum: `0x${(1000 + i).toString(16)}` }));
const E15 = 10n ** 15n;
const FEE = 21n * 10n ** 13n;
const chain = { [arb[2].hash]: [80n * E15, 1002], [arb[3].hash]: [0n, 1003] };
const node = (q) => {
  const [a, b] = q.params;
  if (q.method === 'eth_getTransactionReceipt')
    return chain[a] ? { from: ARB, gasUsed: '0x5208', effectiveGasPrice: `0x${(10n ** 10n).toString(16)}` } : null;
  const [gain, block] = Object.values(chain).find(([, n]) => n === Number(b) || n - 1 === Number(b));
  return `0x${(1000n * E15 + (Number(b) === block ? gain - FEE : 0n)).toString(16)}`;
};
const NO_INNER = ['arb-mainnet', 'opt-mainnet'];
const list = book();
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => {
    body += d;
  });
  req.on('end', () => {
    const send = (s, j) => {
      res.writeHead(s, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(j));
    };
    const u = new URL(req.url, 'http://x');
    const b = body ? JSON.parse(body) : {};
    server.seen.push([req.method, u.pathname, b]);
    if (/^\/products\/[A-Z]+-USD\/candles$/.test(u.pathname)) {
      const step = Number(u.searchParams.get('granularity'));
      const end = Math.floor(Date.now() / 1000 / step) * step;
      return send(
        200,
        Array.from({ length: 200 }, (_, i) => [end - i * step, 2000, 2000, 2000, 2000, 1])
      );
    }
    if (u.pathname === '/prices') return send(200, Object.fromEntries(Object.entries(PRICES).map(([k, [usd, liq]]) => [k, { usd, liq }])));
    if (u.pathname === '/solana')
      return send(200, { jsonrpc: '2.0', id: b.id, result: b.method === 'getSignaturesForAddress' ? [] : null });
    if (u.pathname === '/rpc/arb-mainnet')
      return server.mute
        ? send(429, {})
        : send(
            200,
            b.map((q) => ({ jsonrpc: '2.0', id: q.id, result: node(q) }))
          );
    if (/^\/[\w-]+\/transfers\/by-address$/.test(u.pathname)) {
      if (b.networks.length > 5) return send(400, { error: 'at most 5 networks' });
      if (b.address === ARB) {
        const no = b.category.includes('internal') ? b.networks.filter((x) => NO_INNER.includes(x)) : [];
        return send(200, {
          transfers: arb.filter((t) => b.networks.includes(t.network)),
          pageKey: null,
          ...(no.length
            ? { error: { message: 'x', partialErrors: no.map((network) => ({ network, state: 'unsupported', message: 'internal' })) } }
            : {}),
        });
      }
      if (server.down) return send(server.down, { error: 'down' });
      const from = Date.parse(b.fromTimestamp);
      if (b.address === EMPTY) return send(200, { transfers: [], pageKey: null });
      if (b.address === BUSY) {
        const k = Number(b.pageKey || 0);
        if (!b.networks.includes('robinhood-mainnet')) return send(200, { transfers: [], pageKey: null });
        return send(200, {
          transfers: Array.from({ length: 500 }, (_, i) =>
            tx(
              'robinhood-mainnet',
              (k * 500 + i + 1) * 60_000,
              [
                [-1, USDG, 'USDG', 6],
                [2, T('a1'), 'MOON'],
              ],
              BUSY
            )
          ).flat(),
          pageKey: String(k + 1),
        });
      }
      if (b.address === POOR)
        return send(200, {
          transfers: [],
          pageKey: null,
          error: {
            message: 'x',
            partialErrors: b.networks.filter((x) => x === 'base-mainnet').map((network) => ({ network, state: 'error' })),
          },
        });
      return send(200, {
        transfers:
          b.address === A
            ? list
                .filter((t) => b.networks.includes(t.network) && Date.parse(t.blockTimestamp) >= from)
                .sort((x, y) => (x.blockTimestamp < y.blockTimestamp ? 1 : -1))
            : [],
        pageKey: null,
      });
    }
    return send(404, { error: 'nothing' });
  });
});
server.seen = [];
server.down = 0;
server.mute = false;
module.exports = { server, A, BUSY, EMPTY, POOR, ARB, T, PRICES, USDG, USDC, tx };
if (require.main === module) server.listen(Number(process.argv[2]) || 8887, '127.0.0.1');
