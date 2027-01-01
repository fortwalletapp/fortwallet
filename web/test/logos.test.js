'use strict';
// Token and network logos (lib/logos.js): node --test test/logos.test.js
// Trust Wallet and the route service are replaced by stubs; nothing leaves this machine.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');
const LIFI = require('../lib/lifi');

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const VERIFIED = '0x4200000000000000000000000000000000000042'; // has a Trust Wallet logo in the stub
const VERIFIED_NOLOGO = '0x940181a94A35A4569E4529A3CDfB74e38FD98631'; // verified, no Trust Wallet logo, symbol with a local icon
const VERIFIED_BADPNG = '0x0000000000000000000000000000000000000bad';
const UNVERIFIED = '0x1111111111111111111111111111111111111111';
const SOL_BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const MEME = '0x5555555555555555555555555555555555555555'; // unverified, DexScreener profile
const MEME_LIFI = '0x6666666666666666666666666666666666666666'; // unverified, logo in LI.FI's list
const MEME_EVIL = '0x7777777777777777777777777777777777777777'; // unverified, logo on an unknown host
const FAKE_USDC_DS = '0x8888888888888888888888888888888888888888'; // unverified "USDC" with a DexScreener picture
const FLAGGED = '0x9999999999999999999999999999999999999999';
const UNLISTED_FAKE = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'; // not on the list; trades as "USDT" on DexScreener
const VERIFIED_DS = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'; // verified, no Trust Wallet logo, DexScreener has one
const SVG_LOGO = '0xcccccccccccccccccccccccccccccccccccccccc'; // the "image" is an SVG: refused
const chains = [
  {
    id: 8453,
    key: 'base',
    name: 'Base',
    short: 'BASE',
    symbol: 'ETH',
    color: '#5B8DFF',
    rpc: 'http://127.0.0.1:1',
    explorer: '',
    tokens: [{ symbol: 'USDC', address: BASE_USDC, decimals: 6 }],
  },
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
const solana = {
  id: 501,
  key: 'solana',
  name: 'Solana',
  short: 'SOL',
  symbol: 'SOL',
  color: '#14F195',
  rpc: 'http://127.0.0.1:1',
  explorer: '',
  decimals: 9,
  tokens: [],
};

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 7)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 3)]);
const lists = {
  8453: [
    { address: VERIFIED, symbol: 'OP', name: 'Optimism', decimals: 18, verificationStatus: 'verified' },
    { address: VERIFIED_NOLOGO, symbol: 'WELL', name: 'Moonwell', decimals: 18, verificationStatus: 'verified' },
    { address: VERIFIED_BADPNG, symbol: 'ZZZQX', name: 'Bad', decimals: 18, verificationStatus: 'verified' },
    { address: UNVERIFIED, symbol: 'USDC', name: 'Fake USDC', decimals: 6, verificationStatus: 'unverified' },
    { address: MEME, symbol: 'HOODRAT', name: 'Hood Rat', decimals: 18, verificationStatus: 'unverified' },
    {
      address: MEME_LIFI,
      symbol: 'BRAIN',
      name: 'Brain',
      decimals: 18,
      verificationStatus: 'unverified',
      logoURI: 'https://static.debank.com/image/brain.png',
    },
    {
      address: MEME_EVIL,
      symbol: 'EVIL',
      name: 'Evil',
      decimals: 18,
      verificationStatus: 'unverified',
      logoURI: 'https://127.0.0.1.nip.io/admin.png',
    },
    { address: FAKE_USDC_DS, symbol: 'USDC.e', name: 'Bridged', decimals: 6, verificationStatus: 'unverified' },
    {
      address: FLAGGED,
      symbol: 'SAFE',
      name: 'Safe moon',
      decimals: 18,
      verificationStatus: 'flagged',
      logoURI: 'https://static.debank.com/image/safe.png',
    },
    { address: VERIFIED_DS, symbol: 'ZORBQ', name: 'Zorb', decimals: 18, verificationStatus: 'verified' },
    {
      address: SVG_LOGO,
      symbol: 'SVGQ',
      name: 'Svg',
      decimals: 18,
      verificationStatus: 'unverified',
      logoURI: 'https://static.debank.com/image/x.svg',
    },
  ],
  [LIFI.SOLANA_LIFI_ID]: [{ address: SOL_BONK, symbol: 'Bonk', name: 'Bonk', decimals: 5, verificationStatus: 'verified' }],
};

async function start() {
  const calls = [];
  const logoFetch = async (url) => {
    calls.push(url);
    if (url.includes(`/base/assets/${VERIFIED}/`)) return new Response(PNG, { status: 200 });
    if (
      url.includes('/base/assets/0x0000000000000000000000000000000000000bAd/') ||
      url.includes('/base/assets/0x0000000000000000000000000000000000000BAD/') ||
      url.toLowerCase().includes('/base/assets/0x0000000000000000000000000000000000000bad/')
    )
      return new Response('<html>not a png</html>', { status: 200 });
    if (url.includes(`/solana/assets/${SOL_BONK}/`)) return new Response(PNG, { status: 200 });
    const ds = url.match(/^https:\/\/api\.dexscreener\.com\/tokens\/v1\/base\/(0x[0-9a-fA-F]{40})$/);
    if (ds) {
      const a = ds[1].toLowerCase();
      const pair = (sym) => [
        {
          chainId: 'base',
          baseToken: { address: ds[1], symbol: sym, name: sym },
          info: { imageUrl: `https://cdn.dexscreener.com/cms/images/${a}?width=800&height=800` },
        },
      ];
      if (a === MEME || a === FAKE_USDC_DS || a === VERIFIED_DS || a === FLAGGED) return Response.json(pair('X'));
      if (a === UNLISTED_FAKE) return Response.json(pair('USDT'));
      return Response.json([]);
    }
    if (url.startsWith('https://cdn.dexscreener.com/cms/images/') && url.includes('width=128')) return new Response(JPG, { status: 200 });
    if (url === 'https://static.debank.com/image/brain.png') return new Response(PNG, { status: 200 });
    if (url === 'https://static.debank.com/image/x.svg')
      return new Response('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', { status: 200 });
    return new Response('', { status: 404 });
  };
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-logo-test-'));
  const app = createApp({
    dev: true,
    dbFile: ':memory:',
    chains,
    solana,
    stocksEnabled: false,
    noTimers: true,
    tradeEnabled: true,
    lifi: { apiKey: '', integrator: 'fortwallet', fee: 0 },
    lifiGet: async (p, q) => {
      if (p === '/tokens') return { tokens: { [q.chains]: lists[q.chains] || [] } };
      throw new Error('unexpected ' + p);
    },
    logoFetch,
    logoCacheDir: cacheDir,
  });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { srv, get: (p) => fetch(base + p), calls, cacheDir };
}
const local = (kind, name) => fs.readFileSync(path.join(__dirname, '..', 'public', 'img', 'crypto', kind, `${name}.svg`), 'utf8');

test('logos: the network coin and our fixed list use the local icons, with strict image headers', async (t) => {
  const s = await start();
  t.after(() => s.srv.close());
  let r = await s.get('/api/logo/8453/native');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^image\/svg\+xml/);
  assert.equal(await r.text(), local('tokens', 'eth'));
  assert.match(r.headers.get('content-security-policy'), /sandbox/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  r = await s.get('/api/logo/8453/0x0000000000000000000000000000000000000000');
  assert.equal(await r.text(), local('tokens', 'eth'));
  r = await s.get('/api/logo/501/11111111111111111111111111111111');
  assert.equal(await r.text(), local('tokens', 'sol'));
  r = await s.get(`/api/logo/8453/${BASE_USDC.toLowerCase()}`);
  assert.equal(await r.text(), local('tokens', 'usdc'));
  assert.equal(s.calls.length, 0, 'no remote fetch for local icons');
});

test('logos: a verified token gets its Trust Wallet logo by address, fetched once then cached on disk', async (t) => {
  const s = await start();
  t.after(() => s.srv.close());
  let r = await s.get(`/api/logo/8453/${VERIFIED.toLowerCase()}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
  assert.equal(s.calls.length, 1);
  assert.match(
    s.calls[0],
    /^https:\/\/raw\.githubusercontent\.com\/trustwallet\/assets\/master\/blockchains\/base\/assets\/0x4200000000000000000000000000000000000042\/logo\.png$/
  );
  r = await s.get(`/api/logo/8453/${VERIFIED}`);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(s.calls.length, 1, 'second request served from the disk cache');
  assert.ok(fs.existsSync(path.join(s.cacheDir, `8453-${VERIFIED.toLowerCase()}.img`)));
  r = await s.get(`/api/logo/501/${SOL_BONK}`);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.ok(
    s.calls.some((u) => u.endsWith(`/solana/assets/${SOL_BONK}/logo.png`)),
    'Solana mints keep their exact spelling'
  );
});

test('logos: no Trust Wallet logo falls back to the local icon of the symbol; a bad file is never served', async (t) => {
  const s = await start();
  t.after(() => s.srv.close());
  let r = await s.get(`/api/logo/8453/${VERIFIED_NOLOGO}`);
  assert.match(r.headers.get('content-type'), /^image\/svg\+xml/);
  assert.equal(await r.text(), local('tokens', 'well'));
  const before = s.calls.length;
  await s.get(`/api/logo/8453/${VERIFIED_NOLOGO}`);
  assert.equal(s.calls.length, before, 'a missing logo is remembered for a day');
  r = await s.get(`/api/logo/8453/${VERIFIED_BADPNG}`);
  assert.match(r.headers.get('content-type'), /^image\/svg\+xml/, 'an answer that is not a PNG is refused');
  const body = await r.text();
  assert.match(body, />ZZZ</);
  assert.doesNotMatch(body, /html/);
});

test('logos: an unverified token never gets a famous logo; names cannot inject anything', async (t) => {
  const s = await start();
  t.after(() => s.srv.close());
  let r = await s.get(`/api/logo/8453/${UNVERIFIED}`);
  const body = await r.text();
  assert.match(r.headers.get('content-type'), /^image\/svg\+xml/);
  assert.notEqual(body, local('tokens', 'usdc'));
  assert.match(body, />USD</);
  r = await s.get('/api/logo/8453/0x2222222222222222222222222222222222222222?s=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
  const b2 = await r.text();
  assert.doesNotMatch(b2, /script|alert\(/i);
  assert.match(b2, />SCR</);
  r = await s.get('/api/logo/4663/0x3333333333333333333333333333333333333333?s=PEPE'); // not on any list
  assert.notEqual(await r.text(), local('tokens', 'pepe'));
  r = await s.get('/api/logo/999/native');
  assert.equal(r.status, 200); // unknown network: letters only
  r = await s.get('/api/logo/8453/not-an-address');
  assert.match(await r.text(), /<svg/);
  r = await s.get('/api/logo/8453/..%2F..%2Fserver.js');
  assert.doesNotMatch(await r.text(), /require\(/);
  assert.ok(!s.calls.some((u) => u.includes('cdn.dexscreener.com')), 'no picture was even downloaded for them'); // the public library, read by people, is the only one asked: at this very address, and it does not know it
  for (const u of s.calls.filter((x) => x.includes('trustwallet')))
    assert.ok(
      [UNVERIFIED, '0x3333333333333333333333333333333333333333'].some((x) => u.toLowerCase().includes(x.toLowerCase())),
      u
    );
});

test('logos: unverified memecoins show their own DexScreener or LI.FI picture, served from our server', async (t) => {
  const s = await start();
  t.after(() => s.srv.close());
  let r = await s.get(`/api/logo/8453/${MEME}`);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), JPG);
  assert.ok(
    s.calls.some((u) => u === `https://cdn.dexscreener.com/cms/images/${MEME}?width=128&height=128&quality=90&format=auto`),
    'small version asked'
  );
  assert.ok(!s.calls.some((u) => u.includes('trustwallet')), 'Trust Wallet is only for verified tokens');
  r = await s.get(`/api/logo/8453/${MEME_LIFI}`);
  assert.equal(r.headers.get('content-type'), 'image/png');
  r = await s.get(`/api/logo/8453/${VERIFIED_DS}`); // verified: Trust Wallet first, then DexScreener
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  const n = s.calls.length;
  await s.get(`/api/logo/8453/${MEME}`);
  assert.equal(s.calls.length, n, 'kept on disk');
});

test('logos: a disguised or risky token keeps its letters; unknown hosts and SVG pictures are refused', async (t) => {
  const s = await start();
  t.after(() => s.srv.close());
  for (const [a, sym] of [
    [FAKE_USDC_DS, 'USD'],
    [FLAGGED, 'SAF'],
    [UNLISTED_FAKE, 'USD'],
    [MEME_EVIL, 'EVI'],
    [SVG_LOGO, 'SVG'],
  ]) {
    const r = await s.get(`/api/logo/8453/${a}`);
    assert.match(r.headers.get('content-type'), /^image\/svg\+xml/, a);
    const b = await r.text();
    assert.match(b, new RegExp(`>${sym}<`), a);
    assert.doesNotMatch(b, /script/);
  }
  assert.ok(!s.calls.some((u) => u.includes('nip.io')), 'a logo on an unknown host is never fetched');
  assert.ok(!s.calls.some((u) => u.includes('/safe.png')), 'nothing fetched for a flagged token');
  assert.ok(
    !s.calls.some((u) => u.includes(`/cms/images/${FAKE_USDC_DS}`) || u.includes(`/cms/images/${UNLISTED_FAKE}`)),
    'no picture downloaded for a fake USDC or USDT'
  );
  const L = require('../lib/logos');
  assert.equal(L.imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.ok(!L.IMAGE_HOSTS.has('localhost') && !L.IMAGE_HOSTS.has('127.0.0.1'));
});

test('logos: the icon library holds only plain drawings', () => {
  const root = path.join(__dirname, '..', 'public', 'img', 'crypto');
  const BAD =
    /<script|<foreignObject|<image|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:|data:|@import|url\(\s*['"]?(https?:|\/\/)|href\s*=\s*['"](?!#)/i;
  let n = 0;
  for (const kind of ['tokens', 'networks', 'wallets']) {
    for (const f of fs.readdirSync(path.join(root, kind))) {
      const s = fs.readFileSync(path.join(root, kind, f), 'utf8');
      n += 1;
      assert.ok(/^[a-z0-9._-]+\.svg$/.test(f), f);
      assert.ok(s.startsWith('<svg') && s.endsWith('</svg>'), f);
      assert.doesNotMatch(s, BAD, f);
    }
  }
  assert.ok(n > 2000, `${n} icons`);
  for (const f of [
    'networks/ethereum',
    'networks/base',
    'networks/arbitrum-one',
    'networks/optimism',
    'networks/polygon',
    'networks/solana',
    'networks/robinhood',
    'tokens/eth',
    'tokens/sol',
    'tokens/pol',
    'tokens/usdc',
    'wallets/metamask',
    'wallets/rabby',
    'wallets/phantom',
    'wallets/solflare',
  ]) {
    assert.ok(fs.existsSync(path.join(root, `${f}.svg`)), f);
  }
});
