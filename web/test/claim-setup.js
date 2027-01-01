'use strict';
// Puts on a local chain the place where pockets to claim from are made (evm/src/FortClaim.sol), from the very code of the zip (evm/claim-code.txt).
// node test/claim-setup.js http://127.0.0.1:8545 [the wallet that receives 0.25 %]   -> prints its address
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const code = () => fs.readFileSync(path.join(__dirname, '..', '..', 'evm', 'claim-code.txt'), 'utf8').trim();
const TILL = '0x00000000000000000000000000000000000C1A13';
async function setup(url, till = TILL) {
  const p = new ethers.JsonRpcProvider(url, undefined, { staticNetwork: true, cacheTimeout: -1 });
  try {
    await p.send('anvil_setCode', [
      '0xcA11bde05977b3631167028862bE2a173976CA11',
      fs.readFileSync(path.join(__dirname, 'multicall3.txt'), 'utf8').trim(),
    ]);
    const boss = await p.getSigner(0);
    const r = await (await boss.sendTransaction({ data: ethers.concat([code(), ethers.zeroPadValue(till, 32)]) })).wait();
    return r.contractAddress;
  } finally {
    p.destroy();
  }
}
module.exports = { setup, code, TILL };
if (require.main === module)
  setup(process.argv[2], process.argv[3]).then(
    (x) => {
      console.log(x);
    },
    (e) => {
      console.error(e);
      process.exit(1);
    }
  );
