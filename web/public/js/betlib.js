'use strict';
// Fort Bet, for the server and for the pages: the questions that can be asked, what each one looks at, and the sum of a gain. A question is a small form, never a sentence that somebody typed:
// nobody can ask something that a blockchain cannot answer, nor write an insult. (lib/bets.js, js/bets.js)
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.FWBet = make();
})(typeof self === 'undefined' ? this : self, () => {
  const BTC = 20000000000001;
  const SEED = 250;
  const BURN = 0.1;
  const LEAST = 10;
  const MOST = 5000;
  const START = 1000;
  const DAILY = 100;
  const HOURS = [1, 6, 24, 72, 168, 720];
  const GROUPS = [
    ['crypto', 'Prices', 'candles'],
    ['duel', 'Duels', 'swap'],
    ['meme', 'Memecoins', 'rocket'],
    ['sleep', 'Sleeping coins', 'history'],
    ['bitcoin', 'Bitcoin', 'lock'],
    ['chain', 'Networks', 'gas'],
    ['stock', 'Stocks', 'discover'],
    ['world', 'Gold and currencies', 'chart'],
    ['fort', 'Fort Wallet', 'shield'],
  ];
  const isToken = (a) => /^t:\d{1,8}:0x[0-9a-f]{40}$/.test(String(a || ''));
  /** where the picture of each coin is known (lib/logos.js): network, address, ticker. The others show their letters */
  const LOGOS = {
    BTC: [BTC, 'native', 'BTC'],
    ETH: [1, 'native', 'ETH'],
    SOL: [501, 'native', 'SOL'],
    BNB: [56, 'native', 'BNB'],
    LINK: [1, '0x514910771AF9Ca656af840dff83E8264EcF986CA'],
    UNI: [1, '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984'],
    AAVE: [1, '0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9'],
    PEPE: [1, '0x6982508145454Ce325dDbE47a25d4ec3d2311933'],
    SHIB: [1, '0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE'],
    ARB: [42161, '0x912CE59144191C1204E64559FE8253a0e49E6548'],
    DOGE: [56, '0xbA2aE424d960c26247Dd6c32edC70B295c744C43'],
    XRP: [56, '0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE'],
    ADA: [56, '0x3EE2200Efb3400fAbB9AacF31297cBdD1d435D47'],
    LTC: [56, '0x4338665CBB7B2485A8855A139b75D5e34AB0DB94'],
    AVAX: [56, '0x1CE0c2827e2eF14D5C4f29a091d735A204794041'],
    USDT: [1, '0xdAC17F958D2ee523a2206206994597C13D831ec7'],
    USDC: [1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'],
  };
  const picture = (a, n) => {
    const t = /^t:(\d+):(0x[0-9a-f]{40})$/.exec(String(a || ''));
    return t ? [Number(t[1]), t[2], n || '?'] : LOGOS[a] ? [...LOGOS[a].slice(0, 2), a] : null;
  };
  /** the coins that a question is about, for its picture */
  const about = (s) =>
    s.k === 'duel'
      ? [s.a, s.b]
      : s.k === 'moves' || s.k === 'block' || s.k === 'hard'
        ? ['BTC']
        : s.k === 'gas'
          ? ['ETH']
          : s.k === 'more'
            ? [s.w]
            : s.k === 'least'
              ? []
              : [s.a];
  const dollars = (x) => {
    if (!Number.isFinite(x)) return '—';
    const a = Math.abs(x);
    if (a >= 1000) return `$${x.toLocaleString('en-US', { maximumFractionDigits: a >= 10_000 ? 0 : 2 })}`;
    if (a >= 1) return `$${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: a >= 100 ? 2 : 4 })}`;
    if (a === 0) return '$0';
    const z = Math.floor(-Math.log10(a));
    if (z < 4) return `$${Number(x.toPrecision(4))}`;
    const sub = [...String(z)].map((c) => '₀₁₂₃₄₅₆₇₈₉'[c]).join('');
    return `$0.0${sub}${String(Math.round(a * 10 ** (z + 4))).replace(/0+$/, '')}`;
  };
  const whole = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
  const nice = (x, up = 0) => {
    const p = 10 ** (Math.floor(Math.log10(x)) - 1);
    const step = x / p >= 50 ? p : p / 2;
    return Number(((Math.round(x / step) + up) * step).toPrecision(6));
  };
  /** what a side is worth if it wins: the points that come back, the stake included. pools: [yes, no], this stake inside */
  const back = (points, side, pools) => points + Math.floor(points * (pools[1 - side] / pools[side]) * (1 - BURN));
  const chance = (pools) => Math.round((pools[0] / (pools[0] + pools[1])) * 100);
  /** the two answers */
  const sides = (s) => (s.k === 'up' ? ['Up', 'Down'] : s.k === 'duel' ? [s.a, s.b].map((x) => (x === 'XAU' ? 'Gold' : x)) : ['Yes', 'No']);
  /** the question. s.n: the name of a token that has no ticker of its own here */
  function question(s) {
    const n = s.n || { XAU: 'Gold', EUR: 'Euro', GBP: 'Pound', JPY: 'Yen' }[s.a] || s.a;
    if (s.k === 'above') return `${n} above ${dollars(s.x)}?`;
    if (s.k === 'up') return `${n}: up or down?`;
    if (s.k === 'duel') return `${s.a === 'XAU' ? 'Gold' : s.a} or ${s.b === 'XAU' ? 'gold' : s.b}: which one does better?`;
    if (s.k === 'gas') return `Ethereum fees above ${s.x} gwei?`;
    if (s.k === 'block') return `Bitcoin at block ${whole(s.h)} in time?`;
    if (s.k === 'hard') return 'Will Bitcoin be harder to mine?';
    if (s.k === 'moves')
      return {
        satoshi: 'Will the first coins of Bitcoin move?',
        gox: 'Will the coins stolen from Mt. Gox move?',
        binance: 'Will Binance open this cold wallet?',
        bitfinex: 'Will Bitfinex open its cold wallet?',
      }[s.w];
    if (s.k === 'more') return `Will there be more ${s.w}?`;
    return {
      burned: `At least ${whole(s.x)} $FORT destroyed?`,
      launches: `At least ${whole(s.x)} tokens launched here?`,
      locks: `At least ${whole(s.x)} locks made here?`,
    }[s.w];
  }
  /** what decides, and where anybody can read it again */
  function rule(s) {
    const link = 'The last price that Chainlink wrote on Arbitrum before that hour.';
    const own = "The middle of eleven prices, one a minute, in the token's own market on Robinhood Chain, up to that hour.";
    const px = isToken(s.a) ? own : link;
    if (s.k === 'above') return px;
    if (s.k === 'up') return `${px} The price when the bets close is compared with the one at the end.`;
    if (s.k === 'duel') return `${link} The change of each one, between the moment the bets close and the end, in percent.`;
    if (s.k === 'gas') return 'The base fee written in the last block of Ethereum before the end.';
    if (s.k === 'block') return 'The hour written in that block of Bitcoin. If it is not found before the end, the answer is no.';
    if (s.k === 'hard')
      return 'Every 2,016 blocks, Bitcoin changes its difficulty by itself. The new number, written in the next block that changes it, is compared with the one before.';
    if (s.k === 'moves')
      return 'A transaction of Bitcoin that spends from these addresses, in a block whose hour is between the moment the bets close and the end.';
    if (s.k === 'more')
      return 'The number of these dollars that exist on Ethereum, read in their contract when the bets close, then at the end.';
    return s.w === 'burned'
      ? 'The $FORT held by the address that nobody can open (0x…dEaD), at the end.'
      : 'The counter of our contract on Robinhood Chain, at the end.';
  }
  const group = (s, assets) =>
    s.k === 'duel'
      ? 'duel'
      : s.k === 'moves'
        ? 'sleep'
        : s.k === 'block' || s.k === 'hard'
          ? 'bitcoin'
          : s.k === 'gas' || s.k === 'more'
            ? 'chain'
            : s.k === 'least'
              ? 'fort'
              : isToken(s.a)
                ? 'meme'
                : (assets[s.a] || [])[1] || 'crypto';
  /** the same question is asked once at a time */
  const key = (s) => [s.k, s.a, s.b, s.w, s.x, s.h].filter((x) => x !== undefined && x !== null).join('|');
  const left = (ms) => {
    const m = Math.max(0, Math.floor(ms / 60_000));
    if (m < 1) return `${Math.max(0, Math.floor(ms / 1000))} s`;
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    if (h < 48) return `${h} h ${m % 60 ? `${m % 60} min` : ''}`.trim();
    return `${Math.floor(h / 24)} d ${h % 24 ? `${h % 24} h` : ''}`.trim();
  };
  return {
    SEED,
    BURN,
    LEAST,
    MOST,
    START,
    DAILY,
    HOURS,
    GROUPS,
    isToken,
    dollars,
    whole,
    nice,
    back,
    chance,
    sides,
    question,
    rule,
    group,
    key,
    left,
    picture,
    about,
  };
});
