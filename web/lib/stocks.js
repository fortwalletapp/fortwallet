'use strict';
// Robinhood Stock Tokens on Robinhood Chain (Tesla, NVIDIA, SpaceX...): ERC-20 tokens issued by Robinhood Assets
// (Jersey) Limited. The ONLY source of truth for which contracts are real Stock Tokens is Robinhood's own registry
// (https://docs.robinhood.com/chain/stock-token-apis/): a token with the same ticker at another address is not one.
//   GET {api}/assets  -> tokenSymbol, tokenName, deployments[].contractAddress/chainId, status, logoUrl, tokenDecimals
//   GET {api}/prices  -> quotes[]: tokenBid / tokenAsk (token price, multiplier applied), isTradingHalt
// No key is needed. Both answers are kept in memory (registry 1 hour, prices 30 s); if Robinhood cannot be reached the
// last good copy is used, and without one there are simply no stock tokens (the wallet keeps working).

const STOCK_CHAIN = 4663; // Robinhood Chain mainnet

function makeStocks({ api = 'https://api.robinhood.com/rhj', fetchImpl = fetch, enabled = true, chainId = STOCK_CHAIN } = {}) {
  const base = String(api).replace(/\/+$/, '');
  const reg = { at: 0, byAddr: new Map(), list: [] };
  const px = { at: 0, good: 0, byAddr: new Map() }; // at: last try, good: last real answer
  let regJob = null;
  let pxJob = null;

  async function getJson(url) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    try {
      const r = await fetchImpl(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally {
      clearTimeout(t);
    }
  }

  async function registry() {
    if (!enabled) return reg;
    if (reg.at && Date.now() - reg.at < 3_600_000) return reg;
    if (!regJob) {
      regJob = (async () => {
        try {
          const j = await getJson(`${base}/assets`);
          const byAddr = new Map();
          const list = [];
          for (const a of Array.isArray(j.assets) ? j.assets : []) {
            if (a.status !== 'ASSET_STATUS_ACTIVE') continue;
            const dep = (a.deployments || []).find(
              (d) => Number(d.chainId) === chainId && /^0x[0-9a-fA-F]{40}$/.test(String(d.contractAddress || ''))
            );
            if (!dep || typeof a.tokenSymbol !== 'string' || !/^[A-Z0-9.]{1,12}$/.test(a.tokenSymbol)) continue;
            const logo = typeof a.logoUrl === 'string' && /^https:\/\/cdn\.robinhood\.com\//.test(a.logoUrl) ? a.logoUrl : null;
            const t = {
              address: dep.contractAddress,
              symbol: a.tokenSymbol,
              name: String(a.tokenName || a.tokenSymbol).slice(0, 120),
              // the company alone, for lists: "Tesla • Robinhood Token" -> "Tesla"
              company: String(a.tokenName || a.tokenSymbol)
                .replace(/\s*•\s*Robinhood Token\s*$/i, '')
                .slice(0, 100),
              decimals: Number.isInteger(a.tokenDecimals) ? a.tokenDecimals : 18,
              logoUrl: logo,
            };
            byAddr.set(t.address.toLowerCase(), t);
            list.push(t);
          }
          if (list.length) {
            reg.byAddr = byAddr;
            reg.list = list.sort((x, y) => x.symbol.localeCompare(y.symbol));
            reg.at = Date.now();
          } else reg.at = Date.now() - 3_300_000; // empty answer: try again in 5 minutes, keep what we had
        } catch {
          reg.at = reg.list.length ? Date.now() - 3_300_000 : Date.now() - 3_540_000;
        } // retry in 5 min (1 min if empty)
      })().finally(() => {
        regJob = null;
      });
    }
    await regJob;
    return reg;
  }

  async function prices() {
    if (!enabled) return px;
    if (px.at && Date.now() - px.at < 30_000) return px;
    if (!pxJob) {
      pxJob = (async () => {
        try {
          const j = await getJson(`${base}/prices`);
          const byAddr = new Map();
          for (const q of Array.isArray(j.quotes) ? j.quotes : []) {
            const dep = (q.deployments || []).find((d) => Number(d.chainId) === chainId);
            if (!dep) continue;
            const bid = Number(q.tokenBid ?? q.bid);
            const ask = Number(q.tokenAsk ?? q.ask);
            const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : bid > 0 ? bid : ask > 0 ? ask : null;
            if (mid && Number.isFinite(mid)) byAddr.set(String(dep.contractAddress).toLowerCase(), { usd: mid, halted: !!q.isTradingHalt });
          }
          if (byAddr.size) {
            px.byAddr = byAddr;
            px.at = px.good = Date.now();
          } else px.at = Date.now() - 20_000;
        } catch {
          px.at = Date.now() - 20_000;
        } // retry in 10 s, keep the last prices
      })().finally(() => {
        pxJob = null;
      });
    }
    await pxJob;
    return px;
  }

  return {
    chainId,
    enabled,
    registry,
    prices,
    // the registry entry for this contract, or null (from memory only: call registry() first)
    find: (id, addr) => (Number(id) === chainId ? reg.byAddr.get(String(addr || '').toLowerCase()) || null : null),
    list: () => reg.list,
  };
}

module.exports = { makeStocks, STOCK_CHAIN };
