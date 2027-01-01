'use strict';
// Where everything is, in one place: the top menu, the bar at the bottom of a phone, the tabs of each section, and the page
// "What do you want to do?" (/app/menu) are all built from here, so that they always say the same words. The browser extension
// uses the same places and the same names (extension/src/panel.html).
const { glyph: icon, mark } = require('./marks'); // the drawings: one family for the whole site

/** The places of the wallet. on: { trade, vault, apps, post } = what this server offers. wide: not in the bar of a phone, where there is no room; it is on the More page there */
function places(on) {
  return [
    { href: '/app', name: 'Wallet', icon: 'wallet', pages: ['/app'] },
    {
      href: '/app/send',
      name: 'Send / Receive',
      icon: 'sendrecv',
      pages: ['/app/send', '/app/receive', '/app/request', '/app/pockets', '/app/pacts', '/app/x'],
    },
    ...(on.trade ? [{ href: '/app/buy', name: 'Buy / Swap', icon: 'swap', pages: ['/app/buy', '/app/trade', '/app/gas'] }] : []),
    ...(on.market ? [{ href: '/app/market', name: 'Trade', icon: 'trade', pages: ['/app/market', '/app/perps', '/app/perps/bots'] }] : []),
    ...(on.apps ? [{ href: '/app/connect', name: 'Connect apps', icon: 'apps', pages: ['/app/connect'], wide: on.market }] : []),
    {
      href: '/app/protect',
      name: 'Protect',
      icon: 'shield',
      pages: ['/app/protect', '/app/vault', '/app/export', '/app/settings', '/app/permissions', '/app/quantum', '/app/emergency'],
      wide: true,
    },
    {
      href: '/app/menu',
      name: 'More',
      icon: 'menu',
      pages: [
        '/app/menu',
        '/app/history',
        '/app/find',
        '/app/cleanup',
        '/app/locks',
        '/app/agents',
        '/app/bots',
        '/app/launch',
        '/app/sale',
        '/app/bet',
        '/app/opportunities',
        '/app/discover',
        '/app/alerts',
        '/app/news',
        '/app/pnl',
        '/app/tracker',
        '/app/networks',
        '/app/wallets',
        '/app/people',
        '/app/rewards',
        '/app/chat',
        '/app/world',
        '/app/claim',
      ],
    },
  ];
}

/** Everything one can do, by need. Each line: address, icon, name, one sentence. */
function needs(on) {
  const g = (id, title, list) => ({ id, title, list: list.filter(Boolean) });
  return [
    g('move', 'Send and receive', [
      ['/app/send', 'send', 'Send', 'Send crypto to someone, or to another wallet'],
      ['/app/receive', 'receive', 'Receive', 'Show your address and its QR code'],
      ['/app/request', 'ask', 'Ask for money', 'A link that asks someone to pay you, or splits a bill'],
      on.pocket && [
        '/app/pockets',
        'pocket',
        'Shared pockets',
        on.claim
          ? 'Test version: coins or tokens put aside for the wallets you choose, or for the first who come'
          : 'Test version: put money aside for the wallets you choose, or take what is for you',
      ],
      on.pact && [
        '/app/pacts',
        'pact',
        'Pacts',
        'Test version: money that a contract lets go under your conditions. Inheritance, escrow, anti-rug bond and more',
      ],
      on.agent && ['/app/agents', 'agent', 'Agents', 'Test version: Claude, ChatGPT, Grok or ours pay for you, from a pocket with limits'],
      on.launch && ['/app/launch', 'launch', 'Fort Launch', 'Launch a token in one signature. Nobody can take its liquidity out'],
      on.sale && ['/app/sale', 'sale', 'Fort Sale', 'Sell a token from an address: whoever sends coins to it receives tokens back'],
      on.bet && ['/app/bet', 'bet', 'Fort Bet', 'Bet free points on what the blockchain will say, and climb in the ranking'],
      on.lock && [
        '/app/locks',
        'lock',
        'Token locker',
        'Lock tokens until a date, or let them go little by little, with a page that proves it',
      ],
      on.post && ['/app/x', 'post', 'Send by tweet', 'Write a tweet with an amount and a name, your wallet does the rest'],
      on.post && ['/app/x#claims', 'gift', 'Claim money sent on X', 'Someone paid you with a tweet? It waits here for you'],
      on.trade && ['/app/trade', 'bridge', 'Move money to another network', 'A bridge: for example from Ethereum to Base, or to Solana'],
      on.trade && ['/app/gas', 'gas', 'Get gas', 'The coin that pays the network fees, when a token is stuck'],
    ]),
    g(
      'trade',
      'Buy and sell',
      on.trade
        ? [
            on.market && ['/app/market', 'trade', 'Fort Trade', 'Live charts, the pictures of the tokens, and who buys them'],
            on.perps && [
              '/app/perps',
              'perps',
              'Fort Perps',
              'Trade the rise or the fall of a crypto on Hyperliquid, with a stop on each order',
            ],
            on.perps && ['/app/perps/bots', 'bot', 'Automatic bots', 'Our model or your own rules trade for you. Paper money first'],
            on.tbot && [
              '/app/bots',
              'tbot',
              'Token bots',
              'Test version: they watch the tokens of four networks, and buy and sell by your rules, with pretend money',
            ],
            on.opps && [
              '/app/opportunities',
              'opps',
              'Opportunities',
              'Price gaps and dollar rates, with what is left once everything is paid',
            ],
            ['/app/buy', 'buy', 'Buy a token', 'Paste its address, or choose a stock token'],
            ['/app/buy?side=sell', 'sell', 'Sell a token', 'Turn a token you hold back into the coin of the network'],
            ['/app/trade', 'swap', 'Swap', 'Exchange one token for another'],
            ['/app/discover', 'discover', 'Discover', 'What people trade right now, after our safety check'],
            ['/check', 'check', 'Is this token a trap?', 'Paste its address: we buy it and sell it again in a simulation', 'site-only'],
          ]
        : []
    ),
    g('apps', 'Use other sites', [
      on.apps && ['/app/connect', 'apps', 'Connect to external apps', 'Uniswap and other sites, with a QR code or a link'],
      ['/#extension', 'puzzle', 'Browser extension', 'Your wallet beside every site, on a computer', 'site-only'],
    ]),
    g('follow', 'Follow your money', [
      on.world && ['/app/world', 'world', 'Fort City', 'Your wallet as a town in 3D: walk in it, press a building, use it'],
      [
        '/app/claim',
        'chest',
        on.hunt ? 'Claim' : 'Your badge',
        on.hunt ? 'The chest of the day, the chests found in Fort City, and your badge' : 'Your badge, and the points of what you do',
      ],
      ['/app/history', 'history', 'History', 'What you received, sent and swapped, and a file for your taxes'],
      ['/app/find', 'find', 'Where is my money?', 'Something has not arrived? Search every network, or a transaction number'],
      ['/app/cleanup', 'clean', 'Clean up', 'Take back the SOL that sleeps in old token accounts, and sell small leftovers'],
      on.trade && ['/app/alerts', 'alerts', 'Alerts', 'A message when a price is reached or a bridge arrives'],
      on.news && ['/app/news', 'news', 'Crypto news', 'What the official channels say, live, crypto only'],
      on.track && ['/app/tracker', 'track', 'Wallet tracker', 'What any wallet gained on the tokens it bought, and its best buys'],
      on.trade && ['/app/pnl', 'gain', 'Gains and losses', 'What your trades in Fort Wallet earned or lost'],
      ['/app/networks', 'nets', 'Networks and tokens', 'Add a network or follow a token'],
      ['/app/wallets', 'wallets', 'Your wallets', 'Import a wallet you already have, and switch between them'],
    ]),
    g('protect', 'Protect your wallet', [
      ['/app/export', 'key', 'Back up &amp; export', 'Your 12 words: the only way back in if you forget your password'],
      on.vault && ['/app/vault', 'vault', 'Vault', 'Delays, limits and guardians for large amounts'],
      ['/app/settings', 'device', 'Devices and password', 'See where you are logged in, change your password, delete your account'],
      ['/app/settings#login-code', 'code', 'Login code', 'If you want: 6 digits from your phone when a new device logs in'],
      ['/app/permissions', 'hand', 'Token permissions', 'See and remove who can spend your tokens'],
      ['/score', 'score', 'Wallet test', 'A mark out of 100 for any wallet: the doors left open, and how to close them', 'site-only'],
      ['/app/quantum', 'quantum', 'Quantum check', 'Which of your keys are already visible, and a reserve address whose key is not'],
      ['/app/emergency', 'stop', 'Emergency', 'You signed something strange? Stop everything with one button'],
    ]),
    g('help', 'Help and community', [
      ['/faq', 'help', 'Questions and answers', 'Short answers to the most common questions', 'site-only'],
      on.earn && ['/app/rewards', 'earn', 'Share our fees', 'Your invite link, and your part of our swap fee each week'],
      ['/app/people', 'people', 'People and top wallets', 'The five best wallets of the last days, the people you follow, and your photo'],
      ['/app/chat', 'chat', 'Chat', 'Talk with other Fort Wallet users'],
      on.trade && !on.earn && ['/app#invite-card', 'gift', 'Invite friends', 'Five friends, and your swaps are free for good'],
    ]),
  ].filter((x) => x.list.length);
}
/** What anybody can open without an account, by need: the menu of the public pages, and the foot of every page. Each line: address, mark, name, a few words */
function site(on) {
  const g = (id, title, list) => ({ id, title, list: list.filter(Boolean) });
  return [
    g('trade', 'Trade', [
      on.market && ['/market', 'trade', 'Fort Trade', 'Charts with the faces of those who buy'],
      on.perps && ['/perps', 'perps', 'Fort Perps', 'Trade the rise or the fall'],
      on.opps && ['/opportunities', 'opps', 'Opportunities', 'What is left, once all is paid'],
    ]),
    g('create', 'Create', [
      on.launch && ['/launch', 'launch', 'Fort Launch', 'A token nobody can drain'],
      on.sale && ['/sale', 'sale', 'Fort Sale', 'Send ETH, tokens come back'],
      on.lock && ['/lock', 'lock', 'Token locker', 'Lock tokens, and prove it'],
    ]),
    g('tools', 'Tools', [
      ['/check', 'check', 'Token check', 'Is this token a trap?'],
      ['/score', 'score', 'Wallet test', 'How easy is your wallet to hack?'],
      ['/quantum', 'quantum', 'Quantum check', 'Is your public key already visible?'],
      on.track && ['/pnl', 'track', 'Wallet tracker', 'The gains of any wallet'],
      on.clean && ['/cleanup', 'clean', 'Sleeping SOL', 'SOL that sleeps in old accounts'],
      on.agent && ['/agents', 'agent', 'Agents', 'Your AI pays, from a pocket of its own'],
      on.tbot && ['/bots', 'tbot', 'Token bots', 'They buy and sell tokens by your rules. Pretend money first'],
    ]),
    g('explore', 'Explore', [
      on.world && ['/world', 'world', 'Fort City', 'Your wallet as a town, in 3D'],
      on.bet && ['/bet', 'bet', 'Fort Bet', 'What will the blockchain say?'],
      on.news && ['/news', 'news', 'Crypto news', 'What the official channels say, live, crypto only'],
    ]),
    g('learn', 'Learn', [
      ['/security', 'shield', 'Security', 'How the keys are kept, what was audited'],
      ['/fees', 'earn', 'Fees', 'Every price'],
      ['/faq', 'help', 'FAQ', 'Short answers to the most common questions'],
      ['/#extension', 'puzzle', 'Browser extension', 'Your wallet beside every site, on a computer'],
    ]),
  ].filter((x) => x.list.length);
}
/** The menu of the public pages: groups that open under their name; on a phone, everything at once in one sheet */
const siteNav = (on, current) =>
  site(on)
    .map((x) => {
      const here = x.list.some(([h]) => h === current);
      return `<div class="nv${here ? ' is-here' : ''}"><button class="nv-b" type="button" aria-expanded="false" aria-controls="nv-${x.id}">${x.title}<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><p class="nv-t">${x.title}</p><div class="nv-p" id="nv-${x.id}">${x.list.map(([h, m, n, w]) => `<a href="${h}"${h === current ? ' aria-current="page"' : ''}>${mark(m)}<span><strong>${n}</strong><small>${w}</small></span></a>`).join('')}</div></div>`;
    })
    .join('');
const cards = (list) =>
  `<ul class="need-list">${list.map(([href, ic, name, what, only]) => `<li${only ? ` class="${only}"` : ''}><a href="${href}">${mark(ic)}<span><strong>${name}</strong><small>${what}</small></span></a></li>`).join('')}</ul>`;

const topNav = (on, current) =>
  places(on)
    .map((p) => `<a href="${p.href}"${p.pages.includes(current) ? ' aria-current="page"' : ''}>${p.name}</a>`)
    .join('');
/** Phone: always under the thumb. What is "wide" is on the More page there, and highlights More. */
const tabBar = (on, current) => {
  const l = places(on);
  const hid = l.filter((p) => p.wide).flatMap((p) => p.pages);
  return `<nav class="tabbar" aria-label="Wallet sections">${l
    .filter((p) => !p.wide)
    .map(
      (p) =>
        `<a href="${p.href}"${p.pages.includes(current) || (p.name === 'More' && hid.includes(current)) ? ' aria-current="page"' : ''}>${icon(p.icon)}<span>${p.name}</span></a>`
    )
    .join('')}</nav>`;
};

/** The tabs of a section, on each of its pages. */
const tabs = (label, list, current) =>
  `<nav class="subnav" aria-label="${label}">${list.map(([href, name]) => `<a href="${href}"${href === current ? ' aria-current="page"' : ''}>${name}</a>`).join('')}</nav>`;
const moveTabs = (on, current) =>
  tabs(
    'Send or receive',
    [
      ['/app/send', 'Send'],
      ['/app/receive', 'Receive'],
      ['/app/request', 'Ask'],
      ...(on.pocket ? [['/app/pockets', 'Pockets']] : []),
      ...(on.pact ? [['/app/pacts', 'Pacts']] : []),
      ...(on.post ? [['/app/x', 'By tweet']] : []),
    ],
    current
  );
const tradeTabs = (current) =>
  tabs(
    'Buy or swap',
    [
      ['/app/buy', 'Buy / Sell'],
      ['/app/trade', 'Swap &amp; Bridge'],
      ['/app/gas', 'Get gas'],
    ],
    current
  );
const protectTabs = (on, current) =>
  tabs(
    'Protect your wallet',
    [
      ['/app/export', 'Back up &amp; export'],
      ...(on.vault ? [['/app/vault', 'Vault']] : []),
      ['/app/settings', 'Devices and password'],
      ['/app/permissions', 'Token permissions'],
      ['/app/quantum', 'Quantum check'],
      ['/app/emergency', 'Emergency'],
    ],
    current
  );

module.exports = { icon, mark, places, needs, site, siteNav, cards, topNav, tabBar, tabs, moveTabs, tradeTabs, protectTabs };
