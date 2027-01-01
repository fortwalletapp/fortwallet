'use strict';
// Puts on a local chain what the launchpad needs: the wrapped coin, the real factory of Uniswap v3 (its code as it is on Robinhood Chain, evm/test/UniV3.sol), the token locker and the
// launch contracts.   node test/launch-setup.js <rpc> [till] [locker] -> { shop, fair, lock, weth, factory }   (after: cd evm && forge build)
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const EVM = path.join(__dirname, '..', '..', 'evm');
const art = (f, n) => JSON.parse(fs.readFileSync(path.join(EVM, 'out', f, `${n}.json`), 'utf8'));
const FACTORY = '0x1f7d7550B1b028f7571E69A784071F0205FD2EfA';
const WETH = '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73';
async function setup(url, { till = '0x00000000000000000000000000000000000Bee5F', lock = null } = {}) {
  const p = new ethers.JsonRpcProvider(url, 31337, { staticNetwork: true, cacheTimeout: -1 });
  const boss = await p.getSigner(0);
  const raw = (m, a) => p.send(m, a);
  const make = async (f, n, ...a) => {
    const A = art(f, n);
    const c = await new ethers.ContractFactory(A.abi, A.bytecode.object, boss).deploy(...a);
    await c.waitForDeployment();
    return c.getAddress();
  };
  await raw('anvil_setCode', [
    '0xcA11bde05977b3631167028862bE2a173976CA11',
    fs.readFileSync(path.join(__dirname, 'multicall3.txt'), 'utf8').trim(),
  ]);
  await raw('anvil_setCode', [FACTORY, `0x${/hex"([0-9a-f]+)"/i.exec(fs.readFileSync(path.join(EVM, 'test', 'UniV3.sol'), 'utf8'))[1]}`]);
  await raw('anvil_setCode', [WETH, art('UniV3.sol', 'Weth9').deployedBytecode.object]);
  const slot = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256'], [10000, 4]));
  await raw('anvil_setStorageAt', [FACTORY, slot, ethers.toBeHex(200, 32)]);
  await raw('anvil_setStorageAt', [FACTORY, ethers.toBeHex(3, 32), ethers.zeroPadValue(await boss.getAddress(), 32)]); // the pools of 1%, and the owner of the factory
  const box = lock || (await make('FortLock.sol', 'FortLock'));
  const shop = await make('FortLaunch.sol', 'FortLaunch', till, FACTORY, WETH, box, 7000);
  const fair = await make('FortFair.sol', 'FortFair', till, FACTORY, WETH, box, 7000);
  p.destroy();
  return { shop, fair, lock: box, weth: WETH, factory: FACTORY, till };
}
module.exports = { setup, art, WETH, FACTORY };
if (require.main === module)
  setup(process.argv[2], { ...(process.argv[3] ? { till: process.argv[3] } : {}), lock: process.argv[4] || null }).then(
    (x) => {
      console.log(JSON.stringify(x));
    },
    (e) => {
      console.error(e);
      process.exit(1);
    }
  );
