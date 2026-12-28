'use strict';
// Robinhood Stock Tokens in the payments by tweet: which words name one, and which of them the contract accepts.
// The only list is Robinhood's own registry (lib/stocks.js): a word that is not in it is never a stock, whatever this file says.
const words = (s) => new Set(s.split(/[\s,]+/).filter(Boolean));
// tickers that are also ordinary words (or other coins): they only count with a "$" in front ("1 $COIN"). One or two letters: always.
const WORDY = words(
  `ant app aur bull coin cost dash dis elf fig fix fly has lite mod net now path pep poet run sats shop shy snap snow spot spy team ter ups zeta`
);
// names people write instead of the ticker. Only names that cannot be taken for another word right after a number.
const NAMES = {
  nvidia: 'NVDA',
  tesla: 'TSLA',
  apple: 'AAPL',
  amazon: 'AMZN',
  google: 'GOOGL',
  alphabet: 'GOOGL',
  microsoft: 'MSFT',
  facebook: 'META',
  netflix: 'NFLX',
  coinbase: 'COIN',
  palantir: 'PLTR',
  spacex: 'SPCX',
  disney: 'DIS',
  "mcdonald's": 'MCD',
  mcdonalds: 'MCD',
  mcdonald: 'MCD',
  starbucks: 'SBUX',
  intel: 'INTC',
  oracle: 'ORCL',
  salesforce: 'CRM',
  shopify: 'SHOP',
  spotify: 'SPOT',
  reddit: 'RDDT',
  roblox: 'RBLX',
  gamestop: 'GME',
  costco: 'COST',
  pfizer: 'PFE',
  moderna: 'MRNA',
  boeing: 'BA',
  paypal: 'PYPL',
  snowflake: 'SNOW',
  snapchat: 'SNAP',
  ford: 'F',
  'coca-cola': 'KO',
  cocacola: 'KO',
  coke: 'KO',
  pepsi: 'PEP',
  pepsico: 'PEP',
  anthropic: 'ANT',
  figma: 'FIG',
  cloudflare: 'NET',
  servicenow: 'NOW',
  atlassian: 'TEAM',
  doordash: 'DASH',
  draftkings: 'DKNG',
  blackberry: 'BB',
  alibaba: 'BABA',
  adobe: 'ADBE',
  broadcom: 'AVGO',
  cisco: 'CSCO',
  qualcomm: 'QCOM',
  micron: 'MU',
  microstrategy: 'MSTR',
  webull: 'BULL',
  rivian: 'RIVN',
  chipotle: 'CMG',
  lululemon: 'LULU',
  crowdstrike: 'CRWD',
  datadog: 'DDOG',
  mongodb: 'MDB',
  exxon: 'XOM',
  exxonmobil: 'XOM',
  jpmorgan: 'JPM',
  cerebras: 'CBRS',
  coreweave: 'CRWV',
  supermicro: 'SMCI',
  sandisk: 'SNDK',
};

/** (word, written with a "$"?) -> the ticker of an official Stock Token, or null. `list`: the registry, [{ symbol }]. */
function stockWords(list) {
  const has = new Map((list || []).map((t) => [t.symbol.toLowerCase(), t.symbol]));
  return (word, cash = false) => {
    const w = String(word).toLowerCase();
    const s = has.get(w);
    if (s) return cash || (s.length > 2 && !WORDY.has(w)) ? s : null;
    if (!Object.hasOwn(NAMES, w)) return null;
    return has.get(NAMES[w].toLowerCase()) || null;
  };
}

/**
 * The caps of the contract for one stock, at a price in dollars: the same amounts as the other coins, about $200 per payment, $50 for a
 * claim paid at once, $500 a day, at least $0.10. Two significant digits, in the token's smallest units.
 */
function capsFor(usd, decimals = 18) {
  const units = (dollars) => {
    const n = dollars / usd;
    const p = Math.floor(Math.log10(n)) - 1;
    const two = Math.floor(n / 10 ** p + 1e-9);
    return p + decimals >= 0 ? BigInt(two) * 10n ** BigInt(p + decimals) : BigInt(two) / 10n ** BigInt(-(p + decimals));
  };
  return { least: units(0.1), each: units(200), instant: units(50), daily: units(500) };
}
module.exports = { stockWords, capsFor, NAMES, WORDY };
