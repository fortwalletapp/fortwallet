'use strict';
// Reading Bitcoin and relaying signed transactions, through Esplora-style public APIs (mempool.space first,
// Blockstream as the backup). The browser never talks to them: our server asks, so the page's rules stay
// "only our own site". Nothing here can move bitcoin: spending needs the user's key, which stays in the browser.

const TIMEOUT = 8000;

function makeApi(cfg, fetchImpl = fetch) {
  const bases = [cfg.api, cfg.fallbackApi].filter(Boolean);
  async function req(path, { method = 'GET', body, text = false, timeout = TIMEOUT, broadcast = false } = {}) {
    let last;
    for (const base of bases) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeout);
      try {
        const r = await fetchImpl(base + path, {
          method,
          body,
          signal: ctl.signal,
          headers: body ? { 'Content-Type': 'text/plain' } : undefined,
          redirect: 'error',
        });
        const out = await r.text();
        if (r.status === 404) {
          const e = new Error('not found');
          e.status = 404;
          throw e;
        }
        if (!r.ok) {
          const e = new Error(out.slice(0, 200) || `HTTP ${r.status}`);
          e.status = r.status;
          // a refused transaction is the same everywhere: do not send it again elsewhere
          if (broadcast && r.status === 400) {
            e.refused = true;
            throw e;
          }
          throw e;
        }
        return text ? out : JSON.parse(out);
      } catch (e) {
        last = e;
        if (e.status === 404 || e.refused) throw e;
      } finally {
        clearTimeout(t);
      }
    }
    throw last || new Error('Bitcoin network unreachable');
  }

  return {
    // confirmed + unconfirmed balance in sats
    async balance(address) {
      const j = await req(`/address/${address}`);
      const c = j.chain_stats || {};
      const m = j.mempool_stats || {};
      return BigInt(c.funded_txo_sum || 0) - BigInt(c.spent_txo_sum || 0) + BigInt(m.funded_txo_sum || 0) - BigInt(m.spent_txo_sum || 0);
    },
    async utxos(address) {
      const list = await req(`/address/${address}/utxo`);
      return (Array.isArray(list) ? list : [])
        .slice(0, 500)
        .map((u) => ({
          txid: String(u.txid),
          vout: Number(u.vout),
          value: Number(u.value),
          confirmed: !!(u.status && u.status.confirmed),
        }));
    },
    // sat/vB: mempool.space's /v1/fees/recommended, else Blockstream's /fee-estimates (blocks -> rate)
    async fees() {
      try {
        const j = await req('/v1/fees/recommended');
        if (j && j.fastestFee) return { fast: j.fastestFee, normal: j.halfHourFee, slow: j.hourFee, minimum: j.minimumFee || 1 };
      } catch {
        /* try the other format */
      }
      const e = await req('/fee-estimates');
      const pick = (n) => Math.max(1, Math.ceil(Number(e[String(n)] || e['6'] || 2)));
      return { fast: pick(1), normal: pick(3), slow: pick(6), minimum: 1 };
    },
    async broadcast(hex) {
      return (await req('/tx', { method: 'POST', body: hex, text: true, timeout: 20000, broadcast: true })).trim();
    },
    /** the transactions of an address, the newest first (waiting ones included); after: the ones before this one */
    async txs(address, after) {
      const l = await req(`/address/${address}/txs${after ? `/chain/${after}` : ''}`);
      return Array.isArray(l) ? l : [];
    },
    async tx(txid) {
      return req(`/tx/${txid}`);
    },
    async status(txid) {
      return req(`/tx/${txid}/status`);
    },
  };
}

module.exports = { makeApi };
