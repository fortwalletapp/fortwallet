'use strict';
// The trading pages ("Fort Trade"): the list of what people trade, and the page of one token with its chart. The same for a member (/app/market) and for anyone (/market): only the form
// that buys and sells needs an account. What they show comes from lib/market, drawn by public/js/market.js and public/js/token.js.
module.exports = ({ esc, NAV, info, tradeForm, walletBar, checkCard, TRADE_SCRIPTS, tradeOn, has = () => ({}), sale = () => null }) => {
  /** on the page of our own token, while the community sale is open (lib/thanks.js) */
  const saleLine = (t, user) => {
    const s = sale();
    if (!s || s.chain_id !== t.chainId || String(s.token).toLowerCase() !== String(t.address).toLowerCase()) return '';
    return `<a class="tk-card tt-sale" href="${user ? '/app/claim#sale' : '/signup?next=share'}"><img src="/img/coins-s.webp" alt="" width="148" height="116"><span><strong>Community sale</strong><small><b translate="no">${Number(BigInt(s.each) / 10n ** BigInt(s.decimals)).toLocaleString('en-US')} $${esc(s.symbol)}</b> <span>for each person, at one fixed price.</span></small></span></a>`;
  };
  const ic = (d, n = 18) =>
    `<svg viewBox="0 0 24 24" width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const RISK =
    'Most of these tokens lose almost everything. Buying because somebody else did is how many people lose money: a person can buy a token to make you buy it, then sell. Only use money you can afford to lose. Nothing here is advice.';
  /** "do you want your trades to be seen?": asked once, off by default, and changed at any time in /app/people */
  const openSheet =
    () => `<div class="sw-sheet mk-sheet" id="mk-open" hidden role="dialog" aria-modal="true" aria-labelledby="mk-open-title"><div class="sw-sheet-card">
    <div class="mk-open-top"><span class="mk-face mk-face-l" id="mk-open-face"></span><div><h2 id="mk-open-title" tabindex="-1">Show your trades on the charts?</h2><p class="small muted">Your face appears where you buy and where you sell, and people can follow you.</p></div></div>
    <ul class="mk-know small">
      <li><strong>Everybody sees, even without an account:</strong> your public name, your photo, the token, the moment and the price.</li>
      <li><strong>Nobody sees:</strong> your email, your address, what you hold. How much you bought: only if you tick the box.</li>
      <li><strong>What you should know:</strong> exchanges are public on the blockchain. Somebody patient can find your address from what you buy and when, and then see all of this wallet.</li>
      <li>Only what you buy or sell from now on is shown. You can stop at any moment, and everything shown is deleted.</li>
    </ul>
    <label class="field" for="mk-open-name" id="mk-open-namebox" hidden><span>Your public name (3 to 20 characters)</span><input id="mk-open-name" type="text" maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
    <label class="field" for="mk-open-wallet"><span>Wallet to show</span><select id="mk-open-wallet"></select></label>
    <label class="check"><input type="checkbox" id="mk-open-amounts"><span>Also show how much I bought or sold, in dollars</span></label>
    <p class="form-error" id="mk-open-error" role="alert"></p>
    <div class="cta-row"><button type="button" class="btn btn-safe" id="mk-open-yes">Yes, show my trades</button><button type="button" class="btn btn-ghost" id="mk-open-no">No, keep them private</button></div>
    <p class="small muted">You can change this at any time, and choose your photo, in <a href="/app/people">People</a>.</p>
  </div></div>`;
  const search = (id) =>
    `<form class="mk-search" id="mk-search" role="search" novalidate>${ic('<circle cx="10.500" cy="10.500" r="6"/><path d="M15 15l5 5"/>')}<label class="sr-only" for="${id}">Name, symbol or contract address</label><input id="${id}" type="search" maxlength="80" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Name, symbol or contract address"><div class="mk-found" id="mk-found" hidden></div></form>`;

  /** what one trades here: tokens, perpetual contracts, and the page where tokens are born. The same line at the top of each of them */
  const kinds = (user, current) => {
    const on = has();
    const u = user ? '/app' : '';
    const l = [['market', 'Tokens'], ...(on.perps ? [['perps', 'Perps']] : []), ...(on.launch ? [['launch', 'Launch']] : [])];
    return l.length > 1
      ? `<nav class="ts-kinds" aria-label="What you trade">${l.map(([k, n]) => `<a href="${u}/${k}"${k === current ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>`
      : '';
  };
  /** what a list can be reduced to: [name of the value, its words, what comes before the number, after it] */
  const SIFT = [
    ['cap', 'Market cap', '$'],
    ['liq', 'Liquidity', '$'],
    ['vol', 'Volume, 24 hours', '$'],
    ['age', 'Age, in hours', ''],
    ['tx', 'Trades, 24 hours', ''],
    ['ch', 'Change, 24 hours', '', '%'],
  ];
  const COLS = [
    ['', 'Token', 'mk-c-t'],
    ['', '24 hours', 'mk-c-spark'],
    ['usd', 'Price', 'mk-n mk-c-p'],
    ['win', '1h', 'mk-n mk-c-1h'],
    ['ch', '24h', 'mk-n mk-c-24'],
    ['cap', 'Market cap', 'mk-n mk-c-cap'],
    ['liq', 'Liquidity', 'mk-n mk-c-liq'],
    ['vol', 'Volume', 'mk-n mk-c-vol'],
    ['tx', 'Trades', 'mk-c-bs'],
  ];

  /** the list: a table that one sorts and filters, a board of columns, or a map where each token has the place that its market takes. public/js/market.js, public/css/screener.css */
  const list = (user) => ({
    title: 'Fort Trade: live charts and the trades of the community · Fort Wallet',
    current: user ? '/app/market' : '/market',
    image: 'trade.png',
    styles: ['/css/market.css', '/css/screener.css'],
    scripts: ['/js/marketlib.js', '/js/market.js'],
    ...(user ? { area: 'app' } : {}),
    description:
      'Crypto and memecoins on eight networks: live charts, their pictures, and the purchases and sales of the people of Fort Wallet who choose to show them.',
    body: `
<section class="mk ts" id="market" data-in="${user ? '1' : ''}" data-base="${user ? '/app/market' : '/market'}">
  <header class="ts-head">
    <h1 class="ts-h1">Fort Trade</h1>
    ${kinds(user, 'market')}
    ${search('mk-q')}
    ${user && tradeOn() ? '<label class="ts-quick" for="ts-usd" title="What the Buy buttons of the list prepare. You always check and sign after."><span>Quick buy</span><b translate="no">$</b><input id="ts-usd" type="text" inputmode="decimal" maxlength="7" autocomplete="off" value="25" translate="no"></label>' : ''}
    ${user ? walletBar(false) : '<span class="ts-join"><a class="btn btn-ghost btn-sm" href="/login?next=market">Log in</a><a class="btn btn-safe btn-sm" href="/signup?next=market">Open an account</a></span>'}
  </header>
  <div class="ts-strip" id="ts-strip" translate="no" hidden></div>
  <div class="mk-stories" id="mk-stories" role="list" aria-label="Latest trades of the community"></div>
  <div class="ts-bar" id="ts-bar">
    <div class="mk-tabs" id="mk-tabs" role="tablist" aria-label="Lists"><button type="button" role="tab" data-tab="hot" aria-selected="true">Trending</button><button type="button" role="tab" data-tab="new" aria-selected="false">New</button><button type="button" role="tab" data-tab="soon" aria-selected="false">About to migrate</button><button type="button" role="tab" data-tab="left" aria-selected="false">Migrated</button><button type="button" role="tab" data-tab="up" aria-selected="false">Rising</button><button type="button" role="tab" data-tab="vol" aria-selected="false">Most traded</button><button type="button" role="tab" data-tab="loved" aria-selected="false">Community</button><button type="button" role="tab" data-tab="born" aria-selected="false" hidden>Fort Launch</button>${user ? '<button type="button" role="tab" data-tab="stars" aria-selected="false">Watchlist</button>' : ''}</div>
    <div class="ts-tools">
      <div class="tk-seg" id="ts-wins" role="group" aria-label="Over which time" translate="no"><button type="button" data-win="m5" aria-pressed="false">5m</button><button type="button" data-win="h1" aria-pressed="true">1h</button><button type="button" data-win="h6" aria-pressed="false">6h</button><button type="button" data-win="h24" aria-pressed="false">24h</button></div>
      <button type="button" class="ts-b" id="ts-filter" aria-expanded="false" aria-controls="ts-pop">${ic('<path d="M4 6h16M7 12h10M10 18h4"/>', 17)}<span>Filters</span><b id="ts-nf" translate="no" hidden></b></button>
      <div class="tk-seg ts-views" id="ts-views" role="group" aria-label="How the list is shown"><button type="button" data-view="table" aria-pressed="true" title="Table" aria-label="Table">${ic('<path d="M4 6h16M4 12h16M4 18h16"/>', 17)}</button><button type="button" data-view="board" aria-pressed="false" title="Board" aria-label="Board">${ic('<path d="M4 5h4.500v14H4zM10 5h4.500v14H10zM16 5h4v14h-4z"/>', 17)}</button><button type="button" data-view="map" aria-pressed="false" title="Map" aria-label="Map">${ic('<path d="M4 5h9v8H4zM15 5h5v5h-5zM15 12h5v7h-5zM4 15h9v4H4z"/>', 17)}</button></div>
      <button type="button" class="ts-b ts-side-b" id="ts-side" aria-pressed="true" title="Live from the community" aria-label="Live from the community">${ic('<path d="M4 5h16v14H4zM14.500 5v14"/>', 17)}</button>
    </div>
    <div class="mk-nets" id="mk-nets" role="group" aria-label="Network"><button type="button" data-net="" aria-pressed="true">All</button></div>
    <p class="ts-count small" id="ts-count" role="status" hidden></p>
    <form class="ts-pop" id="ts-pop" novalidate hidden>
      <div class="ts-pop-top"><h2>Filters</h2><div class="ts-chips" id="ts-ready" role="group" aria-label="Ready to use"><button type="button" data-ready="small">New and small</button><button type="button" data-ready="solid">Solid</button><button type="button" data-ready="busy">Moving now</button></div></div>
      <div class="ts-sift">${SIFT.map(([k, n, a, b]) => `<fieldset><legend>${n}</legend>${['min', 'max'].map((m) => `<label><span class="sr-only">${m === 'min' ? 'At least' : 'At most'}</span>${a ? `<b translate="no">${a}</b>` : ''}<input type="text" inputmode="decimal" maxlength="12" autocomplete="off" data-f="${k}" data-m="${m}" placeholder="${m === 'min' ? 'At least' : 'At most'}">${b ? `<b translate="no">${b}</b>` : ''}</label>`).join('')}</fieldset>`).join('')}</div>
      <div class="ts-ticks"><label class="check"><input type="checkbox" data-t="links"><span>Has a website or an X account</span></label><label class="check"><input type="checkbox" data-t="more"><span>More purchases than sales in the last hour</span></label><label class="check"><input type="checkbox" data-t="fort"><span>Launched on Fort Wallet</span></label></div>
      <div class="ts-pop-end"><p class="small muted">You can write 50k or 1.5m.</p><button type="button" class="btn btn-ghost btn-sm" id="ts-reset">Remove the filters</button><button type="submit" class="btn btn-safe btn-sm">Done</button></div>
    </form>
  </div>
  <p class="form-error" id="mk-error" role="alert"></p>
  <div class="ts-cols" id="ts-cols">
    <div class="ts-main">
      <div class="ts-table" id="ts-table">
        <div class="mk-row mk-head" id="ts-order" role="group" aria-label="Sort the list"><span></span>${COLS.map(([k, n, c]) => (k ? `<button type="button" class="${c}" data-sort="${k}">${n}</button>` : `<span class="${c}">${n}</span>`)).join('')}<span></span></div>
        <div class="mk-list" id="mk-list" aria-busy="true"></div>
        <div class="mk-none muted" id="mk-none" hidden></div>
      </div>
      <div class="ts-board" id="ts-board" hidden></div>
      <div class="ts-mapbox" id="ts-mapbox" hidden><div class="ts-map-top small muted"><span>The place of a token is what it</span><div class="tk-seg" id="ts-size" role="group" aria-label="Size of a token"><button type="button" data-size="vol" aria-pressed="true">trades</button><button type="button" data-size="cap" aria-pressed="false">is worth</button></div><span class="ts-scale" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></div><div class="ts-map" id="ts-map"></div></div>
      <p class="small muted mk-risk">${RISK}</p>
    </div>
    <aside class="mk-aside" id="ts-aside" aria-label="Community"><div class="mk-aside-top"><h2>Live from the community</h2><div class="mk-who" id="mk-who" role="group" aria-label="Whose trades"${user ? '' : ' hidden'}><button type="button" data-who="all" aria-pressed="true">Everyone</button><button type="button" data-who="following" aria-pressed="false">Following</button></div></div>
      <ul class="mk-feed" id="mk-feed"><li class="muted small">Loading…</li></ul></aside>
  </div>${user ? openSheet() : ''}
</section>`,
  });

  const FRAMES = [
    ['15s', '15s'],
    ['1m', '1m'],
    ['5m', '5m'],
    ['15m', '15m'],
    ['1h', '1h'],
    ['4h', '4h'],
    ['1d', '1D'],
  ];
  /** one token. got: { net: its key, chainId, address, name of the network, title }. A desk that fills the screen of a computer: the chart in the middle, what happens under it, the order beside it.
   *  The tools of the chart come from public/js/chartpro.js, the layout from public/css/terminal.css (shared with Fort Perps) */
  const BLANK = { net: '', chainId: 0, address: `0x${'0'.repeat(40)}`, netName: '', title: '' };
  const token = (user, got) => {
    got = got || BLANK;
    const base = user ? '/app/market' : '/market';
    return {
      title: `${got.title ? `${esc(got.title)} · ` : ''}Fort Trade · Fort Wallet`,
      current: base,
      area: user ? 'app' : 'site',
      image: 'trade.png',
      picture: got.title ? `/check/${got.address}/card.png` : null,
      styles: ['/css/market.css', '/css/terminal.css'],
      description: 'Its live chart, its last trades, what the people of Fort Wallet bought and sold, and what our safety check found.',
      scripts: [
        '/js/charts-lib.js',
        '/js/marketlib.js',
        '/js/chartpro.js',
        '/js/bubbles.js',
        '/js/check.js',
        ...(user && tradeOn() ? TRADE_SCRIPTS : []),
        '/js/token.js',
        ...(got.born ? ['/js/launchlib.js', '/js/bornhere.js'] : []),
      ],
      body: `
<section class="mk tk tt" id="token" data-in="${user ? '1' : ''}" data-base="${base}" data-net="${esc(got.net)}" data-chain="${Number(got.chainId)}" data-token="${esc(got.address)}">
  <header class="tt-head">
    <a class="tt-back" href="${base}" aria-label="All tokens" title="All tokens">${ic('<path d="M15 5l-7 7 7 7"/>', 20)}</a>
    <span class="tk-logo" id="tk-logo"></span>
    <div class="tk-id"><h1><span id="tk-sym" translate="no">…</span> <span class="muted" id="tk-name" translate="no"></span></h1><p class="small muted"><span id="tk-net" translate="no">${esc(got.netName)}</span><button type="button" class="tk-copy mono" id="tk-copy" translate="no" title="Copy the contract address">${esc(got.address.slice(0, 6))}…${esc(got.address.slice(-4))}</button><span id="tk-age"></span><span class="tt-links" id="tk-icons"></span></p></div>
    <p class="tk-price" aria-live="off"><strong id="tk-usd" translate="no">…</strong><span id="tk-ch" translate="no"></span></p>
    <dl class="tt-stats" id="tk-stats"></dl>
    <button type="button" class="tk-safe" id="tk-mark" hidden><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17"/><circle cx="20" cy="20" r="17" id="tk-arc" pathLength="100"/></svg><strong id="tk-markn" translate="no"></strong><span id="tk-markw"></span></button>
    <div class="tk-acts"><button type="button" class="tk-ic" id="tk-star" aria-pressed="false" aria-label="Add to my watchlist"${user ? '' : ' hidden'}>${ic('<path d="M12 4l2.500 5.200 5.700.700-4.200 3.900 1.100 5.600L12 16.600 6.900 19.400 8 13.800 3.800 9.900l5.700-.700z"/>', 18)}</button><button type="button" class="tk-ic" id="tk-share" aria-label="Share on X">${ic('<path d="M12 15V4M8 7.500L12 3.500l4 4M5 12.500V19a1.500 1.500 0 0 0 1.500 1.500h11A1.500 1.500 0 0 0 19 19v-6.500"/>', 18)}</button></div>
    ${search('tk-q')}
    ${user ? walletBar(false) : ''}
  </header>
  <div class="tt-facts" id="tk-facts" aria-label="Its Dev, its holders, its migration" hidden></div>
  <p class="form-error" id="tk-error" role="alert"></p>
  <div class="tt-grid" id="tt-grid">
    <div class="tt-mid">
      <div class="tk-card tk-chart tt-chart" id="tt-chart">
        <div class="tk-tools fc-bar" id="fc-bar"><div class="tk-frames" id="tk-frames" role="group" aria-label="Length of a candle">${FRAMES.map(([k, n]) => `<button type="button" data-tf="${k}" translate="no" aria-pressed="${k === '15m'}">${n}</button>`).join('')}</div>
          <div class="fc-acts" id="fc-acts"><button type="button" class="fc-b fc-t tk-marks" id="tk-marks" aria-pressed="true" title="What the Dev did, and the migration, on the chart">${ic('<path d="M12 3.500l7 3v5c0 4.500-3 7.500-7 9-4-1.500-7-4.500-7-9v-5z"/><path d="M9 12l2.200 2.200L15.500 10"/>', 17)}<span translate="no">Dev</span></button><div class="tk-seg" id="tk-unit" role="group" aria-label="What the chart shows"><button type="button" data-unit="price" aria-pressed="true">Price</button><button type="button" data-unit="cap" aria-pressed="false">Market cap</button></div>
          <label class="tk-seg tk-show"><span class="sr-only">Faces on the chart</span><select id="tk-show"><option value="all">Everyone's trades</option>${user ? '<option value="following">People I follow</option><option value="mine">Mine only</option>' : ''}<option value="none">No faces</option></select></label></div></div>
        <div class="fc-body"><div class="fc-rail" id="fc-rail" role="toolbar" aria-label="Tools to draw"></div>
          <div class="tk-canvas" id="tk-canvas"><p class="tk-legend small" id="tk-legend" translate="no"></p><div class="tk-plot" id="tk-plot"></div><div class="tk-faces" id="tk-faces"></div><div class="tk-pop" id="tk-pop" role="dialog" aria-label="Trade" hidden></div><p class="tk-wait" id="tk-wait" role="status">Reading the market…</p></div></div>
        <p class="tk-by small muted"><span>Charts by</span> <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" translate="no">TradingView</a><span id="tk-src"></span></p>
      </div>
      <div class="tt-pull" id="tt-pull" role="separator" aria-orientation="horizontal" aria-label="Height of the chart" tabindex="0"></div>
      <div class="tt-low">
        <div class="tk-tabs" id="tk-tabs" role="tablist" aria-label="About this token"><button type="button" role="tab" data-pane="tape" aria-selected="true">Live trades</button><button type="button" role="tab" data-pane="crowd" aria-selected="false">Community</button><button type="button" role="tab" data-pane="holders" aria-selected="false">Holders</button><button type="button" role="tab" data-pane="dev" aria-selected="false" translate="no">Dev</button><button type="button" role="tab" data-pane="first" aria-selected="false">First seconds</button>${user ? '<button type="button" role="tab" data-pane="mine" aria-selected="false">My position</button>' : ''}<button type="button" role="tab" data-pane="safety" aria-selected="false">Safety</button><button type="button" role="tab" data-pane="about" aria-selected="false" id="tk-tab-about" hidden>About</button></div>
        <div class="tk-pane" id="pane-tape" role="tabpanel"><div class="tt-sift" id="tk-sift" role="group" aria-label="Which trades"><button type="button" data-side="" aria-pressed="true">All</button><button type="button" data-side="buy" aria-pressed="false">Purchases</button><button type="button" data-side="sell" aria-pressed="false">Sales</button><i></i><button type="button" data-min="0" aria-pressed="true">Any size</button><button type="button" data-min="100" aria-pressed="false" translate="no">$100+</button><button type="button" data-min="1000" aria-pressed="false" translate="no">$1K+</button><button type="button" data-min="10000" aria-pressed="false" translate="no">$10K+</button></div><div class="tk-tape-head small muted" aria-hidden="true"><span>Time</span><span>Type</span><span>Dollars</span><span class="tk-c-n">Tokens</span><span>Price</span></div><ol class="tk-tape" id="tk-tape" translate="no"></ol></div>
        <div class="tk-pane" id="pane-crowd" role="tabpanel" hidden><div class="tk-crowd-top" id="tk-crowd-top"></div><ul class="mk-feed" id="tk-crowd"></ul></div>
        <div class="tk-pane" id="pane-holders" role="tabpanel" hidden><div class="tt-own" id="tk-own"><p class="muted small">Reading who holds it…</p></div></div>
        <div class="tk-pane" id="pane-dev" role="tabpanel" hidden><div id="tk-dev"><p class="muted small">Reading what its Dev did…</p></div></div>
        <div class="tk-pane" id="pane-first" role="tabpanel" hidden><div id="tk-first"><p class="muted small">Reading who bought in its first seconds…</p></div></div>
        ${user ? '<div class="tk-pane" id="pane-mine" role="tabpanel" hidden><dl class="tk-mine" id="tk-mine"></dl><ul class="tk-mylist small" id="tk-mylist"></ul></div>' : ''}
        <div class="tk-pane tk-safety" id="pane-safety" role="tabpanel" hidden><div id="check" data-auto="${esc(got.address)}"><p class="form-error" id="ck-error" role="alert"></p>${checkCard()}</div></div>
        <div class="tk-pane" id="pane-about" role="tabpanel" hidden>
          <div class="tk-links tk-pad" id="tk-pad" hidden></div>
          <div class="tk-born" id="tk-born" hidden><div class="tk-born-n" id="tk-born-n" hidden><h2>News from its creator</h2><ol id="tk-born-news"></ol></div><h2>Launched on Fort Wallet</h2><p id="tk-born-words" translate="no"></p><ul class="tk-seen" id="tk-born-l"></ul><dl class="tt-own-l tk-born-d" id="tk-born-d"></dl><p class="small muted">Its creator wrote these words and chose this picture. We did not check them, and we recommend nothing.</p><details class="tk-report"><summary>Report this page</summary><form id="tk-report" novalidate><label class="field" for="tk-why"><span>What is wrong?</span><select id="tk-why"></select></label><label class="field" for="tk-say"><span>In a few words (optional)</span><input id="tk-say" type="text" maxlength="280" autocomplete="off"></label><p class="form-error" id="tk-report-error" role="alert"></p><button class="btn btn-neutral btn-sm" type="submit">Send</button></form></details></div>
          <div class="tk-links" id="tk-links" hidden><h2>Links given by its creator</h2><p class="small muted">Whoever made the token wrote these. We did not check them: never type your 12 words or connect a wallet there without care.</p><p class="cta-row" id="tk-linklist"></p></div>
        </div>
      </div>
    </div>
    <aside class="tk-side tt-side" id="tk-side" aria-label="Buy or sell">
      <button type="button" class="tk-shut" id="tk-shut" aria-label="Close">${ic('<path d="M6 6l12 12M18 6L6 18"/>', 20)}</button>
      ${saleLine(got, user)}${got.born ? '<div class="tk-card tt-rule" id="tk-rule" role="status" hidden></div>' : ''}
      ${!tradeOn() ? '<div class="tk-card"><p>Buying and selling is not open on this server.</p></div>' : user ? tradeForm('buy', { chainId: got.chainId, address: got.address }) : `<div class="tk-card tk-join"><h2>Buy and sell from your own wallet</h2><p class="muted">Your keys are made on your device, and stay there. No documents, no card.</p><a class="btn btn-safe btn-block" href="/signup?next=market-${esc(got.net)}-${esc(got.address)}">Open an account</a><a class="btn btn-ghost btn-block" href="/login?next=market-${esc(got.net)}-${esc(got.address)}">Log in</a></div>`}
      <div class="tk-card tk-away" id="tk-away" hidden><p>The wallet in use has no address on this network. Choose another wallet at the top of the page.</p></div>
      <div class="tk-card tt-push" id="tk-push" hidden><div class="tt-wins" id="tk-wins" role="tablist" aria-label="Over which time"></div><div id="tk-force"></div></div>
      <p class="small muted tk-risk">${RISK}</p>
    </aside>
  </div>
<div class="tk-dock" id="tk-dock"><button type="button" class="tk-b tk-b-buy" id="dock-buy">Buy</button><button type="button" class="tk-b tk-b-sell" id="dock-sell">Sell</button></div>
<div class="tk-veil" id="tk-veil" hidden></div>${user ? openSheet() : ''}
</section>`,
    };
  };
  void NAV;
  void info;
  return { list, token, kinds };
};
