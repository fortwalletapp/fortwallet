'use strict';
// A token that opens at one price, the same for everybody (evm/src/FortFair.sol, lib/fair.js): the page where people put coins in, see at once what it would make, leave until the last minutes, and
// take what is theirs at the end. For anyone at /launch/<network>/<token>, for a member at /app/launch/<network>/<token>. Drawn by public/js/fair.js.
const amount = require('./amount');
module.exports = ({ esc }) => {
  const ic = (d, w = 20) =>
    `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const HOW = [
    [
      '<path d="M5 9h14M5 15h14"/>',
      'Nobody is first',
      'For some time, anybody puts coins in. The price is decided at the end, once, for all. Twenty wallets pay the same as one.',
    ],
    [
      '<path d="M14 7l-5 5 5 5M9 12h11M4 5v14"/>',
      'You can leave',
      'Until the last minutes, you take your coins back when you want. After that, coins can only come.',
    ],
    [
      '<path d="M4 17l5-6 4 3 7-9"/><path d="M4 7h16" stroke-dasharray="2 3"/>',
      'You say your limit',
      'When it opens above your limit, you buy nothing and your coins come back.',
    ],
    [
      '<rect x="5" y="11" width="14" height="9" rx="2.500"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
      'All of it goes in its market',
      'The coins that bought stay in its market for ever, with as many tokens. Nobody can take them out.',
    ],
  ];
  const BLANK = { id: '', net: '', chainId: 0, address: `0x${'0'.repeat(40)}`, name: '', symbol: '', netName: '' };
  /** user: who looks, or null. got: { id, net: its key, chainId, address, name, symbol, netName } */
  const page = (user, got) => {
    const g = got || BLANK;
    const s = esc(g.symbol);
    return {
      title: `${s ? `${s} opens at one price` : 'One price for everybody'} · Fort Launch · Fort Wallet`,
      area: user ? 'app' : 'site',
      current: user ? '/app/launch' : '/launch',
      image: 'launch.png',
      styles: ['/css/market.css', '/css/terminal.css', '/css/launch.css', '/css/fair.css'],
      scripts: [...(user ? ['/vendor/ethers.umd.min.js'] : []), '/js/launchlib.js', '/js/fairlib.js', '/js/bubbles.js', '/js/fair.js'],
      description:
        'Anybody puts coins in for some time. Then its market opens once, at one price, the same for everybody: nobody can be first, not even with twenty wallets.',
      body: `
<section class="${user ? 'app-wrap' : 'fo-site'}"><div class="wrap ln fo" id="fo" data-in="${user ? '1' : ''}" data-evm="${user && user.address ? '1' : ''}" data-id="${esc(g.id)}" data-net="${esc(g.net)}" data-chain="${Number(g.chainId)}" data-token="${esc(g.address)}">
  <header class="fo-head"><img id="fo-pic" class="fo-pic" alt="" width="84" height="84"${g.id ? ` src="/t/${esc(g.id)}.jpg"` : ''}><div class="fo-id"><p class="eyebrow">One price for everybody <span class="stamp stamp-neutral">beta</span></p><h1><span id="fo-sym" translate="no">${s}</span> <span class="muted" id="fo-name" translate="no">${esc(g.name)}</span></h1><p class="small muted fo-by" id="fo-by"><span translate="no">${esc(g.netName)}</span></p></div>
    <div class="fo-acts"><button type="button" class="btn btn-neutral btn-sm" id="fo-x">Share on X</button><button type="button" class="btn btn-ghost btn-sm" id="fo-link">Copy the link</button></div></header>
  <p class="form-error" id="fo-error" role="alert"></p>
  <div class="fo-grid" id="fo-grid" aria-busy="true">
    <article class="card fo-live" id="fo-live"><div class="fo-top"><div class="fo-clock"><p class="fo-k"><span id="fo-k">Reading the network…</span> <i class="fo-tag" id="fo-tag" hidden>Last minutes</i></p><strong class="fo-n" id="fo-n" translate="no">—</strong></div><div class="fo-cap"><p class="fo-k" id="fo-cap-k">It would open at</p><strong class="fo-n" id="fo-cap" translate="no">—</strong><small>all its tokens together</small></div></div>
      <p class="fo-say" id="fo-say"></p>
      <div class="fo-chart"><svg id="fo-svg" viewBox="0 0 800 220" preserveAspectRatio="none" aria-hidden="true"></svg><span class="fo-dot" id="fo-dot" hidden></span><span class="fo-min" id="fo-min" hidden></span><ol class="fo-marks" id="fo-marks"></ol></div>
      <dl class="fo-nums"><div><dt>Coins put in</dt><dd><b id="fo-sum" translate="no">—</b> <small id="fo-sum-usd" translate="no"></small></dd></div><div><dt>Wallets</dt><dd><b id="fo-count" translate="no">—</b></dd></div><div id="fo-least-box"><dt>The least for it to open</dt><dd><b id="fo-least" translate="no">—</b> <small id="fo-least-say"></small></dd></div></dl>
    </article>
    <div class="fo-side" id="fo-side">
      <article class="card fo-mine" id="fo-mine" hidden><h2 id="fo-mine-t">Your part</h2><dl class="fo-dl" id="fo-mine-l"></dl><p class="small" id="fo-mine-say"></p><div class="cta-row" id="fo-mine-do"></div><div id="fo-mine-work"></div></article>
      <article class="card fo-put" id="fo-put" hidden>
        <h2 id="fo-put-t">Put coins in</h2><p class="small muted" id="fo-has"></p>
        ${amount({
          id: 'fo-in',
          label: 'How much',
          unit: 'ETH',
          unitId: 'fo-coin',
          worth: true,
          chipsId: 'fo-chips',
          ...(user
            ? { pct: [10, 25, 50], max: 'fo-max' }
            : {
                chips: [
                  ['0.01', '0.01'],
                  ['0.05', '0.05'],
                  ['0.2', '0.2'],
                ],
              }),
        })}
        <p class="ln-q">Up to which value do you still buy?</p>
        <div class="ln-pills fo-ways" id="fo-ways" role="group" aria-label="Up to which value do you still buy?"><button type="button" data-v="mine" aria-pressed="true"><span>My limit</span></button><button type="button" data-v="free" aria-pressed="false"><span>Whatever it makes</span></button></div>
        <div id="fo-limit"><div class="ln-range"><input type="range" id="fo-r" min="0" max="71" step="1" value="40" aria-label="My limit"><output id="fo-r-v" for="fo-r" translate="no">—</output></div><p class="small muted">If all its tokens open above this value, you buy nothing and your coins come back.</p></div>
        <p class="small fo-free" id="fo-free" hidden>You buy at any price. Somebody who puts a lot in at the end makes it more expensive for you too.</p>
        <div class="fo-if" id="fo-if" aria-live="polite"></div>
        <p class="form-error" id="fo-e-in" role="alert"></p>
        ${user ? `<form id="fo-sign" novalidate><label class="field" for="password" id="fo-pass"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label><button class="btn btn-safe btn-block" type="submit" id="fo-go">Put coins in</button></form>` : `<div class="fo-door"><a class="btn btn-safe btn-block" href="/signup?next=market-${esc(g.net)}-${esc(g.address)}">Create a wallet to put coins in</a><a class="btn btn-ghost btn-block" href="/login?next=market-${esc(g.net)}-${esc(g.address)}">Log in</a></div>`}
        <p class="small muted fo-fine">The contract keeps the coins, not Fort Wallet. It is new: it was tested and reviewed by an AI, not by an independent company.</p>
      </article>
      <article class="card fo-end" id="fo-end" hidden><h2 id="fo-end-t"></h2><p id="fo-end-say"></p><div class="cta-row" id="fo-end-do"></div></article>
    </div>
    <article class="card fo-how"><h2>How it works</h2><ol>${HOW.map(([d, t, x]) => `<li><span class="ls-i">${ic(d, 22)}</span><div><strong>${t}</strong><p>${x}</p></div></li>`).join('')}</ol><p class="small muted">It does not stop somebody from buying a large part: it shows it, while everybody can still leave. If all the buyers sold right after the opening, they would get about half of their coins back together: the other half stays in its market.</p></article>
    <article class="card fo-lim" id="fo-lim" hidden><h2>Who buys at which value</h2><p class="small muted" id="fo-lim-say">Under the line, they buy. Above it, it would open over their limit: their coins come back.</p><div class="fo-bars" id="fo-bars"></div></article>
    <article class="card fo-who" id="fo-who" hidden><h2>Who is in</h2><p class="small" id="fo-tied"></p><div class="fo-bub" id="fo-bub"></div><ul class="tt-tied" id="fo-g"></ul><ol class="fo-list" id="fo-list"></ol><button type="button" class="btn btn-ghost btn-sm" id="fo-more" hidden>Show all</button></article>
    <article class="card fo-about" id="fo-about" hidden><div id="fo-news-box" hidden><h2>News from its creator</h2><ol class="fo-news" id="fo-news"></ol></div><h2>About this token</h2><p id="fo-words" translate="no"></p><p class="fo-links" id="fo-links"></p><ul class="ln-seen" id="fo-seen"></ul><dl class="fo-dl" id="fo-facts"></dl>
      <p class="small muted">Its creator wrote these words and chose this picture. Most new tokens lose almost all their value, often within a day. A token launched here is not checked, chosen or recommended by Fort Wallet. Only use money you can afford to lose. Nothing here is advice.</p>
      <details class="fo-report"><summary>Report this token</summary><form id="fo-report" novalidate><label class="field" for="fo-why"><span>What is wrong</span><select id="fo-why"></select></label><label class="field" for="fo-what"><span>A few words (optional)</span><input id="fo-what" type="text" maxlength="200" autocomplete="off"></label><button class="btn btn-neutral btn-sm" type="submit">Send the report</button><p class="form-error" id="fo-report-e" role="alert"></p></form></details></article>
  </div>
</div></section>`,
    };
  };
  return { page };
};
