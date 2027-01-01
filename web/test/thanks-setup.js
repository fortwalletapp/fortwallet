'use strict';
// Puts on a local chain the contract of the community sale (evm/src/FortThanks.sol), from the very code of the zip (evm/thanks-code.txt), at the address that it has on the real network.
//   node test/thanks-setup.js http://127.0.0.1:8545   -> prints its address, and the fingerprint of what is there
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const MAKER = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const TILL = '0x92541DF9185684221f635C64C17EAACBD515Ac53';
const code = () => fs.readFileSync(path.join(__dirname, '..', '..', 'evm', 'thanks-code.txt'), 'utf8').trim();
const SALT = ethers.hexlify(ethers.toUtf8Bytes('FortThanks 1')).padEnd(66, '0');
const init = () => ethers.concat([code(), ethers.zeroPadValue(TILL, 32)]);
const place = () => ethers.getCreate2Address(MAKER, SALT, ethers.keccak256(init()));
async function setup(url) {
  const p = new ethers.JsonRpcProvider(url, undefined, { staticNetwork: true, cacheTimeout: -1 });
  try {
    await p.send('anvil_setCode', [
      '0xcA11bde05977b3631167028862bE2a173976CA11',
      fs.readFileSync(path.join(__dirname, 'multicall3.txt'), 'utf8').trim(),
    ]);
    if ((await p.getCode(MAKER)) === '0x')
      await p.send('anvil_setCode', [
        MAKER,
        '0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3',
      ]);
    const at = place();
    if ((await p.getCode(at)) === '0x') {
      const boss = await p.getSigner(0);
      await (await boss.sendTransaction({ to: MAKER, data: ethers.concat([SALT, init()]) })).wait();
    }
    if ((await p.getCode(at)) === '0x') throw new Error('the contract is not there');
    return at;
  } finally {
    p.destroy();
  }
}
module.exports = { setup, MAKER, TILL, code, place, SALT };
if (require.main === module)
  setup(process.argv[2]).then(
    async (x) => {
      const p = new ethers.JsonRpcProvider(process.argv[2]);
      console.log(x);
      console.log(ethers.keccak256(await p.getCode(x)));
      p.destroy();
    },
    (e) => {
      console.error(e);
      process.exit(1);
    }
  );
