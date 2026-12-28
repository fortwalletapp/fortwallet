'use strict';
// Live check, nothing is sent: a transfer of USDC (SPL) and of PYUSD (Token-2022) from real holders, simulated by Solana itself.
const SOL = require('../shared/solana');
const { loadSolana } = require('../lib/chains');
const { call } = require('../lib/rpc');
const c = loadSolana();
const TO = SOL.fromSeed(new Uint8Array(64).fill(7)).address;
(async () => {
  for (const [name, mint] of [
    ['USDC', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
    ['PYUSD', '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo'],
  ]) {
    const m = (await call(c, 'getAccountInfo', [mint, { encoding: 'jsonParsed' }], 15000)).value;
    const ext = (m.data.parsed.info.extensions || []).map(
      (x) => x.extension + (x.state && x.state.programId ? ` ${x.state.programId}` : '')
    );
    const holder = process.argv[2] || '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9'; // a public exchange wallet
    const a = ((await call(c, 'getTokenAccountsByOwner', [holder, { mint }, { encoding: 'jsonParsed' }], 15000)).value || [])[0];
    if (!a) {
      console.log(name, m.owner, 'this holder has none', ext);
      continue;
    }
    const p = {
      from: holder,
      to: TO,
      mint,
      program: m.owner,
      source: a.pubkey,
      decimals: m.data.parsed.info.decimals,
      amount: 1000000n,
      blockhash: '1'.repeat(32),
    };
    const msg = SOL.tokenMessage(p);
    const raw = Buffer.concat([Buffer.from([1]), Buffer.alloc(64), Buffer.from(msg)]);
    const r = await call(
      c,
      'simulateTransaction',
      [raw.toString('base64'), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true }],
      15000
    );
    console.log(
      name,
      SOL.tokenAccountOf(holder, mint, m.owner) === a.pubkey ? 'same account address' : 'other account',
      JSON.stringify(r.value.err),
      r.value.unitsConsumed,
      'units',
      ext.join(', ')
    );
    if (r.value.err) console.log(r.value.logs);
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
