'use strict';
// Live check, nothing is signed or sent: real routes from the route service, read by inspectSwap() for a public address that holds
// the tokens, then the same routes with a lie in what was asked. NODE_USE_ENV_PROXY=1 node tools/check-solswap.js
const SOL = require('../shared/solana');
const LIFI = require('../lib/lifi');
const RPC = require('../lib/rpc');
const chain = require('../lib/chains').loadSolana();
const ME = process.argv[2] || '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const EVM = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const N = '1'.repeat(32);
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const Z = '0x' + '0'.repeat(40);
const rpc = async (m, p) => {
  for (let i = 0; ; i += 1) {
    try {
      return await RPC.call(chain, m, p, 20000);
    } catch (e) {
      if (i > 4) throw e;
      await new Promise((r) => {
        setTimeout(r, 2500);
      });
    }
  }
};
(async () => {
  let ok = 0;
  let n = 0;
  const say = (name, good, x) => {
    n += 1;
    ok += good ? 1 : 0;
    console.log(good ? 'PASS' : 'FAIL', name, x || '');
  };
  for (const [to, a, b, amount] of [
    [501, N, USDC, '200000000'],
    [501, USDC, N, '30000000'],
    [501, USDC, JUP, '30000000'],
    [501, N, JUP, '100000000'],
    [8453, N, Z, '200000000'],
    [8453, USDC, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', '30000000'],
    [4663, N, Z, '200000000'],
  ])
    for (const order of ['CHEAPEST', 'FASTEST']) {
      let q;
      try {
        q = await LIFI.get(
          '/quote',
          {
            fromChain: LIFI.toLifi(501),
            toChain: LIFI.toLifi(to),
            fromToken: a,
            toToken: b,
            fromAmount: amount,
            fromAddress: ME,
            toAddress: to === 501 ? ME : EVM,
            order,
            integrator: 'fortwallet',
            fee: 0.005,
          },
          {},
          30000
        );
      } catch (e) {
        console.log('no route', to, e.message);
        continue;
      }
      const p = {
        b64: q.transactionRequest.data,
        me: ME,
        from: a,
        to: to === 501 ? b : null,
        amount: BigInt(amount),
        min: BigInt(q.estimate.toAmountMin),
        rpc,
      };
      const label = `${a.slice(0, 4)}->${b.slice(0, 6)} on ${to} (${q.tool})`;
      const r = await SOL.inspectSwap(p);
      say(label, !r.length, r.join('; '));
      if (order === 'FASTEST') continue;
      say('  a route that takes twice what is shown is refused', (await SOL.inspectSwap({ ...p, amount: BigInt(amount) / 2n })).length > 0);
      say('  a route that takes another token is refused', (await SOL.inspectSwap({ ...p, from: JUP })).length > 0);
      if (to === 501)
        say(
          '  a route that brings less than promised is refused',
          (await SOL.inspectSwap({ ...p, min: p.min * 2n + 10n ** 9n })).length > 0
        );
      await new Promise((r2) => {
        setTimeout(r2, 1500);
      });
    }
  console.log(`${ok}/${n}`);
  process.exit(ok === n ? 0 : 1);
})();
