'use strict';
// Re-checks lib/dexes.json on the live networks (run it from time to time):  node tools/check-dexes.js
//   each router is still there, of the kind written, tied to the same factory and wrapped coin · each hub and listed token
//   answers with the right symbol and decimals · a live price to buy AND to sell the main token, with its price impact ·
//   the purchase is then run by the network's node (eth_estimateGas) from a wallet that holds the coin, when one is given
const D = require('../lib/dex');
const RPC = require('../lib/rpc');
const N = [...require('../lib/networks.json'), ...require('../lib/chains').load({})];
const { AbiCoder } = require('ethers');
const me = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const Z = '0x0000000000000000000000000000000000000000';
const c = AbiCoder.defaultAbiCoder();
const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
(async () => {
  let bad = 0;
  const usd = await fetch(
    `https://api.coingecko.com/api/v3/simple/price?vs_currencies=usd&ids=${N.filter((n) => D.LISTED[n.id])
      .map((n) => n.priceId)
      .join(',')}`
  )
    .then((r) => r.json())
    .catch(() => ({}));
  for (const [id, x] of Object.entries(D.LISTED)) {
    const n = N.find((y) => y.id === Number(id));
    const out = [];
    for (const d of x.dexes) {
      try {
        const i = await D.inspect(d.coinIsToken ? { ...n, symbol: 'x' } : n, d.router);
        if (!i) {
          if (!d.coinIsToken) out.push(`${d.name}: NOT RECOGNISED`);
        } else if (
          i.kind !== d.kind ||
          !eq(i.factory, d.factory) ||
          !eq(i.coin, d.coin) ||
          (i.unwrap || 'unwrapWETH9') !== (d.unwrap || 'unwrapWETH9')
        )
          out.push(`${d.name}: CHANGED ${JSON.stringify(i)}`);
      } catch (e) {
        out.push(`${d.name}: ${e.message}`);
      }
    }
    for (const t of [...x.hubs.map((address) => ({ address })), ...(x.tokens || [])]) {
      try {
        const dec = Number(await RPC.call(n, 'eth_call', [{ to: t.address, data: '0x313ce567' }, 'latest']));
        const s = c.decode(['string'], await RPC.call(n, 'eth_call', [{ to: t.address, data: '0x95d89b41' }, 'latest']))[0];
        if (t.decimals !== undefined && t.decimals !== dec) out.push(`${s}: WRONG DECIMALS ${dec}`);
        t.s = s;
        t.d = dec;
      } catch (e) {
        out.push(`token ${t.address}: ${e.message}`);
      }
    }
    const p = (usd[n.priceId] || {}).usd || 1;
    const amount = BigInt(Math.ceil((20 / p) * 1e6)) * 10n ** 12n;
    const line = [];
    const hub = x.hubs[0];
    for (const [f, t, a] of [
      [Z, hub, amount],
      [hub, Z, null],
    ]) {
      try {
        const dec = Number(await RPC.call(n, 'eth_call', [{ to: hub, data: '0x313ce567' }, 'latest']));
        const q = await D.quote(n, x, { fromToken: f, toToken: t, amount: String(a || 20n * 10n ** BigInt(dec)), slippage: 0.01, me });
        line.push(
          `${f === Z ? 'buy' : 'sell'} $20 -> $${f === Z ? (Number(q.estimate.toAmount) / 10 ** dec).toFixed(2) : ((Number(q.estimate.toAmount) / 1e18) * p).toFixed(2)} via ${q.direct.name} (impact ${q.estimate.priceImpact === null ? '?' : (q.estimate.priceImpact * 100).toFixed(2) + '%'})`
        );
      } catch (e) {
        line.push(`NO PRICE: ${e.message}`);
        bad += 1;
      }
    }
    if (out.some((y) => /[A-Z]{5}/.test(y))) bad += 1;
    console.log(`${id.padEnd(6)} ${n.name.padEnd(15)} ${out.join(', ') || 'contracts ok'} | ${line.join(' | ')}`);
  }
  process.exit(bad ? 1 : 0);
})();
