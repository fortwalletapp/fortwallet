'use strict';
// Opportunities: the same coin at two prices, the dollars that can be borrowed and placed, and what would be left of the visitor's amount. For anyone (/opportunities) and in the wallet
// (/app/opportunities). What it shows comes from lib/opps.js, drawn by public/js/opps.js. It shows numbers and dangers, never "do it".
const amount = require('./amount');
module.exports = ({ NAV }) => {
  const page = (user) => ({
    title: 'Opportunities: price gaps and dollar rates, live · Fort Wallet',
    ...(user ? { area: 'app', current: '/app/opportunities' } : { current: '/opportunities' }),
    image: 'opps.png',
    styles: ['/css/market.css', '/css/opps.css'],
    scripts: ['/js/opplib.js', '/js/opps.js'],
    description:
      'The same coin at two prices on two exchanges, and where dollars can be borrowed or placed. Type your amount: the page takes every fee away, and shows what is left.',
    body: `
<section class="${user ? 'app-wrap' : ''}"><div class="wrap op" id="op" data-in="${user ? '1' : ''}">
  <header class="op-hero"><div><p class="eyebrow">Opportunities <span class="stamp stamp-neutral">beta</span></p><h1>What is left, once everything is paid?</h1><p class="lede">The same coin is sometimes cheaper elsewhere, and some dollars earn more than others cost. Type your amount: we take every fee away.</p></div>
    <form class="op-budget" id="op-budget" novalidate>${amount({
      id: 'op-amount',
      label: 'Your amount, in dollars',
      sign: '$',
      value: '300',
      more: 'maxlength="9"',
      chipsId: 'op-chips',
      chips: [
        ['100', '$100'],
        ['200', '$200'],
        ['300', '$300', true],
        ['1000', '$1,000'],
      ],
    })}</form></header>
  <div class="bt-tabs" id="op-tabs" role="tablist" aria-label="Kinds"><button type="button" role="tab" data-t="gaps" aria-selected="true">${NAV.icon('swap')}<span>Price gaps</span></button><button type="button" role="tab" data-t="trips" aria-selected="false">${NAV.icon('bridge')}<span>Borrow and place</span></button><button type="button" role="tab" data-t="place" aria-selected="false">${NAV.icon('vault')}<span>Place dollars</span></button></div>
  <p class="form-error" id="op-error" role="alert"></p>
  <div id="op-gaps"><p class="muted op-say">Buy on the left, send, sell on the right. We only keep a coin when both sides use the very same one, and when it can leave and arrive. <span id="op-fresh"></span></p></div>
  <div id="op-trips" hidden><p class="muted op-say">Leave a coin or dollars as a guarantee, borrow dollars against it, and place them where they earn more than they cost. We borrow far below the limit. The rate kept is the smaller one, between today and the last thirty days.</p><div class="mk-tabs op-days" role="tablist" aria-label="For how long"><button type="button" role="tab" data-d="30" aria-selected="false">1 month</button><button type="button" role="tab" data-d="365" aria-selected="true">1 year</button></div></div>
  <div id="op-place" hidden><p class="muted op-say">Dollars lent to a known protocol, without borrowing anything. The rate kept is the smaller one, between today and the last thirty days. Rewards paid in other tokens are not counted.</p><div class="mk-tabs op-days" role="tablist" aria-label="For how long"><button type="button" role="tab" data-d="30" aria-selected="false">1 month</button><button type="button" role="tab" data-d="365" aria-selected="true">1 year</button></div></div>
  <div class="op-list" id="op-list"${user ? ' data-door="opps" data-look' : ''} aria-busy="true"></div><div class="op-behind" id="op-behind" hidden></div>
  <p class="muted" id="op-none" hidden>Nothing worth showing at this moment.</p>
  <article class="note-box small op-risk" id="op-risk-gaps"><p><strong>Why a gap is rarely free money.</strong> The coin travels for a few minutes, sometimes for an hour, and the price can fall meanwhile. An exchange can stop a withdrawal at any time, or ask for documents. Robots take most gaps in seconds: a large one that lasts often hides a problem. You need an account on both exchanges. The fees are those of a new account, and yours can differ.</p></article>
  <article class="note-box small op-risk" id="op-risk-dollars" hidden><p><strong>What can go wrong.</strong> Rates change every day. A protocol can be hacked, and a digital dollar can lose its price. If the coin that you leave as a guarantee falls too much, it is sold automatically, with a penalty. Nobody pays these losses back. Read the page of the protocol before you send anything.</p></article>
  <p class="small muted">These are estimates made of public numbers, not advice and not a promise. Fort Wallet is paid by none of the exchanges and protocols named here. When a swap is made in Fort Wallet, our usual fee is counted in the result. Sources: the public prices of each exchange, DexScreener, DefiLlama.</p>
</div></section>`,
  });
  return { opps: page };
};
