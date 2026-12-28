'use strict';
// For the browser tests: puts the contract of the payments by tweet on a local chain, with the keys of the server that will use it.
//   XPAY_KEYS_FILE=... node test/xpay-setup.js http://127.0.0.1:8545 <token> [<stock token>]      -> prints the address of the contract
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const { loadKeys } = require('../lib/xpay/chain');
const { capsFor } = require('../lib/xpay/stocks');
const [, , url, token, stock] = process.argv;
const Z = ethers.ZeroAddress;
(async () => {
  const p = new ethers.JsonRpcProvider(url, undefined, { staticNetwork: true, cacheTimeout: -1 });
  const owner = new ethers.Wallet('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', p); // Anvil's first public test key
  const k = loadKeys(process.env.XPAY_KEYS_FILE);
  const [att, rel] = [k.attester, k.relayer].map((x) => new ethers.Wallet(x).address);
  const C = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'evm', 'out', 'FortXPay.sol', 'FortXPay.json'), 'utf8'));
  const c = await (await new ethers.ContractFactory(C.abi, C.bytecode.object, owner).deploy(owner.address, att, rel)).waitForDeployment();
  const e = ethers.parseEther;
  await (
    await c.setCaps(
      [Z, token],
      [
        { on: true, least: e('0.0001'), each: e('0.12'), instant: e('0.03'), daily: e('0.3') },
        { on: true, least: 100_000n, each: 200_000_000n, instant: 50_000_000n, daily: 500_000_000n },
      ]
    )
  ).wait();
  if (stock) await (await c.setCaps([stock], [{ on: true, ...capsFor(400.1) }])).wait();
  await (await owner.sendTransaction({ to: rel, value: e('5') })).wait();
  console.log(await c.getAddress());
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
