'use strict';
// For the browser test of the wallet page and of "Send": a copy of Robinhood Chain with the platform's own token, and tokens that no list knows.
//   node test/purse-setup.js http://127.0.0.1:8545            -> prints the address of our own token
//   node test/purse-setup.js http://127.0.0.1:8545 0x<wallet> 0x<own token>   -> sends them all to this wallet, prints their addresses
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const [, , url, to, own] = process.argv;
const art = (f, n) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'evm', 'out', `${f}.sol`, `${n}.json`), 'utf8'));
(async () => {
  const p = new ethers.JsonRpcProvider(url, undefined, { staticNetwork: true, cacheTimeout: -1 });
  const boss = await p.getSigner(0);
  await p.send('anvil_setCode', [
    '0xcA11bde05977b3631167028862bE2a173976CA11',
    fs.readFileSync(path.join(__dirname, 'multicall3.txt'), 'utf8').trim(),
  ]);
  if (!to) {
    const A = art('Pacts.t', 'Coin');
    const c = await new ethers.ContractFactory(A.abi, A.bytecode.object, boss).deploy();
    await c.waitForDeployment();
    console.log(await c.getAddress());
    p.destroy();
    return;
  }
  await (await new ethers.Contract(own, ['function mint(address,uint256)'], boss).mint(to, 52_340n * 10n ** 18n)).wait();
  const A = art('FortLaunch', 'FortToken');
  const out = {};
  for (const [name, symbol, n] of [
    ['Moon Cat', 'MCAT', 1_234_567n],
    ['Visit free-eth.com to claim', 'ETH2', 5000n],
    ['USD Coin', 'USDC', 900n],
  ]) {
    const c = await new ethers.ContractFactory(A.abi, A.bytecode.object, boss).deploy(name, symbol, 'u');
    await c.waitForDeployment();
    await (await c.transfer(to, n * 10n ** 18n)).wait();
    out[symbol] = await c.getAddress();
  }
  await p.send('anvil_mine', ['0x8']);
  console.log(JSON.stringify(out));
  p.destroy(); // the pages read a few blocks behind the last one
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
