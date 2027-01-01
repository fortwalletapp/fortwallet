'use strict';
// "Clean up", tried on the real networks. Nothing is signed or sent.
//   node tools/try-cleanup.js                      Solana: a few strangers met in the last block, each lot tried by the network itself, and what it gives compared with what the page would say
//   node tools/try-cleanup.js <address> [...]      the same for these addresses
//   node tools/try-cleanup.js evm [ids]            wrapped coins, on local copies (Anvil) of the main networks: wrapped, then given back
const { spawn } = require('node:child_process');
const { Interface } = require('ethers');
const RPC = require('../lib/rpc');
const Chains = require('../lib/chains');
const { makeCleanup, WRAPPED } = require('../lib/cleanup');
const C = require('../shared/solana-cleanup');
const SOL = require('../shared/solana');
const sol = (n) => (Number(n) / 1e9).toFixed(6);
const nap = (ms) =>
  new Promise((r) => {
    setTimeout(r, ms);
  });
const solana = Chains.loadSolana();
const ask = async (m, p, ms = 20_000) => {
  for (let i = 0; ; i += 1) {
    try {
      return await RPC.call(solana, m, p, ms);
    } catch (e) {
      if (i >= 5) throw e;
      await nap(1500 * (i + 1));
    }
  }
};

async function strangers(n) {
  const slot = await ask('getSlot', [{ commitment: 'finalized' }]);
  const b = await ask(
    'getBlock',
    [slot - 5, { encoding: 'json', transactionDetails: 'accounts', rewards: false, maxSupportedTransactionVersion: 1 }],
    40_000
  );
  const out = [];
  for (const t of b.transactions) {
    const p = t.transaction.accountKeys.find((k) => k.signer);
    if (p && SOL.isWallet(p.pubkey) && !out.includes(p.pubkey)) out.push(p.pubkey);
  }
  return out.sort(() => Math.random() - 0.5).slice(0, n);
}
async function one(tool, me) {
  const v = await tool.view(me);
  if (!v.accounts.length) return null;
  const r = await tool.deposit();
  const list = (await tool.accounts(me)).list.map((a) => C.sort(a, tool.least(r, a.size)));
  const s = tool.count(list, r);
  const items = list.flatMap((a) =>
    a.shut
      ? a.extra > 0n
        ? [{ what: 'extra', a }]
        : []
      : a.kind === 'empty' || a.kind === 'wsol'
        ? [{ what: 'close', a }]
        : a.extra > 0n
          ? [{ what: 'extra', a }]
          : []
  );
  const burns = list
    .filter((a) => a.kind === 'held' && !a.shut)
    .slice(0, 24)
    .map((a) => ({ what: 'burn', a }));
  console.log(
    `${me}  ${list.length} accounts, ${sol(v.coin)} SOL. Without touching a token: ${sol(s.back)} SOL (${s.extra.n} deposits in excess, ${s.empty.n} empty, ${s.stuck} that cannot close)`
  );
  let good = 0;
  let bad = 0;
  const why = [];
  const run = async (lots, name) => {
    for (const lot of lots.slice(0, 6)) {
      let l = lot;
      for (let k = 0; k < 8 && l.length; k += 1) {
        const x = await C.rehearse({ me, items: l, blockhash: '1'.repeat(32), rpc: ask });
        if (x.ok) {
          good += l.length;
          const want = l.reduce((n, i) => n + C.gives(i), 0n);
          why.push(`${name}: ${l.length} accepted, ${sol(want)} expected, ${sol(x.back)} arrive`);
          break;
        }
        if (!x.item) {
          bad += l.length;
          why.push(`${name}: ${x.why}`);
          break;
        }
        bad += 1;
        why.push(`${name}: ${x.why} for ${x.item.a.address} (${x.item.a.program === C.TOKEN22 ? 'Token-2022' : 'Token'})`);
        l = l.filter((i) => i !== x.item);
      }
    }
  };
  await run(C.lots(me, items), 'take back');
  await run(C.lots(me, burns), 'burn');
  for (const w of why) console.log(`    ${w}`);
  return { good, bad };
}
async function onSolana(list) {
  const tool = makeCleanup({ solana, call: (c, m, p, ms) => ask(m, p, ms), spot: { prices: async () => new Map() } });
  const { each } = await tool.deposit();
  console.log(`The network asks ${each} lamports a byte: ${sol(293 * each)} SOL for a token account (0.002039 before September 2026).`);
  const sum = { good: 0, bad: 0 };
  for (const a of list.length ? list : await strangers(12)) {
    try {
      const r = await one(tool, a);
      if (r) {
        sum.good += r.good;
        sum.bad += r.bad;
      }
    } catch (e) {
      console.log(`${a}: ${e.message}`);
    }
    await nap(800);
  }
  console.log(`\n${sum.good} accounts accepted by the network, ${sum.bad} refused and set aside.`);
}

const I = new Interface(['function deposit() payable', 'function withdraw(uint256)', 'function balanceOf(address) view returns (uint256)']);
async function onEvm(ids) {
  const me = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
  let bad = 0;
  let port = 8790;
  for (const c of Chains.load().filter((x) => WRAPPED[x.id] && (!ids.length || ids.includes(x.id)))) {
    port += 1;
    const p = spawn('anvil', ['--fork-url', c.fallbackRpc || c.rpc, '--port', String(port), '--silent', '--retries', '10'], {
      stdio: 'ignore',
    });
    const rpc = async (method, params = []) => {
      const r = await fetch(`http://127.0.0.1:${port}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    };
    try {
      for (let i = 0; i < 40; i += 1) {
        try {
          await rpc('eth_blockNumber');
          break;
        } catch {
          await nap(700);
        }
      }
      const w = WRAPPED[c.id];
      const bal = async () => BigInt(await rpc('eth_call', [{ to: w, data: I.encodeFunctionData('balanceOf', [me]) }, 'latest']));
      const send = async (tx) => {
        const h = await rpc('eth_sendTransaction', [{ from: me, ...tx }]);
        for (let i = 0; i < 30; i += 1) {
          const r = await rpc('eth_getTransactionReceipt', [h]);
          if (r) return r;
          await nap(300);
        }
        throw new Error('no receipt');
      };
      await rpc('anvil_setCode', [me, '0x']);
      await rpc('anvil_setBalance', [me, `0x${(10n ** 20n).toString(16)}`]);
      const old = await bal();
      const v = 10n ** 16n;
      await send({ to: w, value: `0x${v.toString(16)}`, data: I.encodeFunctionData('deposit') });
      const held = await bal();
      const eth0 = BigInt(await rpc('eth_getBalance', [me, 'latest']));
      const r = await send({ to: w, data: I.encodeFunctionData('withdraw', [held]) });
      const got =
        BigInt(await rpc('eth_getBalance', [me, 'latest'])) - eth0 + BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice) + BigInt(r.l1Fee || 0);
      const ok = r.status === '0x1' && held - old === v && got === held && (await bal()) === 0n;
      if (!ok) bad += 1;
      console.log(
        `${ok ? 'OK ' : 'BAD'} ${c.name}: ${w}, ${Number(BigInt(r.gasUsed))} gas, ${ok ? 'every unit came back' : `held ${held}, came back ${got}, status ${r.status}`}`
      );
    } catch (e) {
      bad += 1;
      console.log(`BAD ${c.name}: ${e.message}`);
    } finally {
      p.kill();
    }
  }
  process.exitCode = bad ? 1 : 0;
}
const args = process.argv.slice(2);
(args[0] === 'evm' ? onEvm(args.slice(1).map(Number)) : onSolana(args)).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
