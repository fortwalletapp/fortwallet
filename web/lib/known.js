'use strict';
// Facts about networks that stay OUT of our list but that people add by hand: the wallet then behaves well there. Nothing
// here recommends them. The network address (RPC) is still the one the user typed.
const DEX = require('../public/js/dexlib');
const A = require('../public/js/anubislib');
module.exports = {
  // Anubis Chain: its coin (gasDAI) and its DAI token are one balance, checked on 24 Dec 2026 on 24 accounts out of 24
  [A.CHAIN]: {
    icon: 'anubis',
    priceId: 'dai',
    nativeAlias: DEX.COIN_TOKEN[A.CHAIN],
    images: 'https://browser.anubispace.org',
    tokens: ['USDT', 'USDC'].map((s) => ({ symbol: s, address: A.TOKENS[s].at[A.CHAIN][0], decimals: A.TOKENS[s].at[A.CHAIN][1] })),
    exchanges: [['RocketSwap', '0x3E412E02B6157fBE80b6C6697f3Ce1142E629019']],
  },
};
