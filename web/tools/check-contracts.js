'use strict';
// Are the contracts that are online those of this repository?
//
//   cd evm && forge install foundry-rs/forge-std --no-git && forge build      (Foundry: https://getfoundry.sh)
//   cd ../web && npm ci && npm run check:contracts
//
// Foundry compiles the sources of evm/src on your computer. This asks a public node of each network for the code that lives at each address
// of evm/deployed.json, and compares it with yours, byte for byte. Only one thing is left aside, and written here instead of being hidden:
// the values that a contract receives once, when it is put online, and that are part of its code for good (the network, where a fee goes).
// Another node than the public one: NODE_8453=https://... npm run check:contracts
const fs = require('node:fs');
const path = require('node:path');
const { Interface, getAddress, keccak256 } = require('ethers');

const EVM = path.join(__dirname, '..', '..', 'evm');
const { contracts, nodes } = JSON.parse(fs.readFileSync(path.join(EVM, 'deployed.json'), 'utf8'));
const NAMES = { 1: 'Ethereum', 10: 'OP Mainnet', 56: 'BNB Chain', 137: 'Polygon', 4663: 'Robinhood Chain', 8453: 'Base', 42161: 'Arbitrum' };
const trouble = [];
const silent = [];

/** what Foundry made here of one contract */
function ours(name) {
  const out = path.join(EVM, 'out');
  const at = fs.existsSync(out) ? fs.readdirSync(out).map((d) => path.join(out, d, `${name}.json`)).find((f) => fs.existsSync(f)) : null;
  if (!at) throw new Error(`${name} is not compiled here. First: cd evm && forge install foundry-rs/forge-std --no-git && forge build`);
  const { bytecode, deployedBytecode } = JSON.parse(fs.readFileSync(at, 'utf8'));
  return { birth: bytecode.object, code: deployedBytecode.object.slice(2), holes: Object.values(deployedBytecode.immutableReferences || {}).map((l) => l.map(({ start, length }) => [start * 2, length * 2])) };
}

async function ask(chain, method, params) {
  for (let i = 0; ; i += 1) {
    try {
      const res = await fetch(process.env[`NODE_${chain}`] || nodes[chain], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30_000) });
      const { result, error } = await res.json();
      if (result === undefined) throw new Error(error ? error.message : `the node answers ${res.status}`);
      return result;
    } catch (e) {
      if (i === 5) throw Object.assign(new Error(`no answer (${e.message})`), { silent: true });
      await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
    }
  }
}

/** the same code? -> null when it is not, else the values that it received when it was put online */
function same(live, mine) {
  let code = live.slice(2).toLowerCase();
  if (code.length !== mine.code.length) return null;
  const values = [];
  for (const places of mine.holes) {
    const [[start, size]] = places;
    const value = code.slice(start, start + size);
    for (const [s, n] of places) {
      if (code.slice(s, s + n) !== value) return null; // one value, the same everywhere
      code = code.slice(0, s) + mine.code.slice(s, s + n) + code.slice(s + n);
    }
    values.push(value);
  }
  return code === mine.code.toLowerCase() ? values : null;
}
/** the addresses among these values: who receives a fee, which contract it works with */
const addresses = (values) => [...new Set(values.filter((v) => /^0{24}(?!0{16})/.test(v)).map((v) => getAddress(`0x${v.slice(24)}`)))];

async function one(c, chain) {
  const where = `${c.name} on ${NAMES[chain]}`;
  const live = await ask(chain, 'eth_getCode', [c.address, 'latest']);
  if (live === '0x') return c.soon ? null : trouble.push(`${where}: nothing at this address`);
  const values = same(live, ours(c.name));
  if (!values) return trouble.push(`${where}: not the code of this repository`);
  if (c.makes) {
    const io = new Interface([`function ${c.makes.hash}() view returns (bytes32)`]);
    const hash = await ask(chain, 'eth_call', [{ to: c.address, data: io.encodeFunctionData(c.makes.hash) }, 'latest']);
    if (hash !== keccak256(ours(c.makes.name).birth)) return trouble.push(`${where}: what it makes is not ${c.makes.name} of this repository`);
  }
  for (const i of c.inside || []) {
    const word = i.ask.replace('()', '');
    const io = new Interface([`function ${word}() view returns (${i.list ? 'address[]' : 'address'})`]);
    const [got] = io.decodeFunctionResult(word, await ask(chain, 'eth_call', [{ to: c.address, data: io.encodeFunctionData(word) }, 'latest']));
    for (const at of i.list ? got : [got]) {
      const code = await ask(chain, 'eth_getCode', [at, 'latest']);
      if (!i.among.some((name) => same(code, ours(name)))) return trouble.push(`${where}: the model at ${at} is none of this repository`);
    }
  }
  return values;
}

async function main() {
  for (const c of contracts) {
    const all = await Promise.all(c.networks.map((chain) => one(c, chain).catch((e) => void (e.silent ? silent : trouble).push(`${c.name} on ${NAMES[chain]}: ${e.message}`))));
    const good = all.filter(Array.isArray);
    const say = good.length === c.networks.length ? 'same code' : all.every((x) => x === null) ? 'not yet' : `${good.length} of ${c.networks.length}`;
    console.log(`${say.padEnd(10)} ${c.name.padEnd(23)} ${c.address}  ${c.networks.map((n) => NAMES[n]).join(', ')}`);
    const named = addresses(good.flat()).filter((a) => a !== c.address);
    if (named.length) console.log(`${' '.repeat(11)}written in it for good: ${named.join(', ')}`);
  }
  if (silent.length) console.error(`\nThese nodes did not answer, so nothing is known: try again, or name another node.\n${silent.join('\n')}`);
  if (trouble.length) console.error(`\n${trouble.join('\n')}\n\n${trouble.every((x) => /is not compiled here/.test(x)) ? 'Nothing is known about these: compile them first, then run this again.' : 'Do not use what is named above, and tell us (SECURITY.md).'}`);
  if (!trouble.length && !silent.length) console.log('\nEvery contract online is the one of this repository.');
  return process.exit(trouble.length ? 1 : silent.length ? 2 : 0);
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
