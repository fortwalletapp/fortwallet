'use strict';
// Networks Fort Wallet supports. RPC URLs can be replaced with paid providers through env vars
// (RPC_4663, RPC_1, ...). Token addresses: Circle's official USDC list (checked 19 Dec 2026).
// A wrong token address would send funds to the wrong contract: change them only with care.

const CHAINS = [
  {
    id: 4663,
    key: 'robinhood',
    name: 'Robinhood Chain',
    short: 'RH',
    symbol: 'ETH',
    priceId: 'ethereum',
    color: '#C8F031',
    rpc: 'https://rpc.mainnet.chain.robinhood.com',
    explorer: 'https://robinhoodchain.blockscout.com',
    tokens: [],
  },
  {
    id: 1,
    key: 'ethereum',
    name: 'Ethereum',
    short: 'ETH',
    symbol: 'ETH',
    priceId: 'ethereum',
    color: '#8EA2F2',
    rpc: 'https://ethereum-rpc.publicnode.com',
    fallbackRpc: 'https://eth.drpc.org',
    explorer: 'https://etherscan.io',
    tokens: [{ symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 }],
  },
  {
    id: 8453,
    key: 'base',
    name: 'Base',
    short: 'BASE',
    symbol: 'ETH',
    priceId: 'ethereum',
    color: '#5B8DFF',
    rpc: 'https://base-rpc.publicnode.com',
    fallbackRpc: 'https://mainnet.base.org',
    explorer: 'https://basescan.org',
    tokens: [{ symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 }],
  },
  {
    id: 42161,
    key: 'arbitrum',
    name: 'Arbitrum',
    short: 'ARB',
    symbol: 'ETH',
    priceId: 'ethereum',
    color: '#5FB4F2',
    rpc: 'https://arbitrum-one-rpc.publicnode.com',
    fallbackRpc: 'https://arb1.arbitrum.io/rpc',
    explorer: 'https://arbiscan.io',
    tokens: [{ symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 }],
  },
  {
    id: 10,
    key: 'optimism',
    name: 'OP Mainnet',
    short: 'OP',
    symbol: 'ETH',
    priceId: 'ethereum',
    color: '#F2786A',
    rpc: 'https://optimism-rpc.publicnode.com',
    fallbackRpc: 'https://mainnet.optimism.io',
    explorer: 'https://optimistic.etherscan.io',
    tokens: [{ symbol: 'USDC', address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6 }],
  },
  {
    id: 137,
    key: 'polygon',
    name: 'Polygon',
    short: 'POL',
    symbol: 'POL',
    priceId: 'polygon-ecosystem-token',
    color: '#A88BF0',
    rpc: 'https://polygon-bor-rpc.publicnode.com',
    fallbackRpc: 'https://polygon.drpc.org',
    explorer: 'https://polygonscan.com',
    tokens: [{ symbol: 'USDC', address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 }],
  },
  // BNB Smart Chain (added 20 Dec 2026). Its USDT and USDC are Binance-issued tokens with 18 decimals (not 6).
  // Addresses checked on BscScan's verified token pages: USDT 0x55d3...7955, USDC (Binance-Peg) 0x8AC7...580d.
  {
    id: 56,
    key: 'bsc',
    name: 'BNB Chain',
    short: 'BNB',
    symbol: 'BNB',
    priceId: 'binancecoin',
    color: '#F0B90B',
    rpc: 'https://bsc-rpc.publicnode.com',
    fallbackRpc: 'https://bsc-dataseed.bnbchain.org',
    explorer: 'https://bscscan.com',
    tokens: [
      { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
      { symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
    ],
  },
];

// Robinhood Chain testnet: only for trying vaults. Off unless TESTNET_ENABLED=1. Tokens there have no value.
const TESTNET = {
  id: 46630,
  key: 'robinhood-testnet',
  name: 'Robinhood Chain Testnet',
  short: 'RH-TEST',
  symbol: 'ETH',
  priceId: null,
  color: '#9AA67A',
  testnet: true,
  rpc: 'https://rpc.testnet.chain.robinhood.com',
  explorer: 'https://explorer.testnet.chain.robinhood.com',
  faucet: 'https://faucet.testnet.chain.robinhood.com',
  tokens: [],
};
const LOCAL_IDS = new Set([31337]); // local test chains (Anvil) count as testnets

// Solana (non-EVM): its own key, its own RPC. Pseudo chain id 501 (Solana's SLIP-44 coin type) in our database.
const SOLANA = {
  id: 501,
  key: 'solana',
  name: 'Solana',
  short: 'SOL',
  symbol: 'SOL',
  priceId: 'solana',
  color: '#14F195',
  rpc: 'https://solana-rpc.publicnode.com',
  fallbackRpc: 'https://api.mainnet-beta.solana.com',
  explorer: 'https://solscan.io',
  decimals: 9,
  tokens: [
    { symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
    { symbol: 'USDT', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6 },
  ],
};

// Bitcoin (non-EVM, no smart-contract vault): an address derived from the same 12 words (BIP84, bc1q...).
// Pseudo chain id 20000000000001 (the id LI.FI uses for Bitcoin). Read through Esplora APIs (BTC_API to replace).
const BITCOIN = {
  id: 20000000000001,
  key: 'bitcoin',
  name: 'Bitcoin',
  short: 'BTC',
  symbol: 'BTC',
  priceId: 'bitcoin',
  color: '#F7931A',
  explorer: 'https://mempool.space',
  decimals: 8,
  api: 'https://mempool.space/api',
  fallbackApi: 'https://blockstream.info/api',
};
function loadBitcoin(env = process.env) {
  if (env.BTC_ENABLED === '0') return null;
  return { ...BITCOIN, api: env.BTC_API || BITCOIN.api, fallbackApi: env.BTC_API ? env.BTC_FALLBACK_API || null : BITCOIN.fallbackApi };
}
const publicBitcoin = (c) =>
  c && { id: c.id, key: c.key, name: c.name, short: c.short, symbol: c.symbol, color: c.color, explorer: c.explorer, decimals: c.decimals };

function loadSolana(env = process.env) {
  if (env.SOLANA_ENABLED === '0') return null;
  const rpc = env.RPC_SOLANA || SOLANA.rpc;
  const played = /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(rpc); // a chain played on this computer (tests) has no second door to the real one
  return {
    ...SOLANA,
    rpc,
    ...(played ? { fallbackRpc: undefined } : {}),
    tokens: env.SOLANA_TOKENS_JSON ? JSON.parse(env.SOLANA_TOKENS_JSON) : SOLANA.tokens,
  };
}

function load(env = process.env) {
  let list = CHAINS.map((c) => ({ ...c, rpc: env[`RPC_${c.id}`] || c.rpc }));
  if (env.EXTRA_CHAIN_JSON) list.push(JSON.parse(env.EXTRA_CHAIN_JSON)); // test networks (e.g. a local Anvil node)
  if (env.ENABLED_CHAINS) {
    const on = new Set(env.ENABLED_CHAINS.split(',').map(Number));
    list = list.filter((c) => on.has(c.id));
  }
  if (env.TESTNET_ENABLED === '1') {
    const tusd =
      env.TESTNET_TUSD && /^0x[0-9a-fA-F]{40}$/.test(env.TESTNET_TUSD)
        ? [{ symbol: 'tUSD', address: env.TESTNET_TUSD, decimals: 6, faucetMint: true }]
        : [];
    list.push({ ...TESTNET, rpc: env.RPC_46630 || TESTNET.rpc, tokens: tusd });
  }
  return list.map((c) => (LOCAL_IDS.has(c.id) ? { ...c, testnet: true } : c));
}

// Vault factories, per network: VAULT_FACTORIES={"46630":"0x..."}. The vault contracts are NOT audited, so a
// factory on a real-money network is ignored unless VAULT_ALLOW_MAINNET=1 (to be set only after an audit).
function loadVaultFactories(list, env = process.env) {
  let raw = {};
  try {
    raw = env.VAULT_FACTORIES ? JSON.parse(env.VAULT_FACTORIES) : {};
  } catch {
    raw = {};
  }
  const out = {};
  for (const [id, addr] of Object.entries(raw)) {
    const c = list.find((x) => x.id === Number(id));
    if (!c || typeof addr !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(addr)) continue;
    if (!c.testnet && env.VAULT_ALLOW_MAINNET !== '1') continue;
    out[c.id] = addr;
  }
  return out;
}

// What the browser may see: no RPC URL (all calls go through our proxy, which checks them).
const publicView = (c) => ({
  id: c.id,
  key: c.key,
  name: c.name,
  short: c.short,
  symbol: c.symbol,
  color: c.color,
  explorer: c.explorer,
  tokens: c.tokens,
  testnet: !!c.testnet,
  faucet: c.faucet || null,
  ...(c.icon ? { icon: c.icon } : {}),
  ...(c.nativeAlias ? { nativeAlias: c.nativeAlias } : {}),
  ...(c.added ? { added: true, custom: !!c.custom } : {}),
});

const publicSolana = (c) =>
  c && {
    id: c.id,
    key: c.key,
    name: c.name,
    short: c.short,
    symbol: c.symbol,
    color: c.color,
    explorer: c.explorer,
    decimals: c.decimals,
    tokens: c.tokens,
  };

module.exports = { load, loadSolana, loadBitcoin, loadVaultFactories, publicView, publicSolana, publicBitcoin, BITCOIN };
