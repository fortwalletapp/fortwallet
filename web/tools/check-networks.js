'use strict';
// Re-checks lib/networks.json against the live networks and LI.FI (run it from time to time):  node tools/check-networks.js
//   RPC and fallback answer with the right chain id · the exchange contract exists there and is the one LI.FI announces ·
//   a real quote (0.5 to 50 coins) passes every check the website makes (vetQuote).
const LIFI = require('../lib/lifi');
const RPC = require('../lib/rpc');
const N = require('../lib/networks.json');
const me = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const Z = LIFI.NATIVE_EVM;
const cfg = LIFI.settings();
(async () => {
  const live = new Map((await LIFI.get('/chains', { chainTypes: 'EVM' }, cfg)).chains.map((c) => [c.id, c]));
  let bad = 0;
  for (const n of N) {
    const out = [];
    for (const u of [n.rpc, n.fallbackRpc].filter(Boolean)) {
      try {
        const id = Number(await RPC.call({ rpc: u }, 'eth_chainId', [], 10000));
        if (id !== n.id) out.push(`RPC WRONG CHAIN ${id}`);
        const code = await RPC.call({ rpc: u }, 'eth_getCode', [n.diamond, 'latest'], 10000);
        if (code.length < 10) out.push('NO CONTRACT');
      } catch (e) {
        out.push(`rpc down ${u}`);
      }
    }
    const l = live.get(n.id);
    if (!l) out.push('NOT AT LI.FI ANY MORE');
    else if (l.diamondAddress.toLowerCase() !== n.diamond.toLowerCase()) out.push('CONTRACT CHANGED');
    let quote = 'no quote';
    try {
      const toks = (await LIFI.get('/tokens', { chains: n.id }, cfg)).tokens[String(n.id)] || [];
      const from = n.nativeAlias || Z;
      const nat = toks.find((t) => t.address.toLowerCase() === from.toLowerCase());
      const amt = nat && Number(nat.priceUSD) ? 30 / Number(nat.priceUSD) : 1;
      const to = toks
        .filter((t) => t.address !== Z && t.address.toLowerCase() !== from.toLowerCase() && t.verificationStatus !== 'flagged')
        .sort((a, b) => (/^USD/.test(b.symbol) ? 1 : 0) - (/^USD/.test(a.symbol) ? 1 : 0))
        .slice(0, 3);
      for (const t of to) {
        const w = {
          fromChain: n.id,
          toChain: n.id,
          fromToken: from,
          toToken: t.address,
          fromAmount: BigInt(Math.ceil(amt * 1e6)) * 10n ** 12n + '',
          fromAddress: me,
          toAddress: me,
        };
        try {
          const q = await LIFI.get('/quote', { ...w, slippage: 0.01, integrator: cfg.integrator }, cfg, 25000);
          const v = LIFI.vetQuote(q, w);
          quote = v ? `REFUSED: ${v} (${q.transactionRequest.to})` : `buy ${t.symbol} ok`;
          break;
        } catch (e) {
          quote = `no quote: ${e.message.slice(0, 60)}`;
          if (e.status === 429) {
            await new Promise((r) => setTimeout(r, 20000));
          }
        }
      }
    } catch (e) {
      quote = e.message.slice(0, 60);
    }
    if (out.some((x) => /[A-Z]{4}/.test(x)) || /REFUSED/.test(quote)) bad += 1;
    console.log(`${String(n.id).padEnd(8)} ${n.name.padEnd(18)} ${out.join(', ') || 'network ok'} | ${quote}`);
  }
  process.exit(bad ? 1 : 0);
})();
