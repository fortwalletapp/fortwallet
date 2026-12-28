'use strict';
// Robinhood Stock Tokens (lib/stocks.js), the 24-hour change (lib/pricehist.js) and their routes:
// node --test test/stocks.test.js. Robinhood's API is replaced by a stub; nothing leaves this machine.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeStocks } = require('../lib/stocks');
const { makeHistory } = require('../lib/pricehist');
const { open } = require('../lib/db');
const { createApp } = require('../server');

const TSLA = '0x322F0929c4625eD5bAd873c95208D54E1c003b2d';
const NVDA = '0x1111111111111111111111111111111111111111';
const OLD = '0x2222222222222222222222222222222222222222';
const FAKE_TSLA = '0x3333333333333333333333333333333333333333';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 7)]);
const assets = {
  assets: [
    {
      tokenSymbol: 'TSLA',
      tokenName: 'Tesla • Robinhood Token',
      status: 'ASSET_STATUS_ACTIVE',
      tokenDecimals: 18,
      logoUrl: `https://cdn.robinhood.com/ncw_assets/logos/${TSLA.toLowerCase()}.png`,
      deployments: [{ contractAddress: TSLA, chainId: 4663 }],
    },
    {
      tokenSymbol: 'NVDA',
      tokenName: 'NVIDIA • Robinhood Token',
      status: 'ASSET_STATUS_ACTIVE',
      tokenDecimals: 18,
      logoUrl: 'https://evil.example/logo.png',
      deployments: [{ contractAddress: NVDA, chainId: 4663 }],
    },
    {
      tokenSymbol: 'OLD',
      tokenName: 'Old • Robinhood Token',
      status: 'ASSET_STATUS_INACTIVE',
      deployments: [{ contractAddress: OLD, chainId: 4663 }],
    },
    {
      tokenSymbol: 'ARB',
      tokenName: 'Other chain',
      status: 'ASSET_STATUS_ACTIVE',
      deployments: [{ contractAddress: OLD, chainId: 42161 }],
    },
    {
      tokenSymbol: 'BAD',
      tokenName: 'Bad address',
      status: 'ASSET_STATUS_ACTIVE',
      deployments: [{ contractAddress: '0x12', chainId: 4663 }],
    },
  ],
};
const quotes = {
  quotes: [
    {
      tokenSymbol: 'TSLA',
      deployments: [{ contractAddress: TSLA, chainId: 4663 }],
      bid: '399.56',
      ask: '399.74',
      tokenBid: '400.00',
      tokenAsk: '400.20',
      isTradingHalt: false,
    },
    { tokenSymbol: 'NVDA', deployments: [{ contractAddress: NVDA, chainId: 4663 }], bid: '180.00', ask: '180.10', isTradingHalt: true },
  ],
};
function stubFetch(state = { down: false }) {
  const calls = [];
  const f = async (url) => {
    calls.push(String(url));
    if (state.down) throw new Error('offline');
    if (url.endsWith('/rhj/assets')) return Response.json(assets);
    if (url.endsWith('/rhj/prices')) return Response.json(quotes);
    if (url === 'https://financialmodelingprep.com/image-stock/TSLA.png') return new Response(PNG, { status: 200 });
    if (url.startsWith('https://cdn.robinhood.com/')) return new Response(PNG, { status: 200 });
    return new Response('', { status: 404 });
  };
  return { f, calls, state };
}

test('stocks: only active official contracts on Robinhood Chain, Robinhood logos only', async () => {
  const s = makeStocks({ fetchImpl: stubFetch().f });
  const r = await s.registry();
  assert.deepStrictEqual(
    r.list.map((t) => t.symbol),
    ['NVDA', 'TSLA']
  );
  const t = s.find(4663, TSLA.toLowerCase());
  assert.strictEqual(t.company, 'Tesla');
  assert.strictEqual(t.name, 'Tesla • Robinhood Token');
  assert.strictEqual(t.decimals, 18);
  assert.ok(t.logoUrl.startsWith('https://cdn.robinhood.com/'));
  assert.strictEqual(s.find(4663, NVDA).logoUrl, null, 'a logo from another host is dropped');
  assert.strictEqual(s.find(4663, OLD), null, 'inactive or other-chain tokens are not stock tokens');
  assert.strictEqual(s.find(1, TSLA), null, 'only on Robinhood Chain');
});

test("stocks: token price is the middle of Robinhood's token bid and ask; the last good copy survives an outage", async () => {
  const st = stubFetch();
  const s = makeStocks({ fetchImpl: st.f });
  const p = await s.prices();
  assert.strictEqual(p.byAddr.get(TSLA.toLowerCase()).usd, 400.1);
  assert.strictEqual(p.byAddr.get(NVDA.toLowerCase()).usd, 180.05, 'without a token price, the plain bid and ask');
  assert.strictEqual(p.byAddr.get(NVDA.toLowerCase()).halted, true);
  st.state.down = true;
  p.at = 0; // force a new read, which fails
  const again = await s.prices();
  assert.strictEqual(again.byAddr.get(TSLA.toLowerCase()).usd, 400.1);
  assert.ok(again.good > 0 && Date.now() - again.good < 5000);
  const { good } = again;
  await new Promise((y) => {
    setTimeout(y, 20);
  });
  again.at = 0;
  await s.prices();
  assert.strictEqual(again.good, good, 'an outage does not make the last prices look new');
  const empty = makeStocks({ fetchImpl: st.f });
  assert.strictEqual((await empty.registry()).list.length, 0, 'never reached: no stock tokens, no crash');
});

test('24-hour change: from the price seen about 24 hours earlier; unknown before that', () => {
  let t = Date.UTC(2026, 11, 20, 12);
  const db = open(':memory:');
  const h = makeHistory(db, { now: () => t });
  h.record('4663:tsla', 400);
  assert.strictEqual(h.change24h('4663:tsla', 410), null, 'no price from 24 hours ago yet');
  t += 5 * 60_000;
  h.record('4663:tsla', 999); // within 10 minutes: not stored
  t = Date.UTC(2026, 11, 21, 12, 30);
  assert.ok(Math.abs(h.change24h('4663:tsla', 410) - 2.5) < 1e-9, '+2.5 %');
  assert.ok(Math.abs(h.change24h('4663:tsla', 380) + 5) < 1e-9, '−5 %');
  t = Date.UTC(2026, 11, 22, 18);
  assert.strictEqual(h.change24h('4663:tsla', 410), null, 'a price 30 hours old is too old to compare');
});

test('routes: /api/stocks lists them with prices; logos come from Robinhood for official contracts, letters for copies', async () => {
  const st = stubFetch();
  const chains = [
    {
      id: 4663,
      key: 'robinhood',
      name: 'Robinhood Chain',
      short: 'RH',
      symbol: 'ETH',
      color: '#C8F031',
      rpc: 'http://127.0.0.1:1',
      explorer: '',
      tokens: [],
    },
  ];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-stocks-'));
  const app = createApp({
    dev: true,
    dbFile: ':memory:',
    chains,
    solana: null,
    noTimers: true,
    stocksFetch: st.f,
    tradeEnabled: true,
    lifi: { apiKey: '', integrator: 'fortwallet', fee: 0 },
    lifiGet: async (p, q) => {
      if (p === '/tokens')
        return {
          tokens: {
            [q.chains]: [
              {
                address: FAKE_TSLA,
                symbol: 'TSLA',
                name: 'Tesla',
                decimals: 18,
                verificationStatus: 'unverified',
                logoURI: 'https://cdn.robinhood.com/fake.png',
              },
            ],
          },
        };
      throw new Error('unexpected');
    },
    logoFetch: st.f,
    logoCacheDir: dir,
  });
  const srv = await new Promise((ok) => {
    const s = app.listen(0, () => ok(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const j = await (await fetch(`${base}/api/stocks`)).json();
    assert.strictEqual(j.chainId, 4663);
    assert.strictEqual(j.issuer, 'Robinhood Assets (Jersey) Limited');
    const tsla = j.stocks.find((x) => x.symbol === 'TSLA');
    assert.strictEqual(tsla.company, 'Tesla');
    assert.strictEqual(tsla.usd, 400.1);
    assert.strictEqual(tsla.change24h, null);
    const official = await fetch(`${base}/api/logo/4663/${TSLA}?s=TSL`);
    assert.strictEqual(official.headers.get('content-type'), 'image/png');
    assert.ok(st.calls.includes('https://financialmodelingprep.com/image-stock/TSLA.png'), 'the company logo, by its ticker');
    assert.ok(
      !st.calls.some((u) => u.startsWith('https://cdn.robinhood.com/ncw_assets/logos/')),
      "Robinhood's picture only when there is no company logo"
    );
    const nv = await fetch(`${base}/api/logo/4663/${NVDA}?s=NVD`);
    assert.strictEqual(nv.headers.get('content-type'), 'image/svg+xml; charset=utf-8', 'no company logo and no Robinhood logo: letters');
    const copy = await fetch(`${base}/api/logo/4663/${FAKE_TSLA}?s=TSL`);
    assert.match(copy.headers.get('content-type'), /svg/, 'a copy of a stock token gets plain letters, never a picture');
    assert.ok(!st.calls.includes('https://cdn.robinhood.com/fake.png'));
  } finally {
    srv.close();
  }
});
