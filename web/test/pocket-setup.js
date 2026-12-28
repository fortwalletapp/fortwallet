'use strict';
// For the browser tests: puts the place where shared pockets are made (evm/src/FortPocket.sol) on a local chain.   node test/pocket-setup.js http://127.0.0.1:8545   -> prints its address
// with a second word: a token that stands for the platform's own one (six digits, anybody can make some)
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const [, , url, own] = process.argv;
(async () => {
  const p = new ethers.JsonRpcProvider(url, undefined, { staticNetwork: true, cacheTimeout: -1 });
  const boss = new ethers.Wallet('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', p); // Anvil's first public test key
  const A = JSON.parse(
    fs.readFileSync(
      path.join(
        __dirname,
        '..',
        '..',
        'evm',
        'out',
        ...(own ? ['MockUSD3009.sol', 'MockUSD3009.json'] : ['FortPocket.sol', 'FortPockets.json'])
      ),
      'utf8'
    )
  );
  const c = await (await new ethers.ContractFactory(A.abi, A.bytecode.object, boss).deploy()).waitForDeployment();
  console.log(await c.getAddress());
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
