'use strict';
// For the browser tests: puts the models of the pacts and the place where they are made (evm/src/pacts) on a local chain.   node test/pact-setup.js http://127.0.0.1:8545   -> prints its address
// with a second word: a token to hold, whose name is MEME (anybody can make some)
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const [, , url, own] = process.argv;
const art = (f, n) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'evm', 'out', `${f}.sol`, `${n}.json`), 'utf8'));
(async () => {
  const p = new ethers.JsonRpcProvider(url, undefined, { staticNetwork: true, cacheTimeout: -1 });
  const boss = new ethers.Wallet('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', p); // Anvil's first public test key
  const put = async (A, ...a) =>
    (await (await new ethers.ContractFactory(A.abi, A.bytecode.object, boss).deploy(...a)).waitForDeployment()).getAddress();
  if (own) {
    console.log(await put(art('Pacts.t', 'Coin')));
    return;
  }
  const models = [];
  for (const n of ['FortBond', 'FortLegacy', 'FortDeal', 'FortGoal', 'FortHold', 'FortCircle'])
    models.push(await put(art(n, n), ...(['FortDeal', 'FortGoal'].includes(n) ? ['0x92541DF9185684221f635C64C17EAACBD515Ac53'] : [])));
  console.log(await put(art('FortPacts', 'FortPacts'), models));
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
