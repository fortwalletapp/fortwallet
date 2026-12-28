'use strict';
// Live check of lib/trap.js (run it from time to time): the routers answer, honest tokens pass.   node tools/check-traps.js
const { makeTrap, UNI2, UNI3 } = require('../lib/trap');
const C = require('../lib/chains');
const T = makeTrap();
const RPCS = {
  1: 'https://ethereum-rpc.publicnode.com',
  10: 'https://optimism-rpc.publicnode.com',
  56: 'https://bsc-rpc.publicnode.com',
  137: 'https://polygon-bor-rpc.publicnode.com',
  8453: 'https://base-rpc.publicnode.com',
  42161: 'https://arbitrum-one-rpc.publicnode.com',
  4663: 'https://rpc.mainnet.chain.robinhood.com',
};
const tests = process.argv.slice(2).length
  ? [process.argv.slice(2)]
  : [
      [8453, '0x532f27101965dd16442E59d40670FaF5eBB142E4', 'BRETT'],
      [1, '0x6982508145454Ce325dDbE47a25d4ec3d2311933', 'PEPE'],
      [56, '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', 'CAKE'],
      [137, '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 'USDC'],
      [42161, '0x912CE59144191C1204E64559FE8253a0e49E6548', 'ARB'],
      [10, '0x4200000000000000000000000000000000000042', 'OP'],
      [4663, '', ''],
    ];
(async () => {
  for (const [id, token, name] of tests) {
    const chain = { id: Number(id), name: String(id), symbol: 'ETH', rpc: RPCS[id] };
    const ex = await T.exchanges(chain);
    console.log(
      id,
      'exchanges',
      ex.map((d) => `${d.kind} ${d.router}`).join(', ') || 'none',
      'of',
      [UNI2[id], UNI3[id]].filter(Boolean).length
    );
    if (token) console.log('   ', name, JSON.stringify(await T.check({ chain, token, coinUsd: id === '137' ? 0.06 : 3000 })));
  }
})();
