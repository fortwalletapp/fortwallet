'use strict';
// Plays the public sources of the trading pages (lib/market): DexScreener, GeckoTerminal, GMGN, Coinbase, and the pools of Robinhood Chain on their blockchain. The numbers are chosen, so
// that the tests know every result in advance. With a port, the whole site runs on it with people who show their trades (test/e2e_market.py):   node test/mock-market.js <port> [db]
const http = require('node:http');
const { AbiCoder, zeroPadValue, toBeHex, id: hashOf } = require('ethers');
const { EVENTS } = require('../lib/market/chain');
const coder = AbiCoder.defaultAbiCoder();
const Q96 = 2n ** 96n;
const pad = (a) => zeroPadValue(a, 32);
const WETH = '0x0bd7d308f8e1639fab988df18a8011f41eacad73';
const USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const MANAGER = '0x8366a39cc670b4001a1121b8f6a443a643e40951';
const A = (x) => `0x${x.repeat(40).slice(0, 40)}`;
const MOVED = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const NOBODY = `0x${'0'.repeat(40)}`;
const LOCK = '0xd0f7d8c6e9f6d80c297bebe4f7fd1b9c8125c32f';
const MOON = A('a1');
const DOLL = A('0b2');
const FOUR = A('c4');
const SOLT = 'So1MockTokenMockTokenMockTokenMockTokenMoc1'.slice(0, 43);
const ETH = 2000;
const MS = 118;
const POOL = { [MOON]: A('d1'), [DOLL]: A('d2'), [FOUR]: `0x${'e4'.repeat(32)}` };

/** a small blockchain: blocks every 118 ms up to now, and the exchanges that a test writes */
function makeNode(now) {
  const zero = now() - 5 * 86_400_000;
  const blockAt = (t) => Math.max(1, Math.floor((t - zero) / MS));
  const head = () => blockAt(now());
  const logs = [];
  let k = 0;
  const node = { asked: [], broken: 0, wide: 10_000_000, logs, txs: new Map(), code: new Map(), count: new Map(), held: new Map() };
  const sqrt = (p) => (BigInt(Math.round(Math.sqrt(p) * 2 ** 48)) * Q96) / 2n ** 48n;
  const wei = (x) => BigInt(Math.round(x * 1e9)) * 10n ** 9n;
  /** someone buys (or sells) n tokens at a price in the money of the pool: v3 for MOON (the token is first), v2 for DOLL (against a dollar, the token is second), v4 for FOUR (against the coin) */
  node.trade = (token, t, sell, n, px) => {
    k += 1;
    const b = blockAt(t);
    const hash = toBeHex(k, 32);
    const q = n * px;
    let l;
    if (token === MOON)
      l = {
        address: POOL[MOON],
        topics: [EVENTS.v3, pad(A('9')), pad(A('9'))],
        data: coder.encode(
          ['int256', 'int256', 'uint160', 'uint128', 'int24'],
          [sell ? wei(n) : -wei(n), sell ? -wei(q) : wei(q), sqrt(px), 1, 0]
        ),
      };
    else if (token === DOLL) {
      const d = BigInt(Math.round(q * 1e6));
      l = {
        address: POOL[DOLL],
        topics: [EVENTS.v2, pad(A('9')), pad(A('9'))],
        data: coder.encode(['uint256', 'uint256', 'uint256', 'uint256'], sell ? [0, wei(n), d, 0] : [d, 0, 0, wei(n)]),
      };
    } else
      l = {
        address: MANAGER,
        topics: [EVENTS.v4, POOL[FOUR], pad(A('9'))],
        data: coder.encode(
          ['int128', 'int128', 'uint160', 'uint128', 'int24', 'uint24'],
          [sell ? wei(q) : -wei(q), sell ? -wei(n) : wei(n), sqrt(1 / px), 1, 0, 3000]
        ),
      }; // the coin is first there
    logs.push({ ...l, blockNumber: toBeHex(b), transactionHash: hash, removed: false });
    return hash;
  };
  /** tokens that go from a wallet to another one. how: 'swap' (against money), 'put' or 'take' (in a market, or out of it); by: who sends the transaction; to0: the contract that it calls; input: what is written in the call */
  node.move = (token, t, from, to, n, { how = '', by = from === NOBODY ? to : from, to0 = token, input = '0x', hash } = {}) => {
    k += 1;
    const h = hash || toBeHex(k, 32);
    const b = toBeHex(blockAt(t));
    const base = { blockNumber: b, transactionHash: h, removed: false, logIndex: toBeHex(logs.length) };
    logs.push({ ...base, address: token, topics: [MOVED, pad(from), pad(to)], data: toBeHex(wei(n), 32) });
    if (how === 'swap') logs.push({ ...base, address: A('dd'), topics: [EVENTS.v3, pad(A('9')), pad(A('9'))], data: '0x' });
    if (how === 'put' || how === 'take')
      logs.push({
        ...base,
        address: MANAGER,
        topics: [hashOf('ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)'), `0x${'e4'.repeat(32)}`, pad(A('9'))],
        data: coder.encode(['int24', 'int24', 'int256', 'bytes32'], [-100, 100, how === 'put' ? 5n : -5n, `0x${'0'.repeat(64)}`]),
      });
    if (!node.txs.has(h)) node.txs.set(h, { hash: h, from: by, to: to0, input, blockNumber: b });
    const h_ = (w, d) => node.held.set(`${token}|${w}`, (node.held.get(`${token}|${w}`) || 0n) + d);
    if (from !== NOBODY) h_(from, -wei(n));
    h_(to, wei(n));
    return h;
  };
  node.call = async (c, method, p) => {
    node.asked.push([method, p]);
    if (node.broken) throw new Error('down');
    if (method === 'eth_getBlockByNumber') {
      const n = p[0] === 'latest' ? head() : Number(p[0]);
      return { number: toBeHex(n), timestamp: toBeHex(Math.floor((zero + n * MS) / 1000)) };
    }
    if (method === 'eth_getLogs') {
      const f = p[0];
      const a = Number(f.fromBlock);
      const b = Number(f.toBlock);
      if (b - a > node.wide) throw new Error('too wide');
      if (f.topics[0] === '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438' && f.topics[1] === POOL[FOUR]) {
        const born = blockAt(now() - 2 * 86_400_000);
        return born >= a && born <= b
          ? [{ topics: [f.topics[0], POOL[FOUR], pad(A('0')), pad(FOUR)], blockNumber: toBeHex(born), data: '0x' }]
          : [];
      }
      return logs.filter(
        (l) =>
          l.address === f.address.toLowerCase() &&
          [f.topics[0]].flat().includes(l.topics[0]) &&
          f.topics.every((x, i) => !i || !x || l.topics[i] === x) &&
          Number(l.blockNumber) >= a &&
          Number(l.blockNumber) <= b
      );
    }
    if (method === 'eth_blockNumber') return toBeHex(head());
    if (method === 'eth_getTransactionByHash') return node.txs.get(p[0]) || null;
    if (method === 'eth_getTransactionReceipt') return { status: '0x1', logs: logs.filter((l) => l.transactionHash === p[0]) };
    if (method === 'eth_getTransactionCount') return toBeHex(node.count.get(p[0].toLowerCase()) || 3);
    if (method === 'eth_getCode') return node.code.get(p[0].toLowerCase()) || '0x';
    if (method === 'eth_call') {
      const { to, data } = p[0];
      const at = to.toLowerCase();
      if (data === '0x18160ddd') return pad(toBeHex(wei(node.supply || 1_000_000_000)));
      if (data.startsWith('0x70a08231')) return pad(toBeHex(node.held.get(`${at}|0x${data.slice(-40)}`) || 0n));
      if (data === '0x0dfe1681') return at === POOL[MOON] ? pad(MOON) : at === POOL[DOLL] ? pad(USDG) : '0x';
      if (data === '0xd21220a7') return at === POOL[MOON] ? pad(WETH) : at === POOL[DOLL] ? pad(DOLL) : '0x';
      if (data === '0x313ce567') return pad(at === USDG ? '0x06' : '0x12');
    }
    return null;
  };
  return node;
}

const pair = (chainId, a, s, n, o = {}) => ({
  chainId,
  dexId: 'uniswap',
  labels: ['v3'],
  pairAddress: o.pool || A('77'),
  baseToken: { address: a, symbol: s, name: n },
  quoteToken: { address: WETH, symbol: 'WETH' },
  priceUsd: String(o.usd || 1),
  txns: { h24: { buys: 120, sells: 80 } },
  volume: { h24: o.vol || 90_000, h6: 4000, h1: 900, m5: 30 },
  priceChange: { m5: 1, h1: 2.5, h6: -4, h24: 12 },
  liquidity: { usd: o.liq || 50_000 },
  fdv: o.cap || 2_000_000,
  marketCap: o.cap || 2_000_000,
  pairCreatedAt: o.born || Date.now() - 3 * 86_400_000,
  info: o.info,
});
/** what DexScreener knows. Several of them must never be in a list */
function dex() {
  return [
    pair('robinhood', MOON, 'MOON', 'Moon Cat', {
      pool: POOL[MOON],
      usd: 0.0002,
      cap: 200_000,
      liq: 30_000,
      info: {
        imageUrl: 'https://cdn.dexscreener.com/cms/images/moon',
        websites: [{ url: 'https://moon.example' }, { url: 'javascript:alert(1)' }],
        socials: [
          { type: 'twitter', url: 'https://x.com/moon' },
          { type: 'telegram', url: 'http://t.me/moon' },
        ],
      },
    }),
    pair('robinhood', DOLL, 'DOLL', 'Doll', { pool: POOL[DOLL], usd: 0.5, cap: 500_000 }),
    pair('robinhood', FOUR, 'FOUR', 'Four', { pool: POOL[FOUR], usd: 0.01 }),
    pair('robinhood', A('1a'), 'SCAM', 'claim at usd-gift.xyz'),
    pair('robinhood', A('1b'), 'USDC', 'USD Coin'),
    pair('robinhood', A('1c'), 'THIN', 'Thin', { liq: 900 }),
    pair('base', A('2a'), 'BASED', 'Based', { usd: 3, liq: 400_000, vol: 700_000 }),
    pair('base', A('2b'), 'MOON', 'Moon copy', { usd: 1, liq: 90_000 }),
    pair('solana', SOLT, 'WIFF', 'wiff', { usd: 0.02, liq: 80_000, vol: 200_000 }),
    pair('dogechain', A('5a'), 'MOON', 'elsewhere'),
  ];
}
function makeMock({ node = null, now = () => Date.now() } = {}) {
  const list = dex();
  const m = { asked: [], key: 'good-key-123456', down: {}, slow: 0, busy: 0, node, list };
  const step = (s) => Math.floor(now() / 1000 / s) * s;
  const rows = (id) => list.filter((p) => p.chainId === id);
  const gecko = (id) => {
    const l = rows(id);
    return {
      data: l.map((p) => ({
        attributes: {
          base_token_price_usd: p.priceUsd,
          fdv_usd: p.fdv,
          market_cap_usd: null,
          reserve_in_usd: p.liquidity.usd,
          volume_usd: { h24: p.volume.h24 },
          price_change_percentage: { h1: '2.5', h24: '12' },
          transactions: { h24: { buys: 120, sells: 80 } },
          pool_created_at: new Date(p.pairCreatedAt).toISOString(),
        },
        relationships: { base_token: { data: { id: `${id}_${p.baseToken.address}` } } },
      })),
      included: l.map((p) => ({
        type: 'token',
        id: `${id}_${p.baseToken.address}`,
        attributes: {
          address: p.baseToken.address,
          symbol: p.baseToken.symbol,
          name: p.baseToken.name,
          image_url: 'https://assets.geckoterminal.com/x.png',
        },
      })),
    };
  };
  /** (address, headers) -> [status, body] */
  m.answer = (url, headers = {}) => {
    const u = new URL(url);
    const p = u.pathname;
    m.asked.push(p + u.search);
    const off = (k) => m.down[k];
    let x;
    if ((x = /^\/tokens\/v1\/([a-z]+)\/(.+)$/.exec(p))) {
      if (off('dex')) return [500, {}];
      const want = x[2].split(',');
      return [
        200,
        list.filter(
          (y) => y.chainId === x[1] && want.some((w) => w === y.baseToken.address || w.toLowerCase() === y.baseToken.address.toLowerCase())
        ),
      ];
    }
    if (p === '/latest/dex/search') {
      const w = u.searchParams.get('q').toLowerCase().replace(/^\$/, '');
      return [200, { pairs: list.filter((y) => `${y.baseToken.symbol} ${y.baseToken.name}`.toLowerCase().includes(w)) }];
    }
    if ((x = /^\/latest\/dex\/tokens\/(.+)$/.exec(p)))
      return [200, { pairs: list.filter((y) => y.baseToken.address.toLowerCase() === x[1].toLowerCase()) }];
    if ((x = /^\/api\/v2\/networks\/(\w+)\/(trending_pools|new_pools|pools)$/.exec(p))) {
      if (off('gecko')) return [500, {}];
      if (m.busy > 0) {
        m.busy -= 1;
        return [429, {}];
      }
      return [200, gecko({ eth: 'ethereum' }[x[1]] || x[1])];
    }
    if ((x = /^\/api\/v2\/networks\/(\w+)\/pools\/(\w+)\/ohlcv\/(\w+)$/.exec(p))) {
      if (off('gecko')) return [500, {}];
      const s = { minute: 60, hour: 3600, day: 86_400 }[x[3]] * Number(u.searchParams.get('aggregate'));
      const end = Number(u.searchParams.get('before_timestamp')) || step(s) + s;
      return [
        200,
        {
          data: {
            attributes: {
              ohlcv_list: Array.from({ length: 60 }, (_, i) => {
                const t = Math.floor(end / s) * s - (i + 1) * s;
                const v = 3 + Math.sin(i / 5);
                return [t, v, v * 1.02, v * 0.98, v * 1.01, 1000 + i];
              }),
            },
          },
        },
      ];
    }
    // the launchpads: how far each token is on its curve, and what one knows of its maker. m.left: Map address -> { g: 0 to 100, at, pool }
    const pads = (a) => {
      const l = m.left && m.left.get(a);
      return l
        ? {
            graduation_percentage: l.g,
            completed: !!l.at,
            completed_at: l.at ? new Date(l.at).toISOString() : null,
            migrated_destination_pool_address: l.pool || null,
          }
        : undefined;
    };
    if ((x = /^\/api\/v2\/networks\/(\w+)\/tokens\/multi\/(.+)$/.exec(p))) {
      if (off('gecko')) return [500, {}];
      return [
        200,
        {
          data: x[2]
            .split(',')
            .map((a) => ({
              attributes: { address: a, normalized_total_supply: '1000000.0', ...(pads(a) ? { launchpad_details: pads(a) } : {}) },
            })),
        },
      ];
    }
    if ((x = /^\/api\/v2\/networks\/(\w+)\/tokens\/(\w+)\/info$/.exec(p))) {
      if (off('gecko')) return [500, {}];
      const i = (m.info && m.info.get(x[2])) || {};
      return [
        200,
        {
          data: {
            attributes: {
              address: x[2],
              gt_category_ids: i.cats || [],
              developer_address: i.dev || null,
              mint_authority: i.mint || null,
              freeze_authority: i.freeze || null,
              holders: { count: 68, distribution_percentage: { top_10: '41.5' } },
              ...(pads(x[2]) ? { launchpad_details: pads(x[2]) } : {}),
            },
          },
        },
      ];
    }
    if ((x = /^\/api\/v2\/networks\/(\w+)\/dexes\/([\w-]+)\/pools$/.exec(p))) {
      if (off('gecko')) return [500, {}];
      const g = gecko(x[1]);
      const on = (d) => {
        const l = m.left && m.left.get(d.relationships.base_token.data.id.split('_')[1]);
        return !!l && !!l.at === !/^(pump-fun|pons-v2)$/.test(x[2]);
      };
      return [200, { ...g, data: g.data.filter(on) }];
    }
    if ((x = /^\/api\/v2\/networks\/(\w+)\/pools\/(\w+)$/.exec(p)))
      return [200, { data: { relationships: { dex: { data: { id: m.dexOf || 'uniswap-v3' } } } } }];
    if (/^\/orders\/v1\//.test(p)) {
      if (off('dex')) return [500, {}];
      return [200, { orders: m.paid ? [{ type: 'tokenProfile', status: 'approved' }] : [], boosts: [] }];
    }
    if (/^\/api\/v2\/networks\/\w+\/pools\/\w+\/trades$/.test(p))
      return [
        200,
        {
          data: Array.from({ length: 12 }, (_, i) => ({
            attributes: {
              block_timestamp: new Date(now() - i * 20_000).toISOString(),
              from_token_address: i % 3 ? A('99') : A('2a'),
              to_token_address: i % 3 ? A('2a') : A('99'),
              from_token_amount: '10',
              to_token_amount: '10',
              price_from_in_usd: '3',
              price_to_in_usd: '3',
              volume_in_usd: '30',
              tx_hash: `0x${i}`,
            },
          })),
        },
      ];
    if (p.startsWith('/v1/market/')) {
      if (off('gmgn')) return [500, {}];
      if (headers['X-APIKEY'] !== m.key) return [401, { code: 40100301, message: 'api key invalid' }];
      const id = { sol: 'solana', eth: 'ethereum' }[u.searchParams.get('chain')] || u.searchParams.get('chain');
      if (p === '/v1/market/rank')
        return [
          200,
          {
            code: 0,
            data: {
              code: 0,
              data: {
                rank: rows(id).map((y, i) => ({
                  address: y.baseToken.address,
                  symbol: y.baseToken.symbol,
                  name: y.baseToken.name,
                  price: Number(y.priceUsd),
                  price_change_percent1h: 5 + i,
                  market_cap: y.marketCap,
                  liquidity: y.liquidity.usd,
                  volume: 900,
                  buys: 5,
                  sells: 4,
                  holder_count: 321,
                  creation_timestamp: Math.floor(y.pairCreatedAt / 1000),
                  logo: 'https://gmgn.ai/external-res/x.webp',
                  is_honeypot: 0,
                  launchpad: 'Pump.fun',
                  ...(m.trap === y.baseToken.address ? { is_honeypot: 1 } : {}),
                })),
              },
            },
          },
        ];
      if (p === '/v1/market/token_kline') {
        const s = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14_400, '1d': 86_400 }[u.searchParams.get('resolution')];
        const to = Math.floor(Number(u.searchParams.get('to')) / 1000 / s) * s;
        return [
          200,
          {
            code: 0,
            data: {
              list: Array.from({ length: 40 }, (_, i) => ({
                time: (to - (39 - i) * s) * 1000,
                open: '7',
                high: '8',
                low: '6',
                close: '7.5',
                volume: '10',
              })),
            },
          },
        ];
      }
    }
    if ((x = /^\/products\/(\w+)-USD\/candles$/.exec(p))) {
      if (off('coins')) return [500, {}];
      const s = Number(u.searchParams.get('granularity'));
      const end = Math.floor(Date.parse(u.searchParams.get('end')) / 1000 / s) * s;
      return [200, Array.from({ length: 299 }, (_, i) => [end - i * s, ETH, ETH, ETH, m.coin ? m.coin(end - i * s + s) : ETH, 1])];
    }
    return [404, {}];
  };
  m.fetch = async (url, o = {}) => {
    if (m.slow)
      await new Promise((r) => {
        setTimeout(r, m.slow);
      });
    const [status, body] = m.answer(String(url), o.headers);
    return { ok: status === 200, status, headers: { get: () => null }, json: async () => JSON.parse(JSON.stringify(body)) };
  };
  return m;
}
module.exports = { NOBODY, LOCK, makeMock, makeNode, MOON, DOLL, FOUR, SOLT, POOL, WETH, USDG, ETH, A };

// ---- the whole site, with people who show their trades ----
if (require.main === module) {
  const S = require('../lib/security');
  const { tidy } = require('../lib/photo');
  const PH = require('./photos.json');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const node = makeNode(() => Date.now());
  const mock = makeMock({ node });
  const now = Date.now();
  const M = 60_000;
  for (let i = 0; i < 400; i += 1)
    node.trade(MOON, now - (400 - i) * 5 * M, i % 5 === 2, 40_000 + (i % 7) * 9000, 1e-7 * (1 + Math.sin(i / 40) * 0.4)); // at about 0.0002 $, one exchange every five minutes
  // who made MOON, and what they did: bought at its birth, locked most of it, sold a little three hours ago, sent some to a friend. DOLL left its launchpad; FOUR is still on its curve
  const DEV = A('7e');
  const H = 60 * M;
  const t0 = now - 3 * 24 * H;
  node.move(MOON, t0, NOBODY, A('fa'), 1e9, { by: DEV, to0: A('fa') });
  node.move(MOON, t0 + 1000, A('fa'), POOL[MOON], 9.5e8);
  node.move(MOON, t0 + 2000, POOL[MOON], DEV, 4e7, { how: 'swap', by: DEV });
  node.move(MOON, now - 20 * H, DEV, LOCK, 2.5e7);
  node.move(MOON, now - 3 * H, DEV, POOL[MOON], 5e6, { how: 'swap' });
  node.move(MOON, now - 2 * H, DEV, A('f1'), 3e6);
  mock.paid = true;
  mock.left = new Map([
    [DOLL, { g: 100, at: now - 30 * H, pool: 'POOLNEW' }],
    [FOUR, { g: 62 }],
  ]);
  mock.info = new Map([
    [DOLL, { cats: ['pons'] }],
    [FOUR, { cats: ['pons'] }],
  ]);
  node.move(DOLL, t0, NOBODY, A('cc'), 1e9, { by: DEV });
  node.move(FOUR, t0, NOBODY, A('cc'), 1e9, { by: DEV });
  // the service of the routes, played too: its price of the coin moves at each answer, as the real one does
  const LIFI = require('../lib/lifi');
  const Z = `0x${'0'.repeat(40)}`;
  let turn = 0;
  const slug = { 4663: 'robinhood', 8453: 'base' };
  const known = (id) =>
    slug[id]
      ? [
          { address: Z, symbol: 'ETH', name: 'Ether', decimals: 18, priceUSD: String(ETH + turn), verificationStatus: 'verified' },
          ...mock.list
            .filter((p) => p.chainId === slug[id])
            .map((p) => ({
              address: p.baseToken.address,
              symbol: p.baseToken.symbol,
              name: p.baseToken.name,
              decimals: 18,
              priceUSD: String(Number(p.priceUsd) * 1.4),
              verificationStatus: 'unverified',
            })),
        ]
      : [];
  const lifiGet = async (path, q) => {
    const find = (id, a) => known(id).find((t) => t.address.toLowerCase() === String(a).toLowerCase());
    if (path === '/tokens') return { tokens: { [q.chains]: known(Number(q.chains)) } };
    if (path === '/token') {
      const t = find(Number(q.chain), q.token);
      if (!t) throw Object.assign(new Error('none'), { status: 404 });
      return t;
    }
    if (path !== '/quote') throw new Error('not played');
    turn += 11;
    const id = Number(q.fromChain);
    const f = find(id, q.fromToken);
    const t = find(id, q.toToken);
    const worth = (x) => (x.address === Z ? ETH + turn : Number(mock.list.find((p) => p.baseToken.address === x.address).priceUsd));
    const out = BigInt(Math.floor(((Number(q.fromAmount) * worth(f)) / worth(t)) * 0.99));
    return {
      tool: 'played',
      toolDetails: { name: 'Played exchange' },
      includedSteps: [],
      action: {
        fromChainId: id,
        toChainId: id,
        fromToken: f,
        toToken: t,
        fromAmount: q.fromAmount,
        slippage: q.slippage,
        fromAddress: q.fromAddress,
        toAddress: q.toAddress,
      },
      estimate: {
        fromAmount: q.fromAmount,
        toAmount: String(out),
        toAmountMin: String((out * 97n) / 100n),
        fromAmountUSD: String((Number(q.fromAmount) / 1e18) * worth(f)),
        toAmountUSD: String((Number(out) / 1e18) * worth(t) * 1.4),
        feeCosts: [],
        gasCosts: [{ amount: '1000000000000', amountUSD: '0.002' }],
        executionDuration: 1,
      },
      transactionRequest: {
        to: [...LIFI.contractsFor(id)][0],
        data: `0x${'ab'.repeat(40)}`,
        value: f.address === Z ? `0x${BigInt(q.fromAmount).toString(16)}` : '0x0',
        from: q.fromAddress,
        chainId: id,
        gasLimit: '0x30d40',
      },
    };
  };
  const { createApp } = require('../server');
  const app = createApp({
    lifiGet,
    readRoute: () => ({}),
    quoteCacheMs: 0,
    spot: {
      prices: async (id, l) =>
        new Map(
          l
            .map((x) => [x.toLowerCase(), (mock.list.find((p) => p.baseToken.address === x.toLowerCase()) || {}).priceUsd * 1])
            .filter((x) => x[1] > 0)
        ),
      pools: async () => new Map(),
      isCoin: () => false,
      norm: (id, x) => x.toLowerCase(),
    },
    dbFile: process.argv[3] || ':memory:',
    dev: true,
    tradeEnabled: true,
    logoFetch: async (u) =>
      /cms\/images\/moon|geckoterminal/.test(u)
        ? { ok: true, status: 200, arrayBuffer: async () => PNG }
        : { ok: false, status: 404, arrayBuffer: async () => Buffer.alloc(0) },
    market: {
      call: node.call,
      fetchImpl: mock.fetch,
      bases: { gap: 1 },
      chain: { every: 300 },
      owners: async () => ({
        count: 68,
        top: 0.31,
        of: 10,
        whale: 0.08,
        pool: 0.52,
        burned: 0,
        locked: 0.025,
        creator: 0.007,
        owner: 0,
        lp: null,
        list: [
          { a: POOL[MOON], at: POOL[MOON], share: 0.52, tag: 'UniswapV3', kind: 'pool', contract: true },
          { a: A('f7'), at: A('f7'), share: 0.08, tag: '', kind: 'wallet' },
          { a: LOCK, at: LOCK, share: 0.025, tag: '', kind: 'locked', contract: true },
          { a: DEV, at: DEV, share: 0.007, tag: '', kind: 'wallet' },
        ],
      }),
    },
  });
  const { db } = app.locals;
  const person = (name, photo, amounts) => {
    const id = Number(
      db
        .prepare(
          "INSERT INTO users (email, auth_salt, auth_hash, address, keystore, created_at, updated_at) VALUES (?, 's', 'h', ?, '{}', 1, 1)"
        )
        .run(`${name}@example.com`, `0x${S.sha256(name).slice(0, 40)}`).lastInsertRowid
    );
    db.prepare('INSERT INTO chat_profiles (user_id, nickname, changed_at) VALUES (?, ?, 1)').run(id, name);
    db.prepare(
      'INSERT INTO people_shares (user_id, wallet_id, buys, version, at, buys_at, open, amounts, open_at) VALUES (?, ?, 1, 1, ?, ?, 1, ?, ?)'
    ).run(id, id, now, now, amounts ? 1 : 0, now - 86_400_000);
    if (photo)
      db.prepare('INSERT INTO people_photos (user_id, key, jpeg, hidden, at) VALUES (?, ?, ?, 0, ?)').run(
        id,
        S.sha256(name).slice(0, 24),
        tidy(Buffer.from(PH[photo], 'base64')),
        now
      );
    return id;
  };
  const nora = person('Nora', 'good', true);
  const ivan = person('Ivan', 'progressive', false);
  const zoe = person('Zoe', null, true);
  const put = db.prepare(
    'INSERT INTO market_trades (user_id, wallet_id, chain_id, hash, token, symbol, side, qty, price, at) VALUES (?, ?, 4663, ?, ?, ?, ?, ?, ?, ?)'
  );
  let n = 0;
  const did = (u, side, ago, usd, px = 0.0002, a = MOON, s = 'MOON') => {
    n += 1;
    put.run(u, u, `0x${n}`, a, s, side, usd / px, px, Date.now() - ago);
  };
  did(nora, 'buy', 700 * M, 40);
  did(ivan, 'buy', 640 * M, 90);
  did(zoe, 'buy', 420 * M, 25);
  did(nora, 'sell', 200 * M, 60);
  did(ivan, 'sell', 90 * M, 100);
  did(zoe, 'buy', 12 * M, 33);
  did(nora, 'buy', 8 * M, 20, 0.5, DOLL, 'DOLL');
  // what the browser test makes happen, on the next port
  const later = {
    dev: () => node.move(MOON, Date.now(), DEV, POOL[MOON], 4e6, { how: 'swap' }),
    trade: (q) => node.trade(MOON, Date.now(), q.get('sell') === '1', 100_000, Number(q.get('px')) || 1.5e-7),
    friend: () => did(zoe, 'buy', 1000, 77),
    /** the exchange that the wallet of this account would have made, as the networks tell it (lib/moves.js) */
    mine: (q) => {
      const u = db.prepare('SELECT id FROM users WHERE email = ?').get(q.get('email'));
      const add = db.prepare(
        'INSERT INTO moves (user_id, chain_id, hash, pos, at, dir, token, symbol, decimals, raw, known) VALUES (?, 4663, ?, ?, ?, ?, ?, ?, 18, ?, 1)'
      );
      const at = Date.now() - 15_000;
      const h = `0xme${Date.now()}`;
      add.run(u.id, h, 'o', at, 'out', 'native', 'ETH', String(10n ** 16n));
      add.run(u.id, h, 'i', at, 'in', MOON, 'MOON', String(10n ** 23n));
    },
  };
  http
    .createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      const f = later[u.pathname.slice(1)];
      if (f) f(u.searchParams);
      res.writeHead(f ? 200 : 404).end('ok');
    })
    .listen(Number(process.argv[2]) + 1, '127.0.0.1');
  app.listen(Number(process.argv[2]), '127.0.0.1', () => console.log('market world', process.argv[2]));
}
