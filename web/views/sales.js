'use strict';
// Fort Sale: tokens sold by an address that gives them back to whoever sends it the coin of the network. The open sales, for anyone (/sale); one of them, with its address (/sale/<number>);
// and the page of a member, who buys from one or opens one (/app/sale). What they show comes from lib/sales.js, drawn by public/js/sales.js and public/js/sell.js.
const amount = require('./amount');
module.exports = ({ esc, NAV, nt, usd, holder, part = () => 0 }) => {
  const mark = (n) => NAV.icon(n);
  const L = require('../public/js/salelib');
  const proofs = `<ul class="ln-proofs sa-proofs"><li>${mark('send')}<div><strong>Nothing to connect</strong><p>You send coins from your own wallet, as to anybody. No permission to give, no site to trust with your wallet.</p></div></li><li>${mark('lock')}<div><strong>One price, written once</strong><p>The price and the maximum for one wallet never change: not by the seller, not by us. When all is sold, it is over.</p></div></li><li>${mark('swap')}<div><strong>What is too much comes back</strong><p>Above the maximum, or above what is left, the rest of your coins returns in the same transaction.</p></div></li></ul>`;
  const RISK =
    'Anyone can sell a token here. Fort Wallet does not choose, check or recommend them, and most small tokens lose almost all their value. Only use money you can afford to lose. Nothing here is advice.';
  const OWN = `<p class="risk-box small sa-own"><strong>Send from your own wallet, never from an exchange.</strong> <span>The tokens go back to the address that sent the coins. From an exchange (Binance, Coinbase, the Robinhood trading app), they would go to the exchange, and you would receive nothing.</span></p>`;
  /** what one pays to open one, and who does not */
  const price = () =>
    usd() || part()
      ? `<p class="small muted ln-price"><span>${usd() ? `${nt(`$${usd()}`)} <span>to open a sale, paid once in the coin of the network.</span> ` : ''}${part() ? `<span>${part() / 100}% of what is sold goes to Fort Wallet, taken from what the seller receives.</span> ` : ''}<span>Buying costs nothing more than the network fee.</span></span> ${usd() ? holder() : ''}</p>`
      : '';

  const sales = (user) => ({
    title: 'Fort Sale: buy a token by sending ETH to an address · Fort Wallet',
    current: '/sale',
    image: 'sale.png',
    styles: ['/css/market.css', '/css/launch.css', '/css/sale.css'],
    scripts: ['/js/salelib.js', '/js/sales.js'],
    description:
      'Each sale is an address. Send it ETH from your own wallet, and the tokens come back in the same transaction. No site to connect to, one price for everybody.',
    body: `
<section class="wrap ln sa" id="sa-board">
  <header class="ln-hero sa-hero"><div><p class="eyebrow">Fort Sale <span class="stamp stamp-neutral">beta</span></p>
    <h1>Send coins to an address. The tokens come back.</h1>
    <p class="lede">Each sale here is an address. You send it the coin of the network from your own wallet, and it answers with the tokens in the same transaction. There is nothing to connect.</p>
    <div class="cta-row"><a class="btn btn-safe" href="${user ? '/app/sale' : '/signup?next=sale'}">Sell a token this way</a>${user ? '' : '<a class="btn btn-ghost" href="/login?next=sale">Log in</a>'}</div>${price()}</div>
    <div class="sa-demo" aria-hidden="true"><div class="sa-demo-a"><small>You send</small><strong translate="no">0.001 ETH</strong></div><div class="sa-demo-m">${mark('swap')}</div><div class="sa-demo-b"><small>It answers</small><strong translate="no">100,000 TOKENS</strong></div></div></header>
  ${proofs}
  <div class="mk-bar ln-bar"><h2>Open now <span class="muted" id="sa-count" translate="no"></span></h2></div>
  <p class="form-error" id="sa-error" role="alert"></p>
  <div class="ln-grid" id="sa-grid" aria-busy="true"></div>
  <p class="muted ln-none" id="sa-none" hidden>No sale is open at this moment. The first one could be yours.</p>
  <section id="sa-past-box" hidden><h2 class="sa-h2">Finished</h2><div class="ln-grid" id="sa-past"></div></section>
  ${OWN}
  <p class="small muted">${RISK}</p>
</section>`,
  });

  /** seen: what the server knows of it at once, for the preview of its link */
  const sale = (seen = null, user = null) => {
    const t = seen && seen.token;
    const name = t && !t.ad && !t.fake ? esc(t.symbol) : 'tokens';
    const gives = t ? L.short(seen.terms.gives, t.decimals) : '';
    const asks = seen ? `${L.short(seen.terms.asks, 18)} ${seen.coin}` : '';
    return {
      title: seen ? `${gives} ${name} for ${asks} · Fort Sale` : 'A sale · Fort Wallet',
      current: seen ? `/sale/${seen.n}` : '/sale',
      image: 'sale.png',
      picture: seen ? `/sale/${seen.n}/card.png` : null,
      styles: ['/css/market.css', '/css/launch.css', '/css/sale.css'],
      scripts: ['/vendor/qrcode.js', '/js/paylink.js', '/js/salelib.js', '/js/sales.js'],
      description: seen
        ? `Send ${seen.coin} on ${seen.network} from your own wallet to the address of this sale, and the tokens come back in the same transaction. One price for everybody.`
        : 'Tokens sold at one price, by an address.',
      body: `
<section class="wrap ln sa so" id="so-root" data-n="${seen ? seen.n : ''}" data-in="${user ? 1 : ''}">
  <div data-so="wait"><p class="muted">Reading the blockchain…</p></div>
  <div data-so="none" hidden><h1>There is no sale with this number</h1><p class="muted">Copy the link once more, or look at the open sales.</p><a class="btn btn-neutral" href="/sale">See the open sales</a></div>
  <div data-so="on" hidden>
    <header class="so-head"><img id="so-pic" class="so-pic" alt="" width="84" height="84"><div class="so-id"><p class="eyebrow">Fort Sale</p><h1 id="so-title" translate="no"></h1><p class="so-line"><span class="stamp" id="so-stage"></span> <span class="muted" id="so-when"></span></p></div></header>
    <div class="so-cols">
      <article class="card so-pay" id="so-pay">
        <div id="so-buy">
          <h2>How much do you send?</h2>
          ${amount({ id: 'so-send', label: 'You send', unit: 'ETH', unitId: 'so-coin', worth: true })}
          <div class="lk-chips so-amounts" id="so-amounts"></div>
          <div class="so-get"><small>You receive</small><strong id="so-get" translate="no">—</strong><p class="small muted" id="so-get-more"></p></div>
          <h2>Send it to this address</h2>
          <p class="so-net"><span>Only on</span> <strong id="so-net" translate="no"></strong><span>, and only its coin:</span> <strong id="so-coin2" translate="no"></strong></p>
          <div class="so-to"><div class="so-scan"><div class="qr so-qr" id="so-qr"></div><button type="button" class="so-plain" id="so-plain">My wallet does not read this code</button></div><div class="so-to-in"><p class="mono so-addr" id="so-addr" translate="no"></p><div class="cta-row"><button type="button" class="btn btn-safe" id="so-copy">Copy the address</button><a class="btn btn-neutral" id="so-app" hidden>Open my wallet app</a></div></div></div>
          ${OWN}
          <div class="so-fw"><a class="btn btn-ghost btn-block" id="so-fort" href="/app/sale">Buy it with Fort Wallet</a></div>
        </div>
        <div id="so-shut" hidden><h2 id="so-shut-t"></h2><p id="so-shut-p" class="muted"></p><a class="btn btn-neutral" href="/sale">See the open sales</a></div>
      </article>
      <div class="so-side">
        <article class="card"><h2>What is left</h2><div class="so-bar" role="img" id="so-bar"><span></span></div><dl class="ln-dl" id="so-count"></dl></article>
        <article class="card"><h2>The price</h2><dl class="ln-dl" id="so-price"></dl><p class="small" id="so-vs"></p></article>
        <article class="card" id="so-token"><h2>The token</h2><dl class="ln-dl" id="so-facts"></dl><ul class="checks" id="so-notes"></ul><div class="cta-row"><a class="btn btn-neutral btn-sm" id="so-check">Is this token a trap?</a><a class="btn btn-ghost btn-sm" id="so-chart" hidden>Its chart</a></div></article>
      </div>
    </div>
    <article class="card" id="so-buys-box" hidden><h2>Last purchases</h2><ul class="so-buys" id="so-buys"></ul></article>
    <article class="card"><h2>Check it yourself</h2><dl class="sw-details" id="so-proof"></dl><div class="cta-row"><a class="btn btn-neutral btn-sm" id="so-contract" target="_blank" rel="noopener noreferrer" hidden>The contract of this sale</a><a class="btn btn-ghost btn-sm" id="so-tx" target="_blank" rel="noopener noreferrer" hidden>The transaction that opened it</a></div>
      <p class="small muted">The contract is new. It was tested and reviewed by an AI, not by an independent company. Begin with a small amount.</p></article>
    <div class="cta-row lp-share"><button type="button" class="btn btn-safe" id="so-x">Share it on X</button><button type="button" class="btn btn-neutral" id="so-link">Copy the link</button></div>
    <details class="so-report"><summary>Report this sale</summary><form id="so-report" novalidate><div class="so-why" id="so-why"></div><button class="btn btn-neutral btn-sm" type="submit">Send the report</button><p class="form-ok" id="so-reported" role="status"></p></form></details>
    <p class="small muted">${RISK}</p>
  </div>
</section>`,
    };
  };

  const sell = () => ({
    title: 'Fort Sale · Fort Wallet',
    area: 'app',
    current: '/app/sale',
    styles: ['/css/market.css', '/css/launch.css', '/css/sale.css'],
    scripts: ['/vendor/ethers.umd.min.js', '/vendor/qrcode.js', '/js/paylink.js', '/js/salelib.js', '/js/sell.js'],
    body: `
<section class="app-wrap"><div class="wrap ln sa" id="sl-root">
  <p class="eyebrow">Fort Sale <span class="stamp stamp-neutral">beta</span></p>
  <h1>Sell a token from an address</h1>
  <p class="muted ln-lede">You put tokens in a contract, at your price. Whoever sends coins to its address receives tokens back at once, without connecting anything. <a href="/sale">See the open sales</a></p>
  <p class="muted" id="sl-wait0">Loading…</p>
  <p class="note-box small" id="sl-closed" hidden></p>

  <article class="card sl-buy" id="sl-buy" hidden>
    <header class="so-head"><img id="sb-pic" class="so-pic" alt="" width="64" height="64"><div class="so-id"><p class="small muted">You buy from this sale</p><h2 id="sb-title" translate="no"></h2><p class="so-line"><span class="stamp" id="sb-stage"></span> <span class="muted small" id="sb-left"></span></p></div></header>
    <form id="sb-form" novalidate>
      ${amount({ id: 'sb-send', label: 'You send', unit: 'ETH', unitId: 'sb-coin', worth: true, sub: '<p class="small muted" id="sb-have"></p>' })}
      <div class="lk-chips so-amounts" id="sb-amounts"></div>
      <div class="so-get"><small>You receive</small><strong id="sb-get" translate="no">—</strong><p class="small muted" id="sb-get-more"></p></div>
      <ul class="checks" id="sb-checks"></ul>
      <label class="field" for="sb-password" id="sb-pw"><span>Password</span><input id="sb-password" type="password" autocomplete="current-password"></label>
      <p class="form-error" id="sb-error" role="alert"></p>
      <div class="cta-row"><button class="btn btn-safe" type="submit" id="sb-go">Sign and send</button><a class="btn btn-ghost" id="sb-page">Its public page</a></div>
    </form>
    <div id="sb-done" class="ln-done" hidden><h2 id="sb-done-t"></h2><p id="sb-done-p"></p><div class="cta-row"><a class="btn btn-safe" href="/app">See my wallet</a><button type="button" class="btn btn-neutral" id="sb-more">Buy more</button></div></div>
  </article>

  <section id="sl-own" hidden><h2>Your sales</h2><ul class="ln-mine" id="sl-mine"></ul></section>

  <div class="ln-cols" id="sl-new" data-door="sale" hidden>
    <article class="card ln-form" id="sl-box">
      <form id="sl-form" novalidate>
        <h2><span class="lk-step">1</span> <span>What you sell</span></h2>
        <div id="sl-holdings" class="lk-mine" hidden></div>
        <div class="two-fields lk-token-row"><label class="field" for="sl-net" id="sl-netbox"><span>Network</span><select id="sl-net"></select></label><label class="field" for="sl-token"><span>Address of the token</span><input id="sl-token" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0x…"></label></div>
        <div id="sl-what" class="lk-what" hidden></div><p class="form-error" id="sl-e-token" role="alert"></p>
        ${amount({
          id: 'sl-amount',
          label: 'How many you put for sale',
          unitId: 'sl-unit',
          unit: '',
          chipsId: 'sl-parts',
          chipsHidden: true,
          chipsAttr: 'data-part',
          chips: [
            ['25', '25%'],
            ['50', '50%'],
            ['100', 'All'],
          ],
          worth: true,
        })}
        <p class="form-error" id="sl-e-amount" role="alert"></p>

        <h2><span class="lk-step">2</span> <span>Your price</span></h2>
        <div class="mk-tabs sl-how" id="sl-how" role="tablist" aria-label="How to write the price"><button type="button" role="tab" data-how="coin" aria-selected="true">By amount</button><button type="button" role="tab" data-how="cap" aria-selected="false">By market cap</button></div>
        <div id="sl-by-cap" hidden>${amount({
          id: 'sl-cap',
          label: 'All the tokens together are worth',
          sign: '$',
          small: true,
          worth: true,
          chipsId: 'sl-caps',
          chipsAttr: 'data-cap',
          chips: [
            ['6000', '$6K'],
            ['10000', '$10K'],
            ['50000', '$50K'],
            ['now', 'As now'],
          ],
        })}</div>
        <div class="sl-price"><label class="field" for="sl-gives"><span>Tokens</span><input id="sl-gives" type="text" inputmode="decimal" autocomplete="off" placeholder="100,000"></label><span class="sl-for">for</span><label class="field" for="sl-asks"><span id="sl-asks-l">Coins</span><input id="sl-asks" type="text" inputmode="decimal" autocomplete="off" value="0.001"></label></div>
        <p class="form-error" id="sl-e-price" role="alert"></p><div class="sl-says" id="sl-says" hidden></div>

        <h2><span class="lk-step">3</span> <span>The maximum for one wallet</span></h2>
        <p class="small muted">What somebody sends above it goes back to them. The same person can use several wallets: nobody can prevent it.</p>
        ${amount({
          id: 'sl-most',
          label: 'One wallet can buy at most',
          unitId: 'sl-unit2',
          unit: '',
          small: true,
          worth: true,
          chipsId: 'sl-mosts',
          chipsAttr: 'data-most',
          chips: [
            ['0', 'No maximum'],
            ['x1', 'One time the price'],
            ['x2', 'Two times'],
            ['x5', 'Five times'],
          ],
        })}
        <p class="form-error" id="sl-e-most" role="alert"></p>

        <details class="ln-more"><summary>More choices: dates, holders only, another wallet</summary>
          <div class="two-fields"><label class="field" for="sl-from"><span>Starts (empty: at once)</span><input id="sl-from" type="datetime-local"></label><label class="field" for="sl-until"><span>Ends (empty: when all is sold)</span><input id="sl-until" type="datetime-local"></label></div><p class="form-error" id="sl-e-date" role="alert"></p>
          ${amount({ id: 'sl-need', label: 'Only for wallets that already hold', unitId: 'sl-unit3', unit: '', small: true })}<p class="small muted">Empty: open to everybody.</p><p class="form-error" id="sl-e-need" role="alert"></p>
          <label class="field" for="sl-payee"><span>The coins go to (empty: this wallet)</span><input id="sl-payee" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0x…"></label><p class="form-error" id="sl-e-payee" role="alert"></p></details>

        <p class="ln-cost" id="sl-cost" hidden></p>
        <p class="form-error" id="sl-e-form" role="alert"></p>
        <button class="btn btn-safe btn-block" type="submit" id="sl-check">Check before opening</button>
      </form>
      <div id="sl-review" hidden>
        <p class="eyebrow">Review</p><h2>Read this before you sign</h2>
        <dl class="summary" id="sl-summary"></dl>
        <ul class="checks" id="sl-checks"></ul>
        <form id="sl-sign" novalidate>
          <label class="check"><input type="checkbox" id="sl-accept"> <span>These tokens are mine, and I may sell them. I promise nobody a gain. I follow the rules of my country about selling tokens to the public. The contract is new: it was tested and reviewed by an AI, not by an independent company.</span></label>
          <label class="field" for="password"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
          <p class="form-error" id="sl-sign-error" role="alert"></p>
          <div class="cta-row"><button class="btn btn-safe" type="submit" id="sl-go">Open the sale</button><button class="btn btn-neutral" type="button" id="sl-edit">Edit</button></div>
        </form>
      </div>
      <div id="sl-work" hidden><div class="ln-spin" aria-hidden="true"></div><p class="ln-now" id="sl-now" role="status"></p><p class="small muted">Keep this page open. It takes a few seconds.</p></div>
      <div class="ln-done" id="sl-done" hidden><h2 id="sl-done-t">Your sale is open</h2><p id="sl-done-say"></p><div class="so-to" id="sl-done-to"></div><div class="cta-row" id="sl-done-do"></div></div>
    </article>
    <aside class="ln-side"><article class="card sl-pv" aria-label="Preview"><p class="eyebrow">What people will see</p><div class="sa-demo sl-demo"><div class="sa-demo-a"><small>They send</small><strong id="pv-asks" translate="no">0.001 ETH</strong></div><div class="sa-demo-m">${mark('swap')}</div><div class="sa-demo-b"><small>They receive</small><strong id="pv-gives" translate="no">100,000</strong></div></div><dl class="ln-dl" id="pv-dl"></dl></article>${proofs}</aside>
  </div>
  <article class="note-box small"><p><strong>What you can do afterwards.</strong> Close the sale whenever you want: what was not sold comes back to your wallet, and nobody can buy any more. The coins arrive in your wallet at each purchase, there is nothing to collect. You cannot change the price: close, and open another one.</p><p>${RISK}</p></article>
</div></section>`,
  });
  return { sales, sale, sell };
};
