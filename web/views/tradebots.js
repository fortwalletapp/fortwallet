'use strict';
// The token bots (lib/tradebots): the page that shows them to anyone, with the whole record of those of the house (/bots, drawn by public/js/tradebotsite.js), and the one where a member makes and follows
// theirs (/app/bots, public/js/tradebots.js). The best 2 % and 5 %, and our 0.5 %, are those of public/js/tradebotlib.js (a test looks at it).
const L = require('../public/js/tradebotlib');
module.exports = ({
  esc,
  usd = () => 4,
  ours = () => true,
  past = () => null /* what they learned on (lib/tradebots/past.js) */,
  real = () => null /* the networks where real money is open on this site, or nothing: lib/tradebots/real.js */,
  seen = () => null /* how many tokens they looked at: sight() of lib/tradebots */,
}) => {
  const ic = (d, w = 22) =>
    `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const KIND = {
    careful: {
      name: 'Cautious',
      ic: '<path d="M4 20V9l8-5 8 5v11"/><path d="M4 20h16M9 20v-6h6v6"/>',
      line: 'Large tokens only',
      text: [
        'Old tokens, worth at least $20M, with real money in their pools. It waits for the fall of a day, buys, and sells within three days.',
      ],
    },
    balanced: {
      name: 'Balanced',
      ic: '<path d="M12 4v16M6 20h12M5 8h14M5 8l-2.500 6a3 3 0 0 0 5 0zM19 8l-2.500 6a3 3 0 0 0 5 0z"/>',
      line: 'Newborn tokens, the best 2%',
      text: [
        'Tokens less than half an hour old, with real money in their pool and large trades. It stays fifteen minutes, and sells half when it has doubled.',
      ],
    },
    bold: {
      name: 'Bold',
      ic: '<path d="M13 3L5 13.500h6L10 21l9-11.500h-6.500z"/>',
      line: 'Newborn tokens, the best 5%',
      text: ['The same, with less money in their pools. About half of its trades lose, and some lose almost everything.'],
    },
  };
  const RISK = [
    'Most small tokens end near zero. A bot can lose all that it plays with, in an hour.',
    'A stop is not a promise. When a pool is emptied in one second, nobody buys at your line: the sale is made at −90%, or never.',
    'What worked yesterday may not work tomorrow. A record, good or bad, says nothing of the next week.',
    'It is a program that follows your settings. It is not advice, and nobody here knows which token will rise.',
  ];
  const figure = (k) =>
    `<article class="tb-k card" data-kind="${k}"><header><span class="tb-ic">${ic(KIND[k].ic, 24)}</span><div><h3>${KIND[k].name}</h3><p class="small muted">${KIND[k].line}</p></div></header><div class="tb-k-now"><b class="tb-pct" translate="no">…</b><span class="small muted tb-since"></span></div><div class="tb-curve" aria-hidden="true"></div><dl class="tb-facts"></dl><div class="tb-k-t">${KIND[k].text.map((t) => `<p>${t}</p>`).join('')}</div></article>`;
  const CHOOSE = [
    ['Money', 'How much for one purchase, how many tokens at once, how much in a day, and the loss after which it stops for the day.'],
    [
      'What it buys',
      'The value of the token, the money in its pool, how large its trades are, how much it fell, its age, its holders, and the mark that Fort Check gives it.',
    ],
    ['When it sells', 'Three targets, a stop, a price that follows the highest, and the time after which it leaves.'],
    ['How it trades', 'How far the price may slip, which part of a pool it may take, on which networks, and at which hours.'],
  ];

  /** a number or a date, left as it is in every language */ const no = (x) => `<b translate="no">${x}</b>`;
  const many = (n) => Number(n).toLocaleString('en-US');
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
  const study = (a) =>
    a
      ? `
<section class="wrap tb-sec" id="learned"><h2>What they learned on</h2><p class="lede"><span>Small tokens:</span> ${no(many(a.tokens))} <span>different ones, looked at</span> ${no(many(a.looks))} <span>times since</span> ${no(day(a.from))}<span>, and followed minute by minute for an hour. Large tokens:</span> ${no(a.large.n)} <span>of them, hour by hour, since</span> ${no(day(a.large.from))}<span>.</span></p>
<div class="tb-four"><article class="card"><h3>At random, one loses</h3><p>A small token bought at random lost 9% on average, every cost counted. Buying more of them does not help.</p></article><article class="card"><h3>More science, no more money</h3><p>Programs that learned everything about a token won one week and lost the next. Three simple things held better: it was just born, there is real money in its pool, and its trades are large.</p></article><article class="card"><h3>A close stop costs money</h3><p>It sold just before the price came back. Ours are far from the price: they are there for the worst only.</p></article><article class="card"><h3>It is the past</h3><p>Our rules were chosen on it, so it flatters them. What they do now, with prices that nobody knew, is their record above.</p></article></div></section>`
      : '';
  /** what a pocket is, when real money is open */ const HOW = `
<section class="wrap tb-sec" id="pocket"><h2>With real money: a pocket of its own</h2><div class="tb-four"><article class="card"><h3>It never has your key</h3><p>You put a little coin in a contract made for this bot. The rest of your wallet does not exist for it.</p></article><article class="card"><h3>It can trade, and nothing else</h3><p>It buys with this coin and sells back into it. Besides the fees, the contract has no way to send your money to somebody else.</p></article><article class="card"><h3>You sign its limits</h3><p>So much for one purchase, so much in a day, until a date. Beyond them, the blockchain itself refuses.</p></article><article class="card"><h3>You close it alone</h3><p>One signature stops it and brings everything back to your wallet, even if our site is down.</p></article></div></section>`;
  /** how many tokens, today and since the first one: written by the server, then kept alive by tradebotui.js */
  const count = () => {
    const s = seen();
    const day1 = s ? s.small + s.large : 0;
    const all = s && s.ever ? s.ever : null;
    const live = day1 ? `<p>${no(many(day1))}<span class="is-live">tokens looked at in the last 24 hours</span></p>` : '';
    return `<div class="tb-count" id="tb-sight"${day1 || (all && all.n) ? '' : ' hidden'}>${live}${all && all.n ? `<p>${no(many(Math.max(all.n, day1)))}<span><span>tokens looked at since</span> <span translate="no">${day(all.from)}</span></span></p>` : ''}</div>`;
  };
  /** where real money works, in a sentence */ const where = (r) =>
    r.includes(501)
      ? 'Real money works on Solana for the tokens of pump.fun, and on Base, Robinhood Chain and Ethereum.'
      : 'Real money works on Base, Robinhood Chain and Ethereum for now. On Solana, where our small ones learned, the bots play with pretend money only.';
  const site = (user) => {
    const go = user ? '/app/bots' : '/signup?next=bots';
    const n = usd();
    const a = past();
    const r = real();
    return {
      title: 'Bots that buy and sell tokens by your rules · Fort Wallet',
      current: '/bots',
      image: 'bots.jpg',
      styles: ['/css/tradebots.css'],
      scripts: ['/js/tradebotlib.js', '/js/tradebotui.js', '/js/tradebotsite.js'],
      description: r
        ? 'Bots that watch the tokens of Solana, Robinhood Chain, Base and Ethereum. You write the rules. Pretend money first, real money when you decide, in a pocket that only you can empty.'
        : 'Three bots watch the tokens of Solana, Robinhood Chain, Base and Ethereum. You write the rules, they start with pretend money on the real market, and the whole record of ours is public.',
      body: `
<section class="tb-hero"><div class="wrap"><p class="eyebrow">Token bots <span class="stamp stamp-neutral">test version</span></p><h1>They watch every token.<br>You write the rules.</h1>${count()}<p class="lede">Each bot looks at what is traded on Solana, Robinhood Chain, Base and Ethereum, buys the few that fit what you asked, and sells by your rules. It starts with pretend money, on the real market.${r ? ' <span>Real money comes when you decide, in a pocket that only you can empty.</span>' : ''}</p><div class="cta-row"><a class="btn btn-safe" href="${go}">Try one, with pretend money</a><a class="btn btn-neutral" href="#record">See their record</a></div>${a ? `<p class="tb-trained small"><span>Their rules were chosen on</span> ${no(many(a.tokens))} <span>of them, followed minute by minute.</span></p>` : ''}</div></section>
<section class="wrap tb-sec" id="record"><h2>Our three bots, in the open</h2><p class="lede">They run day and night with the settings that we propose, and with pretend money. This is their whole record, good or bad.</p><div class="tb-kinds" id="tb-kinds" aria-busy="true">${L.KINDS.map(figure).join('')}</div><p class="small muted">Real prices, and every cost counted: the pool, the network, our 0.5%, how much the purchase itself moves the price, and the seconds that pass between a decision and its trade. It is not advice, and it says nothing of tomorrow.</p></section>
${r ? `<section class="wrap tb-sec" id="real" hidden><h2>One of them works with real money</h2><p class="lede">It belongs to the person who makes Fort Wallet. Its pocket is a contract that anybody can look at: each purchase and each sale is on the blockchain, the good ones and the bad ones.</p><div id="tb-real"></div><p class="small muted">It is an experiment, with little money. It is not advice, and it says nothing of what yours would do.</p></section>` : ''}${study(a)}${r ? HOW : ''}
<section class="wrap tb-sec"><h2>Everything can be changed</h2><div class="tb-four">${CHOOSE.map(([t, x]) => `<article class="card"><h3>${t}</h3><p>${x}</p></article>`).join('')}</div></section>
<section class="wrap tb-sec"><h2>Their last trades</h2><div class="tb-last card"><ul class="tb-list" id="tb-last"></ul></div></section>
<section class="wrap tb-sec tb-two"><article class="card tb-risk"><h2>What can go wrong</h2><ul>${RISK.map((x) => `<li>${x}</li>`).join('')}</ul></article><article class="card"><h2>What it costs</h2><p><b class="tb-price">Free</b> <span>with pretend money, as long as you like.</span></p>${r ? `<p>With real money: <b translate="no">$${n}</b> <span>for each bot, once,</span>${ours() ? ' <span>or half of it in our own token,</span>' : ''} <span>and 0.5% of each purchase and each sale.</span></p><p>The exchanges and the network take their part too. The network fees are paid by the pocket of the bot.</p><p class="small muted">${where(r)}</p>` : `<p>With real money, which comes next: <b translate="no">$${n}</b> <span>for each bot, once,</span>${ours() ? ' <span>or half of it in our own token,</span>' : ''} <span>and 0.5% of each purchase and each sale.</span></p><p class="small muted">A bot with real money will have a pocket of its own, a contract that can trade and nothing else: what is in it can only go back to your wallet.</p>`}<a class="btn btn-safe" href="${go}">Try one, with pretend money</a></article></section>`,
    };
  };

  const page = (user) => ({
    title: 'Token bots · Fort Wallet',
    area: 'app',
    current: '/app/bots',
    styles: ['/css/tradebots.css'],
    scripts: [
      ...(real()
        ? [
            '/vendor/ethers.umd.min.js',
            ...(real().includes(501) ? ['/js/solana-lite.js', '/js/pocketsol.js'] : []),
            '/js/tradepocket.js',
            '/js/counter.js',
          ]
        : []),
      '/js/tradebotlib.js',
      '/js/tradebotui.js',
      ...(real() ? ['/js/tradebotreal.js'] : []),
      '/js/tradebots.js',
    ],
    body: `
<section class="app-wrap"><div class="wrap tb" id="tb" data-in="${user ? '1' : ''}" data-address="${esc((user && user.address) || '')}">
  <header class="tb-head"><div><p class="eyebrow">Token bots <span class="stamp stamp-neutral">${real() ? 'test version' : 'test version, pretend money'}</span></p><h1>They buy and sell tokens, by your rules</h1>${count()}</div><button type="button" class="btn btn-safe" id="tb-new" hidden>New bot</button></header>
  <p class="form-error" id="tb-error" role="alert"></p>
  <div class="tb-cards" id="tb-cards" aria-busy="true"></div>
  <div id="tb-one" hidden></div>
  <form class="card tb-make" id="tb-make" novalidate hidden><div class="tb-make-h"><h2 id="tb-make-t">A new bot</h2><button type="button" class="btn btn-ghost btn-sm" id="tb-make-x">Close</button></div>
    <div id="tb-pick"><p class="muted">Choose one to begin. You change all of it afterwards.</p><div class="tb-kinds" id="tb-kinds" aria-busy="true">${L.KINDS.map((k) => figure(k).replace('</article>', `<button type="button" class="btn btn-safe btn-block" data-take="${k}">Begin with this one</button></article>`)).join('')}</div><p class="small muted">These numbers are those of our own three bots, which run with these settings and pretend money. They say nothing of tomorrow.</p></div>
    <div id="tb-rest" hidden></div></form>
  <details class="tb-more"><summary>What can go wrong</summary><ul>${RISK.map((x) => `<li>${x}</li>`).join('')}</ul></details>
</div></section>`,
  });
  return { site, page, KIND };
};
