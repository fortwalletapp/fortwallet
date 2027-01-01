'use strict';
// The launchpad ("Fort Launch"): the tokens launched here, for anyone (/launch), and the page where a member launches one and takes what it earns (/app/launch). What they show comes from
// lib/launch.js, drawn by public/js/launches.js and public/js/launch.js. The choices of the page are those of the contract (evm/src/FortLaunch.sol), worked out by public/js/launchlib.js.
const amount = require('./amount');
const L = require('../public/js/launchlib');
module.exports = ({ esc, NAV, nt, usd, holder }) => {
  const mark = (n) => NAV.icon(n);
  const proofs = `<ul class="ln-proofs"><li>${mark('lock')}<div><strong>Its liquidity stays for ever</strong><p>Its tokens go in a market of Uniswap, in the name of a contract without a way out. Its creator cannot take them back, and neither can we.</p></div></li><li>${mark('shield')}<div><strong>Nobody owns it</strong><p>One billion tokens on the first day, and never one more. No tax, no list of blocked people, no owner.</p></div></li><li>${mark('gift')}<div><strong>Its creator earns when it is traded</strong><p>Each exchange pays 1%. 70% of it goes to the creator, in ${nt('ETH')}, not in tokens to sell on the others.</p></div></li></ul>`;
  const RISK =
    'Most new tokens lose almost all their value, often within a day. A token launched here is not checked, chosen or recommended by Fort Wallet. Only use money you can afford to lose. Nothing here is advice.';
  /** what one pays, and who does not */
  const price = () =>
    usd()
      ? `<p class="small muted ln-price"><span>${nt(`$${usd()}`)} <span>for a launch, paid once in the coin of the network.</span></span> ${holder()}</p>`
      : '';
  const ic = (d, w = 20) =>
    `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

  // ================================================================ the tokens launched here
  const launches = (user) => ({
    title: 'Fort Launch: tokens whose liquidity nobody can take out · Fort Wallet',
    current: '/launch',
    image: 'launch.png',
    styles: ['/css/market.css', '/css/launch.css'],
    scripts: ['/js/launchlib.js', '/js/launches.js'],
    description:
      'Launch a token on Robinhood Chain in one signature. Nobody can take its liquidity out: not its creator, not us. Its address begins with F027, for FORT.',
    body: `
<section class="wrap ln" id="ln-board">
  <header class="ln-hero"><div><p class="eyebrow">Fort Launch <span class="stamp stamp-neutral">beta</span></p>
    <h1>Launch a token nobody can drain</h1>
    <p class="lede">A name, a picture, one signature. You choose its starting value, its opening, the rules of its first minutes and who shares what it earns. Its liquidity can never be taken out.</p>
    <div class="cta-row"><a class="btn btn-safe" href="${user ? '/app/launch' : '/signup?next=launch'}">Launch a token</a>${user ? '' : '<a class="btn btn-ghost" href="/login?next=launch">Log in</a>'}</div>${price()}</div>
    <div class="ln-stage"><div class="ln-addr" id="ln-addr" aria-hidden="true" translate="no"><span>0x</span><strong>F027</strong><span>…</span><small>F 0 2 7 = FORT</small></div>
      <section class="ln-live" id="ln-live" aria-label="Last purchases and sales" hidden><h2><i class="ln-dot" aria-hidden="true"></i><span>Happening now</span></h2><ol id="ln-flow"></ol></section></div></header>
  <section class="ln-one" id="ln-one" hidden>${ic('<path d="M4 9h16M4 15h16"/><circle cx="8" cy="9" r="2.200" fill="currentColor" stroke="none"/><circle cx="15.500" cy="15" r="2.200" fill="currentColor" stroke="none"/>', 58)}<div><h2><span>One price for everybody</span> <i class="ln-newer">new</i></h2><p>On most launchpads, somebody with twenty wallets can buy first, then sell to you. Here a token can open once, at one price: anybody puts coins in for some time, then all of them buy together. Nobody can be first.</p></div><a class="btn btn-neutral" href="${user ? '/app/launch?way=one' : '/signup?next=launch'}">Launch this way</a></section>
  <div class="ln-bar"><div class="ln-tabs" id="ln-tabs" role="tablist" aria-label="Lists">${[
    ['new', 'New'],
    ['hot', 'Moving now'],
    ['vol', 'Most traded'],
    ['cap', 'Largest'],
    ['soon', 'Opening soon'],
    ['fair', 'One price'],
  ]
    .map(
      ([k, n], i) =>
        `<button type="button" role="tab" data-sort="${k}" aria-selected="${!i}"${k === 'fair' ? ' id="ln-tab-fair" hidden' : ''}>${n}${k === 'soon' ? ' <i id="ln-soon" translate="no"></i>' : k === 'fair' ? ' <i id="ln-fair" translate="no"></i>' : ''}</button>`
    )
    .join('')}</div>
    <label class="ln-find"><span class="sr-only">Search a token launched here</span>${ic('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', 18)}<input type="search" id="ln-q" placeholder="Name or symbol" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="32"></label></div>
  <div class="ln-sift" id="ln-sift" role="group" aria-label="Only those"><button type="button" data-f="kept" aria-pressed="false">Creator locked</button><button type="button" data-f="calm" aria-pressed="false">Protected start</button><button type="button" data-f="back" aria-pressed="false">Buys itself back</button><button type="button" data-f="whole" aria-pressed="false">Nothing set aside</button><span class="muted small" id="ln-count"></span></div>
  <p class="form-error" id="ln-error" role="alert"></p>
  <div class="ln-grid" id="ln-grid" aria-busy="true"></div>
  <p class="muted ln-none" id="ln-none" hidden>No token here yet. The first one could be yours.</p><p class="muted ln-none" id="ln-idle" hidden>Nothing in this list right now. Look at another one.</p><p class="muted ln-none" id="ln-few" hidden>No token matches. Take a filter away.</p>
  ${proofs}
  <p class="small muted">${RISK}</p>
</section>`,
  });

  // ================================================================ launching one
  const pills = (id, label, list, on, attr = 'data-v') =>
    `<div class="ln-pills" id="${id}" role="group" aria-label="${label}">${list.map(([v, t, s]) => `<button type="button" ${attr}="${v}" aria-pressed="${v === on}">${/[a-z]{3}/i.test(t) ? `<span>${t}</span>` : `<span translate="no">${t}</span>`}${s ? `<small>${s}</small>` : ''}</button>`).join('')}</div>`;
  const step = (k, icon, name, lede, body, open = false) =>
    `<section class="ls${open ? ' is-open' : ''}" data-s="${k}" id="ls-${k}"><h2><button type="button" class="ls-h" aria-expanded="${open}" aria-controls="ls-b-${k}"><span class="ls-i">${icon}</span><span class="ls-t"><strong>${name}</strong><small id="ls-say-${k}">${lede}</small></span>${ic('<path d="M6 9l6 6 6-6"/>', 22)}</button></h2><div class="ls-b" id="ls-b-${k}"${open ? '' : ' hidden'}>${body}</div></section>`;
  const err = (k) => `<p class="form-error" id="ln-e-${k}" role="alert"></p>`;
  const text = (id, name, ph, more = '') =>
    `<label class="field" for="ln-${id}"><span>${name}</span><input id="ln-${id}" type="text" maxlength="160" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${ph}"${more}></label>${err(id)}`;
  const I = {
    face: ic('<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.500-.6 3.500-1.800M9 9.500h.01M15 9.500h.01"/>'),
    start: ic('<path d="M12 7v5l3 2"/><circle cx="12" cy="12" r="9"/>'),
    first: ic('<path d="M4 7h16l-1.500 11.500a2 2 0 0 1-2 1.500h-9a2 2 0 0 1-2-1.500z"/><path d="M8.500 7a3.500 3.500 0 0 1 7 0"/>'),
    aside: ic('<rect x="4" y="10" width="16" height="10" rx="2.500"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>'),
    earn: ic('<circle cx="12" cy="12" r="9"/><path d="M12 3v9l6.500 6"/>'),
  };
  const face = `<div class="ln-pic-row"><button type="button" class="ln-pic" id="ln-pick" aria-label="Choose a picture"><span id="ln-pic-in">${mark('buy')}</span></button><div><strong>Its picture</strong><p class="small muted">A square one is best. It is cut and made small on this device: nothing hidden in the file leaves it.</p><div class="ln-two"><button type="button" class="btn btn-neutral btn-sm" id="ln-pick2">Choose a picture</button><button type="button" class="btn btn-ghost btn-sm" id="ln-draw">Draw one here</button></div></div><input type="file" id="ln-file" accept="image/*" hidden></div>${err('photo')}
        <div class="two-fields"><div><label class="field" for="ln-name"><span>Name</span><input id="ln-name" type="text" maxlength="32" autocomplete="off" placeholder="Moon Cat"></label>${err('name')}</div><div><label class="field" for="ln-symbol"><span>Symbol</span><input id="ln-symbol" type="text" maxlength="11" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="MOON"></label>${err('symbol')}</div></div>
        <label class="field" for="ln-words"><span>What is it? (optional, 280 characters)</span><textarea id="ln-words" class="ln-words" maxlength="280" rows="3"></textarea></label>${err('words')}
        <p class="ln-q">What kind of token</p>${pills('ln-tag', 'What kind of token', Object.entries(L.KINDS), '')}
        <details class="ln-more"><summary>Add its links</summary><div class="ln-links">${text('site', 'Site', 'https://', ' inputmode="url"')}${text('x', 'X account', '@name')}${text('telegram', 'Telegram', 'https://t.me/')}${text('discord', 'Discord', 'https://discord.gg/')}${text('tiktok', 'TikTok', '@name')}${text('youtube', 'YouTube', '@name')}</div></details>
        <p class="small muted">The name, the symbol, the picture and the words cannot be changed after the launch. A link that is missing can be added later.</p>`;
  const start = `<label class="field" for="ln-net" id="ln-netbox" hidden><span>Network</span><select id="ln-net"></select></label>
        <div id="ln-way-now"><p class="ln-q">What all its tokens are worth at the first second</p><div class="ln-pills ln-sizes" id="ln-size" role="group" aria-label="Starting value"></div><p class="small muted">The lower it is, the more the first buyers receive for their money. The price then follows what people buy and sell.</p>${err('size')}
        <p class="ln-q">When people can buy</p>${pills(
          'ln-opens',
          'When people can buy',
          [
            ['now', 'Right away'],
            ['1h', 'In 1 hour'],
            ['6h', 'In 6 hours'],
            ['day', 'Tomorrow, same time'],
            ['own', 'A moment that I choose'],
          ],
          'now'
        )}<label class="field" for="ln-at" id="ln-atbox" hidden><span>Day and hour, on your clock</span><input type="datetime-local" id="ln-at"></label>${err('opens')}<p class="small muted" id="ln-opens-say">Its page is open at once. Until that moment it shows a countdown, and nobody can buy: everybody starts together.</p>
        <p class="ln-q">Its first minutes</p>${pills(
          'ln-calm',
          'Its first minutes',
          [
            ['none', 'No rule'],
            ['300:100', '5 minutes', '1% for one wallet'],
            ['900:100', '15 minutes', '1% for one wallet'],
            ['3600:50', '1 hour', '0.5% for one wallet'],
            ['own', 'My own rule'],
          ],
          'none'
        )}<div class="two-fields" id="ln-calmbox" hidden><label class="field" for="ln-calm-m"><span>For how many minutes</span><input id="ln-calm-m" type="text" inputmode="decimal" maxlength="5" autocomplete="off" value="30"></label><label class="field" for="ln-calm-p"><span>Most for one wallet, in %</span><input id="ln-calm-p" type="text" inputmode="decimal" maxlength="4" autocomplete="off" value="1"></label></div>${err('calm')}<p class="small muted">Programs buy a large part in the first seconds, then sell it to the others. With this rule, a wallet that buys cannot hold more than a small part for a few minutes. It ends by itself, nobody can change it, and selling is always free. Somebody with many wallets can still go around it: one price for everybody is stronger.</p></div>
        <div id="ln-way-one" hidden><p class="small muted">For some time, anybody puts coins in, and can take them back until the last minutes. Then its market opens once: all those who are in receive tokens at the same price, and all their coins go in its market, for ever.</p>
        <p class="ln-q">When people can put coins in</p>${pills(
          'ln-begin',
          'When people can put coins in',
          [
            ['now', 'Right away'],
            ['1h', 'In 1 hour'],
            ['6h', 'In 6 hours'],
            ['day', 'Tomorrow, same time'],
            ['own', 'A moment that I choose'],
          ],
          'now'
        )}<label class="field" for="ln-from" id="ln-frombox" hidden><span>Day and hour, on your clock</span><input type="datetime-local" id="ln-from"></label>${err('begin')}
        <p class="ln-q">For how long</p>${pills(
          'ln-long',
          'For how long',
          [
            ['900', '15 minutes'],
            ['3600', '1 hour'],
            ['21600', '6 hours'],
            ['86400', '1 day'],
            ['259200', '3 days'],
            ['604800', '7 days'],
          ],
          '86400'
        )}${err('long')}<p class="small muted">Long enough for people to hear of it. In the last part, one hour at most, coins can only come.</p>
        <p class="ln-q">It opens only if all its tokens are worth at least</p><div class="ln-pills ln-sizes" id="ln-least" role="group" aria-label="The least for it to open"></div>${err('least')}<p class="small muted">If less comes, it does not open, and everybody takes their coins back.</p></div>`;
  const first = `<p class="small muted" id="ln-first-now">Buy before everybody else, in the same transaction. A tenth of all the tokens at most, and everybody sees it.</p><p class="small muted" id="ln-first-one" hidden>You buy with the others, at the same price. Everybody sees what you put in, and you cannot take it back before the opening.</p>
        ${amount({
          id: 'ln-spend',
          label: 'How much',
          unit: 'ETH',
          unitId: 'ln-coin',
          worth: true,
          chipsId: 'ln-amounts',
          chips: [
            ['0', 'Nothing', true],
            ['1', '1%'],
            ['3', '3%'],
            ['5', '5%'],
            ['10', 'The most'],
          ],
        })}
        <p class="small" id="ln-gets"></p>${err('spend')}
        <div id="ln-keep" hidden><p class="ln-q">Lock what you buy?</p><p class="small muted">People trust a creator who cannot sell. A contract keeps your tokens, with a public page that proves it. There is no way back.</p>${pills(
          'ln-until',
          'For how long',
          [
            ['0', 'Not locked'],
            ['1', '1 month'],
            ['3', '3 months'],
            ['6', '6 months'],
            ['12', '1 year'],
            ['24', '2 years'],
          ],
          '0',
          'data-m'
        )}<div id="ln-pacebox" hidden>${pills(
          'ln-pace',
          'How it leaves',
          [
            ['once', 'All at once, on the last day'],
            ['month', 'A part each month'],
          ],
          'once'
        )}</div>${err('keep')}</div>`;
  const aside = `<p class="small muted">For a team, a community, a treasury. A fifth of the tokens at most, locked for 30 days or more by a contract, in sight of everybody. Many buyers prefer when there is nothing here.</p><div class="ln-lines" id="ln-asides"></div>${err('asides')}<button type="button" class="btn btn-ghost btn-sm" id="ln-aside-add">Set some aside</button>`;
  const earn = `<div class="ln-flowbar" id="ln-flowbar" aria-hidden="true"></div><p class="small muted">Each purchase and each sale pays 1% to the market of the token. Uniswap can keep a part of it for itself (a sixth today). Of the rest, what was paid in tokens is destroyed, and what was paid in the coin of the network goes for 70% to you and those you name here, and for 30% to Fort Wallet.</p>
        <p class="ln-q">Buy the token back with a part of yours</p><div class="ln-range"><input type="range" id="ln-back" min="0" max="100" step="5" value="0" aria-label="Part that buys the token back"><output id="ln-back-v" for="ln-back" translate="no">0%</output></div><p class="small muted">This part buys the token in its market, a little at a time, and destroys what it bought. You can never take it back for yourself.</p>
        <p class="ln-q">Share the rest</p><div class="ln-lines" id="ln-people"></div>${err('people')}<button type="button" class="btn btn-ghost btn-sm" id="ln-person-add">Share with somebody</button>`;
  const PRESETS = [
    ['plain', 'The shortest way', 'A name, a picture, and it is there. Nothing else to choose.'],
    [
      'one',
      'One price for everybody',
      'Anybody puts coins in for a day, then it opens once. Nobody can be first, not even with twenty wallets.',
    ],
    ['fair', 'A fair start', 'It opens in one hour. One wallet buys 1% at most for 15 minutes. What you buy is locked for 6 months.'],
    [
      'people',
      'For a community',
      'Half of what it earns buys it back. 10% set aside for its people, a part each month. One wallet buys 1% at most for 15 minutes.',
    ],
  ];

  const launch = () => ({
    title: 'Launch a token · Fort Wallet',
    area: 'app',
    current: '/app/launch',
    styles: ['/css/market.css', '/css/launch.css'],
    scripts: ['/vendor/ethers.umd.min.js', '/js/launchlib.js', '/js/fairlib.js', '/js/mascot.js', '/js/launch.js'],
    body: `
<section class="app-wrap"><div class="wrap ln" id="ln-root">
  <p class="eyebrow">Fort Launch <span class="stamp stamp-neutral">beta</span></p>
  <h1>Launch a token</h1>
  <p class="muted ln-lede">A name, a picture, one signature. It can be traded a few seconds later, and nobody can take its liquidity out. <a href="/launch">See the tokens launched here</a></p>
  <p class="muted" id="ln-wait0">Loading…</p>
  <p class="note-box small" id="ln-closed" hidden></p>
  <section id="ln-in" hidden><h2>Where you put coins in</h2><ul class="ln-ins" id="ln-ins"></ul></section>
  <section id="ln-own" hidden><h2>Your tokens</h2><ul class="ln-mine" id="ln-mine"></ul></section>
  <div class="ln-cols" id="ln-new" data-door="launch" hidden>
    <div class="ln-main" id="ln-box">
      <form id="ln-form" novalidate>
        <div class="ln-presets" id="ln-presets" role="group" aria-label="Begin with">${PRESETS.map(([k, n, t], i) => `<button type="button" data-p="${k}" aria-pressed="${!i}"${k === 'one' ? ' hidden' : ''}><strong><span>${n}</span>${k === 'one' ? ' <i class="ln-newer">new</i>' : ''}</strong><small>${t}</small></button>`).join('')}</div>
        ${step('face', I.face, 'Its face', 'A picture, a name, a symbol', face, true)}
        ${step('start', I.start, 'Its start', 'Its first value, its opening, its first minutes', start)}
        ${step('first', I.first, '<span id="ln-first-t">Your first purchase</span>', 'Nothing: you begin like everybody else', first)}
        ${step('aside', I.aside, 'Tokens set aside', 'Nothing: all the tokens are for sale', aside)}
        ${step('earn', I.earn, 'What it earns', 'All of the creator’s part is for you', earn)}
        <p class="ln-cost" id="ln-cost" hidden></p>
        <p class="form-error" id="ln-e-form" role="alert"></p>
        <div class="ln-end"><span class="ln-end-p" id="ln-mini" aria-hidden="true"></span><button class="btn btn-safe" type="submit" id="ln-check">Check before launching</button></div>
      </form>
      <article class="card ln-review" id="ln-review" hidden>
        <p class="eyebrow">Review</p><h2>Read this before you sign</h2>
        <dl class="summary" id="ln-summary"></dl>
        <ul class="checks" id="ln-checks"></ul>
        <form id="ln-sign" novalidate>
          <label class="check"><input type="checkbox" id="ln-accept"> <span>I may use this name and this picture, and I pass for nobody else. I promise nobody a gain. I am responsible for this token, and I follow the rules of my country. The contract is new: it was tested and reviewed by an AI, not by an independent company.</span></label>
          <label class="field" for="password"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
          <p class="form-error" id="ln-sign-error" role="alert"></p>
          <div class="cta-row"><button class="btn btn-safe" type="submit" id="ln-go">Launch it</button><button class="btn btn-neutral" type="button" id="ln-edit">Edit</button></div>
        </form>
      </article>
      <article class="card" id="ln-work" hidden><div class="ln-spin" aria-hidden="true"></div><p class="ln-now" id="ln-now" role="status"></p><p class="small muted">Keep this page open. It takes a few seconds.</p></article>
      <article class="card ln-done" id="ln-done" hidden><img id="ln-done-pic" alt="" width="112" height="112"><h2 id="ln-done-t"></h2><p id="ln-done-say"></p><p class="mono small-addr" id="ln-done-a" translate="no"></p><canvas class="ln-poster" id="ln-poster" width="1200" height="675" role="img" aria-label="A picture to share"></canvas><div class="cta-row" id="ln-done-do"></div><div class="ln-next" id="ln-next"></div></article>
    </div>
    <aside class="ln-side"><article class="ln-card" id="ln-preview" aria-label="Preview"><div class="ln-card-top"><span class="ln-card-pic" id="pv-pic"></span><div><strong id="pv-name" translate="no">Moon Cat</strong><p class="muted small"><span id="pv-symbol" translate="no">MOON</span> <span id="pv-tag"></span></p></div><div class="ln-card-cap"><b id="pv-cap" translate="no">—</b><small id="pv-when">at the first second</small></div></div><p class="small" id="pv-words" translate="no"></p><p class="mono small-addr ln-card-a" id="pv-addr" translate="no">0xF027…</p>
        <h3><span>What buyers will see</span> <b id="pv-mark" translate="no"></b></h3><ul class="ln-seen" id="pv-seen"></ul></article>
      <article class="ln-card ln-if"><h3 id="if-t">If people buy for</h3><p class="ln-if-v"><b id="if-in" translate="no">$1,000</b><span>its tokens are worth</span><b id="if-out" class="is-up" translate="no">—</b></p><svg id="if-svg" viewBox="0 0 320 90" preserveAspectRatio="none" aria-hidden="true"></svg><input type="range" id="if-r" min="0" max="100" value="40" aria-label="Money that people put in"><p class="small muted" id="if-say">This is the sum of its market when nobody sells. A sale brings the price down the same way.</p></article></aside>
  </div>
  <article class="note-box small"><p>${RISK}</p></article>
</div></section>
<dialog class="ct" id="ln-mascot" aria-labelledby="ln-mascot-t"><header><h2 id="ln-mascot-t">Draw a picture</h2><button type="button" class="ct-x" data-shut aria-label="Close">×</button></header><div class="ct-body ms"><div class="ms-l"><canvas id="ms-c" width="512" height="512" role="img" aria-label="Your picture"></canvas><div class="ln-two"><button type="button" class="btn btn-neutral btn-sm" id="ms-dice">Another one</button><button type="button" class="btn btn-safe btn-sm" id="ms-ok">Use this one</button></div></div><div class="ms-r" id="ms-r"></div></div></dialog>`,
  });
  void esc;
  return { launches, launch };
};
