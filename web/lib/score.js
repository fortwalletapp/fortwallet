'use strict';
// "How easy is your wallet to hack?" (/score): someone pastes a public address, without an account, and gets a mark out of 100 with its reasons.
// What it looks at, and nothing else:
//   1. the token permissions still open: who may move this wallet's tokens without asking again. GoPlus Security's public database lists them on five
//      networks; each one is then read on the network itself, and only what is true NOW counts;
//   2. whose code the address borrows (EIP-7702): the thieves' favourite since 2025;
//   3. how much one single key holds.
// It cannot see a stolen seed phrase, a fake site or a virus, and the page says so: 100 never means "nobody can hack it".
// The address comes in the body of the request (never in a log of addresses visited), its answer stays ten minutes in memory, and nothing is written.
const { Interface, getAddress } = require('ethers');
const Holdings = require('./holdings');
const { CORE } = require('./moves');
const I = new Interface([
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
]);
const MC = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);
const LISTED = [1, 56, 8453, 42161, 137]; // where the public list of permissions exists (tried one by one on 29 Dec 2026)
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
// code that well-known wallets lend to addresses. Read on Base and compared with their published source (sourcify.dev) on 29 Dec 2026
const LENT = {
  '0x63c0c19a282a1b52b07dd5a65b58948a07dae32b': 'MetaMask',
  '0x000000009b1d0af20d8c6d0a44e162d11f9b8f00': 'Uniswap Wallet',
  '0x80296ff8d1ed46f8e3c7992664d13b833504c2bb': 'OKX Wallet',
  '0x7702cb554e6bfb442cb743a7df23154544a7176c': 'Coinbase Wallet',
  '0xd2e28229f6f2c235e57de2ebc727025a1d0530fb': 'Trust Wallet',
  '0x5a7fc11397e9a8ad41bf10bf13f22b0a63f96f6d': 'Ambire',
};
const MIN = 60_000;
const KEEP = 10 * MIN;
const HUGE = 1n << 128n;
const low = (a) => String(a || '').toLowerCase();
const clean = (s, n = 24) =>
  String(s || '')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, n);
const lentBy = (code) => (typeof code === 'string' && /^0xef0100[0-9a-f]{40}$/i.test(code) ? `0x${code.slice(8).toLowerCase()}` : null);
const soon = (p, ms) =>
  new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error('slow')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        ok(v);
      },
      (e) => {
        clearTimeout(t);
        no(e);
      }
    );
  });

/** The mark, from the facts. Each line: [code, how many, points lost]. Kept apart so that it can be tried without a network. */
function judge({ perms, codes, usd, contract }) {
  const lines = [];
  const cut = (code, n, first, more, most) => {
    if (n) lines.push([code, n, Math.min(most, first + (n - 1) * more)]);
  };
  const of = (d) => perms.filter((p) => p.danger === d).length;
  const calm = perms.filter((p) => !p.danger && p.unlimited);
  cut('bad', of('bad'), 78, 5, 90);
  cut('person', of('person'), 55, 10, 75);
  cut('lent-bad', codes.filter((c) => c.bad).length, 85, 0, 85);
  cut('lent-unknown', codes.filter((c) => !c.bad && !c.name).length, 20, 5, 30);
  cut('closed', perms.filter((p) => p.danger === 'closed').length, 12, 6, 30);
  cut('open-money', calm.filter((p) => p.usd >= 1).length, 5, 5, 20);
  cut('open-empty', calm.filter((p) => !(p.usd >= 1)).length, 2, 1, 10);
  if (!contract && usd >= 1000) lines.push(['one-key', 1, usd >= 100_000 ? 20 : usd >= 10_000 ? 15 : 10]);
  const score = Math.max(0, 100 - lines.reduce((n, l) => n + l[2], 0));
  return { score, level: score >= 90 ? 'strong' : score >= 70 ? 'good' : score >= 50 ? 'fair' : score >= 25 ? 'weak' : 'danger', lines };
}

function makeScore({
  chains,
  call,
  spot,
  nameOf = () => null,
  ours = () => false,
  fetchImpl = fetch,
  now = () => Date.now(),
  gap = 1600,
  slow = 12_000,
  lists = LISTED,
}) {
  // the public list answers about 60 questions a minute from one place: they leave one after the other, and a crowd waits or is told to come back
  let next = 0;
  let waiting = 0;
  async function ask(url) {
    const at = Math.max(now(), next);
    if (at - now() > 25_000) throw Object.assign(new Error('busy'), { busy: true });
    next = at + gap;
    waiting += 1;
    try {
      if (at > now())
        await new Promise((r) => {
          setTimeout(r, at - now());
        });
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(slow), headers: { Accept: 'application/json' } });
      return r.ok ? await r.json() : null;
    } finally {
      waiting -= 1;
    }
  }
  async function permissions(id, owner) {
    for (let i = 0; i < 2; i += 1) {
      const j = await ask(`https://api.gopluslabs.io/api/v2/token_approval_security/${id}?addresses=${owner}`);
      if (!j || ![1, 2].includes(j.code) || !Array.isArray(j.result)) continue;
      if (j.code === 2 && !i) continue; // 2: "part of the data"
      const out = [];
      for (const t of j.result)
        for (const a of t.approved_list || []) {
          if (!/^0x[0-9a-fA-F]{40}$/.test(t.token_address) || !/^0x[0-9a-fA-F]{40}$/.test(a.approved_contract)) continue;
          const x = a.address_info || {};
          out.push({
            token: low(t.token_address),
            symbol: clean(t.token_symbol, 14) || 'Token',
            decimals: Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 36 ? t.decimals : 18,
            spender: low(a.approved_contract),
            said: clean(x.contract_name),
            bad: Number(x.doubt_list) === 1 || (Array.isArray(x.malicious_behavior) && x.malicious_behavior.length > 0),
            trusted: Number(x.trust_list) === 1,
            closed: Number(x.is_contract) === 1 && Number(x.is_open_source) === 0,
            person: Number(x.is_contract) === 0,
            fake: Number(t.malicious_address) === 1,
            at: Number(a.approved_time) * 1000 || null,
          });
        }
      return { rows: out, whole: j.code === 1 };
    }
    throw new Error('no list');
  }
  /** what is still allowed now, and how many of these tokens there are. A permission that could not be read is not counted, and said */
  async function check(chain, owner, rows) {
    const out = [];
    let unread = 0;
    for (let i = 0; i < rows.length; i += 80) {
      const part = rows.slice(i, i + 80);
      const calls = part.flatMap((r) => [
        { target: r.token, allowFailure: true, callData: I.encodeFunctionData('allowance', [owner, r.spender]) },
        { target: r.token, allowFailure: true, callData: I.encodeFunctionData('balanceOf', [owner]) },
      ]);
      let got = null;
      try {
        [got] = MC.decodeFunctionResult(
          'aggregate3',
          await call(
            chain,
            'eth_call',
            [{ to: chain.multicall || Holdings.MULTICALL3, data: MC.encodeFunctionData('aggregate3', [calls]) }, 'latest'],
            slow
          )
        );
      } catch {
        unread += part.length;
        continue;
      }
      part.forEach((r, k) => {
        const [a, b] = [got[2 * k], got[2 * k + 1]];
        const num = (x) => (x.success && x.returnData.length >= 66 ? BigInt(x.returnData.slice(0, 66)) : null);
        const left = num(a);
        if (left === null) {
          unread += 1;
          return;
        }
        if (left > 0n) out.push({ ...r, left, balance: num(b) || 0n });
      });
    }
    return { rows: out, unread };
  }
  async function network(chain, owner) {
    const [code, count, held] = await Promise.all([
      call(chain, 'eth_getCode', [owner, 'latest'], slow),
      call(chain, 'eth_getTransactionCount', [owner, 'latest'], slow).then((x) => Number(BigInt(x))),
      Holdings.evm({ ...chain, tokens: [] }, owner, {
        call,
        extra: (CORE[chain.id] || []).filter((t) => /^0x[0-9a-fA-F]{40}$/.test(t.address)),
      }).catch(() => null),
    ]);
    const lent = lentBy(code);
    const contract = !lent && typeof code === 'string' && code.length > 2;
    const quiet = count === 0 && !contract && !lent; // it never sent anything here: it cannot have allowed anybody
    let list = { rows: [], whole: true };
    let listed = lists.includes(chain.id);
    if (listed && !quiet) {
      try {
        list = await permissions(chain.id, owner);
      } catch (e) {
        if (e.busy) throw e;
        listed = null;
      }
    }
    const seen = new Set();
    const rows = list.rows
      .filter((r) => {
        const k = `${r.token}|${r.spender}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .sort((a, b) => Number(b.bad) - Number(a.bad) || Number(b.person) - Number(a.person))
      .slice(0, 400);
    const now2 = rows.length ? await check(chain, owner, rows) : { rows: [], unread: 0 };
    // "this is not a contract": looked at again on the network itself, because it is the heaviest word after "thief"
    const people = [...new Set(now2.rows.filter((r) => r.person).map((r) => r.spender))].slice(0, 12);
    const real = new Map(
      await Promise.all(
        people.map(async (a) => [
          a,
          await call(chain, 'eth_getCode', [a, 'latest'], slow).then(
            (c) => c === '0x' || !!lentBy(c),
            () => null
          ),
        ])
      )
    );
    const known = (CORE[chain.id] || []).map((t) => low(t.address)).filter((a) => /^0x[0-9a-f]{40}$/.test(a) && !/^0x0{40}$/.test(a));
    const inHand = held ? held.assets.filter((a) => a.balance !== '0').map((a) => a.token || 'native') : [];
    const allowed = [
      ...new Set(
        now2.rows
          .filter((r) => !r.fake)
          .sort((a, b) => Number(b.balance > 0n) - Number(a.balance > 0n))
          .map((r) => r.token)
      ),
    ].slice(0, 120);
    const prices = await spot
      .prices(chain.id, [...inHand, ...allowed, ...(allowed.length ? known.slice(0, 3) : [])])
      .catch(() => new Map());
    const priced = !allowed.length || !known.length || known.some((t) => prices.get(t) > 0); // no price for anything: the source is silent, and nothing can be called worthless
    const worth = (token, raw, dec) => {
      const p = prices.get(token === null ? 'native' : low(token));
      const v = p > 0 ? (Number(raw) / 10 ** dec) * p : 0;
      return Number.isFinite(v) ? v : 0;
    };
    let usd = 0;
    const money = new Set();
    if (held)
      for (const a of held.assets) {
        if (a.balance === '0') continue;
        money.add(low(a.token));
        usd += worth(a.token, a.balance, a.decimals);
      }
    // anybody can create a token whose code invents permissions, and send it to thousands of wallets to frighten them: a permission only counts on a token that
    // has a market, or that everybody knows. The others are counted apart: nothing of value can leave through them
    const core = new Set(known);
    const market = (r) => core.has(r.token) || (!r.fake && prices.get(r.token) > 0);
    const dust = now2.rows.filter((r) => !market(r)).length;
    const perms = now2.rows.filter(market).map((r) => {
      const name = nameOf(chain.id, r.spender) || (r.spender === PERMIT2 ? 'Uniswap Permit2' : null);
      const unlimited = r.left >= HUGE || (r.balance > 0n && r.left >= r.balance * 1000n);
      const value = worth(r.token, r.left < r.balance ? r.left : r.balance, r.decimals);
      if (r.balance > 0n && !money.has(r.token)) {
        money.add(r.token);
        usd += worth(r.token, r.balance, r.decimals);
      }
      const danger = name
        ? null
        : r.bad
          ? 'bad'
          : r.person && real.get(r.spender) === true
            ? 'person'
            : r.closed && !r.trusted && unlimited
              ? 'closed'
              : null;
      return {
        chainId: chain.id,
        token: r.token,
        symbol: r.symbol,
        decimals: r.decimals,
        left: String(r.left),
        unlimited,
        spender: r.spender,
        name,
        said: name ? null : r.said || null,
        danger,
        usd: value,
        at: r.at,
      };
    });
    return {
      id: chain.id,
      name: chain.name,
      used: count > 0,
      contract,
      lent,
      listed,
      whole: list.whole && !now2.unread && listed !== null && !!held && priced,
      perms,
      usd,
      dust,
    };
  }
  async function flagged(id, a) {
    const j = await ask(`https://api.gopluslabs.io/api/v1/address_security/${a}?chain_id=${id}`).catch(() => null);
    const r = j && j.code === 1 && j.result;
    return (
      !!r &&
      ['stealing_attack', 'phishing_activities', 'cybercrime', 'blackmail_activities', 'malicious_mining_activities'].some(
        (k) => String(r[k]) === '1'
      )
    );
  }

  async function look(raw) {
    const owner = getAddress(raw.toLowerCase());
    let busy = null;
    const got = await Promise.all(
      chains().map((c) =>
        soon(network(c, owner), 45_000).catch((e) => {
          if (e.busy) busy = e;
          return { id: c.id, name: c.name, silent: true };
        })
      )
    );
    if (busy) throw busy;
    const read = got.filter((n) => !n.silent);
    if (!read.length) throw Object.assign(new Error('silent'), { silent: true });
    const by = new Map();
    for (const n of read) if (n.lent) by.set(n.lent, [...(by.get(n.lent) || []), n]);
    const codes = [];
    for (const [a, list] of by) {
      const name = LENT[a] || (list.some((n) => ours(n.id, a)) ? 'Fort Wallet' : null);
      codes.push({ code: a, name, networks: list.map((n) => n.name), bad: name ? false : await flagged(list[0].id, a) });
    }
    const perms = read.flatMap((n) => n.perms).map((p) => ({ ...p, network: read.find((n) => n.id === p.chainId).name }));
    const usd = read.reduce((n, x) => n + x.usd, 0);
    const contract = read.some((n) => n.contract);
    const rank = { bad: 0, person: 1, closed: 2 };
    const v = judge({ perms, codes, usd, contract });
    perms.sort((a, b) => (rank[a.danger] ?? 3) - (rank[b.danger] ?? 3) || b.usd - a.usd || Number(b.unlimited) - Number(a.unlimited));
    return {
      address: owner,
      ...v,
      contract,
      fresh: !contract && !read.some((n) => n.used),
      usd,
      risk: [
        ...new Map(
          perms
            .filter((p) => p.unlimited || p.danger)
            .sort((a, b) => a.usd - b.usd)
            .map((p) => [`${p.chainId}|${p.token}`, p.usd])
        ).values(),
      ].reduce((n, x) => n + x, 0),
      open: perms.length,
      unlimited: perms.filter((p) => p.unlimited).length,
      permissions: perms.slice(0, 40),
      codes,
      dust: read.reduce((n, x) => n + x.dust, 0),
      listed: read.filter((n) => n.listed).map((n) => n.name),
      unlisted: read.filter((n) => n.listed === false).map((n) => n.name),
      missed: [...got.filter((n) => n.silent), ...read.filter((n) => !n.whole)].map((n) => n.name),
      at: now(),
    };
  }
  const kept = new Map();
  const jobs = new Map();
  /** the same address, asked many times, is read once in ten minutes. An answer with a hole is only kept one minute */
  async function score(raw) {
    const k = low(raw);
    const h = kept.get(k);
    if (h && now() - h.at < (h.v.missed.length ? MIN : KEEP)) return h.v;
    if (jobs.has(k)) return jobs.get(k);
    if (jobs.size >= 12) throw Object.assign(new Error('busy'), { busy: true });
    const p = look(raw)
      .then((v) => {
        for (const [a, x] of kept) if (now() - x.at > KEEP) kept.delete(a);
        if (kept.size > 1000) kept.clear();
        kept.set(k, { at: now(), v });
        return v;
      })
      .finally(() => jobs.delete(k));
    jobs.set(k, p);
    return p;
  }
  return { score, permissions, busy: () => waiting };
}

function mountScore(app, { fail, limiter, score, isSol, place }) {
  const mine = limiter(12, 10 * MIN);
  app.post('/api/score', async (req, res) => {
    const text = String((req.body || {}).address || '')
      .trim()
      .slice(0, 200);
    const m = text.match(/(?:^|[^0-9a-zA-Z])(0x[0-9a-fA-F]{40})(?![0-9a-zA-Z])/);
    if (!m)
      return fail(
        res,
        400,
        isSol(text)
          ? 'This is a Solana address. For now, this check reads the addresses that begin with 0x.'
          : /\.[a-z]{2,}$/i.test(text)
            ? 'Paste the address itself (0x…), not its name.'
            : /^0x[0-9a-fA-F]{64}$/.test(text) || text.split(/\s+/).length >= 12
              ? 'Stop: this looks like a secret, not an address. Never paste your key or your words anywhere. We did not keep it.'
              : 'Paste a wallet address: 0x and 40 characters.'
      );
    const who = place(req);
    if (!mine.check(who)) return fail(res, 429, 'Too many checks. Wait a few minutes.');
    mine.hit(who);
    res.set('Cache-Control', 'no-store');
    try {
      return res.json(await score.score(m[1]));
    } catch (e) {
      return e.busy
        ? fail(res, 503, 'Many people are checking their wallet right now. Try again in a minute.')
        : fail(res, 502, 'The networks did not answer. Try again in a moment.');
    }
  });
}
module.exports = { makeScore, mountScore, judge, lentBy, LENT, LISTED };
