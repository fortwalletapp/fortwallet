'use strict';
// For the browser tests: puts the contract of the rules inside people's own addresses (evm/src/FortRules.sol) on a local chain, prints its address.
//   node test/xpay-setup-rules.js <rpc> <address of FortXPay>
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
(async () => {
  const [rpc, at] = process.argv.slice(2);
  const p = new ethers.JsonRpcProvider(rpc);
  const owner = await p.getSigner(0);
  const A = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'evm', 'out', 'FortRules.sol', 'FortRules.json'), 'utf8'));
  const c = await (await new ethers.ContractFactory(A.abi, A.bytecode.object, owner).deploy(at)).waitForDeployment();
  console.log(await c.getAddress());
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
