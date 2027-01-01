'use strict';
// Every token that a wallet received, even one that no list knows: somebody sent it, or it was bought somewhere else. The page of the wallet and the page "Send" show them all.
//   - On Robinhood Chain: the transfers that arrived at the address, read on the network's own node. Nothing is read twice: a reading begins where the last one ended.
//   - On the other networks: Alchemy says what an address holds, when the owner of the site gave a key (the one of the wallet tracker). Without it, the lists of known tokens remain.
// Nobody checked a token found this way: the pages say so, and never count it in the total. One whose name is an advert, or that says nothing of itself, is left out.
const { Interface, AbiCoder, id: hashOf, decodeBytes32String } = require('ethers');
const { MULTICALL3 } = require('./holdings');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const low = (a) => String(a || '').toLowerCase();
const hex = (n) => `0x${n.toString(16)}`;
const word = (a) => `0x${'0'.repeat(24)}${low(a).slice(2)}`;
const MOVED = hashOf('Transfer(address,address,uint256)');
const MC = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);
const T = new Interface([
  'function symbol() view returns (string)',
  'function name() view returns (string)',
  'function decimals() view returns (uint8)',
]);
/** the networks whose node searches the transfers of one address: how many blocks in one question, about how long a block is */ const WIDE =
  { 4663: { span: 30_000, ms: 118 } };
const FIRST = 16 * DAY;
const MOST = 45 * DAY;
const AGAIN = 45_000;
const HELD = 10 * MIN;
const FULL = 300; // how far one looks the first time: from the birth of an account, 45 days at most, and 16 days for a wallet brought here with its key; how often; the most tokens for one address
const clean = (s, n) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
/** "Visit abc.com to claim": a token sent to thousands of people so that they open a page */
const advert = (s) =>
  /https?:|www\.|\bt\.me\b|\.(?:com|io|xyz|net|org|app|site|top|gg|vip|link|click|online)\b|\b(?:claim|airdrop|visit|voucher|reward|redeem|gift)s?\b/i.test(
    s
  );

function makeArrivals({
  db,
  call,
  nodeOf = () => null,
  key = '',
  now = () => Date.now(),
  fetchImpl = fetch,
  wide = WIDE,
  pause = 250,
  picture = () => {} /* (network, token, address of its picture, symbol, name) */,
}) {
  db.exec(`CREATE TABLE IF NOT EXISTS arrived_tokens ( owner TEXT NOT NULL, chain_id INTEGER NOT NULL, token TEXT NOT NULL, symbol TEXT NOT NULL, name TEXT NOT NULL, decimals INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (owner, chain_id, token) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS token_names ( chain_id INTEGER NOT NULL, token TEXT NOT NULL, symbol TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (chain_id, token) ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS arrived_until ( owner TEXT NOT NULL, chain_id INTEGER NOT NULL, block INTEGER NOT NULL, PRIMARY KEY (owner, chain_id) ) WITHOUT ROWID;`);
  const q = {
    all: db.prepare(
      "SELECT token address, symbol, name, decimals FROM arrived_tokens WHERE owner = ? AND chain_id = ? AND symbol != '' ORDER BY at DESC LIMIT 300"
    ),
    has: db.prepare('SELECT token FROM arrived_tokens WHERE owner = ? AND chain_id = ?'),
    put: db.prepare(
      'INSERT OR IGNORE INTO arrived_tokens (owner, chain_id, token, symbol, name, decimals, at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ),
    until: db.prepare('SELECT block FROM arrived_until WHERE owner = ? AND chain_id = ?'),
    mark: db.prepare(
      'INSERT INTO arrived_until (owner, chain_id, block) VALUES (?, ?, ?) ON CONFLICT(owner, chain_id) DO UPDATE SET block = excluded.block'
    ),
    said: db.prepare('SELECT symbol, name, at FROM token_names WHERE chain_id = ? AND token = ?'),
    say: db.prepare('INSERT OR REPLACE INTO token_names (chain_id, token, symbol, name, at) VALUES (?, ?, ?, ?, ?)'),
    drop: db.prepare('DELETE FROM arrived_tokens WHERE owner = ?'),
    undo: db.prepare('DELETE FROM arrived_until WHERE owner = ?'),
  };
  const jobs = new Map();
  const last = new Map();
  const firsts = new Set();
  const at = (id, owner) => `${low(owner)}|${id}`;
  async function ask(c, method, params, ms = 12_000) {
    for (let k = 0; ; k += 1) {
      try {
        return await call(c, method, params, ms);
      } catch (e) {
        if (k >= 5 || !/too many|429|rate|limit|timeout|abort|header not found/i.test(`${e.message} ${e.name}`)) throw e;
        await new Promise((r) => {
          setTimeout(r, pause * (k + 1) ** 1.6);
        });
      }
    }
  }

  /** what each of these says of itself, in one question. One that has no symbol or no decimals is written down without a name: it is not asked again */
  async function name(c, owner, tokens) {
    const had = new Set(q.has.all(owner, c.id).map((x) => x.token));
    const l = [...new Set(tokens)].filter((t) => !had.has(t)).slice(0, Math.max(0, FULL - had.size));
    let n = 0;
    for (let i = 0; i < l.length; i += 60) {
      const part = l.slice(i, i + 60);
      const data = MC.encodeFunctionData('aggregate3', [
        part.flatMap((target) =>
          ['symbol', 'name', 'decimals'].map((f) => ({ target, allowFailure: true, callData: T.encodeFunctionData(f) }))
        ),
      ]);
      const [r] = MC.decodeFunctionResult('aggregate3', await ask(c, 'eth_call', [{ to: c.multicall || MULTICALL3, data }, 'latest']));
      const text = (x) => {
        if (!x || !x.success) return '';
        try {
          return AbiCoder.defaultAbiCoder().decode(['string'], x.returnData)[0];
        } catch {
          try {
            return decodeBytes32String(x.returnData.slice(0, 66));
          } catch {
            return '';
          }
        }
      }; // the oldest tokens write their name in 32 bytes
      part.forEach((t, k) => {
        const [s, m, d] = [text(r[3 * k]), text(r[3 * k + 1]), r[3 * k + 2]];
        let dec = -1;
        try {
          dec = d.success && d.returnData.length === 66 ? Number(BigInt(d.returnData)) : -1;
        } catch {
          /* no decimals: not a token that one can count */
        }
        const symbol = clean(s, 20);
        const full = clean(m, 60);
        const good = symbol && dec >= 0 && dec <= 36 && !advert(`${s} ${m}`);
        q.put.run(owner, c.id, t, good ? symbol : '', good ? full || symbol : '', good ? dec : 0, now());
        if (good) n += 1;
      });
    }
    return n;
  }
  /** the transfers that arrived since the last time, from the oldest to the newest */
  async function scan(c, owner, since) {
    const w = wide[c.id];
    const head = Number(await ask(c, 'eth_blockNumber', [])) - 3;
    const had = q.until.get(owner, c.id);
    let from = had ? had.block + 1 : null;
    let n = 0;
    if (from === null) {
      await held(c, owner).catch(() => 0);
      /* an older wallet, brought here with its key: what it holds since long */ const far = Math.min(head, 1_000_000);
      const stamp = async (b) => Number((await ask(c, 'eth_getBlockByNumber', [hex(b), false])).timestamp) * 1000;
      const [a, b] = far > 1000 ? await Promise.all([stamp(head), stamp(head - far)]) : [0, 0];
      const ms = a > b ? Math.max(20, (a - b) / far) : w.ms;
      from = Math.max(0, head - Math.ceil((now() - since) / ms));
    }
    while (from <= head) {
      const part = [];
      for (let k = 0; k < 6 && from <= head; k += 1) {
        const to = Math.min(head, from + w.span - 1);
        part.push([from, to]);
        from = to + 1;
      }
      const l = (
        await Promise.all(
          part.map(([a, b]) => ask(c, 'eth_getLogs', [{ topics: [MOVED, null, word(owner)], fromBlock: hex(a), toBlock: hex(b) }]))
        )
      ).flat();
      n += await name(
        c,
        owner,
        l.filter((x) => x && !x.removed && x.topics.length === 3).map((x) => low(x.address))
      );
      /* with four topics it is a picture (NFT), not a token */ q.mark.run(owner, c.id, part[part.length - 1][1]);
    }
    return n;
  }
  /** what Alchemy says that this address holds */
  async function held(c, owner) {
    const url = key ? nodeOf(c.id, key) : null;
    if (!url) return 0;
    const r = await fetchImpl(url, {
      method: 'POST',
      signal: AbortSignal.timeout(12_000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'alchemy_getTokenBalances', params: [owner, 'erc20'] }),
    });
    const j = await r.json();
    const l = (j && j.result && j.result.tokenBalances) || [];
    return name(
      c,
      owner,
      l
        .filter((x) => {
          try {
            return /^0x[0-9a-f]{40}$/i.test(x.contractAddress) && BigInt(x.tokenBalance || 0) > 0n;
          } catch {
            return false;
          }
        })
        .map((x) => low(x.contractAddress))
    );
  }
  /** Solana gives the tokens of a wallet without their names: the ones that no list knows are named by the markets where they trade (learn). -> Map token -> { symbol, name } */
  function names(id, tokens) {
    const m = new Map();
    for (const t of tokens) {
      const r = q.said.get(id, t);
      if (r && r.symbol) m.set(t, { symbol: r.symbol, name: r.name });
    }
    return m;
  }
  const told =
    new Map(); /** asks DexScreener about the tokens that no list knows, at most every three hours for each: their picture on every network (lib/logos.js decides whether it can be shown), and their name on Solana */
  async function learn(id, slug, tokens) {
    const k = (t) => `${id}|${t}`;
    const l = [...new Set(tokens)].filter((t) => !(now() - (told.get(k(t)) || 0) < 3 * HOUR)).slice(0, 90);
    if (!slug || !l.length) return 0;
    if (told.size > 5000) told.clear();
    for (const t of l) told.set(k(t), now());
    let n = 0;
    const same = (a, b) => (id === 501 ? a === b : low(a) === low(b));
    for (let i = 0; i < l.length; i += 30) {
      const part = l.slice(i, i + 30);
      let j = null;
      try {
        const r = await fetchImpl(`https://api.dexscreener.com/tokens/v1/${slug}/${part.join(',')}`, {
          signal: AbortSignal.timeout(8000),
          headers: { Accept: 'application/json' },
        });
        j = r.ok ? await r.json() : null;
      } catch {
        /* the next time */
      }
      if (!Array.isArray(j)) {
        for (const t of part) told.delete(k(t));
        break;
      }
      for (const t of part) {
        const p = j.filter((x) => x.baseToken && same(x.baseToken.address, t));
        const b = p[0] && p[0].baseToken;
        const [s, m] = b ? [clean(b.symbol, 20), clean(b.name, 60)] : ['', ''];
        const good = s && !advert(`${s} ${m}`);
        if (id === 501 && (good || !q.said.get(id, t))) q.say.run(id, t, good ? s : '', good ? m || s : '', now());
        const img = good && p.map((x) => (x.info || {}).imageUrl).find(Boolean);
        if (img) picture(id, t, img, s, m);
        if (good) n += 1;
      }
    }
    return n;
  }
  /** looks for new tokens, never twice at the same time. born: when the account was made; 0 when the wallet is older than the account. -> how many were found, or null when it is not the moment */
  function look(c, owner, { born = 0, fresh = false } = {}) {
    const o = low(owner);
    const k = at(c.id, o);
    if (jobs.has(k)) return jobs.get(k);
    const every = wide[c.id] ? (fresh ? 8000 : AGAIN) : fresh ? MIN : HELD;
    if (!wide[c.id] && !(key && nodeOf(c.id, key))) return Promise.resolve(null);
    if (now() - (last.get(k) || 0) < every) return Promise.resolve(null);
    const since = born ? Math.max(now() - MOST, born - HOUR) : now() - FIRST;
    if (wide[c.id] && !q.until.get(o, c.id)) firsts.add(k);
    const p = (wide[c.id] ? scan(c, o, since) : held(c, o)).finally(() => {
      jobs.delete(k);
      firsts.delete(k);
      if (last.size > 5000) last.clear();
      last.set(k, now());
    });
    jobs.set(k, p);
    return p;
  }
  return {
    of: (id, owner) => q.all.all(low(owner), id),
    look,
    names,
    learn,
    /** the first reading of this address, which takes a few seconds, is not over */ first: (id, owner) => firsts.has(at(id, owner)),
    forget: (owner) => {
      q.drop.run(low(owner));
      q.undo.run(low(owner));
    },
  };
}
module.exports = { makeArrivals, advert, clean, WIDE };
