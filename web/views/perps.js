'use strict';
// Fort Perps: perpetual contracts on Hyperliquid. The page for anyone (/perps), the desk where a member trades by hand (/app/perps), and the bots (/app/perps/bots). The markets and the account come
// from Hyperliquid itself, asked by the browser (public/js/perps.js, public/js/perpbots.js); what may be done, and the bots, come from lib/perps.
const amount = require('./amount');
const P = require('../public/js/perplib');
const { levSay } = require('../lib/perps/land');
module.exports = ({ esc, NAV, nt, on, kinds = () => '', walletBar = () => '' }) => {
  const api = () => String(process.env.PERPS_API || (process.env.PERPS_NET === 'test' ? P.TEST : P.MAIN)).replace(/\/+$/, '');
  const lev = () => P.levOf(process.env.PERPS_LEV);
  const rate = () => {
    const v = process.env.PERPS_FEE;
    return Math.min(0.1, Math.max(0, v !== undefined && v !== '' ? Number(v) || 0 : 0.05));
  };
  const keyUsd = () => {
    const v = process.env.PERPS_KEY_USD;
    return v !== undefined && v !== '' && Number(v) >= 0 ? Number(v) : 5;
  };
  const ic = (d, n = 20) =>
    `<svg viewBox="0 0 24 24" width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  /** the band of the exchange: the same one runs on the tower of Fort City */
  const tape = () =>
    '<div class="px-tape" id="px-tape" aria-hidden="true"><div class="px-tape-in" id="px-tape-in" translate="no"></div></div>';
  const badge = () =>
    '<a class="px-hl" href="https://hyperliquid.xyz" target="_blank" rel="noopener noreferrer"><img src="/img/hl/powered.svg" alt="Powered by Hyperliquid" width="206" height="20"></a>';
  const RISK =
    'A perpetual contract follows the price of a crypto with borrowed money. You can lose all that you put in, in a few minutes. Most people who trade with leverage lose money. Fort Wallet gives no advice and guarantees nothing.';
  const legal = (more = '') =>
    `<div class="px-legal small muted"><p>${RISK}${more}</p><p>HYPERLIQUID and the blob logo are trademarks of Hyper Foundation. Fort Wallet is an independent product built on Hyperliquid™: your orders and your money are there, not here.</p></div>`;
  const top = (current, h, lede) =>
    `<header class="px-top"><div><h1 class="mk-h1">${h} <span class="stamp stamp-neutral mk-beta">beta</span></h1><p class="muted mk-lede">${lede}</p></div><div class="px-top-r">${
      current
        ? NAV.tabs(
            'Fort Perps',
            [
              ['/app/perps', 'By hand'],
              ['/app/perps/bots', 'Automatic bots'],
            ],
            current
          )
        : ''
    }${badge()}</div></header>`;
  const dlg = (id, title, body) =>
    `<dialog class="ct px-dlg" id="${id}" aria-labelledby="${id}-t"><header><h2 id="${id}-t">${title}</h2><button type="button" class="ct-x" data-shut aria-label="Close">×</button></header><div class="ct-body">${body}</div></dialog>`;
  const pass = (id) =>
    `<label class="field" for="${id}"><span>Password</span><input id="${id}" type="password" autocomplete="current-password"></label>`;

  /** the desk: the same for a visitor and for a member, laid out by css/terminal.css as the one of Fort Trade. At the top the market, then its chart (chartpro.js) beside its order book (perpbook.js) */
  const FRAMES = [
    ['1m', '1m'],
    ['5m', '5m'],
    ['15m', '15m'],
    ['1h', '1h'],
    ['4h', '4h'],
    ['1d', '1D'],
    ['1w', '1W'],
  ];
  const head = (user) => `<header class="tt-head px-head">
    <button type="button" class="px-coin" id="px-coin" aria-haspopup="dialog" title="All the markets"><span class="px-ico" id="px-ico"></span><span class="px-coin-n"><span><strong id="px-name" translate="no">BTC</strong> <i id="px-most" translate="no" title="The largest leverage of this market"></i></span><small>Change market</small></span>${ic('<path d="M6 9l6 6 6-6"/>', 18)}</button>
    <p class="tk-price px-price" aria-live="off"><strong id="px-px" translate="no">…</strong><span id="px-ch" translate="no"></span></p>
    <dl class="tt-stats" id="px-stats"><div><dt title="The price that Hyperliquid uses for the gains, the losses and the forced closings">Mark price</dt><dd id="px-mark" translate="no">—</dd></div><div class="px-idx"><dt title="The average of the large exchanges">Index price</dt><dd id="px-oracle" translate="no">—</dd></div><div><dt>Traded in 24 h</dt><dd id="px-vol" translate="no">—</dd></div><div><dt>Open positions</dt><dd id="px-oi" translate="no">—</dd></div><div><dt>Holding cost, a day</dt><dd id="px-fund">—</dd></div><div><dt>Next payment in</dt><dd id="px-next" translate="no">—</dd></div></dl>
    ${user ? `<div class="px-acct" id="px-acct"><div class="px-acct-t"><span title="Your money on Hyperliquid">On Hyperliquid</span><strong id="px-eq" translate="no">—</strong><small id="px-freew" class="muted"></small></div><div class="px-acct-b"><button type="button" class="btn btn-safe btn-sm" id="px-in">Deposit</button><button type="button" class="btn btn-neutral btn-sm" id="px-out">Withdraw</button></div></div>` : ''}
    ${kinds(user, 'perps')}${user ? walletBar(false) : '<span class="ts-join"><a class="btn btn-ghost btn-sm" href="/login?next=perps">Log in</a><a class="btn btn-safe btn-sm" href="/signup?next=perps">Open an account</a></span>'}
  </header>`;
  const book =
    () => `<section class="px-bk" id="px-bk" aria-label="Order book and last trades"><header class="px-bk-t"><div role="tablist" id="px-bk-tabs"><button type="button" role="tab" data-see="book" aria-selected="true">Order book</button><button type="button" role="tab" data-see="trades" aria-selected="false">Trades</button></div><button type="button" class="px-bk-u" id="px-bk-unit" title="In tokens or in dollars" translate="no"></button><label class="px-bk-s"><span class="sr-only">Size of a step</span><select id="px-bk-tick" translate="no"></select></label></header>
        <div class="px-bk-b" id="px-bk-book"><p class="px-bk-h"><span>Price</span><span><span>Size</span> <i data-u translate="no"></i></span><span>Total</span></p><ol class="px-asks" id="px-asks"></ol><p class="px-bmid" id="px-bmid"><strong translate="no"></strong><span><span>Gap</span> <b translate="no"></b></span></p><ol class="px-bids" id="px-bids"></ol><p class="px-lean" id="px-lean" title="What waits to buy, and what waits to sell"><b translate="no"></b><i></i><b translate="no"></b></p></div>
        <div class="px-bk-b" id="px-bk-trades" hidden><p class="px-bk-h"><span>Price</span><span><span>Size</span> <i data-u translate="no"></i></span><span>Time</span></p><ol class="px-prints" id="px-prints"></ol></div></section>`;
  const market =
    () => `<div class="px-see" id="px-see" role="group" aria-label="What one looks at"><button type="button" data-v="chart" aria-pressed="true">Chart</button><button type="button" data-v="book" aria-pressed="false">Order book</button><button type="button" data-v="trades" aria-pressed="false">Trades</button></div>
      <div class="px-two2" id="px-two2" data-see="chart"><div class="tk-card tk-chart tt-chart" id="tt-chart"><div class="tk-tools fc-bar" id="fc-bar"><div class="tk-frames" id="px-frames" role="group" aria-label="Length of a candle">${FRAMES.map(([k, n]) => `<button type="button" data-tf="${k}" translate="no" aria-pressed="${k === '1h'}">${n}</button>`).join('')}</div><div class="fc-acts" id="fc-acts"></div></div>
          <div class="fc-body"><div class="fc-rail" id="fc-rail" role="toolbar" aria-label="Tools to draw"></div><div class="tk-canvas" id="px-canvas"><p class="tk-legend small" id="px-legend" translate="no"></p><div class="tk-plot" id="px-plot"></div><p class="tk-wait" id="px-wait" role="status">Reading the market…</p></div></div>
          <p class="tk-by small muted"><span>Charts by</span> <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" translate="no">TradingView</a></p></div>
        ${book()}</div>`;
  const foot = () =>
    `<footer class="px-foot"><span class="px-live" id="px-live" hidden>Live prices</span>${tape()}<button type="button" class="px-keys" id="px-keys">Keys</button>${badge()}</footer>`;
  const CATS = [
    ['all', 'All'],
    ['star', '★'],
    ['major', 'Majors'],
    ['meme', 'Memes'],
    ['ai', 'AI'],
    ['defi', 'DeFi'],
    ['new', 'Layer 1 and 2'],
  ];
  const list = () =>
    dlg(
      'px-list',
      'All the markets',
      `<label class="sr-only" for="px-q">Search a market</label><input class="px-q" id="px-q" type="search" maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Search: BTC, SOL, GOLD…"><div class="px-cats" id="px-cats" role="group" aria-label="Kind of market">${CATS.map(([k, n], i) => `<button type="button" data-cat="${k}" aria-pressed="${!i}"${k === 'star' ? ' translate="no" title="Your markets"' : ''}>${n}</button>`).join('')}</div><div class="px-cols-h" id="px-sort" role="group" aria-label="Order"><span></span><button type="button" data-sort="name">Market</button><button type="button" data-sort="px">Price</button><button type="button" data-sort="ch">24 h</button><button type="button" data-sort="vol" aria-pressed="true">Traded</button><button type="button" data-sort="oi">Open positions</button><button type="button" data-sort="fund">Holding cost</button></div><div class="px-rows" id="px-rows"></div>`
    );

  // ---- the desk ----
  /** the two questions that come before real money. what: 'hand' or 'bot' */
  const gate = (
    what
  ) => `<div class="px-land"><label class="field" for="pg-land"><span>Which country do you live in?</span><select id="pg-land"><option value="">Choose your country</option></select></label>
      <p class="small muted">${what === 'bot' ? 'In some countries the law does not let private persons use an automatic bot with leverage, unless a licensed firm offers it. We are not one.' : 'In some countries the law keeps leverage away from private persons, unless a licensed firm offers it. We are not one.'}</p></div>
      <p class="px-no" id="pg-no" role="alert" hidden></p>
      <div id="pg-boxes" hidden>${(what === 'bot' ? ['I can lose all the money that I leave to a bot. I only use money that I can afford to lose.', 'The bot opens and closes positions by itself, day and night, without asking me again.', 'These bots are statistical models made with the prices of the past. Fort Wallet guarantees nothing, and the past does not say what comes next.', 'I live in the country that I chose, I am an adult, and I decide by myself.'] : ['I can lose all that I put in a position, in a few minutes. I only use money that I can afford to lose.', 'The more leverage, the smaller the move that takes everything: at 40×, a move of about 1% against me is enough.', 'A stop limits a loss, it does not remove it: when the price jumps, it is done further than where I put it.', 'I live in the country that I chose, I am an adult, and I decide by myself.']).map((t, i) => `<label class="check"><input type="checkbox" name="pg-ok" value="${i}"><span>${t}</span></label>`).join('')}</div>
      <p class="form-error" id="pg-err" role="alert"></p><button type="button" class="btn btn-safe btn-block" id="pg-go" disabled>I accept these risks</button>
      <details class="px-shut" id="pg-shut" open><summary>${what === 'bot' ? 'Countries where the bot cannot use real money' : 'Countries where real money is closed'}</summary><p class="small muted" id="pg-list" translate="no"></p></details>`;
  const pick = (id, name, em, chips, end) =>
    `<fieldset class="px-pick" id="${id}"><legend>${name} <em>${em}</em></legend><div class="px-chips">${chips.map(([v, t, sel]) => `<button type="button" data-v="${v}" aria-pressed="${!!sel}"${/[a-z]{3}/i.test(t) ? '' : ' translate="no"'}>${t}</button>`).join('')}<div class="px-own"><label class="sr-only" for="${id}-own">Another distance, or a price</label><input type="text" inputmode="decimal" maxlength="12" id="${id}-own" placeholder="…" autocomplete="off"><button type="button" class="px-unit" id="${id}-u" title="In percent, or as a price"><span translate="no">%</span></button></div></div><p class="small muted" id="${id}-at">${end}</p></fieldset>`;
  const SHUT =
    '<button type="button" class="tk-shut" id="tk-shut" aria-label="Close"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
  const quickBtn = (l) => l.map(([k, n]) => `<button type="button" data-at="${k}">${n}</button>`).join('');
  const desk = () => ({
    title: 'Fort Perps · Fort Wallet',
    area: 'app',
    current: '/app/perps',
    styles: ['/css/market.css', '/css/terminal.css', '/css/screener.css', '/css/perps.css'],
    scripts: [
      '/vendor/ethers.umd.min.js',
      '/js/solana-lite.js',
      '/js/charts-lib.js',
      '/js/chartpro.js',
      '/js/perplib.js',
      '/js/perpui.js',
      '/js/perpbook.js',
      '/js/perps.js',
      '/js/perpmoney.js',
    ],
    body: `
<section class="mk px tk tt px-desk" id="px" data-in="1" data-api="${esc(api())}" data-lev="${lev()}">
  <h1 class="sr-only">Fort Perps</h1>
  ${head(true)}
  <p class="form-error" id="px-error" role="alert"></p>
  <p class="px-beside small" id="px-beside" hidden><span id="px-beside-w"></span> <button type="button" class="sw-link" id="px-beside-go">Move it to trading</button></p>
  <div class="tt-grid" id="tt-grid">
    <div class="tt-mid">
      <div class="px-upper">${market()}</div>
      <div class="tt-pull" id="tt-pull" role="separator" aria-orientation="horizontal" aria-label="Height of the chart" tabindex="0"></div>
      <div class="tt-low" id="px-low">
        <div class="tk-tabs" id="px-tabs" role="tablist" aria-label="Your account"><button type="button" role="tab" data-pane="pos" aria-selected="true"><span>Positions</span> <i id="px-n-pos" translate="no"></i></button><button type="button" role="tab" data-pane="ord" aria-selected="false"><span>Orders</span> <i id="px-n-ord" translate="no"></i></button><button type="button" role="tab" data-pane="fills" aria-selected="false">Your last trades</button><button type="button" role="tab" data-pane="cost" aria-selected="false">Holding costs</button><button type="button" role="tab" data-pane="sum" aria-selected="false">Result</button><span class="px-all"><button type="button" class="sw-link" id="px-closeall" hidden>Close everything</button><button type="button" class="sw-link" id="px-cancelall" hidden>Cancel all the orders</button></span></div>
        <div class="tk-pane" id="pane-pos" role="tabpanel"><section class="px-mine" id="px-mine" aria-label="Your positions"><div class="px-pos-h" id="px-pos-h" aria-hidden="true"><span>Market</span><span>Result</span><span>From its stop to its target</span><span>Price now</span><span>Worth</span><span>Size</span><span>You put in</span><span>Closed by force at</span><span></span></div><div id="px-pos"></div></section><p class="muted px-none" id="px-none">No position is open.</p></div>
        <div class="tk-pane" id="pane-ord" role="tabpanel" hidden><div id="px-orders"></div><p class="muted px-none" id="px-noord">No order waits.</p></div>
        <div class="tk-pane" id="pane-fills" role="tabpanel" hidden><div class="px-table"><table><thead><tr><th>Time</th><th>Market</th><th>What</th><th>Price</th><th>Size</th><th>Worth</th><th>Fee</th><th>Result</th></tr></thead><tbody id="px-fills"></tbody></table></div><p class="cta-row"><button type="button" class="btn btn-ghost btn-sm" id="px-csv" hidden>Save as a table (CSV)</button></p></div>
        <div class="tk-pane" id="pane-cost" role="tabpanel" hidden><div class="px-table"><table><thead><tr><th>Time</th><th>Market</th><th>Position</th><th>Rate of the hour</th><th>Paid or received</th></tr></thead><tbody id="px-costs"></tbody></table></div></div>
        <div class="tk-pane" id="pane-sum" role="tabpanel" hidden><div class="px-sumup" id="px-sumup"></div></div>
      </div>
    </div>
    <aside class="tk-side tt-side px-side" id="tk-side" aria-label="Your order">
      ${SHUT}
      <div class="tk-card px-gate" id="px-gate" hidden><h2>Before real money</h2>${gate('hand')}<p class="small"><a href="/app/perps/bots">Try the bots with paper money</a>: no country, no deposit.</p></div>
      <div class="tk-card px-first" id="px-first" hidden><h2>Make a first deposit</h2><p class="muted">Pay with any crypto of your wallet: it arrives in digital dollars on your own Hyperliquid account. At least $${P.IN_LEAST}.</p><button type="button" class="btn btn-safe btn-block" id="px-in2">Deposit</button></div>
      <form class="tk-card px-form" id="px-form" novalidate hidden>
        <div class="px-types" id="px-types" role="group" aria-label="Kind of order"><button type="button" data-kind="now" aria-pressed="true">Market</button><button type="button" data-kind="limit" aria-pressed="false">At my price</button><button type="button" data-kind="scale" aria-pressed="false">In steps</button></div>
        <div class="px-sides" id="px-sides" role="group" aria-label="Direction"><button type="button" class="is-long" data-side="1" aria-pressed="true"><strong>Long</strong><small>You win if it goes up</small></button><button type="button" class="is-short" data-side="-1" aria-pressed="false"><strong>Short</strong><small>You win if it goes down</small></button></div>
        <div class="px-lev" id="px-lev"><div class="px-lev-t"><label for="px-lev-r">Leverage</label><output id="px-lev-v" for="px-lev-r" translate="no">1×</output></div>
          <input type="range" id="px-lev-r" min="1" max="${lev()}" step="1" value="1" aria-describedby="px-lev-w"><div class="px-lev-k" id="px-lev-k" role="group" aria-label="Leverage" translate="no"></div>
          <p class="small" id="px-lev-w">Nothing is borrowed: the position is worth what you put in.</p><p class="small muted" id="px-lev-eu" hidden></p></div>
        <div class="px-lim" id="px-limbox" hidden>${amount({ id: 'px-lim', label: 'Open at this price', sign: '$', small: true })}<div class="px-near" id="px-near">${quickBtn(
          [
            ['mid', 'Now'],
            ['best', 'First in line'],
            ['1', '1% better'],
            ['3', '3% better'],
          ]
        )}</div><label class="check px-post"><input type="checkbox" id="px-post"><span>Only if it waits: cancelled rather than filled at once, for the lower fee</span></label></div>
        <div class="px-lim" id="px-scale" hidden><div class="px-duo"><label class="field" for="px-sc-a"><span>First order at</span><input id="px-sc-a" type="text" inputmode="decimal" autocomplete="off"></label><label class="field" for="px-sc-b"><span>Last order at</span><input id="px-sc-b" type="text" inputmode="decimal" autocomplete="off"></label></div><div class="px-lev-t"><label for="px-sc-n">Number of orders</label><output id="px-sc-nv" for="px-sc-n" translate="no">5</output></div><input type="range" id="px-sc-n" min="2" max="10" step="1" value="5"><p class="small muted">As many orders between these two prices, of the same worth. Each one leaves with its own stop.</p></div>
        ${amount({ id: 'px-put', label: 'You put in', labelId: 'px-put-l', sign: '$', small: true, pct: [25, 50, 75], max: 'px-max', sub: '<p id="px-worth"></p>', top: '<select class="px-by" id="px-by" aria-label="What you write"><option value="put">What you put in</option><option value="size">The size of the position</option><option value="risk">What you accept to lose</option></select>' })}
        ${pick(
          'px-stop',
          'Your stop',
          'always asked',
          [
            ['3', '3%'],
            ['5', '5%', true],
            ['8', '8%'],
          ],
          'The position closes by itself when the price goes this far against you.'
        )}
        ${pick(
          'px-take',
          'Your target',
          'if you want',
          [
            ['0', 'None', true],
            ['5', '5%'],
            ['10', '10%'],
            ['20', '20%'],
          ],
          'The position closes by itself when you win this much.'
        )}
        <div class="px-sum"><dl><div id="px-gainbox" hidden><dt>If your target is met, you win about</dt><dd class="is-up" id="px-gain" translate="no"></dd></div><div id="px-ratbox" hidden><dt>For each dollar at risk</dt><dd id="px-ratio" translate="no"></dd></div><div><dt>Closed by force at</dt><dd id="px-liq" translate="no">—</dd></div><div><dt>Fees to open</dt><dd id="px-fees" translate="no">—</dd></div></dl></div>
        <div class="px-end"><p class="px-lose"><span>If your stop is met, you lose about</span> <strong class="is-down" id="px-loss" translate="no">—</strong></p><p class="px-share" id="px-share" hidden></p><p class="form-error" id="px-err" role="alert"></p><button type="submit" class="btn btn-buy btn-block" id="px-go">…</button></div>
        <label class="check px-quick"><input type="checkbox" id="px-quick"><span>One press: sign at once, without the last window. The lines above are what you sign.</span></label>
      </form>
      <a class="tk-card px-botline" href="/app/perps/bots">${NAV.icon('bot')}<span><strong>Automatic bots</strong><small>Our model, or your own rules. They start with paper money.</small></span></a>
      ${legal()}
    </aside>
  </div>
  ${foot()}
<div class="tk-dock" id="tk-dock"><button type="button" class="tk-b tk-b-buy" id="dock-long">Long</button><button type="button" class="tk-b tk-b-sell" id="dock-short">Short</button></div>
<div class="tk-veil" id="tk-veil" hidden></div>
${list()}
${dlg('px-check', 'Check your order', `<dl class="sw-details px-dl" id="pc-list"></dl><p class="px-say" id="pc-say"></p><form id="pc-form" novalidate>${pass('pc-pw')}<p class="form-error" id="pc-err" role="alert"></p><button type="submit" class="btn btn-safe btn-block" id="pc-go">Sign</button></form><p class="small muted">You sign on this device. The order goes straight to Hyperliquid: our server never sees it.</p>`)}
${dlg('px-dep', 'Deposit on Hyperliquid', `<div id="pd-a"><p class="muted small">Pay with a crypto of your wallet. It arrives in digital dollars (USDC) on your own Hyperliquid account.</p><div class="px-pay" id="pd-list" role="radiogroup" aria-label="Pay with"><p class="muted">Reading your wallet…</p></div>${amount({ id: 'pd-n', label: 'Amount', unit: '', unitId: 'pd-u', small: true, worth: true, pct: [25, 50], max: 'pd-max' })}<dl class="sw-details px-dl" id="pd-q" hidden></dl><form id="pd-form" novalidate>${pass('pd-pw')}<p class="form-error" id="pd-err" role="alert"></p><button type="submit" class="btn btn-safe btn-block" id="pd-go" disabled>Deposit</button></form><p class="small muted">Under $${P.IN_LEAST}, Hyperliquid keeps nothing for you and the money is lost: this page refuses it. A new account costs $1 once, taken by Hyperliquid.</p></div><div class="px-done" id="pd-b" hidden><div class="px-spin" id="pd-spin"></div><strong id="pd-t">On its way</strong><p class="muted" id="pd-w"></p><a class="small" id="pd-tx" target="_blank" rel="noopener noreferrer" hidden>See the transaction</a><button type="button" class="btn btn-neutral btn-block" data-shut>Close</button></div>`)}
${dlg('px-wd', 'Withdraw to your wallet', `<div id="pw-a">${amount({ id: 'pw-n', label: 'Amount', sign: '$', small: true, max: 'pw-max', sub: '<p id="pw-free"></p>' })}<dl class="sw-details px-dl"><div><dt>To</dt><dd class="mono" id="pw-to" translate="no"></dd></div><div><dt>Network</dt><dd id="pw-net">Arbitrum</dd></div><div><dt>Cost</dt><dd id="pw-cost">About $0.20</dd></div><div><dt>Time</dt><dd id="pw-time">About a minute</dd></div></dl><form id="pw-form" novalidate>${pass('pw-pw')}<p class="form-error" id="pw-err" role="alert"></p><button type="submit" class="btn btn-safe btn-block" id="pw-go">Withdraw</button></form><p class="small muted">It arrives as USDC at your own address on Arbitrum. You can move it to another network afterwards, with Swap.</p></div><div class="px-done" id="pw-b" hidden><strong>On its way</strong><p class="muted" id="pw-w"></p><button type="button" class="btn btn-neutral btn-block" data-shut>Close</button></div>`)}
${dlg('px-act', 'Close this position', `<p id="pa-say"></p><div class="px-part" id="pa-part" role="group" aria-label="How much of it" hidden>${[25, 50, 75, 100].map((n) => `<button type="button" data-part="${n}" aria-pressed="${n === 100}" translate="no">${n}%</button>`).join('')}</div><div id="pa-stop" hidden>${amount({ id: 'pa-px', label: 'New stop', labelId: 'pa-px-l', sign: '$', small: true, sub: '<p id="pa-far"></p>' })}</div><form id="pa-form" novalidate>${pass('pa-pw')}<p class="form-error" id="pa-err" role="alert"></p><button type="submit" class="btn btn-danger btn-block" id="pa-go">Close it now</button></form>`)}
${dlg('px-help', 'Keys', '<dl class="fc-keys" id="px-keylist"></dl>')}
</section>`,
  });

  // ---- for anyone ----
  /** each year, won or lost. A drawing with its own sizes: the rules of the page allow no style in its text */
  const years = (Y) => {
    const l = Object.entries(Y);
    const top = Math.max(...l.map(([, v]) => v), 1);
    const k = 74 / top;
    const base = 96;
    return `<svg class="px-years" viewBox="0 0 ${l.length * 56} 140" role="img" aria-label="What each year gave"><line x1="0" x2="${l.length * 56}" y1="${base}" y2="${base}"/>${l
      .map(([y, v], i) => {
        const h = Math.max(3, Math.abs(v) * k);
        const x = i * 56 + 28;
        return `<rect class="${v < 0 ? 'is-down' : 'is-up'}" x="${x - 15}" y="${v < 0 ? base : base - h}" width="30" height="${h.toFixed(1)}" rx="4"/><text class="v" x="${x}" y="${v < 0 ? base + h + 15 : base - h - 7}">${v < 0 ? '−' : '+'}${Math.abs(v)}%</text><text x="${x}" y="136">${y}</text>`;
      })
      .join('')}</svg>`;
  };
  const modes = () => {
    try {
      return require('../lib/perps/model.json');
    } catch {
      return null;
    }
  };
  const front = () => {
    const m = modes();
    const b = m && m.modes.balanced;
    return {
      title: 'Fort Perps: trade the rise or the fall from your own wallet · Fort Wallet',
      current: '/perps',
      image: 'perps.png',
      styles: ['/css/market.css', '/css/terminal.css', '/css/screener.css', '/css/perps.css'],
      scripts: ['/js/charts-lib.js', '/js/chartpro.js', '/js/perplib.js', '/js/perpui.js', '/js/perpbook.js', '/js/perps.js'],
      description:
        'The markets of Hyperliquid, live, and bots that you set yourself. From your own wallet: your keys stay on your device, and each order leaves with its stop.',
      body: `
<section class="mk px tk tt px-desk px-front" id="px" data-in="" data-api="${esc(api())}" data-lev="${lev()}">
  ${head(false)}
  <p class="form-error" id="px-error" role="alert"></p>
  <div class="tt-grid" id="tt-grid">
    <div class="tt-mid"><div class="px-upper">${market()}</div></div>
    <aside class="tt-side px-side px-open">
      <div class="tk-card px-join"><h1>Trade the rise or the fall of a crypto from your own wallet</h1><p class="muted">Each order leaves with its stop.</p><ul class="px-list"><li>${NAV.icon('key')}<span>Your keys are made on your device, and stay there. You sign each order yourself.</span></li><li>${NAV.icon('stop')}<span>No order leaves without a stop, and the leverage ${levSay()}.</span></li><li>${NAV.icon('bot')}<span>A bot can trade for you, with our model or with your own rules. It starts with paper money.</span></li></ul><a class="btn btn-safe btn-block" href="/signup?next=perps">Open an account</a><a class="btn btn-ghost btn-block" href="/login?next=perps">Log in</a></div>
      ${legal()}
    </aside>
  </div>
  ${foot()}
  ${
    m
      ? `<div class="wrap mk-wrap"><section class="px-tell"><div><h2>A bot that says what it lost</h2><p class="muted">Our model follows the trend of BTC, ETH and SOL, one decision a day. We played it on the prices of every day since 2021, with all the costs.</p><p class="muted">It is a test on the past, not a promise. Two of these six years lost money, and ${nt(`${b.lost30}%`)} <span>of the periods of 30 days did too.</span></p><a class="btn btn-neutral" href="/signup?next=perps">Try it with paper money</a></div>
    <div class="px-two"><p><span>Average of a year</span><strong class="is-up" translate="no">+${b.year}%</strong></p><p><span>Worst fall</span><strong class="is-down" translate="no">−${Math.abs(b.worst)}%</strong></p>${years(b.years)}</div></section></div>`
      : ''
  }
${list()}
${dlg('px-help', 'Keys', '<dl class="fc-keys" id="px-keylist"></dl>')}
</section>`,
    };
  };

  // ---- the bots ----
  const bots = () => ({
    title: 'Automatic bots · Fort Perps · Fort Wallet',
    area: 'app',
    current: '/app/perps/bots',
    styles: ['/css/market.css', '/css/perps.css'],
    scripts: ['/vendor/ethers.umd.min.js', '/js/charts-lib.js', '/js/perplib.js', '/js/botlib.js', '/js/perpui.js', '/js/perpbots.js'],
    body: `
<section class="mk px pb" id="pb" data-api="${esc(api())}" data-lev="${lev()}" data-rate="${rate()}" data-usd="${keyUsd()}">
${tape()}
<div class="wrap mk-wrap">
  ${top('/app/perps/bots', 'Automatic bots', 'A bot opens and closes positions by itself, with the rules that you choose. It starts with paper money, and it is off until you switch it on.')}
  <p class="form-error" id="pb-error" role="alert"></p>
  <section id="pb-mine" hidden><h2 class="px-h2">Your bots</h2><div class="pb-cards" id="pb-cards"></div></section>
  <div id="pb-one" hidden></div>
  <section class="tk-card pb-fort" id="pb-fort"><div class="pb-fort-l"><h2>Our model</h2><p>It follows the trend of BTC, ETH and SOL, with one decision a day and a stop on each position. It is the best of six methods that we compared on the prices of every day since 2021.</p><div class="pb-modes" id="pb-modes" role="radiogroup" aria-label="How much risk"></div><p class="pb-truth"><strong>We guarantee nothing.</strong> <span>These numbers come from a test on the past, with all the costs. The next years can be worse than any of these.</span></p><button type="button" class="btn btn-safe" id="pb-try">Try it with paper money</button></div>
    <div class="pb-fort-r"><div class="pb-curve" id="pb-curve"></div><dl class="pb-nums" id="pb-nums"></dl></div></section>
  <section class="pb-make" id="pb-make"><header class="pb-make-t"><div><h2>Your own bot</h2><p class="muted">Choose what makes it buy, sell and stop. Then test it on the past before you leave it any money.</p></div><div class="pb-from" id="pb-from" role="group" aria-label="Begin with"></div></header>
    <div class="pb-desk"><form class="pb-form" id="pb-form" novalidate></form><aside class="pb-res" id="pb-res" aria-label="Test on the past"></aside></div></section>
  <section class="tk-card pb-team" id="team"><div><h2>A variable is missing?</h2><p class="muted">Tell the team what you would like to add to your bot. We read every message, and the answer arrives in your alerts.</p></div><form id="pb-ask" novalidate><label class="field" for="pb-text"><span>What is missing, and what would it be for?</span><textarea id="pb-text" rows="3" maxlength="1000"></textarea></label><label class="field" for="pb-reach"><span>How to reach you (optional): X, Telegram, email</span><input id="pb-reach" type="text" maxlength="120" autocomplete="off"></label><p class="form-error" id="pb-askerr" role="alert"></p><button type="submit" class="btn btn-neutral">Send to the team</button></form><ul class="pb-asks" id="pb-asks"></ul></section>
  ${legal()}
</div>
${dlg('pb-real', 'Use real money', '<ol class="pb-steps" id="pb-steps"></ol><div id="pb-step"></div>')}
<template id="pb-gate">${gate('bot')}</template>
${dlg('pb-act', '…', `<p id="ba-say"></p><div id="ba-more"></div><form id="ba-form" novalidate><p class="form-error" id="ba-err" role="alert"></p><button type="submit" class="btn btn-danger btn-block" id="ba-go">…</button></form>`)}
</section>`,
  });
  void on;
  return { perps: front, perpsdesk: desk, perpsbots: bots, rate, keyUsd };
};
