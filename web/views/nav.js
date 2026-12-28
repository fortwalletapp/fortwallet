'use strict';
// Where everything is, in one place: the top menu, the bar at the bottom of a phone, the tabs of each section, and the page
// "What do you want to do?" (/app/menu) are all built from here, so that they always say the same words. The browser extension
// uses the same places and the same names (extension/src/panel.html).
const svg = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  wallet:
    '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17v3M4 7.5V17a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H6.5"/><path d="M16.5 13.5h.01"/>',
  sendrecv: '<path d="M8 19V5M4 9l4-4 4 4M16 5v14M12 15l4 4 4-4"/>',
  send: '<path d="M6 18L18 6M9 6h9v9"/>',
  receive: '<path d="M18 6L6 18M15 18H6V9"/>',
  at: '<circle cx="12" cy="12" r="3.7"/><path d="M15.7 8.3v5a2.4 2.4 0 0 0 4.8 0V12a8.5 8.5 0 1 0-3.5 6.9"/>',
  swap: '<path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>',
  buy: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>',
  sell: '<circle cx="12" cy="12" r="8.5"/><path d="M8 12h8"/>',
  bridge: '<path d="M3 17h18M5 17V9M19 17V9M5 9c2.5 5 11.5 5 14 0M9 17v-4.5M15 17v-4.5"/>',
  gas: '<path d="M12 3.5c3.5 4 5.5 6.8 5.5 9.7a5.5 5.5 0 0 1-11 0C6.5 10.3 8.5 7.5 12 3.5z"/>',
  link: '<path d="M9.5 14.5l5-5M11 6.5l1.6-1.6a4.6 4.6 0 0 1 6.5 6.5L17.5 13M13 17.5l-1.6 1.6a4.6 4.6 0 0 1-6.5-6.5L6.5 11"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  more: '<path d="M4 4.5h6v6H4zM14 4.5h6v6h-6zM4 14.5h6v6H4zM14 14.5h6v6h-6z"/>',
  discover: '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
  chart: '<path d="M4 19h16M5 15l4-5 4 3 6-8"/>',
  layers: '<path d="M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>',
  vault: '<rect x="4" y="4" width="16" height="15" rx="2"/><circle cx="12" cy="11.5" r="3.5"/><path d="M12 8v1.5M7 19v2M17 19v2"/>',
  device: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  hand: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  alarm: '<path d="M12 4l9 15.5H3zM12 10v4M12 17h.01"/>',
  chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.7 9.5a2.4 2.4 0 1 1 3.3 2.2c-.7.3-1 .8-1 1.6M12 16.5h.01"/>',
  gift: '<path d="M4 9h16v4H4zM5.5 13v7h13v-7M12 9v11M12 9c-5 0-5-5-2.5-5S12 9 12 9zM12 9c5 0 5-5 2.5-5S12 9 12 9z"/>',
  puzzle:
    '<path d="M9 5a2 2 0 1 1 4 0h4a1 1 0 0 1 1 1v4a2 2 0 1 1 0 4v4a1 1 0 0 1-1 1h-4a2 2 0 1 0-4 0H5a1 1 0 0 1-1-1v-4a2 2 0 1 0 0-4V6a1 1 0 0 1 1-1z"/>',
  phone:
    '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M10 8h.01M12 8h.01M14 8h.01M10 11h.01M12 11h.01M14 11h.01M10 14h.01M12 14h.01M14 14h.01M11 18h2"/>',
  history: '<path d="M4.5 9A8 8 0 1 1 4 13M4 5v4h4"/><path d="M12 8v4.5l3 2"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  ask: '<path d="M12 3v9M8.5 8.5L12 12l3.5-3.5"/><path d="M4 14v4.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V14"/>',
  out: '<path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/>',
  pocket: '<path d="M4.5 5.5h15v6.5a7.5 7.5 0 0 1-15 0z"/><path d="M12 9v5M9.8 12l2.2 2.2 2.2-2.2"/>',
  wallets:
    '<path d="M7 7V5.5A1.5 1.5 0 0 1 8.5 4H19a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 15h-1"/><rect x="3.5" y="8.5" width="14" height="11" rx="2"/><path d="M14 14h.01"/>',
};
const icon = (k) => svg(I[k]);

/** The places of the wallet. on: { trade, vault, apps, post } = what this server offers. */
function places(on) {
  return [
    { href: '/app', name: 'Wallet', icon: 'wallet', pages: ['/app'] },
    {
      href: '/app/send',
      name: 'Send / Receive',
      icon: 'sendrecv',
      pages: ['/app/send', '/app/receive', '/app/request', '/app/pockets', '/app/x'],
    },
    ...(on.trade ? [{ href: '/app/buy', name: 'Buy / Swap', icon: 'swap', pages: ['/app/buy', '/app/trade', '/app/gas'] }] : []),
    ...(on.apps ? [{ href: '/app/connect', name: 'Connect apps', icon: 'link', pages: ['/app/connect'] }] : []),
    {
      href: '/app/protect',
      name: 'Protect',
      icon: 'shield',
      pages: ['/app/protect', '/app/vault', '/app/export', '/app/settings', '/app/permissions', '/app/emergency'],
      wide: true,
    },
    {
      href: '/app/menu',
      name: 'More',
      icon: 'more',
      pages: [
        '/app/menu',
        '/app/history',
        '/app/find',
        '/app/discover',
        '/app/alerts',
        '/app/pnl',
        '/app/networks',
        '/app/wallets',
        '/app/chat',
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
        'Test version: put money aside for the wallets you choose, or take what is for you',
      ],
      on.post && ['/app/x', 'at', 'Send by tweet', 'Write a tweet with an amount and a name, your wallet does the rest'],
      on.post && ['/app/x#claims', 'gift', 'Claim money sent on X', 'Someone paid you with a tweet? It waits here for you'],
      on.trade && ['/app/trade', 'bridge', 'Move money to another network', 'A bridge: for example from Ethereum to Base, or to Solana'],
      on.trade && ['/app/gas', 'gas', 'Get gas', 'The coin that pays the network fees, when a token is stuck'],
    ]),
    g(
      'trade',
      'Buy and sell',
      on.trade
        ? [
            ['/app/buy', 'buy', 'Buy a token', 'Paste its address, or choose a stock token'],
            ['/app/buy?side=sell', 'sell', 'Sell a token', 'Turn a token you hold back into the coin of the network'],
            ['/app/trade', 'swap', 'Swap', 'Exchange one token for another'],
            ['/app/discover', 'discover', 'Discover', 'What people trade right now, after our safety check'],
          ]
        : []
    ),
    g('apps', 'Use other sites', [
      on.apps && ['/app/connect', 'link', 'Connect to external apps', 'Uniswap and other sites, with a QR code or a link'],
      ['/#extension', 'puzzle', 'Browser extension', 'Your wallet beside every site, on a computer', 'site-only'],
    ]),
    g('follow', 'Follow your money', [
      ['/app/history', 'history', 'History', 'What you received, sent and swapped, and a file for your taxes'],
      ['/app/find', 'search', 'Where is my money?', 'Something has not arrived? Search every network, or a transaction number'],
      on.trade && ['/app/alerts', 'bell', 'Alerts', 'A message when a price is reached or a bridge arrives'],
      on.trade && ['/app/pnl', 'chart', 'Gains and losses', 'What your trades in Fort Wallet earned or lost'],
      ['/app/networks', 'layers', 'Networks and tokens', 'Add a network or follow a token'],
      ['/app/wallets', 'wallets', 'Your wallets', 'Import a wallet you already have, and switch between them'],
    ]),
    g('protect', 'Protect your wallet', [
      ['/app/export', 'key', 'Back up &amp; export', 'Your 12 words: the only way back in if you forget your password'],
      on.vault && ['/app/vault', 'vault', 'Vault', 'Delays, limits and guardians for large amounts'],
      ['/app/settings', 'device', 'Devices and password', 'See where you are logged in, change your password, delete your account'],
      ['/app/settings#login-code', 'phone', 'Login code', 'If you want: 6 digits from your phone when a new device logs in'],
      ['/app/permissions', 'hand', 'Token permissions', 'See and remove who can spend your tokens'],
      ['/app/emergency', 'alarm', 'Emergency', 'You signed something strange? Stop everything with one button'],
    ]),
    g('help', 'Help and community', [
      ['/faq', 'help', 'Questions and answers', 'Short answers to the most common questions', 'site-only'],
      ['/app/chat', 'chat', 'Chat', 'Talk with other Fort Wallet users'],
      on.trade && ['/app#invite-card', 'gift', 'Invite friends', 'Five friends, and your swaps are free for good'],
    ]),
  ].filter((x) => x.list.length);
}
const cards = (list) =>
  `<ul class="need-list">${list.map(([href, ic, name, what, only]) => `<li${only ? ` class="${only}"` : ''}><a href="${href}"><span class="need-ic">${icon(ic)}</span><span><strong>${name}</strong><small>${what}</small></span></a></li>`).join('')}</ul>`;

const topNav = (on, current) =>
  places(on)
    .map((p) => `<a href="${p.href}"${p.pages.includes(current) ? ' aria-current="page"' : ''}>${p.name}</a>`)
    .join('');
/** Phone: always under the thumb. "Protect" is on the More page there, and highlights More. */
const tabBar = (on, current) => {
  const l = places(on);
  const hid = l.find((p) => p.wide);
  return `<nav class="tabbar" aria-label="Wallet sections">${l
    .filter((p) => !p.wide)
    .map(
      (p) =>
        `<a href="${p.href}"${p.pages.includes(current) || (p.name === 'More' && hid.pages.includes(current)) ? ' aria-current="page"' : ''}>${icon(p.icon)}<span>${p.name}</span></a>`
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
      ['/app/emergency', 'Emergency'],
    ],
    current
  );

module.exports = { icon, places, needs, cards, topNav, tabBar, moveTabs, tradeTabs, protectTabs };
