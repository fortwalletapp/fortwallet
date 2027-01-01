'use strict';
// Pacts: money that a contract of its own keeps and lets go under conditions that anyone can check on the blockchain (evm/src/pacts, public/js/pactlib.js).
// Seven types: a bond against rugs, an inheritance, paid when it is done, a pot with a goal, a reward for those who hold, a challenge, a savings circle.
// This is the server's side. The rules and the money are on the network, out of our reach: nothing here can move a coin of anybody.
//   - It remembers who opened which pact with the words they typed, reads the state on the network, and tells the people concerned.
//   - What anyone may do, it does by itself when it is due, with the small wallet of the payments by tweet and a budget for the day: having a broken promise
//     written, and closing the turn of a circle. Everything else is signed and paid by the person it belongs to.
//   - Opening one has the price of a shared pocket, paid by the very transaction that opens it. Without it, the pact works, and stays unknown to the others here.
// A test version, for everyone: nobody uses it before having read, ticked and signed the risk (pact_terms). PACTS_OPEN=0 stops new ones; PACTS_TYPES names
// those that can be opened. The existing ones always work, here or without us.
const crypto = require('node:crypto');
const { Interface, AbiCoder, getAddress, verifyMessage, ZeroAddress } = require('ethers');
const P = require('../public/js/pactlib');
const ethers = { AbiCoder };
const { tidy, poses, LINK } = require('./asks');
const { makeNames, rootOf } = require('./wallets');
const { nice } = require('./history');
const { clean, CORE } = require('./moves');
const MULTI = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
  'function getEthBalance(address) view returns (uint256)',
  'function getCurrentBlockTimestamp() view returns (uint256)',
]);
const ABI = Object.fromEntries(Object.entries(P.ABI).map(([k, v]) => [k, new Interface(v)]));
const TYPES = Object.keys(P.TYPES);
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const { low, same } = P;
const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const newId = () => {
  let s = '';
  while (s.length < 16) {
    const b = crypto.randomBytes(1)[0];
    if (b < 224) s += ABC[b % 56];
  }
  return s;
};
const okId = (id) => /^[2-9A-HJ-NP-Za-km-z]{16}$/.test(String(id || ''));
const READ = {
  // what each kind of contract is asked, all in one question
  bond: ['project', 'until', 'brokenAt', 'pot', 'shares', 'given', 'isKept', 'terms'],
  legacy: ['silence', 'seen', 'opened', 'opensAt', 'terms'],
  deal: ['seller', 'judge', 'by', 'review', 'since', 'state', 'amount'],
  goal: ['to', 'goal', 'until', 'reached', 'cancelled', 'collected', 'returning', 'total', 'givers', 'isBack'],
  hold: ['kept', 'from', 'until', 'penalty', 'least', 'prize', 'total', 'people'],
  circle: ['each', 'deposit', 'period', 'from', 'inside', 'next', 'runs', 'canClose', 'terms'],
};
const SMALL = new Set([
  'until',
  'brokenAt',
  'silence',
  'seen',
  'opensAt',
  'by',
  'review',
  'since',
  'state',
  'givers',
  'from',
  'penalty',
  'people',
  'period',
  'inside',
  'next',
]); // times and counts: ordinary numbers
function factories(text) {
  let j = {};
  try {
    j = JSON.parse(text || '{}');
  } catch {
    console.error('PACTS in web/.env cannot be read: the pacts stay off.');
  }
  const out = {};
  for (const [k, a] of Object.entries(j || {}))
    if (/^\d+$/.test(k) && /^0x[0-9a-fA-F]{40}$/.test(a)) out[Number(k)] = getAddress(a.toLowerCase());
  return out;
}

function mountPacts(
  app,
  {
    db,
    needUser,
    fail,
    limiter,
    RPC,
    chain,
    chainById,
    coinUsd,
    fares,
    facts = async () => null,
    ours = () => null,
    tell = async () => {},
    log = () => {},
    isAdmin = () => false,
    admins = () => [],
    ip,
    counter = () => null,
    used = () => {} /* lib/doors.js: one free try of this section is used */,
    env = process.env,
    now = () => Date.now(),
    multi = MULTI,
    noTimers,
  }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS pacts ( id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, chain_id INTEGER NOT NULL, type TEXT NOT NULL, hash TEXT NOT NULL, address TEXT, owner TEXT NOT NULL, token TEXT, name TEXT NOT NULL, note TEXT, labels TEXT, quiet INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, over INTEGER NOT NULL DEFAULT 0, marks TEXT NOT NULL DEFAULT '{}', looked INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, pay_token TEXT, pay_raw TEXT, pay_to TEXT, paid INTEGER );
    CREATE INDEX IF NOT EXISTS pacts_user ON pacts(user_id, at); CREATE UNIQUE INDEX IF NOT EXISTS pacts_hash ON pacts(chain_id, hash);
    CREATE TABLE IF NOT EXISTS pact_people ( pact_id TEXT NOT NULL REFERENCES pacts(id) ON DELETE CASCADE, wallet TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (pact_id, wallet, role) ); CREATE INDEX IF NOT EXISTS pact_people_wallet ON pact_people(wallet);
    CREATE TABLE IF NOT EXISTS pact_keep ( pact_id TEXT NOT NULL REFERENCES pacts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, state TEXT NOT NULL, PRIMARY KEY (pact_id, user_id) );
    CREATE TABLE IF NOT EXISTS pact_reports ( pact_id TEXT NOT NULL REFERENCES pacts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY (pact_id, user_id) );
    CREATE TABLE IF NOT EXISTS pact_terms ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, version INTEGER NOT NULL, lang TEXT NOT NULL, wallet TEXT NOT NULL, text TEXT NOT NULL, signature TEXT NOT NULL, at INTEGER NOT NULL );`); // pact_keep: 'in' (someone who gave or entered: it stays on their page), 'hide'
  const shops = factories(env.PACTS);
  const allowed = (env.PACTS_TYPES || TYPES.join())
    .split(',')
    .map((x) => x.trim())
    .filter((x) => TYPES.includes(x));
  const openToAll = env.PACTS_OPEN !== '0';
  const testUsd = env.PACTS_TEST_USD === '0' ? null : Number(env.PACTS_TEST_USD) > 0 ? Number(env.PACTS_TEST_USD) : 400;
  const dayUsd = Number(env.PACTS_FEES_PER_DAY) > 0 ? Number(env.PACTS_FEES_PER_DAY) : 1;
  const FAMILY = 'SELECT id FROM users WHERE id = ?1 OR parent_id = ?1';
  const MYNE = "SELECT LOWER(address) FROM users WHERE (id = ?1 OR parent_id = ?1) AND address != ''";
  const q = {
    add: db.prepare(
      "INSERT INTO pacts (id, user_id, chain_id, type, hash, owner, name, note, labels, quiet, state, at, pay_token, pay_raw, pay_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)"
    ),
    get: db.prepare('SELECT * FROM pacts WHERE id = ?'),
    byHash: db.prepare('SELECT * FROM pacts WHERE chain_id = ? AND hash = ?'),
    del: db.prepare('DELETE FROM pacts WHERE id = ?'),
    opened: db.prepare("UPDATE pacts SET address = ?, token = ?, paid = ?, state = 'open' WHERE id = ?"),
    person: db.prepare('INSERT OR IGNORE INTO pact_people (pact_id, wallet, role) VALUES (?, ?, ?)'),
    people: db.prepare('SELECT wallet, role FROM pact_people WHERE pact_id = ? ORDER BY rowid'),
    sent: db.prepare("SELECT * FROM pacts WHERE state = 'sent' ORDER BY at DESC LIMIT 40"),
    watch: db.prepare("SELECT * FROM pacts WHERE state = 'open' AND over = 0 ORDER BY looked LIMIT 40"),
    looked: db.prepare('UPDATE pacts SET looked = ?, over = ?, marks = ? WHERE id = ?'),
    today: db.prepare(`SELECT COUNT(*) n FROM pacts WHERE user_id IN (${FAMILY}) AND at > ?2`),
    mine: db.prepare(
      `SELECT * FROM pacts WHERE user_id IN (${FAMILY}) AND id NOT IN (SELECT pact_id FROM pact_keep WHERE user_id = ?1 AND state = 'hide') ORDER BY at DESC LIMIT 40`
    ),
    forMe: db.prepare(
      `SELECT p.* FROM pacts p WHERE p.state = 'open' AND p.paid = 1 AND (p.id IN (SELECT pact_id FROM pact_people WHERE wallet IN (${MYNE}) AND role != 'named') OR p.id IN (SELECT pact_id FROM pact_keep WHERE user_id = ?1 AND state = 'in')) AND p.id NOT IN (SELECT pact_id FROM pact_keep WHERE user_id = ?1 AND state = 'hide') ORDER BY p.at DESC LIMIT 40`
    ),
    named: db.prepare(`SELECT 1 FROM pact_people WHERE pact_id = ?2 AND role != 'named' AND wallet IN (${MYNE}) LIMIT 1`),
    family: db.prepare("SELECT * FROM users WHERE (id = ?1 OR parent_id = ?1) AND address != '' ORDER BY parent_id IS NOT NULL, id"),
    who: db.prepare("SELECT id, parent_id FROM users WHERE address = ? COLLATE NOCASE AND address != ''"),
    keep: db.prepare(
      'INSERT INTO pact_keep (pact_id, user_id, state) VALUES (?, ?, ?) ON CONFLICT(pact_id, user_id) DO UPDATE SET state = excluded.state'
    ),
    keepers: db.prepare("SELECT user_id FROM pact_keep WHERE pact_id = ? AND state = 'in'"),
    report: db.prepare('INSERT OR IGNORE INTO pact_reports (pact_id, user_id, at) VALUES (?, ?, ?)'),
    reports: db.prepare('SELECT COUNT(*) n FROM pact_reports WHERE pact_id = ?'),
    words: db.prepare("UPDATE pacts SET name = 'Someone', note = NULL WHERE id = ?"),
    signed: db.prepare('SELECT * FROM pact_terms WHERE user_id = ?'),
    sign: db.prepare(
      'INSERT INTO pact_terms (user_id, version, lang, wallet, text, signature, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET version = excluded.version, lang = excluded.lang, wallet = excluded.wallet, text = excluded.text, signature = excluded.signature, at = excluded.at'
    ),
    watched: db.prepare(
      'SELECT token, symbol, decimals FROM watched_tokens WHERE user_id = ? AND chain_id = ? ORDER BY rowid DESC LIMIT 12'
    ),
    places: db.prepare(
      `SELECT address FROM pacts WHERE address IS NOT NULL AND (user_id IN (${FAMILY}) OR id IN (SELECT pact_id FROM pact_people WHERE wallet IN (${MYNE})) OR id IN (SELECT pact_id FROM pact_keep WHERE user_id = ?1))`
    ),
    sums: db.prepare('SELECT type, state, paid, COUNT(*) n FROM pacts GROUP BY type, state, paid'),
    agreed: db.prepare('SELECT COUNT(*) n FROM pact_terms'),
    reported: db.prepare(
      'SELECT p.id, p.type, p.name, p.note, p.address, p.at, u.id user_id, u.email, COUNT(r.user_id) n FROM pact_reports r JOIN pacts p ON p.id = r.pact_id LEFT JOIN users w ON w.id = p.user_id LEFT JOIN users u ON u.id = COALESCE(w.parent_id, w.id) GROUP BY p.id ORDER BY n DESC, p.at DESC LIMIT 50'
    ),
  };
  const names = makeNames(db);
  const at = (id) => (Object.hasOwn(shops, id) && chainById(id) ? shops[id] : null);
  const on = () =>
    Object.keys(shops)
      .map(Number)
      .filter(at)
      .sort((a, b) => (b === 4663) - (a === 4663) || a - b);
  const may = (account) => !!on().length && allowed.length > 0 && (openToAll || isAdmin(account));
  const rpc = (id, m, p, ms = 9000) => RPC.call(chainById(id), m, p, ms);
  const moneyOf = (p) =>
    fares.moneyOn(p.chain_id).find((m) => (m.token === 'native' ? p.token === 'native' : same(m.token, p.token))) || null;
  const kind = (p) => P.kindOf(p.type);

  // ---- what the network says ----
  /** many questions in one, answered in the same block. -> a list: the answers, null where there was none */
  async function ask(id, calls) {
    const out = [];
    for (let i = 0; i < calls.length; i += 150) {
      const l = calls.slice(i, i + 150);
      const r = MC.decodeFunctionResult(
        'aggregate3',
        await rpc(
          id,
          'eth_call',
          [
            {
              to: multi,
              data: MC.encodeFunctionData('aggregate3', [
                l.map(([target, abi, fn, args = []]) => ({ target, allowFailure: true, callData: abi.encodeFunctionData(fn, args) })),
              ]),
            },
            'latest',
          ],
          12_000
        )
      )[0];
      r.forEach((x, k) => {
        try {
          const d = x.success ? l[k][1].decodeFunctionResult(l[k][2], x.returnData) : null;
          out.push(d && (d.length === 1 ? d[0] : d));
        } catch {
          out.push(null);
        }
      });
    }
    return out;
  }
  const known = new Map(); /** the name and the decimals of a token, whatever it is */
  async function thing(id, a) {
    const k = `${id}|${low(a)}`;
    if (known.has(k)) return known.get(k);
    const core = (CORE[id] || []).find((t) => same(t.address, a));
    const f = core || (await facts(id, low(a)).catch(() => null));
    let v = f ? { token: getAddress(low(a)), symbol: f.symbol, decimals: f.decimals, sure: true } : null;
    if (!v) {
      const [s, d] = await ask(id, [
        [a, ABI.token, 'symbol'],
        [a, ABI.token, 'decimals'],
      ]);
      if (d === null) return null;
      v = { token: getAddress(low(a)), symbol: clean(s) || 'TOKEN', decimals: Number(d), sure: false };
    }
    if (known.size > 3000) known.clear();
    known.set(k, v);
    return v;
  }
  const unitOf = async (id, a) => (await thing(id, a)) || { token: getAddress(low(a)), symbol: 'TOKEN', decimals: 0, sure: false }; // a contract that does not say what it is
  const kept = new Map();
  /** the state of a pact, as numbers and texts: { s, wallets: Map(address -> what concerns this wallet) } */
  async function look(p, wallets = [], fresh = false) {
    const key = `${p.id}|${wallets.map(low).join()}`;
    if (fresh) for (const x of kept.keys()) if (x.startsWith(`${p.id}|`)) kept.delete(x);
    /* something moved: nobody is shown the old state */ const h = kept.get(key);
    if (!fresh && h && now() - h.t < 4000) return h.v;
    const k = kind(p);
    const c = ABI[k];
    const a = p.address;
    const fields = READ[k];
    const r = await ask(p.chain_id, [
      [a, c, 'held'],
      [multi, MC, 'getCurrentBlockTimestamp'],
      ...fields.map((f) => [a, c, f]),
      ...(P.CUT.includes(k) ? [[a, c, 'PART']] : []),
    ]);
    if (r[0] === null || fields.some((f, i) => r[i + 2] === null)) throw new Error('This pact does not answer.');
    const s = { owner: p.owner, token: p.token === 'native' ? P.COIN : p.token, held: String(r[0]), clock: Number(r[1]) };
    fields.forEach((f, i) => {
      const x = r[i + 2];
      if (f !== 'terms') s[f] = SMALL.has(f) ? Number(x) : typeof x === 'bigint' ? String(x) : x;
    });
    if (P.CUT.includes(k)) s.part = Number(r[2 + fields.length] || 0);
    /* the first contracts do not know this question, and take nothing */ const terms = r[2 + fields.indexOf('terms')];
    const mine = new Map(wallets.map((w) => [low(w), {}]));
    const put = (fn, args, use, target = a, abi = c) => ({ call: [target, abi, fn, args], use });
    const more = [];
    if (k === 'bond') {
      s.wallets = [...terms[0]];
      s.keep = terms[1].map((x) => ({ token: x.token, least: String(x.least) }));
      for (const x of s.keep) {
        x.unit = await unitOf(p.chain_id, x.token);
        x.now = '0';
        for (const w of s.wallets)
          more.push(
            put(
              'balanceOf',
              [w],
              (v) => {
                x.now = String(BigInt(x.now) + (v || 0n));
              },
              x.token,
              ABI.token
            )
          );
      }
      for (const w of mine.keys())
        more.push(
          put(
            'balanceOf',
            [w],
            (v) => {
              mine.get(w).tokens = String(v || 0n);
            },
            s.project,
            ABI.token
          )
        );
    }
    if (k === 'legacy') {
      s.heirs = [...terms[0]];
      s.parts = terms[1].map(Number);
      const seen = new Set();
      s.things = [
        ...fares.moneyOn(p.chain_id),
        ...(CORE[p.chain_id] || []).map((t) => ({ token: t.address, symbol: t.symbol, decimals: t.decimals })),
        ...(p.user_id ? q.watched.all(p.user_id, p.chain_id) : []),
      ]
        .map((t) => ({ token: t.token === 'native' ? P.COIN : t.token, symbol: t.symbol, decimals: t.decimals }))
        .filter((t) => !seen.has(low(t.token)) && seen.add(low(t.token)))
        .slice(0, 25);
      for (const t of s.things) {
        t.held = '0';
        t.dues = {};
        more.push(
          same(t.token, P.COIN)
            ? put(
                'getEthBalance',
                [a],
                (v) => {
                  t.held = String(v || 0n);
                },
                multi,
                MC
              )
            : put(
                'balanceOf',
                [a],
                (v) => {
                  t.held = String(v || 0n);
                },
                t.token,
                ABI.token
              )
        );
        for (const w of mine.keys())
          if (s.heirs.some((x) => same(x, w)))
            more.push(
              put('dueTo', [t.token, w], (v) => {
                t.dues[w] = String(v || 0n);
              })
            );
      }
      for (const w of mine.keys()) {
        const i = s.heirs.findIndex((x) => same(x, w));
        if (i >= 0) mine.get(w).part = s.parts[i];
      }
    }
    if (k === 'deal') {
      if (same(s.judge, ZeroAddress)) s.judge = null;
      for (const [n, w] of [
        ['offerOwner', s.owner],
        ['offerSeller', s.seller],
      ])
        more.push(
          put('offer', [w], (v) => {
            s[n] = v ? String(v - 1n) : null;
          })
        );
      for (const w of mine.keys())
        more.push(
          put('owed', [w], (v) => {
            mine.get(w).owed = String(v || 0n);
          })
        );
    }
    if (k === 'goal')
      for (const w of mine.keys())
        more.push(
          put('gave', [w], (v) => {
            mine.get(w).gave = String(v || 0n);
          })
        );
    if (k === 'hold')
      for (const w of mine.keys())
        more.push(
          put('stake', [w], (v) => {
            mine.get(w).stake = String(v || 0n);
          }),
          put('gained', [w], (v) => {
            mine.get(w).gained = String(v || 0n);
          }),
          put(
            'balanceOf',
            [w],
            (v) => {
              mine.get(w).tokens = String(v || 0n);
            },
            s.kept,
            ABI.token
          )
        );
    if (k === 'circle')
      s.members = terms.map((m) => ({ who: m.who, isIn: m.isIn, left: String(m.left), owed: String(m.owed), paid: String(m.paid) }));
    if (more.length)
      (
        await ask(
          p.chain_id,
          more.map((x) => x.call)
        )
      ).forEach((v, i) => more[i].use(v));
    for (const t of s.things || []) t.keep = BigInt(t.held) > 0n || Object.values(t.dues).some((d) => BigInt(d) > 0n);
    if (s.things) s.things = s.things.filter((t, i) => t.keep || i === 0).map(({ keep, ...t }) => t);
    const v = { s, mine };
    if (kept.size > 3000) kept.clear();
    kept.set(key, { t: now(), v });
    return v;
  }
  /** a pact that was just sent to the network: is it there? What counts is what the factory wrote, never what the page said */
  const drop = (p) => {
    q.del.run(p.id);
    if (counter() && p.user_id) counter().back(names.root(p.user_id), 'pact', `${p.chain_id}:${p.hash}`);
  }; // it never was: what was paid beforehand is good again
  async function arrive(p) {
    const r = await rpc(p.chain_id, 'eth_getTransactionReceipt', [p.hash]).catch(() => undefined);
    if (r === undefined) return p;
    if (!r) {
      if (now() - p.at > HOUR) {
        drop(p);
        return null;
      }
      return p;
    }
    const shop = [at(p.chain_id), P.FIRST].filter(Boolean);
    /* one that was on its way when the new contracts arrived */ let e = null;
    let paid = p.pay_raw === null;
    const F = ABI.factory;
    const logs =
      r.status === '0x0'
        ? []
        : (r.logs || [])
            .filter((l) => shop.some((x) => same(l.address, x)))
            .map((l) => {
              try {
                return F.parseLog(l);
              } catch {
                return null;
              }
            })
            .filter(Boolean);
    for (const x of logs) if (x.name === 'Opened' && same(x.args.owner, p.owner) && Number(x.args.kind) === P.TYPES[p.type]) e = x.args;
    const token = e && (same(e.token, P.COIN) ? 'native' : getAddress(e.token));
    if (!e || !fares.moneyOn(p.chain_id).some((m) => m.token === token)) {
      drop(p);
      return null;
    }
    for (const x of logs)
      paid =
        paid ||
        (x.name === 'Paid' &&
          same(x.args.pact, e.pact) &&
          same(x.args.token, p.pay_token) &&
          same(x.args.to, p.pay_to) &&
          x.args.amount >= BigInt(p.pay_raw));
    db.exec('BEGIN');
    try {
      q.opened.run(getAddress(e.pact), token, paid ? 1 : 0, p.id);
      for (const w of P.people(ethers, kind(p), e.rules)) q.person.run(p.id, low(w.address), w.role);
      db.exec('COMMIT');
    } catch (x) {
      db.exec('ROLLBACK');
      throw x;
    }
    used(p.user_id, 'pact', `${p.chain_id}:${p.hash}`);
    return q.get.get(p.id);
  }

  // ---- messages, and what is due ----
  const said = (raw, m) => `${nice(BigInt(raw), m.decimals)} ${m.symbol}`;
  const dateOf = (t) => new Date(t * 1000).toISOString().slice(0, 10);
  let spent = { day: '', usd: 0 };
  const today = () => {
    const d = new Date(now()).toISOString().slice(0, 10);
    if (spent.day !== d) spent = { day: d, usd: 0 };
    return spent;
  };
  const purse = {
    today: () => today().usd,
    add: (usd) => {
      today().usd += usd || 0;
    },
    dayUsd,
  };
  const usersOf = (list) => {
    const m = new Map();
    for (const a of list) for (const u of q.who.all(a)) if (!m.has(rootOf(u))) m.set(rootOf(u), u.id);
    return m;
  };
  async function send(p, list, code, data) {
    for (const [, id] of usersOf(list))
      await tell(id, code, { title: p.note || TITLE[p.type], name: p.name, ...data }, `/app/pacts?p=${p.id}`).catch(() => {});
  }
  const TITLE = {
    bond: 'Anti-rug bond',
    legacy: 'Inheritance',
    deal: 'Paid when it is done',
    goal: 'Pot with a goal',
    reward: 'Reward for holders',
    challenge: 'Hold together',
    circle: 'Savings circle',
  };
  /** a transaction that anyone may send, sent by the site when it is due */
  async function carry(p, fn) {
    try {
      const tx = { to: p.address, data: ABI[kind(p)].encodeFunctionData(fn, []) };
      await rpc(p.chain_id, 'eth_call', [{ from: chain.relayer, ...tx }, 'latest'], 9000);
      const c = await chain.costOf(p.chain_id, 300_000n);
      if (!c.coin) return false;
      await chain.send(p.chain_id, tx, {
        maxUsd: 0.15,
        maxGas: 1_200_000n,
        purse,
        keep: BigInt(Math.round((0.25 / c.coin) * 1e9)) * 1_000_000_000n,
      });
      return true;
    } catch {
      return false;
    }
  }
  async function care(p) {
    const { s } = await look(p, [], true);
    const m = moneyOf(p);
    const marks = JSON.parse(p.marks);
    const t = Math.floor(now() / 1000);
    let over = 0;
    const once = async (key, list, code, data = {}) => {
      if (marks[key]) return;
      marks[key] = 1;
      if (p.paid) await send(p, list, code, data);
    };
    const own = [p.owner];
    const people = q.people.all(p.id).filter((x) => x.role !== 'named');
    const others = people.map((x) => x.wallet).filter((w) => !same(w, p.owner));
    const insiders = () =>
      q.keepers.all(p.id).flatMap((r) => {
        const u = q.family.all(r.user_id)[0];
        return u ? [u.address] : [];
      });
    if (!marks.named) {
      marks.named = 1;
      if (p.paid && !p.quiet && !q.reports.get(p.id).n) await send(p, others, 'pact_named');
    }
    if (p.type === 'bond') {
      if (s.brokenAt) {
        await once('broken', [...own, ...insiders()], 'pact_broken');
        over = 1;
      } else if (t >= s.until) {
        await once('kept', own, 'pact_kept');
        over = BigInt(s.held) === 0n ? 1 : 0;
      } else if (!s.isKept) await carry(p, 'declareBroken');
    }
    if (p.type === 'legacy') {
      if (s.opened || t > s.opensAt) {
        await once(`open${s.seen}`, others, 'pact_open');
        over = s.opened ? 1 : 0;
      } else
        for (const d of [1, 7, 30])
          if (s.opensAt - t < d * 86400 && s.silence > d * 2 * 86400) {
            if (!marks[`w${d}-${s.seen}`]) {
              for (const x of [1, 7, 30]) if (x >= d) marks[`w${x}-${s.seen}`] = 1;
              await send(p, own, 'pact_alive', { days: Math.max(1, Math.ceil((s.opensAt - t) / 86400)) });
            }
            break;
          }
    }
    if (p.type === 'deal') {
      if (s.state === 1) await once('done', own, 'pact_done', { date: dateOf(s.since + s.review) });
      if (s.state === 2) await once('objection', others, 'pact_objection');
      if (s.state === 3) {
        await once('closed', [...own, s.seller], 'pact_closed');
        over = 1;
      }
      if (s.state === 0 && t > s.by) await once('late', own, 'pact_back');
    }
    if (p.type === 'goal') {
      if (s.reached && !s.isBack) {
        await once('reached', [...own, ...others, ...insiders()], 'pact_goal');
        over = t > s.until && BigInt(s.held) === 0n ? 1 : 0;
      } else if (s.isBack) {
        await once('back', [...own, ...insiders()], 'pact_back');
        over = 1;
      }
    }
    if (kind(p) === 'hold' && t >= s.until) {
      await once('end', BigInt(s.total) > 0n ? [...own, ...insiders()] : own, 'pact_end');
      over = 1;
    }
    if (p.type === 'circle') {
      const n = s.members.length;
      const all = s.members.map((x) => x.who);
      if (t >= s.from && !s.runs) {
        await once('void', all, 'pact_back');
        over = 1;
      } else if (s.runs) {
        if (s.canClose) await carry(p, 'close');
        for (let k = 0; k < Math.min(s.next, n); k += 1)
          if (BigInt(s.members[k].owed) > 0n) await once(`turn${k}`, [all[k]], 'pact_turn', { amount: said(s.members[k].owed, m) });
        if (s.next < n) {
          const begin = s.from + s.next * s.period;
          const late = all.filter((w, i) => i !== s.next && !((BigInt(s.members[i].paid) >> BigInt(s.next)) & 1n));
          if (t >= begin) await once(`pay${s.next}`, late, 'pact_pay', { n: s.next + 1 });
          if (t > begin + s.period - Math.min(2 * 86400, s.period / 3)) await once(`last${s.next}`, late, 'pact_pay', { n: s.next + 1 });
        } else {
          await once('end', all, 'pact_end');
          over = 1;
        }
      }
    }
    q.looked.run(now(), over, JSON.stringify(marks), p.id);
  }

  // ---- the pages ----
  const views = limiter(120, 60_000);
  const slow = (req, res, next) => {
    const k = rootOf(req.user);
    if (!views.check(k)) return fail(res, 429, 'Too many requests. Wait a minute.');
    views.hit(k);
    return next();
  };
  const agreed = (account) => {
    const s = q.signed.get(account.id);
    return s && s.version === P.VERSION ? s : null;
  };
  const labelOf = (p, a) => {
    try {
      return JSON.parse(p.labels || '{}')[low(a)] || null;
    } catch {
      return null;
    }
  };
  const mineOf = (p, account) => !!p.user_id && names.root(p.user_id) === account.id;
  const open = (p) => p.state === 'open' && !!p.paid;
  const sees = (p, account) => mineOf(p, account) || (open(p) && (P.PUBLIC.includes(p.type) || !!q.named.get(account.id, p.id)));
  const find = (req, res) => {
    const p = okId(req.params.id) && q.get.get(req.params.id);
    if (!p || !sees(p, req.account)) {
      fail(res, 404, 'This pact does not exist, or it does not concern you.');
      return null;
    }
    return p;
  };
  const plainView = (p) => {
    const c = chainById(p.chain_id);
    return {
      id: p.id,
      type: p.type,
      state: p.state,
      chainId: p.chain_id,
      network: c ? c.name : '',
      explorer: (c && c.explorer) || '',
      address: p.address,
      owner: p.owner,
      name: p.name,
      note: p.note,
      at: p.at,
      reported: q.reports.get(p.id).n >= 3,
      money: p.token ? moneyOf(p) : null,
    };
  };
  /** a pact for someone: its state, what concerns each of their wallets, and the names they know */
  async function view(p, account, fresh = false) {
    const own = mineOf(p, account);
    const out = {
      ...plainView(p),
      mine: own,
      ...(own ? { hash: p.hash, unpaid: p.state === 'open' && !p.paid } : { known: names.of(account.id, p.owner) }),
    };
    if (p.state !== 'open' || !out.money) return out;
    const family = q.family.all(account.id);
    try {
      const { s, mine } = await look(
        p,
        family.map((f) => f.address),
        fresh
      );
      out.s = s;
      out.now = s.clock || Math.floor(now() / 1000);
      const u = kind(p) === 'bond' ? s.project : kind(p) === 'hold' ? s.kept : null;
      if (u) out.thing = await unitOf(p.chain_id, u);
      out.yours = family.map((f) => ({
        address: getAddress(low(f.address)),
        ref: f.parent_id ? f.wallet_ref : 'main',
        label: f.label,
        no: f.wallet_no,
        y: mine.get(low(f.address)),
      }));
      const list = [...(s.wallets || []), ...(s.heirs || []), ...(s.members || []).map((x) => x.who), s.seller, s.judge, s.to].filter(
        Boolean
      );
      out.names = Object.fromEntries(list.map((a) => [low(a), (own && labelOf(p, a)) || names.of(account.id, a)]).filter(([, n]) => n));
    } catch (e) {
      if (env.PACTS_DEBUG) console.error(e); /* the network does not answer: the page says so */
    }
    return out;
  }
  app.post('/api/pacts/agree', needUser, slow, (req, res) => {
    const b = req.body || {};
    const a = req.account;
    const t = Number(b.at);
    if (!on().length || !a.address || !P.LANGS.includes(b.lang) || !Number.isSafeInteger(t) || Math.abs(now() - t) > 15 * 60_000)
      return fail(res, 400, 'This page is too old. Reload it and try again.');
    const { text } = P.terms(b.lang, getAddress(low(a.address)), t);
    let who = null;
    try {
      who = verifyMessage(text, String(b.signature || ''));
    } catch {
      /* not a signature */
    }
    if (!same(who, a.address)) return fail(res, 400, 'This signature is not the one of your main wallet.');
    q.sign.run(a.id, P.VERSION, b.lang, getAddress(low(a.address)), text, String(b.signature), t);
    log(req.user.id, 'pact_terms', req);
    return res.json({ ok: true, at: t, text, signature: String(b.signature) });
  });
  app.get('/api/pacts', needUser, slow, async (req, res) => {
    const a = req.account;
    const [mine, forMe] = await Promise.all([
      Promise.all(q.mine.all(a.id).map((p) => view(p, a))),
      Promise.all(
        q.forMe
          .all(a.id)
          .filter((p) => !mineOf(p, a))
          .map((p) => view(p, a))
      ),
    ]);
    const s = agreed(a);
    res.json({
      on: !!on().length,
      canOpen: may(a),
      types: allowed,
      evm: !!req.user.address,
      most: testUsd,
      signed: s ? { at: s.at, text: s.text, signature: s.signature } : null,
      account: a.address ? getAddress(low(a.address)) : null,
      now: now(),
      networks: on().map((id) => ({
        chainId: id,
        name: chainById(id).name,
        factory: at(id),
        part: P.partOf(at(id)),
        money: fares.moneyOn(id),
        ...(ours() && ours().chainId === id ? { ours: { address: ours().address, symbol: ours().symbol } } : {}),
      })),
      mine,
      forMe,
    });
  });
  /** what the form needs: the price, and the value of the coin */
  app.get('/api/pacts/price', needUser, slow, async (req, res) => {
    const id = Number(req.query.chain);
    if (!at(id) || !may(req.account)) return fail(res, 404, 'Pacts are not open here yet.');
    const [price, usd] = await Promise.all([fares.fare(req, id, 'pact'), coinUsd(chainById(id)).catch(() => null)]);
    return res.json({ price, coin: usd });
  });
  /** a token someone names in a form: what it is, and how much of it some wallets hold */
  app.get('/api/pacts/token', needUser, slow, async (req, res) => {
    const id = Number(req.query.chain);
    const a = String(req.query.address || '');
    const list = String(req.query.wallets || '')
      .split(',')
      .filter((w) => /^0x[0-9a-fA-F]{40}$/.test(w))
      .slice(0, 10);
    if (!at(id) || !/^0x[0-9a-fA-F]{40}$/.test(a)) return fail(res, 400, 'This is not the address of a token.');
    try {
      const t = await thing(id, a);
      if (!t) return fail(res, 404, 'There is no token at this address, on this network.');
      const [supply, ...b] = await ask(id, [[a, ABI.token, 'totalSupply'], ...list.map((w) => [a, ABI.token, 'balanceOf', [w]])]);
      if (supply === null) return fail(res, 404, 'There is no token at this address, on this network.');
      return res.json({ ...t, supply: String(supply), balances: Object.fromEntries(list.map((w, i) => [low(w), String(b[i] || 0n)])) });
    } catch {
      return fail(res, 503, 'The network did not answer. Try again in a moment.');
    }
  });
  /** a pact about to leave for the network: the words that go with it. Sent before the transaction, so that nothing is lost if the page closes */
  app.post('/api/pacts', needUser, slow, async (req, res) => {
    const b = req.body || {};
    const id = Number(b.chainId);
    if (!may(req.account)) return fail(res, 403, 'No new pact can be opened for now. The existing ones still work.');
    if (testUsd !== null && !agreed(req.account)) return fail(res, 403, 'Read the text about the test version first, and sign it.');
    if (!at(id) || !req.user.address || !allowed.includes(b.type) || (b.dry !== true && !/^0x[0-9a-f]{64}$/.test(low(b.hash))))
      return fail(res, 400, 'This pact could not be saved. Reload the page and try again.');
    const name = tidy(b.name, 30);
    const note = tidy(b.note, 80);
    if (name.length < 2) return fail(res, 400, 'Write your name, so that people know who opened this pact.');
    if (poses(name) || LINK.test(name)) return fail(res, 400, 'Choose another name: yours, as people know you.');
    if (LINK.test(note) || /fort ?wallet|support/i.test(note))
      return fail(res, 400, 'Links, phone numbers and accounts are not allowed in the message.');
    const pay = b.pay || {};
    const ticket = pay.ticket === true && !!counter() && counter().has(req.account.id, 'pact') > 0;
    const cost = ticket
      ? { ways: [] }
      : await fares.ways(
          id,
          fares.moneyOn(id).some((m) => same(m.token, pay.token))
        );
    const want = /^\d{1,40}$/.test(String(pay.raw)) ? BigInt(pay.raw) : 0n;
    const way = cost.ways.find((w) => same(w.token, pay.token)) || null;
    if (cost.ways.length && !way)
      return fail(res, 409, cost.why ? fares.NOPAY[cost.why] || fares.NOPAY.unknown : 'The price has changed. Check again.');
    if (way && (way.ours ? want * 100n < BigInt(way.raw) * BigInt(Math.round(fares.OFF * 100)) : want < BigInt(way.raw)))
      return fail(res, 409, 'The price has changed. Check again.');
    const many = q.today.get(req.account.id, now() - DAY).n >= 10;
    if (b.dry === true) return many ? fail(res, 429, 'You opened many pacts today. Try again tomorrow.') : res.json({ ok: true });
    const old = q.byHash.get(id, low(b.hash));
    if (old)
      return old.user_id && names.root(old.user_id) === req.account.id
        ? res.json({ ok: true, id: old.id })
        : fail(res, 409, 'This pact is already known.');
    if (many) return fail(res, 429, 'You opened many pacts today. Try again tomorrow.');
    const labels = {};
    for (const [a, l] of Object.entries(b.labels && typeof b.labels === 'object' ? b.labels : {}).slice(0, 30)) {
      const t = tidy(l, 24);
      if (/^0x[0-9a-fA-F]{40}$/.test(a) && t) labels[low(a)] = t;
    }
    const key = newId();
    if (ticket && !counter().use(req.account.id, 'pact', `${id}:${low(b.hash)}`))
      return fail(res, 409, 'The price has changed. Check again.');
    q.add.run(
      key,
      req.user.id,
      id,
      b.type,
      low(b.hash),
      getAddress(low(req.user.address)),
      name,
      note || null,
      JSON.stringify(labels),
      b.quiet === true ? 1 : 0,
      now(),
      way ? way.token : null,
      way ? String(want) : null,
      way ? cost.to : null
    );
    log(req.user.id, 'pact_opened', req);
    return res.json({ ok: true, id: key });
  });
  app.get('/api/pacts/:id', needUser, slow, async (req, res) => {
    let p = find(req, res);
    if (!p) return undefined;
    if (p.state === 'sent') {
      p = await arrive(p);
      if (!p) return fail(res, 410, 'The network refused this pact. Nothing was put in it.');
    }
    return res.json(await view(p, req.account, req.query.fresh === '1'));
  });
  app.post('/api/pacts/:id/keep', needUser, slow, (req, res) => {
    const p = find(req, res);
    if (!p) return;
    q.keep.run(p.id, req.account.id, (req.body || {}).hide === true ? 'hide' : 'in');
    if (p.over) db.prepare('UPDATE pacts SET over = 0 WHERE id = ?').run(p.id);
    res.json({ ok: true });
  });
  app.post('/api/pacts/:id/report', needUser, slow, (req, res) => {
    const p = find(req, res);
    if (!p) return undefined;
    if (mineOf(p, req.account)) return fail(res, 400, 'This is your own pact.');
    if (q.report.run(p.id, req.account.id, now()).changes && q.reports.get(p.id).n === 3)
      for (const id of admins()) tell(id, 'pact_reported', { name: p.name }, '/app').catch(() => {});
    return res.json({ ok: true });
  });

  // ---- the link that its owner sends: for someone who may not have an account ----
  const seen = limiter(120, 60_000);
  app.get('/api/pact/:id', async (req, res) => {
    const here = ip(req);
    if (!seen.check(here)) return fail(res, 429, 'Too many requests. Wait a minute.');
    seen.hit(here);
    const p = okId(req.params.id) && q.get.get(req.params.id);
    if (!p || !open(p)) return fail(res, 404, 'This pact does not exist.');
    const yours = !!req.account && sees(p, req.account);
    if (!P.PUBLIC.includes(p.type))
      return res.json({
        type: p.type,
        name: p.name,
        note: p.note,
        network: (chainById(p.chain_id) || {}).name || '',
        reported: q.reports.get(p.id).n >= 3,
        yours,
      }); // who is named, and what is in it, is for them alone
    const out = { ...plainView(p), yours };
    try {
      const { s } = await look(p);
      out.s = s;
      out.now = s.clock;
      const u = kind(p) === 'bond' ? s.project : kind(p) === 'hold' ? s.kept : null;
      if (u) out.thing = await unitOf(p.chain_id, u);
    } catch {
      /* the page says that the network does not answer */
    }
    return res.json(out);
  });

  const tried = new Map();
  let busy = false;
  let last = 0;
  async function tick(force = false) {
    if (busy || !on().length) return;
    busy = true;
    try {
      for (const p of q.sent.all()) {
        const t = now();
        if (!force && t - (tried.get(p.id) || 0) < Math.max(3000, (t - p.at) / 10)) continue;
        if (tried.size > 5000) tried.clear();
        tried.set(p.id, t);
        await arrive(p).catch(() => {});
      }
      if (force || now() - last > 60_000) {
        last = now();
        for (const p of q.watch.all())
          await care(p).catch(() => {
            q.looked.run(now(), p.over, p.marks, p.id);
          });
      }
    } finally {
      busy = false;
    }
  }
  if (!noTimers)
    setInterval(() => {
      tick().catch(() => {});
    }, 5000).unref();
  return {
    tick,
    on,
    at,
    look,
    types: allowed,
    places: (userId) => q.places.all(names.root(userId)).map((r) => low(r.address)),
    silence: (id) => q.words.run(id).changes,
    sums: () => ({
      on: on().length,
      open: openToAll,
      types: allowed,
      most: testUsd,
      pacts: q.sums.all(),
      signed: q.agreed.get().n,
      reported: q.reported.all(),
      today: purse.today(),
      dayUsd,
    }),
  };
}
module.exports = { mountPacts, factories };
