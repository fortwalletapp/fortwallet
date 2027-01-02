'use strict';
// "Is this token a trap?", for anyone: the public page /check, and the answer of @fortwalletapp under a post that sells a token (lib/xpay/index.js).
// The address alone is given: the network is found first (where it is traded, else where a contract lives at that address), then lib/trap.js buys and
// sells it in a simulation and asks a public database. The answer is never "safe": it says what was found, and what was not.
const { Interface } = require('ethers');
const { CORE } = require('./moves');
const { poolOf } = require('./trap');
const MIN = 60_000;
const HOUR = 60 * MIN;
const T = new Interface([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
]);
const clean = (s, n) =>
  String(s || '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff<>]/g, '')
    .trim()
    .slice(0, n);
const RANK = ['ok', 'warn', 'danger', 'trap'];
/** the contract addresses named in a text or in its links, in their order. A Solana address must decode to 32 bytes */
function addresses(text, isSol) {
  const s = String(text || '').slice(0, 5000);
  const out = [];
  for (const m of s.matchAll(
    /(?<![0-9a-zA-Z])(0x[0-9a-fA-F]{40})(?![0-9a-zA-Z])|(?<![0-9a-zA-Z])([1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9a-zA-Z])/g
  )) {
    const a = m[1] ? m[1].toLowerCase() : isSol(m[2]) ? m[2] : null;
    if (a && !/^0x0{40}$/.test(a) && !out.includes(a)) out.push(a);
  }
  return out.slice(0, 5);
}

const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
/** what its markets on one network say, put together: the price is the one of the deepest, the rest is added up */
function sums(pairs) {
  const deep = [...pairs].sort((a, b) => (num((b.liquidity || {}).usd) || 0) - (num((a.liquidity || {}).usd) || 0))[0];
  if (!deep) return null;
  const all = (f) => pairs.reduce((n, p) => n + (num(f(p)) || 0), 0);
  const c = deep.priceChange || {};
  const info = pairs.map((p) => p.info).find(Boolean) || null;
  return {
    usd: num(deep.priceUsd),
    change: { h1: num(c.h1), h6: num(c.h6), h24: num(c.h24) },
    cap: num(deep.marketCap) || num(deep.fdv),
    liq: all((p) => (p.liquidity || {}).usd),
    vol: all((p) => (p.volume || {}).h24),
    buys: all((p) => ((p.txns || {}).h24 || {}).buys),
    sells: all((p) => ((p.txns || {}).h24 || {}).sells),
    pools: pairs.length,
    dry: pairs.every(
      (p) => p.liquidity && Number.isFinite(Number(p.liquidity.usd)) && Number(p.liquidity.usd) < 50
    ) /* somebody emptied them all: the price that is left says anything */,
    pair: String(deep.pairAddress || ''),
    pairs: pairs.map((p) => String(p.pairAddress || '')).slice(0, 40),
    dex: clean(deep.dexId, 24),
    labels: (Array.isArray(deep.labels) ? deep.labels : []).map((x) => clean(x, 8)).slice(0, 3),
    sites: info ? (info.websites || []).length + (info.socials || []).length : 0,
  };
}

function makeTokenCheck({
  trap,
  chains,
  solana,
  anyNet,
  call,
  dsChain,
  exchanges = () => null,
  coinUsd = async () => null,
  fetchImpl = fetch,
  now = () => Date.now(),
}) {
  const idOf = new Map(Object.entries(dsChain).map(([id, slug]) => [slug, Number(id)]));
  const kept = new Map();
  const jobs = new Map();
  /** where it is traded: the network of its deepest pool, how deep it is and how old. null: nowhere. It fails when nobody answers */
  async function market(address) {
    const r = await fetchImpl(`https://api.dexscreener.com/latest/dex/tokens/${address}`, {
      signal: AbortSignal.timeout(9000),
      headers: { Accept: 'application/json' },
    });
    if (!r.ok) throw new Error('silent');
    const j = await r.json();
    let best = null;
    const same = (a) => (address.startsWith('0x') ? String(a).toLowerCase() === address : a === address);
    for (const p of (j && j.pairs) || []) {
      const id = idOf.get(p.chainId);
      if (!id || !p.baseToken || !same(p.baseToken.address) || !(id === 501 ? solana : anyNet(id))) continue;
      const liq = Number((p.liquidity || {}).usd) || 0;
      const born = Number(p.pairCreatedAt) || null;
      if (!best || liq > best.liq)
        best = {
          id,
          liq,
          symbol: clean(p.baseToken.symbol, 14),
          name: clean(p.baseToken.name, 40),
          born: best && best.id === id && best.born && born ? Math.min(best.born, born) : born,
        };
      else if (best.id === id && born) best.born = Math.min(best.born || born, born);
    }
    if (best) best.pool = poolOf((j && j.pairs) || [], best.id);
    if (best)
      best.more = sums(
        ((j && j.pairs) || []).filter((p) => p && p.baseToken && idOf.get(p.chainId) === best.id && same(p.baseToken.address))
      );
    return best;
  }
  async function isToken(c, address) {
    const code = await call(c, 'eth_getCode', [address, 'latest'], 8000);
    if (!code || code === '0x' || /^0xef0100/i.test(code)) return null;
    try {
      T.decodeFunctionResult(
        'totalSupply',
        await call(c, 'eth_call', [{ to: address, data: T.encodeFunctionData('totalSupply') }, 'latest'], 8000)
      );
    } catch {
      return null;
    }
    let symbol = '';
    try {
      symbol = clean(
        T.decodeFunctionResult(
          'symbol',
          await call(c, 'eth_call', [{ to: address, data: T.encodeFunctionData('symbol') }, 'latest'], 8000)
        )[0],
        14
      );
    } catch {
      /* without a name */
    }
    return { id: c.id, symbol, name: '', liq: null, born: null };
  }
  async function look(address) {
    let silent = false;
    let m = await market(address).catch(() => {
      silent = true;
      return null;
    });
    const evm = address.startsWith('0x');
    if (!m && evm) {
      const l = await Promise.all(
        chains().map((c) =>
          isToken(c, address).catch(() => {
            silent = true;
            return null;
          })
        )
      );
      m = l.find(Boolean) || null;
    }
    if (!m && !evm && solana) {
      const a = await call(solana, 'getAccountInfo', [address, { encoding: 'jsonParsed' }], 9000).catch(() => {
        silent = true;
        return null;
      });
      if (a && a.value && ((a.value.data || {}).parsed || {}).type === 'mint') m = { id: 501, symbol: '', name: '', liq: null, born: null };
    }
    if (!m) {
      if (silent) throw new Error('silent');
      return { found: false, address };
    }
    const c = m.id === 501 ? solana : anyNet(m.id);
    const trusted =
      m.id === 501
        ? (solana.tokens || []).some((t) => t.mint === address)
        : (CORE[m.id] || []).some((t) => String(t.address).toLowerCase() === address);
    const v = await trap
      .check({
        chain: c,
        exchanges: exchanges(c),
        token: address,
        coinUsd: await coinUsd(c).catch(() => null),
        trusted,
        ...(m.pool !== undefined ? { pool: m.pool } : {}),
      })
      .catch(() => ({ level: 'unknown', notes: [] }));
    let { level } = v;
    const notes = [...v.notes];
    const up = (l) => {
      if (RANK.indexOf(l) > RANK.indexOf(level) && level !== 'unknown') level = l;
    };
    if (m.id === 501 && level !== 'unknown' && !notes.some(([k]) => k === 'no-sim')) notes.push(['no-sim']);
    if (!trusted) {
      // not a trap, but the two ways most people lose with an honest-looking contract
      if (silent && m.liq === null) notes.push(['no-market-news']);
      else if (m.liq === null) {
        notes.push(['no-market']);
        up('danger');
      } else if (m.more && m.more.dry) {
        notes.push(['emptied']);
        up('danger');
      } else if (m.liq < 10_000) {
        notes.push(['thin', Math.round(m.liq)]);
        up(m.liq < 1000 ? 'danger' : 'warn');
      }
      if (m.born && now() - m.born < 24 * HOUR) {
        notes.push(['young', Math.max(1, Math.round((now() - m.born) / HOUR))]);
        up('warn');
      }
    }
    return {
      found: true,
      address,
      chainId: m.id,
      network: c.name,
      explorer: c.explorer || '',
      symbol: m.symbol,
      name: m.name,
      liq: m.liq,
      born: m.born,
      level,
      notes,
      contract: v.level /* the contract alone, without what its market says */,
      ...(m.more ? { market: m.more } : {}),
      at: now(),
    };
  }
  async function check(raw) {
    const k = raw.startsWith('0x') ? raw.toLowerCase() : raw;
    const h = kept.get(k);
    if (h && now() - h.at < 2 * MIN) return h.v;
    if (jobs.has(k)) return jobs.get(k);
    if (jobs.size >= 12) throw Object.assign(new Error('busy'), { busy: true });
    const p = look(k)
      .then((v) => {
        if (kept.size > 1000) kept.clear();
        if (v.level !== 'unknown') kept.set(k, { at: now(), v });
        return v;
      })
      .finally(() => jobs.delete(k));
    jobs.set(k, p);
    return p;
  }
  return { check, find: (text) => addresses(text, (a) => !!solana && solanaAddress(a)) };
}
let decode = null;
const solanaAddress = (a) => {
  decode = decode || require('../shared/solana').isAddress;
  return decode(a);
};

function mountTokenCheck(
  app,
  { fail, limiter, tokens, analysis = null, place, locked = async () => null /* what is locked of this token: lib/locks.js */ }
) {
  const mine = limiter(30, 10 * MIN);
  const theirs = limiter(
    200,
    10 * MIN
  ); /* whoever is logged in has a count of their own: each page of Fort Trade asks for a mark, and a whole telephone company can share one address */
  app.post('/api/check', async (req, res) => {
    const [a] = tokens.find(String((req.body || {}).address || '').slice(0, 400));
    if (!a) return fail(res, 400, 'Paste the contract address of the token, or a link that holds it.');
    const me = req.account || req.user;
    const lim = me ? theirs : mine;
    const who = me ? `u${me.id}` : place(req);
    if (!lim.check(who)) return fail(res, 429, 'Too many checks. Wait a few minutes.');
    lim.hit(who);
    res.set('Cache-Control', 'no-store');
    if (analysis) {
      const f = await analysis.analyse(a).catch(() => null);
      if (f && f.found) {
        const { notes, points, pairs, ...rest } = f;
        return res.json({ ...rest, notes, points, ...(rest.market ? { market: { ...rest.market, pairs: undefined } } : {}) });
      }
    } // the full look; when it cannot be made, the check alone
    try {
      const r = await tokens.check(a);
      const l = r.found
        ? await Promise.race([
            locked(r.chainId, r.address).catch(() => null),
            new Promise((ok) => {
              setTimeout(() => ok(null), 6000).unref();
            }),
          ])
        : null;
      return res.json({ ...r, ...(l ? { locked: l } : {}) });
    } catch (e) {
      return e.busy
        ? fail(res, 503, 'Many people are checking tokens right now. Try again in a minute.')
        : fail(res, 502, 'The networks did not answer. Try again in a moment.');
    }
  });
}
module.exports = { makeTokenCheck, mountTokenCheck, addresses, sums, clean };
