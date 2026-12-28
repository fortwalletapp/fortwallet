'use strict';
// "Can I sell it again?", asked before a purchase. Two independent answers:
//   1. ours: a small purchase and the sale of all of it, run by the network's own node inside an eth_call (evm/src/RoundTrip.sol,
//      never deployed, nothing spent), on the main exchanges of the network;
//   2. GoPlus Security's public database (taxes, honeypots, what the contract lets its owner do).
// It says what is true NOW. A token can change its rules later when its owner still has the power to: the notes say so.
const { AbiCoder } = require('ethers');
const RPC = require('./rpc');
const Dex = require('./dex');
const CODE = require('./roundtrip.json').code;
const coder = AbiCoder.defaultAbiCoder();
const KIND = { v2: 2, v3a: 3, v3b: 4 };

// main routers of the networks LI.FI covers (checked on chain by tools/check-traps.js); lib/dexes.json has the others
const UNI2 = {
  1: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
  8453: '0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24',
  42161: '0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24',
  10: '0x4A7b5Da61326A6379179b40d00F57E5bbDC962c2',
  56: '0x10ED43C718714eb63d5aA57B78B54704E256024E',
  137: '0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff',
};
const UNI3 = {
  1: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
  10: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
  137: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
  42161: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
  8453: '0x2626664c2603336E57B271c5C0b26F421741e481',
  56: '0x1b81D678ffb9C0263b24A97847620C99d213eB14',
};
const GOPLUS = new Set([
  1, 56, 42161, 137, 204, 324, 59144, 8453, 5000, 130, 534352, 10, 43114, 25, 100, 4663, 1030, 1672, 9745, 143, 1868, 146, 2741, 80094, 480,
  2818, 196, 169, 81457, 501,
]);
const yes = (x) => String(x) === '1';
const rate = (x) => (x === '' || x === null || x === undefined || !Number.isFinite(Number(x)) ? null : Number(x));

function makeTrap({ call = RPC.call, fetchImpl = fetch, now = () => Date.now() } = {}) {
  const routers = new Map(); // chain id -> [exchange], looked up once
  async function exchanges(chain, given) {
    if (given && given.dexes) return given.dexes.filter((d) => !d.coinIsToken); // where the coin is itself a token, the test purchase cannot be paid
    if (!routers.has(chain.id)) {
      const list = [UNI2[chain.id], UNI3[chain.id]].filter(Boolean);
      const found = list.length
        ? (await Promise.all(list.map((a) => Dex.inspect(chain, a).catch(() => null)))).filter(Boolean)
        : await Dex.discover(chain).catch(() => []);
      if (!found.length) return []; // asked again next time
      routers.set(chain.id, found);
    }
    return routers.get(chain.id);
  }
  // one purchase and one sale on one exchange
  async function tryOn(chain, d, token, value) {
    let fee = 0;
    if (d.kind !== 'v2') {
      const p = await Dex.priceOf(chain, d, [d.coin, token], value);
      if (p.out === 0n) return null;
      [fee] = p.fees;
    }
    const data =
      CODE + coder.encode(['uint8', 'address', 'address', 'address', 'uint24'], [KIND[d.kind], d.router, d.coin, token, fee]).slice(2);
    // paid, in the simulation only, by the wrapped coin's own contract: it always holds a lot of the coin
    const [stage, got, wantGot, back, wantBack] = coder.decode(
      ['uint256', 'uint256', 'uint256', 'uint256', 'uint256'],
      await call(chain, 'eth_call', [{ from: d.coin, value: `0x${value.toString(16)}`, data }, 'latest'], 12000)
    );
    if (stage === 0n) return null;
    const lost = (a, b) => (b > 0n ? Math.max(0, 1 - Number((a * 1_000_000n) / b) / 1e6) : null);
    return {
      sells: stage === 2n,
      buyTax: lost(got, wantGot),
      sellTax: stage === 2n ? lost(back, wantBack) : null,
      kept: Number((back * 1_000_000n) / value) / 1e6,
      on: d.name || null,
    };
  }
  async function simulate(chain, given, token, coinUsd) {
    const value = coinUsd > 0 ? BigInt(Math.max(1, Math.round(3e6 / coinUsd))) * 10n ** 12n : 10n ** 15n; // about $3
    const l = (await Promise.all((await exchanges(chain, given)).map((d) => tryOn(chain, d, token, value).catch(() => null)))).filter(
      Boolean
    );
    // one exchange where it can be sold is enough; else, a failed sale somewhere is the bad news
    return l.filter((x) => x.sells).sort((a, b) => b.kept - a.kept)[0] || l[0] || null;
  }

  const seen = new Map();
  async function goplus(id, tokens) {
    if (!GOPLUS.has(id)) return {};
    const key = (t) => `${id}:${id === 501 ? t : t.toLowerCase()}`;
    const out = {};
    const ask = [];
    for (const t of tokens) {
      const h = seen.get(key(t));
      if (h && now() - h.at < 600_000) out[t] = h.v;
      else ask.push(t);
    }
    for (const t of ask) {
      // its free service answers for one token at a time
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 9000);
      try {
        const r = await fetchImpl(
          `https://api.gopluslabs.io/api/v1/${id === 501 ? 'solana/token_security' : `token_security/${id}`}?contract_addresses=${t}`,
          { signal: ctl.signal }
        );
        const j2 = await r.json();
        const v = j2 && j2.code === 1 && j2.result && (j2.result[id === 501 ? t : t.toLowerCase()] || null);
        if (v) {
          out[t] = v;
          if (seen.size > 5000) seen.clear();
          seen.set(key(t), { at: now(), v });
        }
      } catch {
        /* no answer: said as such */
      } finally {
        clearTimeout(timer);
      }
    }
    return out;
  }

  // Both answers, as one verdict. notes: [code, value?], put into words by the page (they are translated there).
  function judge(g, sim, { solana = false, trusted = false } = {}) {
    const notes = [];
    let level = 'ok';
    const up = (l) => {
      const o = ['ok', 'warn', 'danger', 'trap'];
      if (o.indexOf(l) > o.indexOf(level)) level = l;
    };
    if (sim && !sim.sells) {
      notes.push(['sim-stuck']);
      up('trap');
    }
    if (sim && sim.sells) notes.push(['sim-ok', sim.on]);
    const tax = (code, a, b) => {
      const v = Math.max(...[a, b].filter((x) => x !== null && x !== undefined && x >= 0), 0);
      if (v < 0.01) return;
      notes.push([code, v]);
      up(v >= 0.5 ? 'trap' : v >= 0.1 ? 'danger' : 'warn');
    };
    if (g && solana) {
      if (yes(g.non_transferable)) {
        notes.push(['cannot-sell']);
        up('trap');
      }
      const on = (k) => g[k] && yes(g[k].status);
      if (on('balance_mutable_authority')) {
        notes.push(['balances']);
        up('danger');
      }
      if (Array.isArray(g.transfer_hook) && g.transfer_hook.length) {
        notes.push(['hook']);
        up('danger');
      }
      if (on('transfer_fee_upgradable')) {
        notes.push(['tax-change']);
        up('warn');
      }
      const f = g.transfer_fee && g.transfer_fee.current_fee_rate;
      if (f && rate(f.fee_rate) > 0) tax('sell-tax', rate(f.fee_rate) / 10000, null);
    } else if (g) {
      if (yes(g.is_honeypot)) {
        notes.push(['honeypot']);
        up('trap');
      }
      if (yes(g.cannot_sell_all)) {
        notes.push(['cannot-sell-all']);
        up('danger');
      }
      tax('buy-tax', rate(g.buy_tax), sim && sim.buyTax);
      tax('sell-tax', rate(g.sell_tax), sim && sim.sellTax);
      const free = /^0x0+$|^0x0*dead$/i.test(g.owner_address || '') && !yes(g.hidden_owner) && !yes(g.can_take_back_ownership); // nobody owns it any more
      if (!trusted) {
        // well-known tokens such as USDC have some of these powers, openly
        if (g.is_open_source !== undefined && !yes(g.is_open_source)) {
          notes.push(['closed']);
          up('danger');
        }
        if (!free && yes(g.owner_change_balance)) {
          notes.push(['balances']);
          up('danger');
        }
        if (yes(g.hidden_owner) || yes(g.can_take_back_ownership)) {
          notes.push(['hidden-owner']);
          up('danger');
        }
        if (!free && yes(g.transfer_pausable)) {
          notes.push(['pausable']);
          up('warn');
        }
        if (!free && yes(g.is_blacklisted)) {
          notes.push(['blacklist']);
          up('warn');
        }
        if (!free && (yes(g.slippage_modifiable) || yes(g.personal_slippage_modifiable))) {
          notes.push(['tax-change']);
          up('warn');
        }
        if (!free && yes(g.is_mintable)) {
          notes.push(['mintable']);
          up('warn');
        }
      }
    } else if (sim) {
      tax('buy-tax', sim.buyTax, null);
      tax('sell-tax', sim.sellTax, null);
    }
    if (!g && !sim) return { level: 'unknown', notes: [] };
    if (!sim && !solana && level === 'ok') notes.push(['no-sim']);
    return { level, notes };
  }

  const done = new Map();
  /** { level: ok | warn | danger | trap | unknown, notes } */
  async function check({ chain, exchanges: given, token, coinUsd, trusted, key = '' }) {
    const k = `${key}${chain.id}:${token}`;
    const h = done.get(k);
    if (h && now() - h.at < 120_000) return h.v;
    const sol = chain.id === 501;
    const [g, sim] = await Promise.all([
      goplus(chain.id, [token]).then((x) => x[token] || null),
      sol ? null : simulate(chain, given, token, coinUsd).catch(() => null),
    ]);
    const v = judge(g, sim, { solana: sol, trusted });
    if (v.level !== 'unknown') {
      if (done.size > 3000) done.clear();
      done.set(k, { at: now(), v });
    }
    return v;
  }
  return { check, judge, goplus, simulate, exchanges };
}
module.exports = { makeTrap, GOPLUS, UNI2, UNI3 };
