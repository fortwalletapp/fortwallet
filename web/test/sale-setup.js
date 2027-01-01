'use strict';
// Puts on a local chain the contract that opens direct sales (evm/src/FortSale.sol), from the very code of the zip (evm/sale-code.txt) and at its real address: the pages compare what they
// find there with the tested one.   node test/sale-setup.js http://127.0.0.1:8545 [first]   -> prints its address. first: the contract of the morning of 30 Dec 2026, without a commission, whose sales go on
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const MAKER = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const TILL = '0x92541DF9185684221f635C64C17EAACBD515Ac53';
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'evm', f), 'utf8').trim();
const code = () => read('sale-code.txt');
const salt = (n) => ethers.hexlify(ethers.toUtf8Bytes(`FortSales ${n}`)).padEnd(66, '0');
const init = (first) => (first ? read('sale-code-1.txt') : ethers.concat([code(), ethers.zeroPadValue(TILL, 32)]));
const place = (first) => ethers.getCreate2Address(MAKER, salt(first ? 1 : 2), ethers.keccak256(init(first)));
async function setup(url, first = false) {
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
    const at = place(first);
    if ((await p.getCode(at)) === '0x') {
      const boss = await p.getSigner(0);
      await (await boss.sendTransaction({ to: MAKER, data: ethers.concat([salt(first ? 1 : 2), init(first)]) })).wait();
    }
    if ((await p.getCode(at)) === '0x') throw new Error('the contract is not there');
    return at;
  } finally {
    p.destroy();
  }
}
module.exports = { setup, MAKER, TILL, code, place };
if (require.main === module)
  setup(process.argv[2], process.argv[3] === 'first').then(
    (x) => {
      console.log(x);
    },
    (e) => {
      console.error(e);
      process.exit(1);
    }
  );
