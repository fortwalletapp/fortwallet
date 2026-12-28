'use strict';
// The platform's own token, as the owner of the site declares it on the server with one command: "coming soon",
// then its address, then the lock of the team's tokens. The home page shows it, the Buy page knows it is the real one, and copies of it are named.
//   - Kept in data/token.json, next to the database. It is read again as soon as it changes: a launch needs no restart and no new version.
//   - It is written on the server itself. No page of the site can do it, and none must ever: whoever changes this address sends every visitor to
//     another token.
//   - A lock made on HoodLock is read on the network itself, again and again: what the page says is what the contract holds now. For the other
//     services, the amount and the date are those the team typed, and the page says so.
const fs = require('node:fs');
const path = require('node:path');
const { getAddress, Interface } = require('ethers');
const SOL = require('../shared/solana');
const { bare } = require('./lookalike');
const HOOD = '0xD0f7D8C6E9F6D80c297BEbE4f7Fd1B9c8125c32F'.toLowerCase();
const LOCK = new Interface(['function getLock(uint256) view returns (address owner,address token,uint256 amount,uint256 until,bool gone)']);
const TOKEN = new Interface([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
]);
const LOCKERS = [
  ['HoodLock', 'hoodlock.tech'],
  ['Titan Locker', 'titanlocker.com'],
  ['Team Finance', 'team.finance'],
  ['UNCX', 'uncx.network'],
  ['Streamflow', 'streamflow.finance'],
];
const NETS = { 4663: 'Robinhood Chain', 501: 'Solana', 8453: 'Base', 1: 'Ethereum', 56: 'BNB Chain' };
const FAR = Date.UTC(2200, 0, 1);
const DAY = 86_400_000;
const low = (a) => String(a || '').toLowerCase();
const fileOf = (env = process.env) =>
  env.TOKEN_FILE || path.join(path.dirname(env.DB_FILE || path.join(__dirname, '..', 'data', 'fortwallet.db')), 'token.json');
const clean = (s, n) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} .$&+_'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);

/** the service behind the link of a lock, or null: https, and one of the names above, never something that looks like them. -> { by, url, id } */
function locker(text) {
  let u;
  try {
    u = new URL(String(text || '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.href.length > 300) return null;
  const f = LOCKERS.find(([, h]) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  if (!f) return null;
  const m = f[0] === 'HoodLock' && /^\/proof\/lock\/(\d{1,12})\/?$/.exec(u.pathname);
  return { by: f[0], url: u.href, id: m ? m[1] : null };
}
/** the address of a token: { chainId, address } or null. 0x...: Robinhood Chain, unless another network is named */
function place(text, chain) {
  const s = String(text || '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) {
    let a;
    try {
      a = getAddress(s);
    } catch {
      return null;
    }
    return /^0x0{38}/.test(a) ? null : { chainId: Number(chain) || 4663, address: a };
  }
  return !chain && SOL.isAddress(s) ? { chainId: 501, address: s } : null;
}
/** what is written in the file, checked line by line: a mistake in it shows nothing rather than something wrong */
function check(j) {
  if (!j || typeof j !== 'object') return null;
  if (j.state === 'soon') return { state: 'soon', when: Number.isSafeInteger(j.when) && j.when > 0 ? j.when : null };
  if (j.state !== 'live') return null;
  const p = place(j.address, j.chainId === 501 ? null : j.chainId);
  const symbol = clean(j.symbol, 16);
  if (
    !p ||
    p.chainId !== j.chainId ||
    !symbol ||
    !Number.isInteger(j.decimals) ||
    j.decimals < 0 ||
    j.decimals > 36 ||
    !/^\d{1,60}$/.test(String(j.supply))
  )
    return null;
  const locks = (Array.isArray(j.locks) ? j.locks : [])
    .slice(0, 6)
    .map((l) => {
      const k = locker(l && l.url);
      return k && /^\d{1,60}$/.test(String(l.amount)) && Number.isSafeInteger(l.until)
        ? { ...k, amount: String(l.amount), until: l.until, typed: !k.id }
        : null;
    })
    .filter(Boolean);
  const steps =
    Array.isArray(j.steps) &&
    j.steps.length &&
    j.steps.length <= 6 &&
    j.steps.every(
      (s, i, l) =>
        Array.isArray(s) &&
        Number.isSafeInteger(s[0]) &&
        s[0] > 0 &&
        s[1] >= 0 &&
        s[1] < 0.02 &&
        (!i || (s[0] > l[i - 1][0] && s[1] < l[i - 1][1]))
    )
      ? j.steps.map(([min, fee]) => ({ min, fee }))
      : null;
  return {
    state: 'live',
    ...p,
    network: NETS[p.chainId] || clean(j.network, 24) || `Network ${p.chainId}`,
    name: clean(j.name, 40) || symbol,
    symbol,
    decimals: j.decimals,
    supply: String(j.supply),
    at: Number(j.at) || 0,
    locks,
    steps,
  };
}

const kept = new Map(); // file -> what it said last
function look(file) {
  const h = kept.get(file) || { t: 0, key: null, v: null, n: 0 };
  if (Date.now() - h.t < 1000) return h;
  h.t = Date.now();
  let key = '';
  try {
    const s = fs.statSync(file);
    key = `${s.mtimeMs}|${s.size}|${s.ino}`;
  } catch {
    /* no such file: no token */
  }
  if (key !== h.key) {
    let v = null;
    try {
      if (key) v = check(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (key && !v) console.error('token.json cannot be used: the home page shows no token.');
      h.v = v;
      h.key = key;
      h.n += 1;
    } catch (e) {
      console.error(`token.json: ${e.message}`);
    }
  }
  kept.set(file, h);
  return h;
}
const now = (file = fileOf()) => look(file).v;
const live = (file) => {
  const v = now(file);
  return v && v.state === 'live' ? v : null;
};
const version = (file = fileOf()) => look(file).n;
/** written in one go: a page never reads half a file. null: no token at all */
function save(v, file = fileOf()) {
  if (!v) {
    fs.rmSync(file, { force: true });
  } else {
    const c = check(v);
    if (!c) throw new Error('not valid');
    const tmp = `${file}.new`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, `${JSON.stringify({ ...c, steps: c.steps ? c.steps.map((s) => [s.min, s.fee]) : undefined }, null, 1)}\n`, {
      mode: 0o644,
    });
    fs.renameSync(tmp, file);
  }
  kept.delete(file);
}

/** the token at this address, read on its network. call(method, params) -> what a node answers. null: no token there */
async function read(call, { chainId, address }) {
  if (chainId === 501) {
    const r = await call('getAccountInfo', [address, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    const i = r && r.value && r.value.data && r.value.data.parsed && r.value.data.parsed.type === 'mint' ? r.value.data.parsed.info : null;
    return i ? { name: '', symbol: '', decimals: i.decimals, supply: String(i.supply) } : null;
  } // its name is kept elsewhere: it is typed
  const code = await call('eth_getCode', [address, 'latest']);
  if (!code || code === '0x') return null;
  const ask = async (f) => {
    try {
      return TOKEN.decodeFunctionResult(f, await call('eth_call', [{ to: address, data: TOKEN.encodeFunctionData(f) }, 'latest']))[0];
    } catch (e) {
      if (e.transport) throw e;
      return null;
    }
  };
  const [name, symbol, decimals, supply] = [await ask('name'), await ask('symbol'), await ask('decimals'), await ask('totalSupply')];
  return symbol === null || decimals === null || supply === null
    ? null
    : { name: clean(name, 40) || clean(symbol, 16), symbol: clean(symbol, 16), decimals: Number(decimals), supply: String(supply) };
}
/** a lock of HoodLock as it is now. -> { owner, token, amount, until, gone } or null when there is no such lock */
async function readLock(call, id) {
  const r = await call('eth_call', [{ to: HOOD, data: LOCK.encodeFunctionData('getLock', [BigInt(id)]) }, 'latest']);
  if (!r || r.length < 2 + 5 * 64) return null;
  const l = LOCK.decodeFunctionResult('getLock', r);
  if (/^0x0{40}$/.test(l.token)) return null;
  const until = l.until > BigInt(FAR / 1000) ? FAR : Number(l.until) * 1000;
  return { owner: l.owner, token: l.token, amount: String(l.amount), until, gone: l.gone };
}

const fresh = new Map(); // id of a lock -> what the network said last
/** what the pages show: a lock is given with its state now. ended: its date has passed, or the tokens were taken out */
function view(file = fileOf(), at = Date.now()) {
  const v = now(file);
  if (!v || v.state !== 'live') return v;
  const locks = v.locks.map((l) => {
    const f = l.id && fresh.get(l.id);
    const x = f ? { ...l, amount: f.amount, until: f.until } : l;
    return {
      ...x,
      forever: x.until >= FAR,
      ended: x.until <= at || !!(f && f.gone),
      share: BigInt(v.supply) > 0n ? Number((BigInt(x.amount) * 1_000_000n) / BigInt(v.supply)) / 1e4 : null,
    };
  });
  return { ...v, locks };
}
/** the locks are read again every ten minutes, and as soon as one is added */
async function refresh(call, file = fileOf()) {
  const v = live(file);
  if (!v || v.chainId !== 4663) return 0;
  let n = 0;
  for (const l of v.locks) {
    if (!l.id) continue;
    try {
      const f = await readLock(call, l.id);
      if (f && low(f.token) === low(v.address)) {
        fresh.set(l.id, f);
        n += 1;
      }
    } catch {
      /* the network does not answer: what we knew */
    }
  }
  return n;
}
function watch(call, file = fileOf()) {
  let seen = -1;
  let t = 0;
  const tick = () => {
    const n = version(file);
    if (n !== seen || Date.now() - t > 10 * 60_000) {
      seen = n;
      t = Date.now();
      refresh(call, file).catch(() => {});
    }
  };
  const h = setInterval(tick, 5000);
  h.unref();
  tick();
  return () => clearInterval(h);
}

/** is this other token dressed as ours? The same letters, whatever the alphabet they are taken from */
const copies = (t, file) => {
  const v = live(file);
  if (!v || !t) return false;
  const s = bare(v.symbol);
  const n = bare(v.name);
  return (s.length > 1 && bare(t.symbol || '') === s) || (n.length > 3 && bare(t.name || '') === n);
};
const isOurs = (chainId, address, file) => {
  const v = live(file);
  return !!v && v.chainId === Number(chainId) && (chainId === 501 ? v.address === address : low(v.address) === low(address));
};
/** an amount in whole tokens: 50000000000000000000000000 -> "50,000,000" */
const whole = (raw, d, lang = 'en-US') => {
  const n = BigInt(raw) / 10n ** BigInt(d);
  return n > 0n ? n.toLocaleString(lang) : '< 1';
};
module.exports = {
  fileOf,
  clean,
  locker,
  place,
  check,
  now,
  live,
  version,
  save,
  read,
  readLock,
  view,
  refresh,
  watch,
  copies,
  isOurs,
  whole,
  LOCKERS,
  NETS,
  FAR,
  DAY,
  HOOD,
};
