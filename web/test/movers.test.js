'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeMovers } = require('../lib/movers');
const CAT = require('../lib/networks.json');
const A = '0x5a98fcbea516cf06857215779fd812ca3bef1b32';
const chains = [
  { id: 4663, name: 'Robinhood Chain', priceId: 'ethereum' },
  { id: 1, name: 'Ethereum', priceId: 'ethereum' },
  { id: 56, name: 'BNB Chain', priceId: 'binancecoin' },
];
const coin = (id, ch, v = 5e6) => ({
  id,
  symbol: id.slice(0, 4),
  name: id,
  current_price: 1.5,
  price_change_percentage_24h: ch,
  total_volume: v,
});
function api(o = {}) {
  const calls = [];
  return {
    calls,
    f: async (u) => {
      calls.push(u);
      if (o.down) return { ok: false, status: 429 };
      if (u.includes('/markets'))
        return {
          ok: true,
          json: async () => [
            coin('pumped', 900, 10),
            coin('starknet', 30),
            coin('lido-dao', 12),
            coin('ethereum', 11),
            coin('evil', 10),
            coin('binancecoin', 3),
            coin('falling', -5),
            coin('absurd', 5000),
          ],
        };
      const id = u.match(/coins\/([^?]+)/)[1];
      const p = { starknet: { starknet: '0x1' }, 'lido-dao': { base: 'x', ethereum: A }, evil: { ethereum: '"><script>' } }[id] || {};
      return { ok: true, json: async () => ({ asset_platform_id: Object.keys(p).pop(), platforms: p }) };
    },
  };
}
test('top 3: enough volume, on our networks, with a valid address', async () => {
  const x = api();
  const m = makeMovers({ chains, fetchImpl: x.f, pause: 0 });
  await m.read().running;
  const { list } = m.read();
  assert.deepEqual(
    list.map((t) => [t.name, t.chain, t.address]),
    [
      ['lido-dao', 'Ethereum', A],
      ['ethereum', 'Ethereum', null],
      ['binancecoin', 'BNB Chain', null],
    ]
  );
  const n = x.calls.length;
  m.read();
  assert.equal(x.calls.length, n, 'asked once, then kept');
});
test('the old list stays when the source is down, and disappears after 6 hours', async () => {
  const o = {};
  const x = api(o);
  let t = 1e12;
  const m = makeMovers({ chains, fetchImpl: x.f, now: () => t, pause: 0 });
  await m.read().running;
  assert.equal(m.read().list.length, 3);
  o.down = true;
  t += 3_600_000;
  await m.read().running;
  assert.equal(m.read().list.length, 3);
  t += 6 * 3_600_000;
  await m.read().running;
  assert.equal(m.read().list.length, 0);
});
test('the home page counts the networks that really exist, and names the main ones', () => {
  const html = require('../views/pages').render('home', { user: null });
  const total = 9 + CAT.length;
  assert.match(html, new RegExp(`<span id="net-total">${total}</span> networks`));
  assert.match(html, /Add any EVM network by hand/);
  assert.ok(!/undefined|\$\{/.test(html));
  for (const n of ['Robinhood Chain', 'Ethereum', 'Bitcoin', 'Solana', 'BNB Chain']) assert.ok(html.includes(`>${n}</li>`), n);
  for (const f of html.match(/\/img\/crypto\/networks\/[a-z0-9-]+\.svg/g))
    assert.ok(require('node:fs').existsSync(require('node:path').join(__dirname, '..', 'public', f)), f);
});
