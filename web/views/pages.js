'use strict';
// Server-side page templates. Pages never contain user data: the account area fills itself
// from the API in the browser (with textContent), so nothing a user types is ever injected here.

const FONTS =
  'https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400&family=Inter:wght@400;500;600;700&family=Manrope:wght@500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap';

// Wallet and network icons (public/img/crypto, from web3icons). Names are fixed here, never taken from a request.
const WALLET_NAMES = { metamask: 'MetaMask', rabby: 'Rabby', phantom: 'Phantom', solflare: 'Solflare', blue: 'BlueWallet' };
const walletLogos = (...keys) =>
  `<div class="wallet-logos">${keys.map((k) => `<img src="/img/crypto/wallets/${k}.svg" alt="${WALLET_NAMES[k]}" title="${WALLET_NAMES[k]}" width="24" height="24">`).join('')}</div>`;
const NET_ROW = [
  ['robinhood', 'Robinhood Chain'],
  ['ethereum', 'Ethereum'],
  ['base', 'Base'],
  ['arbitrum-one', 'Arbitrum'],
  ['optimism', 'OP'],
  ['polygon', 'Polygon'],
  ['binance-smart-chain', 'BNB Chain'],
  ['solana', 'Solana'],
  ['bitcoin', 'Bitcoin'],
];
const netImg = (f, size = 18, cls = 'ico') =>
  `<img class="${cls}" src="/img/crypto/networks/${f}.svg" alt="" width="${size}" height="${size}">`;
const EVM_ICONS = `<span class="addr-label-ico" aria-hidden="true">${['robinhood', 'ethereum', 'base', 'arbitrum-one', 'optimism', 'polygon', 'binance-smart-chain'].map((f) => netImg(f, 14, '')).join('')}</span>`;
const networkIcons = () =>
  `<span class="net-row">${NET_ROW.map(([f, n]) => `<img src="/img/crypto/networks/${f}.svg" alt="${n}" title="${n}" width="22" height="22">`).join('')}</span>`;

// Versioned asset URLs: /js/app.js?v=<content hash>. After an update the browser fetches the new file at once
// (otherwise it could keep the old script for up to an hour next to the new page, and buttons would do nothing).
const fs = require('node:fs');
const nodePath = require('node:path');
const nodeCrypto = require('node:crypto');
const assetVer = new Map();
function v(url) {
  if (!assetVer.has(url)) {
    let h = 'dev';
    try {
      h = nodeCrypto
        .createHash('sha256')
        .update(fs.readFileSync(nodePath.join(__dirname, '..', 'public', url)))
        .digest('hex')
        .slice(0, 12);
    } catch {
      /* vendor file built later */
    }
    assetVer.set(url, h);
  }
  return `${url}?v=${assetVer.get(url)}`;
}

const I18N = require('../lib/i18n');
const Coin = require('../lib/coin');
// WalletConnect is on once the owner's project id is in .env (same test as server.js)
const NAV = require('./nav');
const has = () => ({
  trade: process.env.TRADE_ENABLED === '1',
  vault: !!process.env.VAULT_FACTORIES,
  apps: appsOn(),
  post: postOn(),
  pocket: pocketOn(),
}); // what this server offers
const pocketOn = () => {
  if (process.env.POCKETS_SOLANA && process.env.POCKETS_PAY_TO_SOLANA) return true;
  try {
    return Object.keys(JSON.parse(process.env.POCKETS || '{}') || {}).length > 0;
  } catch {
    return false;
  }
}; // the shared pockets (lib/pockets.js): a test version, for everyone
const pocketPrice = () => {
  const n = (v, d) => (v !== undefined && v !== '' && Number(v) >= 0 ? Number(v) : d);
  const usd = n(process.env.POCKETS_PRICE_USD, 4);
  const half = n(process.env.POCKETS_PRICE_TOKEN_USD, 2);
  return pocketOn() && usd > 0 ? { usd, half: half > 0 && half < usd ? half : null, off: Math.round((1 - half / usd) * 100) } : null;
}; // what opening one costs, in dollars; less in our own token
const pocketFee = () => {
  const p = pocketPrice();
  if (!p) return '';
  const c = Coin.live();
  const mine = c && c.chainId === 4663;
  return `    <div class="pt-row" role="row"><span role="cell">Open a shared pocket (test version)</span><span role="cell"><strong translate="no">$${p.usd}</strong></span></div>
${
  p.half
    ? `    <div class="pt-row" role="row"><span role="cell"><span>The same, paid in our own token</span> ${nt(mine ? `$${c.symbol}` : '$FORT')}</span><span role="cell"><strong>${mine ? `<span translate="no">$${p.half}</span>` : 'Coming soon'}</strong> <span class="stamp stamp-safe pt-off">${p.off}% less</span></span></div>
`
    : ''
}    <div class="pt-row" role="row"><span role="cell">Take money from a shared pocket</span><span role="cell"><strong>Free</strong></span></div>
`;
};
const postOn = () => {
  const c = require('../lib/xpay').settings();
  return c.clientId.length > 5 && c.clientSecret.length > 5;
}; // payments by tweet: once the owner's X keys are in .env (same test as lib/xpay)
const appsOn = () => /^[0-9a-f]{32}$/i.test(String(process.env.WALLETCONNECT_PROJECT_ID || '').trim());
// the language menu: English, Chinese, Spanish, Italian. The choice is kept in a cookie on this device (common.js)
const langMenu = (lang) =>
  `<label class="lang" translate="no"><span class="sr-only">Language</span><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg><select data-lang aria-label="Language">${I18N.LANGS.map(([c, n]) => `<option value="${c}" lang="${I18N.HTML_LANG[c]}"${c === lang ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`;
// The wallet in use, and the others one press away (public/js/walletmenu.js fills it: a page never holds a name or an address)
const walletBar = (narrow) =>
  `<div class="wrap${narrow ? ' narrow' : ''} w-bar" id="w-bar"><div class="w-box"><button class="w-pill" id="w-pill" type="button" aria-expanded="false" aria-controls="w-menu" hidden><img class="ident" id="w-ident" alt="" width="28" height="28"><span class="w-who"><span class="sr-only">Wallet in use:</span> <strong id="w-name"></strong><span class="mono" id="w-addr"></span></span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><div class="w-menu" id="w-menu" hidden></div></div><p class="w-other small" id="w-other" role="status" hidden></p></div>`;
function layout({
  title,
  description,
  body,
  user,
  area = 'site',
  scripts = [],
  current = '',
  lang = 'en',
  english = false,
  account = false,
}) {
  const link = (href, label) => `<a href="${href}"${current === href ? ' aria-current="page"' : ''}>${label}</a>`;
  const siteNav = `
    <nav class="nav" aria-label="Main menu">
      ${link('/security', 'Security')}${link('/fees', 'Fees')}${link('/faq', 'FAQ')}${link('/demo/', 'Demo')}<a href="/#extension">Extension</a>
    </nav>
    <div class="nav-actions">${langMenu(lang)}
      ${
        user
          ? `<a class="btn btn-safe btn-sm" href="/app">My wallet</a>`
          : `<a class="nav-login" href="/login">Log in</a><a class="btn btn-safe btn-sm" href="/signup">Open an account</a>`
      }
    </div>`;
  const appNav = `
    <nav class="nav" aria-label="Account">
      ${NAV.topNav(has(), current)}
    </nav>
    <div class="nav-actions">${langMenu(lang)}<a class="bell" href="/app/alerts" aria-label="Alerts"${current === '/app/alerts' ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/></svg><span class="bell-word">Alerts</span><span class="bell-n" id="bell-n" hidden></span></a><button class="btn btn-neutral btn-sm nav-out" type="button" data-action="logout">Log out</button></div>`;
  return `<!doctype html>
<html lang="${I18N.HTML_LANG[lang]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description || 'Fort Wallet: a self-custody crypto vault that holds large transfers, keeps your keys on your device, and always lets you out.'}">
<meta name="theme-color" content="#0B0D10">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Fort Wallet">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description || 'The self-custody crypto vault: keys on your device, every send checked before you sign, always a way out.'}">
<meta property="og:image" content="https://www.fortwallet.app/img/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://www.fortwallet.app/img/og.png">
<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">
<link rel="manifest" href="/site.webmanifest">${area === 'site' && current ? `\n${I18N.CODES.map((c) => `<link rel="alternate" hreflang="${I18N.HTML_LANG[c]}" href="https://www.fortwallet.app${current}?lang=${c}">`).join('')}` : ''}
<link rel="apple-touch-icon" href="/img/app-180.png">
<meta name="apple-mobile-web-app-title" content="Fort Wallet">
<script src="${v('/js/embed.js')}"></script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS}">
<link rel="stylesheet" href="${v('/css/site.css')}">
</head>
<body class="area-${area}">
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <div class="wrap top-row">
    <a class="brand" href="${area === 'app' ? '/app' : '/'}" aria-label="Fort Wallet home">
      <img src="/img/logo.svg" alt="" width="34" height="34"><span>Fort Wallet</span>
    </a>
    ${area === 'app' ? '' : '<button class="menu-btn" type="button" aria-expanded="false" aria-controls="menu" data-action="menu">Menu</button>'}
    <div class="menu" id="menu">${area === 'app' ? appNav : siteNav}</div>
  </div>
</header>
<main id="main">
${english && lang !== 'en' ? '<div class="wrap narrow"><p class="note-box small">This legal text exists in English only.</p></div>' : ''}${area === 'app' && user && !account ? walletBar(/<div class="wrap narrow/.test(body)) : ''}
${body}
${area === 'app' ? '' : `<p class="embed-only embed-lang">${langMenu(lang)}</p>`}</main>
<footer class="foot">
  <div class="wrap foot-grid">
    <div>
      <a class="brand" href="/"><img src="/img/logo.svg" alt="" width="28" height="28"><span>Fort Wallet</span></a>
      <p class="muted small">A self-custody crypto vault. Your keys are created and kept on your device.</p>
    </div>
    <div class="foot-links">
      <a href="/security">Security</a><a href="/fees">Fees</a><a href="/faq">FAQ</a><a href="/demo/">Demo</a><a href="/#extension">Browser extension</a>${Coin.view() ? '<a href="/#utility">What our token is for</a>' : ''}${source() ? `<a href="${source()}" target="_blank" rel="noopener noreferrer">Source code</a>` : ''}
    </div>
    <div class="foot-links">
      <a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/recover">Recover an account</a>
    </div>
  </div>
  <div class="wrap foot-note">
    <p class="small muted">Fort Wallet is new. Its vault contracts were audited by Claude (Anthropic) in two rounds, with every finding fixed; a professional audit firm is still planned.${postOn() ? ' The contracts of the payments by tweet were audited by the AI Claude Opus 5.6 at its maximum effort, not by an independent company.' : ''} Start with amounts you can afford to lose. Nothing on this site is financial advice.</p>
  </div>
</footer>
${area === 'app' && user ? NAV.tabBar(has(), current) : ''}
${lang !== 'en' ? `<script src="/lang/${lang}.js?v=${I18N.FILE[lang].v}"></script><script src="${v('/js/i18n.js')}"></script>\n` : ''}<script src="${v('/js/common.js')}"></script>
${
  area === 'app' && user
    ? `<script src="${v('/js/keybox.js')}"></script>${account ? '' : `<script src="${v('/js/walletmenu.js')}"></script>`}
`
    : ''
}${scripts.map((s) => `<script src="${v(s)}"></script>`).join('\n')}
</body>
</html>`;
}

const ICON = {
  hold: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  key: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/></svg>',
  exit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/></svg>',
  shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/></svg>',
  people:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M15 14.5c3 0 6 2 6 5.5"/></svg>',
  limit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18h16M6 18V9M12 18V5M18 18v-6"/></svg>',
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 14.5l5-5M11 6.5l1.6-1.6a4.6 4.6 0 0 1 6.5 6.5L17.5 13M13 17.5l-1.6 1.6a4.6 4.6 0 0 1-6.5-6.5L6.5 11"/></svg>',
  // puzzle piece: the usual sign for a browser extension (Lucide, ISC licence)
  puzzle:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.44 7.85c-.05.32.06.65.29.88l1.57 1.57c.47.47.7 1.09.7 1.7s-.23 1.24-.7 1.71l-1.61 1.61a.98.98 0 0 1-.84.27c-.47-.07-.8-.48-.97-.92a2.5 2.5 0 1 0-3.21 3.21c.45.17.86.5.93.97a.98.98 0 0 1-.28.84l-1.61 1.61a2.4 2.4 0 0 1-3.4 0l-1.57-1.57a1.03 1.03 0 0 0-.88-.29c-.49.07-.84.5-1.02.97a2.5 2.5 0 1 1-3.24-3.24c.46-.18.9-.53.97-1.02a1.03 1.03 0 0 0-.29-.88L2.7 13.7a2.4 2.4 0 0 1 0-3.4L4.23 8.77c.24-.24.58-.35.92-.3.51.07.88.53 1.07 1.01a2.5 2.5 0 1 0 3.26-3.26c-.48-.2-.93-.56-1.01-1.07-.05-.34.06-.68.3-.92L10.3 2.7a2.4 2.4 0 0 1 3.4 0l1.57 1.57c.23.23.56.34.88.29.49-.07.84-.5 1.02-.97a2.5 2.5 0 1 1 3.24 3.24c-.46.18-.9.53-.97 1.02Z"/></svg>',
};

// the everyday tools shown on the home page, in the words of the guide of the first visit (public/js/tour.js: same sentences, same translations)
const everyday = () =>
  [
    [
      'ask',
      'Ask for money with a link',
      'A friend owes you 20 dollars, or you share a bill? Send a link or a QR code. They pay in a few presses, from Fort Wallet or any other wallet, and you see who has paid.',
    ],
    has().post && [
      'gas',
      'No coin for the network fee? Pay it in dollars',
      'You have USDC or USDG but no ETH: Fort Wallet pays the network for you, and takes the fee in the same dollars, usually a few cents. Everywhere but BNB Chain and Solana.',
    ],
    [
      'phone',
      'A second lock, if you want one',
      '6 digits from your phone, the first time a device logs in: a stolen password is then not enough. It is free, and the choice is yours.',
    ],
    [
      'history',
      'Everything that moved, in one list',
      'What you received, sent and swapped, with names and the value in dollars that day. One press makes the file for your taxes.',
    ],
    [
      'search',
      'Where is my money?',
      'Paste a transaction number, or search your address on about 60 networks: Fort Wallet says where the money is, in plain words.',
    ],
    has().trade && [
      'bell',
      'A message when it matters',
      has().post
        ? 'A price is reached, a bridge arrives, a tweet waits for your confirmation: you know it at once, in your browser or on Telegram.'
        : 'A price is reached or a bridge arrives: you know it at once, in your browser or on Telegram.',
    ],
  ].filter(Boolean);

const P = {};

// Browser extension store links. Edge is published (official Microsoft Edge Add-ons page, built in); EXT_EDGE_URL can override it,
// and EXT_CHROME_URL / EXT_FIREFOX_URL switch on the other buttons once those stores publish it.
// The public code, once it is online: SOURCE_URL=https://github.com/<name>/<repository> in web/.env. A link at the bottom of each page, and the
// Security page and the FAQ say that anyone can read it. Nothing while it is empty.
const source = () =>
  (/^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.exec(
    String(process.env.SOURCE_URL || '')
      .trim()
      .replace(/\/+$/, '')
  ) || [''])[0];
const EDGE_STORE_URL = 'https://microsoftedge.microsoft.com/addons/detail/fort-wallet/fiekojmpjdeaopllobmbjjfojehjkjmd';
const storeUrl = (v) => (/^https:\/\/[^\s"'<>]+$/.test(v || '') ? v : '');
const EXT = [
  // [browser, store link, store name, label while not published]
  ['Edge', storeUrl(process.env.EXT_EDGE_URL) || EDGE_STORE_URL, 'Microsoft Edge Add-ons', 'Coming soon'],
  ['Chrome', storeUrl(process.env.EXT_CHROME_URL), 'Chrome Web Store', 'In review'],
  ['Firefox', storeUrl(process.env.EXT_FIREFOX_URL), 'Firefox Add-ons', 'In development'],
];
const LOGO = { Chrome: 'chrome.svg', Edge: 'edge.svg' }; // the logos of these browsers, unchanged: they belong to Google and Microsoft, and only say which store a button opens
const extButtons = () =>
  EXT.map(([name, url, store, soon]) =>
    url
      ? `<a class="btn ext-btn ext-live" href="${url}" target="_blank" rel="noopener noreferrer" data-store="${name.toLowerCase()}">${LOGO[name] ? `<img src="/img/stores/${LOGO[name]}" width="30" height="30" alt="">` : ICON.puzzle}<span>Add to ${name}<small>${store} · Free</small></span></a>`
      : `<span class="btn ext-btn ext-soon" aria-disabled="true" data-store="${name.toLowerCase()}">${LOGO[name] ? `<img src="/img/stores/${LOGO[name]}" width="22" height="22" alt="">` : ''}${name}<small>${soon}</small></span>`
  ).join('');
// the home page banner: the first published store
const extHero = () => {
  const live = EXT.find(([, url]) => url);
  if (!live) return '';
  const [name, url, store] = live;
  return `
      <a class="ext-hero" id="hero-ext" href="${url}" target="_blank" rel="noopener noreferrer">
        <span class="ext-hero-ic">${ICON.puzzle}</span>
        <span class="ext-hero-txt"><span class="ext-hero-tag">New · Browser extension</span><strong>Fort Wallet for Microsoft ${name}</strong><span class="ext-hero-sub">Free on ${store}. Fort Check on every website you visit.</span></span>
        <span class="ext-hero-go">Get the extension <span aria-hidden="true">↗</span></span>
      </a>`;
};

// "Connect to external apps": the same banner on the home page and in the wallet
const appsHero = (id, href) =>
  appsOn()
    ? `
      <a class="ext-hero apps-hero" id="${id}" href="${href}">
        <span class="ext-hero-ic">${ICON.link}</span>
        <span class="ext-hero-txt"><strong>Connect to external apps</strong><span class="ext-hero-sub">Use your wallet on Uniswap and other sites that offer WalletConnect. Fort Check reads every request before you sign.</span></span>
        <span class="ext-hero-go"><span class="go-word">Connect an app</span> <span aria-hidden="true">→</span></span>
      </a>`
    : '';

// how many networks: the nine everybody has, and those added in one click (lib/networks.json)
const MORE_NETS = require('../lib/networks.json');
const NET_TOTAL = 9 + MORE_NETS.length;
const SHOWN = ['avalanche', 'hyperevm', 'linea', 'monad', 'sonic', 'zksync-era', 'mantle', 'berachain', 'celo', 'sei', 'xdc', 'pulsechain'];
const moreChips = () => {
  const l = SHOWN.map((k) => MORE_NETS.find((n) => n.key === k)).filter((n) => n && n.icon);
  return `${l.map((n) => `<li><img src="${v(`/img/crypto/networks/${n.icon}.svg`)}" alt="" width="22" height="22" loading="lazy">${n.name}</li>`).join('')}<li class="net-chip-more">+ ${MORE_NETS.length - l.length} more</li>`;
};
const mainChips = () =>
  [
    ['robinhood', 'Robinhood Chain'],
    ['ethereum', 'Ethereum'],
    ['bitcoin', 'Bitcoin'],
    ['solana', 'Solana'],
    ['binance-smart-chain', 'BNB Chain'],
    ['base', 'Base'],
    ['arbitrum-one', 'Arbitrum'],
    ['polygon', 'Polygon'],
    ['optimism', 'OP Mainnet'],
  ]
    .map(([f, n]) => `<li><img src="${v(`/img/crypto/networks/${f}.svg`)}" alt="" width="22" height="22" loading="lazy">${n}</li>`)
    .join('');

// The platform's own token (lib/coin.js). Nothing until its owner declares it on the server; then "coming soon", its address, and the lock of the team's tokens.
// Numbers and names are apart from the sentences, so that the sentences can be translated.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nt = (s, cls = '') => `<span${cls ? ` class="${cls}"` : ''} translate="no">${esc(s)}</span>`;
const at = (t, time) =>
  `<time datetime="${new Date(t).toISOString()}" data-day${time ? '="time"' : ''} translate="no">${new Date(t).toLocaleDateString('en-GB', { timeZone: 'UTC', dateStyle: 'long' })}</time>`;
const Holder = require('../lib/holder');
const pct = (n) => (n === null ? '' : ` (${n < 0.01 ? '<0.01' : +n.toFixed(2)}%)`);
const TOKEN_LINKS = {
  4663: ['https://dexscreener.com/robinhood/', 'https://robinhoodchain.blockscout.com/token/'],
  501: ['https://dexscreener.com/solana/', 'https://solscan.io/token/'],
  8453: ['https://dexscreener.com/base/', 'https://basescan.org/token/'],
  1: ['https://dexscreener.com/ethereum/', 'https://etherscan.io/token/'],
  56: ['https://dexscreener.com/bsc/', 'https://bscscan.com/token/'],
};
const out = (href, text, cls = 'btn btn-neutral') =>
  `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
/** one line at the very top of the home page */
function tokenBar() {
  const c = Coin.view();
  if (!c || c.state !== 'live') return '';
  const a = c.address;
  return `<div class="tk-bar"><div class="wrap"><a href="#token"><strong translate="no">$${esc(c.symbol)}</strong> <span>is live on</span> ${nt(c.network)}</a><span class="tk-bar-ca"><span class="small muted">CA</span> <span class="mono" translate="no">${esc(`${a.slice(0, 6)}…${a.slice(-4)}`)}</span> <button type="button" class="btn btn-sm btn-neutral" data-copy="#token-ca">Copy the address</button></span></div></div>`;
}
function tokenBand() {
  const c = Coin.view();
  if (!c) return '';
  if (c.state === 'soon')
    return `<section class="band tk-band" id="token"><div class="wrap narrow">
    <p class="eyebrow">Our token</p>
    <h2>The Fort Wallet token is coming</h2>
    ${c.when ? `<p class="tk-when"><span>Planned for</span> ${at(c.when, true)}</p>` : ''}
    <p class="muted">It will be created on Robinhood Chain. Its address will be published here first. Until you see it on this page, any token that uses our name is a fake.</p>
    <p><a href="#utility">See what it will be for</a></p>
    <p class="small muted">Nobody from Fort Wallet will ever send you its address in a private message, or ask you for money before the launch.</p>
  </div></section>
`;
  const [chart, scan] = TOKEN_LINKS[c.chainId] || [null, null];
  const amount = (raw) => `${Coin.whole(raw, c.decimals)} ${c.symbol}`;
  const locks = c.locks
    .map(
      (l) => `<li class="tk-lock">
          <strong>${l.ended ? 'This lock has ended' : "The team's tokens are locked"}</strong>
          <dl class="sw-details"><div><dt>Amount</dt><dd>${nt(`${amount(l.amount)}${pct(l.share)}`)}</dd></div><div><dt>Until</dt><dd>${l.forever ? '<span>For ever</span>' : at(l.until)}</dd></div><div><dt>Kept by</dt><dd>${nt(l.by)}</dd></div></dl>
          <p class="small muted">${l.typed ? 'Amount and date given by the team: check them on the proof.' : 'Read on the network, and checked again every ten minutes.'}</p>
          ${out(l.url, 'See the proof', 'btn btn-neutral btn-sm')}
        </li>`
    )
    .join('');
  return `<section class="band tk-band" id="token"><div class="wrap ${locks ? 'two-col' : 'narrow'}">
    <div>
      <p class="eyebrow">Our token</p>
      <h2>${nt(`${c.name === c.symbol ? '' : `${c.name} `}$${c.symbol}`)}</h2>
      <p class="muted">The token of Fort Wallet is live. This is its only official address. Copies appear within minutes: compare every character before you buy.</p>
      <div class="tk-ca"><span class="small"><span>Contract address (CA) on</span> ${nt(c.network)}</span><code id="token-ca" translate="no">${esc(c.address)}</code><button type="button" class="btn btn-safe" data-copy="#token-ca">Copy the address</button></div>
      <div class="cta-row">${has().trade ? '<a class="btn btn-safe" href="/app/token">Buy it in Fort Wallet</a>' : ''}${chart ? out(chart + c.address, 'Chart') : ''}${scan ? out(scan + c.address, 'Explorer', 'btn btn-ghost') : ''}</div>
      <dl class="sw-details tk-facts"><div><dt>Total supply</dt><dd>${nt(amount(c.supply))}</dd></div>${c.chainId === 4663 && pocketPrice() && pocketPrice().half ? `<div><dt>Opening a shared pocket, paid with it</dt><dd><span>${nt(`$${pocketPrice().half}`)} <span>instead of</span> ${nt(`$${pocketPrice().usd}`)}</span> <span class="stamp stamp-safe pt-off">${pocketPrice().off}% less</span></dd></div>` : ''}${c.steps ? `<div><dt>Fort Wallet fee on swaps, if you hold it</dt><dd><a href="#utility">${nt(`${+(c.steps[0].fee * 100).toFixed(2)}% → ${+(c.steps[c.steps.length - 1].fee * 100).toFixed(2)}%`)}</a></dd></div>` : ''}</dl>
      <p class="small muted">A new token can lose all its value within minutes: never put in more than you can lose. This is information, not financial advice. You do not need this token to use Fort Wallet. Nobody from Fort Wallet will ever send you its address in a private message.</p>
    </div>
    ${locks ? `<ul class="tk-locks">${locks}</ul>` : ''}
  </div></section>
`;
}
/** What the token is for: half the price of what is paid with it, and the steps of the fee on swaps. Shown before the launch too, as announced. The 0.25% of our providers is always
 *  said next to our own fee: nobody can avoid it, whatever they hold */
const PROVIDERS = 0.25;
const pc = (n) => `${+n.toFixed(2)}%`;
const beside = () => `<small class="muted pt-more">+ ${pc(PROVIDERS)} <span>for our providers</span></small>`;
function tokenUse() {
  const c = Coin.view();
  if (!c) return '';
  const soon = c.state === 'soon';
  const name = `$${soon ? 'FORT' : c.symbol}`;
  const p = (soon || c.chainId === 4663) && pocketPrice() && pocketPrice().half ? pocketPrice() : null;
  const steps = soon ? Holder.TIERS : c.steps;
  if (!p && !steps) return '';
  const row = (hold, fee) =>
    `<tr${fee ? '' : ' class="tk-free"'}><th scope="row">${hold}</th><td><strong>${pc(fee * 100)}</strong></td><td>${pc(PROVIDERS)}</td><td>${pc(fee * 100 + PROVIDERS)}</td></tr>`;
  return `<section class="band tk-use" id="utility"><div class="wrap">
    <p class="eyebrow">Our token</p>
    <h2 class="section-title">${nt(name)} <span>and what it is for</span></h2>
    ${soon ? '<p class="muted">All of this starts with the launch of the token.</p>' : ''}
    <div class="tk-use-grid">
      ${p ? `<article class="card tk-half"><span class="stamp stamp-safe">${soon ? 'At the launch' : 'Live'}</span><h3>Always half the price</h3><p class="tk-price"><s class="muted">${nt(`$${p.usd}`)}</s> <strong>${nt(`$${p.half}`)}</strong></p><p>What Fort Wallet sells costs ${p.off}% less, always, when you pay for it with our token.</p><p class="muted">Today it is the opening of a shared pocket, on Robinhood Chain. The amount follows the price of the token at that moment, and you see it before you sign.</p></article>` : ''}
      ${
        steps
          ? `<article class="card tk-steps"><span class="stamp stamp-safe">${soon ? 'At the launch' : 'Live'}</span><h3>The more you hold, the less you pay on swaps</h3>
        <div class="tk-scroll"><table><thead><tr><th scope="col">You hold</th><th scope="col">Fort Wallet fee</th><th scope="col">Our providers</th><th scope="col">In all</th></tr></thead><tbody>${row('<span>Nothing</span>', 0.005)}${steps.map((t) => row(nt(t.min.toLocaleString('en-US')), t.fee)).join('')}</tbody></table></div>
        <p class="small muted">Hold it for 24 hours in your Fort Wallet address or your Fort Vault: nothing to lock, nothing to sign.</p></article>`
          : ''
      }
    </div>
    <p class="note-box small">The ${pc(PROVIDERS)} goes to our providers, who find the route of each swap (LI.FI). It cannot be avoided, even when the Fort Wallet fee is 0%. The network fee and the fees of the exchanges used come on top, as everywhere. All of it is shown before you sign.</p>
    <p class="small muted">You do not need this token to use Fort Wallet. A new token can lose all its value: this is information, not financial advice.</p>
  </div></section>
`;
}
P.home = (user) => ({
  title: 'Fort Wallet · The self-custody crypto vault',
  current: '/',
  scripts: ['/js/tour.js', '/js/home.js'],
  body: `${tokenBar()}
<section class="hero" data-on="${Object.entries({ ...has(), user: !!user })
    .filter(([, yes]) => yes)
    .map(([k]) => k)
    .join(' ')}">
  <div class="wrap hero-grid">
    <div>
      <p class="eyebrow">Self-custody crypto vault</p>
      <h1>Built like a <em>fort</em>.<br>Trades like a wallet.</h1>
      <p class="lede">Send, receive and hold on ${NET_TOTAL} networks, and buy tokens on most of them. Any other EVM network can be added by hand. Every transfer is checked before you sign. Your keys are created on your own device, and you can always take them elsewhere.</p>
      <div class="cta-row">
        <a class="btn btn-safe" href="/signup">Open an account</a>
        <a class="btn btn-neutral" href="/login" id="hero-login">Log in</a>
        <a class="btn btn-ghost" href="/demo/">Try the demo</a>
      </div>
      ${appsHero('hero-apps', user ? '/app/connect' : '#apps')}
      ${extHero()}
      <p class="small muted hero-login-note">Already have an account? <a href="/login">Log in</a> with your email or username. New here? <a href="#" data-action="tour">Take the 1-minute tour</a>.</p>
      <ul class="facts">
        <li><span>Who holds your keys</span><strong>Only you</strong></li>
        <li><span>What we can see</span><strong>Your public address</strong></li>
        <li><span>Networks</span><strong>${networkIcons()}<span class="net-names">${NET_TOTAL} networks, and any EVM network added by hand</span></strong></li>
      </ul>
    </div>
    <div class="hero-mark" aria-hidden="true"><img src="/img/logo.svg" alt="" width="320" height="320"></div>
  </div>
</section>

${tokenBand()}${tokenUse()}${
    postOn()
      ? `<section class="band" id="tweet">
  <div class="wrap two-col">
    <div>
      <p class="eyebrow">New</p>
      <h2>Send crypto with a tweet</h2>
      <p class="muted">Mention @fortwalletapp, say how much and to whom. The money goes straight to their wallet. No wallet yet? It waits for them.</p>
      <p class="x-sample mono" translate="no">@fortwalletapp send 5 USDC to @friend</p>
      <div class="cta-row"><a class="btn btn-safe" id="tweet-go" href="${user ? '/app/x' : '/signup'}">${user ? 'Send by tweet' : 'Open an account'}</a></div>
      <p class="small muted">Beta: audited by the AI Claude Opus 5.6 at its maximum effort, not by an independent company. Amounts are limited.</p>
    </div>
    <ol class="steps">
      <li><strong>Link your X account.</strong> Read only: Fort Wallet can never tweet for you.</li>
      <li><strong>Write your tweet.</strong> In your language and in your own words, or as an answer to someone.</li>
      <li><strong>Confirm in your wallet.</strong> Or let clear tweets pay by themselves, within limits you set and at your own risk.</li>
    </ol>
  </div>
</section>

`
      : ''
  }<section class="band band-alt" id="movers" hidden>
  <div class="wrap">
    <p class="eyebrow">Last 24 hours</p>
    <h2>Top 3 performers right now</h2>
    <div class="grid3" id="movers-list"></div>
    <p class="small muted">Among the 250 largest coins with at least $1M traded in a day, on the networks of Fort Wallet. A past rise says nothing about what comes next: this is information, not advice. <span id="movers-at"></span> Data from <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">CoinGecko</a>.</p>
  </div>
</section>

<section class="band" id="networks-home">
  <div class="wrap">
    <p class="eyebrow">Networks</p>
    <h2><span id="net-total">${NET_TOTAL}</span> networks, one wallet</h2>
    <p class="muted">Ready from the first minute:</p>
    <ul class="net-chips">${mainChips()}</ul>
    <p class="muted">${MORE_NETS.length} more, added in one click:</p>
    <ul class="net-chips">${moreChips()}</ul>
    <p class="muted">Yours is not there? Add any EVM network by hand with its network address (RPC URL). You can hold, send and receive on it, and buy tokens when it has a compatible exchange.</p>
  </div>
</section>

<section class="band band-alt" id="everyday">
  <div class="wrap">
    <p class="eyebrow">New</p>
    <h2 class="section-title">Small tools for every day</h2>
    <div class="grid3">
      ${everyday()
        .map(
          ([icon, title, text]) =>
            `<article class="card"><div class="icon">${NAV.icon(icon)}</div><h3>${title}</h3><p>${text}</p></article>`
        )
        .join('\n      ')}
    </div>
  </div>
</section>

${
  appsOn()
    ? `<section class="band" id="apps">
  <div class="wrap two-col">
    <div>
      <p class="eyebrow">External apps</p>
      <h2>Use Fort Wallet on other sites</h2>
      <p class="muted">Exchanges, games, marketplaces: any site that offers WalletConnect can ask your wallet for a signature. Your keys stay with you, and nothing is signed without your approval.</p>
      <div class="cta-row"><a class="btn btn-safe" id="apps-go" href="/app/connect">Connect an app</a>${user ? '' : '<a class="btn btn-neutral" href="/signup">Open an account</a>'}</div>
    </div>
    <ol class="steps">
      <li><strong>On the other site,</strong> press "Connect wallet" and choose WalletConnect. A QR code appears.</li>
      <li><strong>In Fort Wallet,</strong> open "Connect apps" and scan the code, or paste its link.</li>
      <li><strong>Read, then approve.</strong> Fort Check explains each request before you sign.</li>
    </ol>
  </div>
</section>

`
    : ''
}<section class="band band-alt">
  <div class="wrap">
    <h2 class="section-title">Three walls between your money and a thief</h2>
    <div class="grid3">
      <article class="card">
        <div class="icon">${ICON.hold}</div>
        <h3>Large transfers wait</h3>
        <p>You pick an amount and a waiting time. Anything above it is held, and you can cancel it. A stolen phone or a fake website no longer means instant loss.</p>
      </article>
      <article class="card">
        <div class="icon">${ICON.key}</div>
        <h3>Your keys never leave you</h3>
        <p>Your wallet is created on your device and locked with your password before anything is saved. We store a sealed file we cannot open.</p>
      </article>
      <article class="card">
        <div class="icon">${ICON.exit}</div>
        <h3>There is always a way out</h3>
        <p>Your 12-word recovery phrase works in any standard wallet. Even if Fort Wallet disappeared tomorrow, your money would not.</p>
      </article>
    </div>
  </div>
</section>

<section class="band">
  <div class="wrap two-col">
    <div>
      <p class="eyebrow">Fort Check</p>
      <h2>Every send is checked before you sign</h2>
      <p class="muted">Most losses are not hacks. They are one wrong character, a copied look-alike address, or tokens sent to a contract. Fort Check stops these before they leave your wallet.</p>
      <a class="btn btn-neutral" href="/security">How it protects you</a>
    </div>
    <ul class="checks checks-demo">
      <li class="ck-block"><strong>Address typo caught.</strong> A mistyped capital letter breaks the address checksum: blocked.</li>
      <li class="ck-danger"><strong>Look-alike address.</strong> Same first and last characters as someone you paid before, but different in the middle: you must confirm.</li>
      <li class="ck-block"><strong>Token sent to its own contract.</strong> A classic way to lose USDC forever: blocked.</li>
      <li class="ck-warn"><strong>New recipient.</strong> First time? You type the last 4 characters to prove you checked.</li>
      <li class="ck-ok"><strong>Live simulation.</strong> The transfer is run on the network first, so you see the result before signing.</li>
    </ul>
  </div>
</section>

<section class="band band-alt">
  <div class="wrap">
    <h2 class="section-title">What you get, compared with a typical hot wallet</h2>
    <div class="compare" role="table" aria-label="Comparison">
      <div class="cmp-row cmp-head" role="row"><span role="columnheader"></span><span role="columnheader">Typical hot wallet</span><span role="columnheader">Fort Wallet</span></div>
      <div class="cmp-row" role="row"><span role="cell">Keys created and kept on your device</span><span role="cell">Yes</span><span role="cell"><strong>Yes</strong></span></div>
      <div class="cmp-row" role="row"><span role="cell">Log in from any device without a seed phrase</span><span role="cell">Rarely</span><span role="cell"><strong>Yes</strong>, sealed backup only you can open</span></div>
      <div class="cmp-row" role="row"><span role="cell">Look-alike address and typo protection on every send</span><span role="cell">Partial</span><span role="cell"><strong>Yes</strong>, Fort Check</span></div>
      <div class="cmp-row" role="row"><span role="cell">EVM networks and Solana in one account</span><span role="cell">Varies</span><span role="cell"><strong>Yes</strong>, a dedicated key for each</span></div>
      <div class="cmp-row" role="row"><span role="cell">Devices list and remote log-out</span><span role="cell">Rarely</span><span role="cell"><strong>Yes</strong></span></div>
      <div class="cmp-row" role="row"><span role="cell">Holds on large transfers, guardians, emergency key</span><span role="cell">No</span><span role="cell"><strong>Yes</strong>, with the Fort Vault</span></div>
    </div>
  </div>
</section>

<section class="band">
  <div class="wrap two-col">
    <div>
      <p class="eyebrow">How it works</p>
      <h2>Open an account in two minutes</h2>
      <p class="muted">No documents, no recovery phrase typed into a website. Just an email or a username, and a strong password.</p>
    </div>
    <ol class="steps">
      <li><strong>Create your account.</strong> Your browser creates a brand-new wallet and locks it with your password.</li>
      <li><strong>Write down 12 words.</strong> They are your master key. We show them once, on your screen only.</li>
      <li><strong>Send and receive.</strong> On ${NET_TOTAL} networks, Bitcoin and Solana included, with Fort Check on every transfer.</li>
    </ol>
  </div>
</section>

<section class="band band-alt">
  <div class="wrap">
    <h2 class="section-title">Honest about where we are</h2>
    <div class="status-list">
      <div class="status-row"><span class="stamp stamp-safe">Live</span><div><strong>Accounts and wallets</strong><p class="muted">EVM, Solana and Bitcoin wallets created on your device, sealed backup, recovery phrase, export to MetaMask, Rabby, Phantom or BlueWallet.</p></div></div>
      <div class="status-row"><span class="stamp stamp-safe">Live</span><div><strong>Send and receive with Fort Check</strong><p class="muted">Coins and tokens on every EVM network and on Solana, and bitcoin, with live balances, QR codes and every send checked before signing.</p></div></div>
      <div class="status-row"><span class="stamp stamp-safe">Live</span><div><strong>Swap and bridge</strong><p class="muted">Online and working: best routes across exchanges and bridges, Robinhood Chain to Solana included, and straight to a network's own exchange where no route exists, always to your own wallet, with Fort Check on every route.</p></div></div>
${
  postOn()
    ? `      <div class="status-row"><span class="stamp stamp-neutral">Beta</span><div><strong>Payments by tweet</strong><p class="muted">Working, with low limits. Its contracts were audited by the AI Claude Opus 5.6 at its maximum effort, not by an independent company.</p></div></div>
`
    : ''
}      <div class="status-row"><span class="stamp stamp-safe">Live</span><div><strong>Vault protections</strong><p class="muted">Holds on large transfers, daily limits, trusted addresses, guardians and the emergency key, on the test network and on real networks.</p></div></div>
      <div class="status-row"><span class="stamp stamp-safe">Audited</span><div><strong>Security of the vault</strong><p class="muted">Audited by Claude (Anthropic) in two rounds. Corrections were made after each round: the second audit found the smart contracts solid, and all of its findings were then fixed and covered by tests. A review by a professional audit firm is still planned. Start with small amounts.</p></div></div>
      <div class="status-row"><span class="stamp stamp-safe">AI audit</span><div><strong>The whole project</strong><p class="muted">On 26 December 2026, the AI Claude Opus 5.6 audited the contracts, the server, the pages and the extension, at its maximum effort. Every fault it found in our code was corrected, each with its own test. No independent company has audited Fort Wallet yet.</p></div></div>
    </div>
  </div>
</section>

<section class="band" id="extension">
  <div class="wrap two-col">
    <div>
      <p class="eyebrow">Browser extension</p>
      <h2>Fort Wallet in your browser</h2>
      <p class="muted">A free browser extension, like MetaMask or Phantom: your wallet in a side panel, and dApps on Robinhood Chain, Ethereum and Solana with Fort Check reviewing every request before you sign. <strong class="ext-now">Available now on Microsoft Edge.</strong> The Chrome version is in review.</p>
      <div class="cta-row ext-row">${extButtons()}</div>
      <p class="small muted">Only install it from the official Chrome Web Store, Microsoft Edge Add-ons or Firefox Add-ons pages linked here.</p>
    </div>
    <ul class="checks checks-demo">
      <li class="ck-ok"><strong>Connect to any dApp.</strong> Works where MetaMask and Phantom work.</li>
      <li class="ck-ok"><strong>Fort Check on every signature.</strong> Transfers, approvals and messages are explained in plain English.</li>
      <li class="ck-ok"><strong>Same account.</strong> Your keys stay sealed with your password, on your device.</li>
    </ul>
  </div>
</section>

<section class="band cta-band">
  <div class="wrap cta-inner">
    <h2>Keep your crypto. Lose the fear.</h2>
    <a class="btn btn-safe" href="/signup">Open an account</a>
  </div>
</section>`,
});

P.security = () => ({
  title: 'Security · Fort Wallet',
  description: 'How Fort Wallet keeps your keys on your device and what our servers can and cannot see.',
  current: '/security',
  body: `
<section class="page-head"><div class="wrap narrow">
  <p class="eyebrow">Security</p>
  <h1>We built it so that we cannot take your money</h1>
  <p class="lede">Not because we promise not to, but because we never have what it takes.</p>
</div></section>

<section class="band"><div class="wrap">
  <div class="split-diagram" role="img" aria-label="Your device creates and encrypts the wallet; our server only stores the encrypted file and your public address.">
    <div class="side">
      <p class="eyebrow">On your device</p>
      <ul class="ticks">
        <li>Your wallet key is created</li>
        <li>It is locked with your password</li>
        <li>Your 12 words are shown, once</li>
        <li>Exports are unlocked here</li>
      </ul>
    </div>
    <div class="arrow" aria-hidden="true"><span>sealed file only</span></div>
    <div class="side">
      <p class="eyebrow">On our server</p>
      <ul class="ticks">
        <li>Your email or username</li>
        <li>Your public address</li>
        <li>A sealed copy we cannot open</li>
        <li class="no">Never your password, key or 12 words</li>
      </ul>
    </div>
  </div>
</div></section>

<section class="band band-alt"><div class="wrap narrow prose">
  <h2>The details</h2>
  <h3>Your password never reaches us</h3>
  <p>When you log in, your browser turns your password into a separate login key (PBKDF2-SHA256, 600,000 rounds) and sends only that. We store a slow hash of it (scrypt). The password itself, which also locks your wallet, stays on your device.</p>
  <h3>Your wallet is sealed before it is saved</h3>
  <p>Your browser creates the wallet and encrypts it with your password using the standard Ethereum keystore format (scrypt and AES-128). We keep that sealed file so you can log in from any device. Without your password it is useless, to us and to anyone who steals our database.</p>
  <h3>The wallets you import are sealed too</h3>
  <p>When you import a wallet with its private key, your browser reads the key, locks it with a key made from your 12 words (HKDF-SHA256 and AES-256-GCM), and sends us only the locked box. Without your password or your 12 words, nobody can open it. An import needs your password, and a signature that proves the key is really there.</p>
  <h3>Your 12 words are your master key</h3>
  <p>If you forget your password, we cannot reset it, because we never had it. Your 12 words can: they prove the wallet is yours and let you set a new password, or move to another wallet entirely.</p>
  <h3>We do not trust the price service either</h3>
  <p>Swap routes come from an outside service. Before you sign, we read the transaction itself: who receives, the minimum, the token and the exact amount. On Solana, we compare your wallet before and after a trial run. If anything does not match your screen, the trade is blocked.</p>
  <h3>Sessions and alerts</h3>
  <p>Sessions use secure, HTTP-only cookies. Login attempts are rate-limited. Your account page lists recent security events: logins, failed attempts, password changes and every time your sealed wallet was opened.</p>
  <h3>A second lock, if you want one</h3>
  <p>You can ask that a new device also needs 6 digits from an authenticator app on your phone. The key of these codes is kept encrypted with a key made from your password: a stolen copy of our database gives no codes. If you lose your phone, your 12 words open the account. Nobody here can switch the code off for you, or for someone who pretends to be you.</p>
  <h3>Dollars sent without the coin of the network</h3>
  <p>You sign two orders on your device: your payment, and the network fee in dollars. Our server carries both to the network together and pays the coin. It cannot change an amount or an address, and it never has your key.</p>
  <h3>What you should still do</h3>
  <ul>
    <li>Use a long, unique password, ideally from a password manager. Passwords found in known data breaches are refused (checked with k-anonymity: your password never leaves your device).</li>
    <li>Write your 12 words on paper. Never type them into a website, a chat or an email.</li>
    <li>Nobody from Fort Wallet will ever ask for your words or your password.</li>
  </ul>
${
  postOn()
    ? `  <h3 id="tweets">Payments by tweet are different</h3>
  <p>This is the one place where our server has a say. It states which X account belongs to which wallet, and which tweet ordered a payment. A contract on the blockchain bounds what that can do: the limits you signed, about $200 per payment, a daily budget for everybody together, and 24 hours of waiting for claims over about $50, during which the sender can take the money back. Within these bounds, a hacked server could send money to the wrong person. The contract was audited by the AI Claude Opus 5.6 at its maximum effort, not by an independent company. If you do not use it, nothing changes for you.</p>
  <p>Someone who allows every coin at once can also let their own address follow these limits. A second contract then checks each payment. It had the same audit, and a flaw in it could still reach everything in that address. This is a choice, with its own warning, and one button undoes it.</p>
`
    : ''
}  <h3>Limits we are open about</h3>
${
  source()
    ? `  <p>Like every web wallet, you trust the page your browser loads. Our code is public: <a href="${source()}" target="_blank" rel="noopener noreferrer">anyone can read it</a>, and check that this site runs it. The vault contracts were audited by Claude (Anthropic) in two rounds, with every finding fixed. A professional audit is planned, and so is a mobile app. Keep amounts small at first.</p>
`
    : `  <p>Like every web wallet, you trust the page your browser loads. The vault contracts were audited by Claude (Anthropic) in two rounds, with every finding fixed; our code will be published, a professional audit is planned, and so is a mobile app. Keep amounts small at first.</p>
`
}</div></section>

<section class="band"><div class="wrap">
  <h2 class="section-title">The vault protections</h2>
  <div class="grid3">
    <article class="card"><div class="icon">${ICON.hold}</div><h3>Holds on large transfers</h3><p>Your own threshold and waiting time, up to 30 days. Cancel anything you did not mean.</p><span class="stamp stamp-safe">Live</span></article>
    <article class="card"><div class="icon">${ICON.limit}</div><h3>Daily limits and trusted addresses</h3><p>Tightening a rule is instant. Loosening one is delayed, so a thief cannot switch them off.</p><span class="stamp stamp-safe">Live</span></article>
    <article class="card"><div class="icon">${ICON.people}</div><h3>Guardians</h3><p>People you trust can freeze the vault, cancel a theft and help you recover, with a delay you can stop. They can never take your funds.</p><span class="stamp stamp-safe">Live</span></article>
    <article class="card"><div class="icon">${ICON.shield}</div><h3>No standing approvals</h3><p>The vault never leaves a token approval behind: each swap or bridge approves the exact amount, then resets it.</p><span class="stamp stamp-safe">Live</span></article>
    <article class="card"><div class="icon">${ICON.exit}</div><h3>Emergency key</h3><p>A key you keep offline can move everything to a safe address after seven days, even if our app is down.</p><span class="stamp stamp-safe">Live</span></article>
    <article class="card"><div class="icon">${ICON.key}</div><h3>Keys on your device</h3><p>An EVM key and a dedicated Solana key, created and encrypted in your browser. Export them to any standard wallet at any time.</p><span class="stamp stamp-safe">Live</span></article>
    <article class="card"><div class="icon">${ICON.shield}</div><h3>Fort Check</h3><p>Typos, look-alike addresses, contracts, balance, fees and a live simulation, checked before every signature.</p><span class="stamp stamp-safe">Live</span></article>
    <article class="card"><div class="icon">${ICON.people}</div><h3>Devices you control</h3><p>See every logged-in device, log one out, or all of them. Breached passwords are refused.</p><span class="stamp stamp-safe">Live</span></article>
  </div>
</div></section>`,
});

const HOLD_NETS = {
  501: 'Solana',
  4663: 'Robinhood Chain',
  1: 'Ethereum',
  8453: 'Base',
  42161: 'Arbitrum',
  10: 'OP Mainnet',
  137: 'Polygon',
  56: 'BNB Chain',
};
P.fees = () => {
  const holdRule = Holder.settings();
  const holdNet =
    holdRule &&
    (HOLD_NETS[holdRule.chainId] ||
      (require('../lib/networks.json').find((n) => n.id === holdRule.chainId) || {}).name ||
      `network ${holdRule.chainId}`);
  return {
    title: 'Fees · Fort Wallet',
    description: 'Fort Wallet fees: free to hold, send and receive. 0.5% on swaps, free for good after five referrals.',
    current: '/fees',
    body: `
<section class="page-head"><div class="wrap narrow">
  <p class="eyebrow">Fees</p>
  <h1>Simple, and shown before you confirm</h1>
</div></section>
<section class="band"><div class="wrap">
  <div class="price-table" role="table" aria-label="Fees">
    <div class="pt-row pt-head" role="row"><span role="columnheader">Action</span><span role="columnheader">Fort Wallet fee</span></div>
    <div class="pt-row" role="row"><span role="cell">Open an account, hold, receive</span><span role="cell"><strong>Free</strong></span></div>
    <div class="pt-row" role="row"><span role="cell">Send</span><span role="cell"><strong>Free</strong></span></div>
${
  postOn()
    ? `    <div class="pt-row" role="row"><span role="cell">Send by tweet, claim money sent by tweet</span><span role="cell"><strong>Free</strong></span></div>
`
    : ''
}    <div class="pt-row" role="row"><span role="cell">Ask for money with a link, history, file for your taxes</span><span role="cell"><strong>Free</strong></span></div>
    <div class="pt-row" role="row"><span role="cell">Send dollars without the coin of the network</span><span role="cell"><strong>The network fee, in dollars</strong>: what it costs plus 30%, because it moves, and at least $0.01</span></div>
${pocketFee()}    <div class="pt-row" role="row"><span role="cell">Export your keys, recover your account</span><span role="cell"><strong>Free</strong></span></div>
    <div class="pt-row" role="row"><span role="cell">Swap (buy a token)</span><span role="cell"><span><strong>0.5%</strong> of the amount, taken from what you spend</span> ${beside()}</span></div>
    <div class="pt-row" role="row"><span role="cell">Swap, after 5 friends joined</span><span role="cell"><strong>Free for good</strong> ${beside()}</span></div>
    ${holdRule ? (holdRule.tiers || Holder.TIERS).map((t) => `<div class="pt-row" role="row"><span role="cell"><span>Swap, if you hold at least</span> ${nt(`${t.min.toLocaleString('en-US')} ${holdRule.name}`)}</span><span role="cell"><strong>${t.fee ? `${+(t.fee * 100).toFixed(2)}%` : 'Free'}</strong> ${beside()}</span></div>`).join('\n    ') : ''}
  </div>
  <p class="muted small">Every blockchain also charges a network fee (gas), and routes include the fees of the exchanges and bridges used plus a 0.25% fee from our routing partner LI.FI. On the few networks LI.FI does not cover, and on networks you add by hand, your wallet calls the exchange itself: no Fort Wallet fee and no routing fee. All of them are shown before you confirm.</p>
  ${holdRule ? `<p class="muted small">Tokens held means our own token, kept for 24 hours in your Fort Wallet address, your Fort Vault, or both together. We read your balance regularly on the blockchain. If it goes below a step, the 24 hours of that step start again; tokens added later count after their own 24 hours. Beware of copies, only this one counts:</p><p class="small mono inv-link" translate="no">${holdRule.name} · ${holdNet} · ${holdRule.address}</p>` : ''}
</div></section>
<section class="band band-alt"><div class="wrap two-col">
  <div><h2>Invite five friends, swap free forever</h2></div>
  <div class="prose">
    <p>A friend counts once they have opened an account with your invite, created their Fort Vault and made a first swap of $20 or more. Each person counts once, for one referrer only.</p>
    <p class="muted small">Your invite link and your counter are on your wallet page. An account opened from the same internet connection as yours does not count. The network fees and our routing partner's 0.25% fee still apply.</p>
  </div>
</div></section>`,
  };
};

const faq = [
  [
    'Can Fort Wallet move or freeze my money?',
    'No. Your wallet key is created on your device and only you can unlock it. We store a sealed copy that we cannot open.',
  ],
  [
    'What happens if I forget my password?',
    'Use your 12-word recovery phrase on the Recover page. It proves the wallet is yours and lets you choose a new password. Without the phrase, nobody can recover the wallet, including us.',
  ],
  [
    'Can I use my wallet in MetaMask, Rabby or Phantom?',
    'Yes. In your account, open Protect, then Back up &amp; export. You can copy your 12 words, your private key, or download a keystore file that MetaMask imports directly.',
  ],
  [
    'Which networks does my wallet work on?',
    'Robinhood Chain, Ethereum, Base, Arbitrum, OP Mainnet, Polygon and BNB Chain share one EVM address. Solana has its own address and its own dedicated key, and so does Bitcoin (a standard bc1q address). Your 12 words restore all three, and importing them into Phantom or BlueWallet shows the same Solana or Bitcoin address. Bitcoin has no smart contracts, so the Fort Vault is not available on Bitcoin.',
  ],
  [
    'What is Fort Check?',
    'Before you sign any send, Fort Check looks for typos, look-alike addresses, sends to contracts or token addresses, insufficient balance, unusually large amounts and high fees, then simulates the transfer on the network.',
  ],
  [
    'Are the vault protections live?',
    'Yes. Fort Check runs on every send, and holds on large transfers, limits, guardians and the emergency key run in the Fort Vault. Audited by Claude (Anthropic) in two rounds. Corrections were made after each round: the second audit found the smart contracts solid, and all of its findings were then fixed and covered by tests. A review by a professional audit firm is still planned.',
  ],
  [
    'Has Fort Wallet been audited?',
    'Yes, by an AI: Claude Opus 5.6, made by Anthropic, at its maximum effort, on 26 December 2026. It went through the contracts, the server, the pages and the extension, and attacked them with new tests. Every fault it found in our code was corrected. The same AI also helped write this code, and no independent company has audited it yet. An audit lowers the risk, it never removes it: start with small amounts. Anthropic has no part in Fort Wallet.',
  ],
  [
    'Is my password enough to log in?',
    'Yes, unless you ask for more. In Protect, "Login code", you can choose that a new device also needs 6 digits from your phone. They come from a free authenticator app (Google Authenticator, Microsoft Authenticator, 2FAS, or the Passwords app of an iPhone), without SMS and without a phone number. If you lose the phone, your 12 words open the account and switch the code off. It does not protect you from a false site that asks for the code too: always check that the address is www.fortwallet.app.',
  ],
  [
    'Can I send dollars without having ETH?',
    'Yes: USDC on Ethereum, Base, Arbitrum, OP Mainnet and Polygon, and USDG on Robinhood Chain. When you do not have enough of the coin of the network, the fee is taken in the same dollars. You see it before you sign, and you sign both amounts on your device: nobody can change them. On BNB Chain and Solana, you still need the coin of the network.',
  ],
  [
    'How do I ask someone for money?',
    'In Send / Receive, open "Ask". You get a link and a QR code that work for 30 days. Whoever opens the link sees your name, your message, the amount and your public address, and pays from Fort Wallet or from another wallet. Fort Wallet itself never asks anyone for money: a request always comes from a person, so pay only someone you know.',
  ],
  [
    'Where does my history come from?',
    'From the networks themselves. Our server reads what comes in and goes out of your public addresses, from the day you open your account, and notes its value in dollars that day. Tokens nobody lists and tiny amounts from strangers are set apart, because they are often bait. The file for your taxes is a help: check it before you use it.',
  ],
  [
    'My money has not arrived. What can I do?',
    'Open "Where is my money?" in More. It searches your address on about 60 networks, and says in plain words what happened to a transaction number. Nobody can bring lost crypto back for a fee: people who promise it are thieves.',
  ],
  [
    'Do I need an email?',
    'No. You can sign up with an email or with a username. Either one is only your login name. We do not send marketing, and we never send links asking you to log in or to type your recovery phrase.',
  ],
  [
    'Can I use another network, or any token?',
    'Yes. In your wallet, choose "Add a network or a token": more than 40 checked networks (Avalanche, HyperEVM, Linea, Sonic, Scroll and others) are one click away, and you can buy a token there whenever an exchange route exists for it. You can also add any other EVM network by its network address, to receive, hold and send. A token can be followed by its contract address.',
  ],
  [
    'Can I bring the wallet I already have?',
    'Yes. When you open an account, choose "I already have one" and type its 12 words. They are encrypted on your device with your password and never sent to us. Your funds do not move, and the wallet keeps working in your other app. You already have an account here? Import it in "Your wallets", with its private key or its words.',
  ],
  [
    'Can I have several wallets in one account?',
    'Yes, up to 20 besides your main one. Open "Your wallets" and import one with its private key (EVM, Solana or Bitcoin) or with its recovery words. The name at the top of each page says which wallet you are using, and one press switches to another. Each one has its own balance and its own history. The key is locked in your browser before it is saved: we cannot read it.',
  ],
  [
    'Do my 12 words also save the wallets I import?',
    'In Fort Wallet, yes: if you forget your password, your 12 words open your account again, with the wallets you imported. In another app, no: these 12 words only bring back your main wallet. So keep the key of each imported wallet too.',
  ],
  [
    'Is there a phone app?',
    'The website works as an app: open www.fortwallet.app on your phone and choose "Add to Home Screen" (Share menu on iPhone, browser menu on Android).',
  ],
  [
    'Is this a bank or an exchange?',
    'No. Fort Wallet is software that helps you hold your own crypto. We never take custody of your funds.',
  ],
  [
    'How do I delete my account?',
    'In your account, open Protect, then Devices and password. Export your 12 words first: once your account is deleted, your sealed wallet is gone from our servers.',
  ],
];
const faqPost = [
  [
    'How do I send crypto with a tweet?',
    'In your wallet, open Send / Receive, then By tweet, and link your X account. Then mention @fortwalletapp with an amount and a person, for example "send 5 USDC to", then their X name. Fort Wallet prepares the payment, and you confirm it in your wallet.',
  ],
  [
    'Someone paid me with a tweet. Where is my money?',
    'If your X account is linked to a Fort Wallet, it is already in your wallet. If not, it waits in a contract for your X account only: open an account, link your X account in Send / Receive, By tweet, and claim it. After 30 days without a claim, the sender can take it back.',
  ],
  [
    'Can a tweet spend my money without asking me?',
    'Only if you switch it on yourself, with limits you choose, after reading a warning. A tweet that says how much, of what and to whom is then enough, even with other words around it. The limits are written in the contract. If someone gets into your X account, they can spend up to those limits, and nobody can bring that money back: the whole risk is yours.',
  ],
  [
    'Can my tweets pay in any coin without setting up each one?',
    'Yes, if you choose "for everything" yourself. One set of limits in dollars then covers every coin and stock that a tweet can send, on every network. The risk is very high: anyone who gets into your X account can spend any of them, up to these limits, day after day. The money leaves in one of two ways: with permissions and a little coin set aside in our contract, or straight from your wallet, because your address itself follows your limits. With the second way, some exchanges cannot send ETH, BNB or POL to your address while it is on. One button switches everything off.',
  ],
  [
    'Are payments by tweet as safe as the rest?',
    'Not yet. They are new. Their contracts were audited by the AI Claude Opus 5.6 at its maximum effort, not by an independent company. And our server has a say: it states which X account belongs to which wallet. If it was hacked, money waiting for someone, or allowed to leave without a confirmation, could go to the wrong person, within the limits. The rest of your wallet is not concerned.',
  ],
];
const faqCode = [
  'Can I read the code?',
  'Yes. The code of the site, of the extension and of the contracts is public, on GitHub: the link "Source code" is at the bottom of each page. Anyone can read it, propose changes, and check that this site runs the same code.',
];
const faqToken = [
  'Does Fort Wallet have a token?',
  'Yes, one. Its only official address is on our home page, in the part "Our token": compare every character before you buy, because copies exist. You do not need it to use Fort Wallet, and like any new token it can lose all its value.',
];
const faqPocket = [
  'What is a shared pocket?',
  'It is a test version. It started on Robinhood Chain, and other networks are being added. Someone puts coins or digital dollars in a contract and names the wallets that can take some, each one up to a maximum fixed for good. You open "Pockets" in Send / Receive, and one press takes the most that the contract allows you, without any network fee. It works with your main wallet and with the wallets you imported. The contract is new and no independent company has reviewed it: use small amounts, at your own risk.',
];
const faqPrice = () => {
  const p = pocketPrice();
  if (!p) return null;
  const c = Coin.live();
  const mine = c && c.chainId === 4663;
  return [
    'How much does it cost to open a shared pocket?',
    `Opening one costs $${p.usd}, in digital dollars of the same network (USDG, USDT or USDC). It is paid once to Fort Wallet by the same transaction: if the opening fails, nothing is paid. Taking money from a pocket is free.${!p.half ? '' : mine ? ` On Robinhood Chain, in our own token, it costs $${p.half} instead of $${p.usd}: ${p.off}% less. The amount follows the price of the token at that moment.` : ` Later, on Robinhood Chain, in our own token, it will cost $${p.half} instead of $${p.usd}: ${p.off}% less.`}`,
  ];
};
const faqPocketSol = [
  'How do shared pockets work on Solana?',
  'With SOL or USDC, for up to 15 wallets. You sign once: the price in USDC, the pocket and its money leave together, or not at all. A small deposit in SOL keeps the pocket open, as for every account on Solana, and it comes back to you when you close the pocket. The wallets on the list take their money without any SOL.',
];
const questions = () => [
  ...(source() ? faq.flatMap((x) => (x[0] === 'Has Fort Wallet been audited?' ? [x, faqCode] : [x])) : faq),
  ...(pocketOn() ? [faqPocket, ...(faqPrice() ? [faqPrice()] : []), ...(process.env.POCKETS_SOLANA ? [faqPocketSol] : [])] : []),
  ...(Coin.live() ? [faqToken] : []),
];
P.faq = () => {
  const faq = questions();
  return {
    title: 'FAQ · Fort Wallet',
    current: '/faq',
    body: `
<section class="page-head"><div class="wrap narrow"><p class="eyebrow">FAQ</p><h1>Questions, straight answers</h1></div></section>
<section class="band"><div class="wrap narrow faq">
  ${(postOn() ? [[faq[0][0], `${faq[0][1]} There is one exception, and only you can switch it on: tweets that pay without asking you, within limits you sign.`], ...faq.slice(1, 5), ...faqPost, ...faq.slice(5)] : faq).map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('\n  ')}
</div></section>`,
  };
};

P.terms = () => ({
  title: 'Terms · Fort Wallet',
  current: '/terms',
  body: `
<section class="page-head"><div class="wrap narrow"><p class="eyebrow">Legal</p><h1>Terms of use</h1>
<p class="notice">Draft. These terms will be reviewed by a lawyer before launch.</p></div></section>
<section class="band"><div class="wrap narrow prose">
  <h2>1. What Fort Wallet is</h2><p>Fort Wallet is non-custodial software. You alone control your wallet and your funds. We cannot access, move, freeze or recover them${postOn() ? ', apart from what section 6 says about payments by tweet' : ''}.</p>
  <h2>2. Your responsibilities</h2><p>You are responsible for your password and your 12-word recovery phrase. If you lose both, your funds cannot be recovered by anyone.</p>
  <h2>3. Development status</h2><p>The service is new. Its vault contracts were audited by Claude (Anthropic) in two rounds, with every finding fixed; a professional audit firm is still planned. Use it with amounts you can afford to lose.</p>
  <h2>4. Fees</h2><p>Fees are listed on the Fees page and shown before you confirm any action that has one.</p>
  <h2>5. Third-party networks and bridges</h2><p>Networks, exchanges and bridges reached through Fort Wallet are run by third parties. We do not control them and cannot recover or refund what is sent through them. Some are marked as high risk: using them requires that you read a warning and accept it, and the date of that acceptance is kept.</p>
${
  postOn()
    ? `  <h2>6. Payments by tweet (beta)</h2><p>If you link an X account, a tweet that mentions us can prepare a payment, which you confirm in your wallet. If you switch on payments without confirmation, such a tweet is enough to pay, within the limits you signed: you then carry the whole risk, including the misuse of your X account, a mistake or a joke, and such payments can be neither cancelled nor refunded. If you allow every coin and stock at once, this covers all of them, on every network. If you let your own address follow your limits, it borrows the code of a smart contract until you switch this off: some services may then be unable to send money to it, and a flaw in that code could reach everything it holds. These smart contracts were audited by an AI, Claude Opus 5.6, not by an independent company: this is not a guarantee. Money sent to an X account that has no wallet waits in one of them; its sender can take it back under the rules shown on the page. We state which X account belongs to which wallet, and we can pause the service. X is a third party: it can change or stop its service, or suspend an account, at any time. Stock Tokens are issued by Robinhood under its own terms: they are not shares, they are not available in every country, and Robinhood can pause them, also while they wait in the contract.</p>
`
    : ''
}  <h2>${postOn() ? 7 : 6}. Requests for money</h2><p>The name and the message of a request are written by the person who makes it. We do not check them, and we are not a party to what is paid. You may not use requests to deceive someone or to pass for someone else. We can close a request; we can never take back a payment.</p>
${
  pocketOn()
    ? `  <h2>${postOn() ? 8 : 7}. Shared pockets (test version)</h2><p>A shared pocket is a smart contract that you open yourself, on one of the networks that its page offers. You choose the wallets that can take money from it, and the most that each one can take: none of this can be changed afterwards. We hold neither the money nor any right on it, so we cannot give it back, block it or recover it. The contract is new: it was tested and reviewed by an AI, not by an independent company. Use small amounts. Opening a pocket has a price, shown before you sign, in dollars or for less in our own token. It is paid by the same transaction that opens the pocket: if the opening fails, nothing is paid. Once the pocket is open, the price is not given back. The amount in our own token follows its price at that moment. Before the first use, you read a text about these risks, tick a box and sign it with your wallet; we keep that text and your signature. The name and the message of a pocket are written by the person who opened it: we do not check them. You may not use them to deceive someone or to pass for someone else. We can stop offering this at any time: the contracts already open keep working without us.</p>
`
    : ''
}  <h2>${(postOn() ? 8 : 7) + (pocketOn() ? 1 : 0)}. Network fee in dollars</h2><p>When you pay a network fee in USDC or USDG, you sign two transfers: your payment, and our fee, shown before you sign. We may stop offering this at any time, on any network.</p>
  <h2>${(postOn() ? 9 : 8) + (pocketOn() ? 1 : 0)}. History and file for taxes</h2><p>They are made from public data and public prices. They can miss an operation or give an approximate value: check them before you use them.</p>
  <h2>${(postOn() ? 10 : 9) + (pocketOn() ? 1 : 0)}. No advice</h2><p>Nothing in Fort Wallet is financial, legal or tax advice.</p>
  <h2>${(postOn() ? 11 : 10) + (pocketOn() ? 1 : 0)}. Contact</h2><p>Write to <a href="mailto:fortwalletapp@gmail.com">fortwalletapp@gmail.com</a>.</p>
</div></section>`,
});

P.privacy = () => ({
  title: 'Privacy · Fort Wallet',
  current: '/privacy',
  body: `
<section class="page-head"><div class="wrap narrow"><p class="eyebrow">Legal</p><h1>Privacy</h1>
<p class="muted">Last updated: 28 December 2026. This policy covers the website www.fortwallet.app and the Fort Wallet browser extension for Chrome and Edge.</p></div></section>
<section class="band"><div class="wrap narrow prose">
  <h2>The short version</h2>
  <p>Fort Wallet is self-custody: your keys are created and encrypted on your own device and we cannot open them. We keep only what is needed to run your account. We do not sell your data, we show no ads and nobody follows you.</p>
  <h2>What we store</h2>
  <ul>
    <li>Your email address or username, used as your login name.</li>
    <li>Your wallet's public addresses (EVM networks, Solana, Bitcoin).</li>
    <li>Your wallet in sealed form, encrypted on your device with your password. We cannot open it.</li>
    <li>If you import other wallets: their public addresses, the names you give them, and their keys in sealed form, encrypted on your device with a key made from your 12 words. We cannot open them. Removing a wallet deletes all of it.</li>
    <li>A slow hash of a login key derived from your password. Never the password itself.</li>
    <li>Session records and a security log (event, time, IP address), so you can see where your account is used. The security log is deleted after 90 days.</li>
    <li>The transactions you send through Fort Wallet (network, transaction hash, recipient, amount), to show your history.</li>
    <li>What comes in and goes out of your public addresses, read on the networks from the day you opened your account, with its value in dollars, to show your history and tell you when money arrives. These movements are public on the blockchains.</li>
    <li>If you switch on the login code: its key, encrypted with a key made from your password. For each device you ask us to remember: a mark of its cookie, the kind of browser and two dates (deleted after 90 days without a login).</li>
    <li>The requests for money you make: the name and the message you typed, the amount, your X name if you chose to show it, and the payments received with the name typed by the payer. Whoever has the link can read them, except who paid. Deleted 90 days after they expire, or when you delete them.</li>
    ${pocketOn() ? '<li>The shared pockets you open: your name and message, the names you gave to the wallets (only you see them), the public address of the contract, and the price you paid to open them. The text about the test version that you signed, with your signature and the date. The requests you make to take money, and the reports you send.</li>' : ''}
    <li>The payments whose network fee you paid in dollars: the transaction and the fee.</li>
    <li>How many people visit the site each day: only a number. To count nobody twice, our own server makes a mark from your connection and your browser, with a secret that changes every day. The marks and the secret are deleted when the next day begins. No cookie, no other company.</li>
    <li>The date you accepted a high-risk warning, when you did.</li>
    <li>Your address book, and the tokens you bought so we can show them in your wallet.</li>
    <li>The networks and tokens you add to your wallet.</li>
    <li>If you joined with an invite: who invited you, and whether you created a vault and made a first swap of $20 or more. The person who invited you sees only the date you joined and these two steps, never your name or address.</li>
    <li>If you use the members' chat: your chat name and your messages, which other members can read.</li>
    <li>The value in dollars of the trades you make in Fort Wallet, to show your gains and losses.</li>
${
  postOn()
    ? `    <li>If you link an X account: its number, its name and the date. We read them once, then give the access back to X. For each tweet that mentions us: its number, its author's number and what we did with it, never its text (deleted after 30 days). For each payment it prepared: who paid whom, the amount and the transaction. If you let tweets pay without asking you: your limits, and when you accepted the warning. If you write "stop" to our account on X, or switch its answers off here, we keep your X number, only to never answer you again. Writing "start" deletes it.</li>
`
    : ''
}    <li>Your price alerts and the messages they produce (deleted after 60 days). If you switch on notifications, the address your browser gives us to wake it up; if you link Telegram, the number of that conversation. Switching them off deletes both.</li>
  </ul>
  <h2>What we never store</h2>
  <p>Your password, your private keys and your 12-word recovery phrase. They never leave your device.</p>
  <h2>The browser extension</h2>
  <ul>
    <li>It signs in to your Fort Wallet account and talks only to www.fortwallet.app.</li>
    <li>On your device only, it keeps your sealed wallet file (encrypted with your password), the list of websites you chose to connect and the network new websites start on. When you unlock it, the opened key stays in memory for 5 minutes, then it is erased.</li>
    <li>It offers the standard wallet interface to the websites you visit, so they can detect a wallet. It does not read or change their content. The websites you connect are not sent to us.</li>
    <li>When a website asks you to sign or send something, the extension checks the request (Fort Check) using our servers to read the blockchain, and sends the transaction only after you approve it.</li>
  </ul>
  <h2>Services we use</h2>
  <ul>
    <li>Blockchain nodes, to read balances and movements, to look for a transaction number you paste, and to send the transactions you signed.</li>
    <li>Coinbase's public price list, for the price of a coin on a past day. Nothing about you is sent.</li>
    <li>If you add a network by hand, the network address you typed: our server asks it for your balance and sends it the transactions you sign there, so its operator can see your public address.</li>
    <li>LI.FI, for swap and bridge prices and routes: when you ask for a price, your address, the tokens and the amount are sent to LI.FI.</li>
    <li>CoinGecko for prices, mempool.space and Blockstream for Bitcoin data.</li>
    <li>Robinhood's public Stock Token API, for the official list and prices of Stock Tokens on Robinhood Chain. Our server asks for the whole list; nothing about you is sent.</li>
    <li>Token logos come from Trust Wallet, DexScreener, the logos in LI.FI's token list, Robinhood, and Financial Modeling Prep (company logos of stock tokens). Our server fetches them, so your browser never contacts these services.</li>
    <li>To show the change over 24 hours, our server keeps the prices it sees (one about every 10 minutes per token, for 8 days). These are market prices, not data about you.</li>
    <li>When you choose a password, its first 5 hash characters (never the password) are checked against Have I Been Pwned, to warn you about leaked passwords.</li>
    <li>GoPlus Security, for the public security record of a token you look at, and DexScreener and GeckoTerminal for token prices and trends. Our server asks; nothing about you is sent.</li>
    <li>If you switch on notifications: your browser's own service (Google, Mozilla, Microsoft or Apple) carries an empty wake-up signal. The text of the message is read from our site and never goes through them. If you link Telegram, the messages go through Telegram.</li>
    <li>If you use "Connect an app": WalletConnect (Reown) carries the messages between the site and your browser. They are encrypted end to end; its servers see your IP address and the address of the site. Your browser speaks to them only on that page.</li>
${
  postOn()
    ? `    <li>X (x.com), if you use payments by tweet: our server reads the tweets that mention our account and answers them. These answers are public: they name you, the person you paid and the amount. The payments themselves are public on the blockchain, so anyone can connect your X account with your wallet address.</li>
`
    : ''
}    <li>Fonts are loaded from Google Fonts.</li>
  </ul>
  <h2>Cookies and storage on your device</h2>
  <p>One strictly necessary cookie keeps you logged in. If you use the login code and ask us to remember a device, a second one recognises it for 90 days. Your browser also remembers small settings (for example that you saw the quick tour, your language, or a 5-minute unlock). If you switch on Face ID or fingerprint, a locked copy of your 12 words stays in that browser: only that device can open it, and we never receive it. The language shown at first depends on the country of your connection, found on our own server from your IP address, without asking any other service. No advertising or tracking cookies.</p>
  <h2>Your rights</h2>
  <p>You can delete your account at any time in Settings: your account data, history, contacts and chat messages are then deleted. Transactions already on a blockchain are public and cannot be erased by anyone. For any other request, write to <a href="mailto:fortwalletapp@gmail.com">fortwalletapp@gmail.com</a>.</p>
</div></section>`,
});

// ---------- account pages ----------
const field = (id, label, type, extra = '') =>
  `<label class="field" for="${id}"><span>${label}</span><input id="${id}" name="${id}" type="${type}" ${extra}></label>`;

// the login code, switched on in three steps: the same on the sign-up page and in "Devices and password" (public/js/logincode.js)
const codeSteps = () => `<div id="code-steps" hidden>
  <ol class="steps code-steps">
    <li><strong>Open an authenticator app</strong><p class="small">Google Authenticator, Microsoft Authenticator, 2FAS, or the Passwords app of an iPhone. They are free, and need no phone number and no SMS.</p></li>
    <li><strong>Add Fort Wallet to it</strong><p class="small">Scan this square with the app. It is shown only once.</p>
      <div class="code-qr" id="code-qr"></div>
      <p><a class="btn btn-neutral btn-sm" id="code-open">Open the app on this phone</a></p>
      <details class="small"><summary>Or type this key in the app</summary><p class="mono code-key" id="code-key" translate="no"></p></details></li>
    <li><strong>Type the 6 digits it shows</strong>
      <form id="code-first-form" novalidate>
        <label class="field" for="code-first"><span>Code</span><input id="code-first" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123 456"></label>
        <p class="form-error" id="code-first-error" role="alert"></p>
        <button class="btn btn-safe" type="submit">Switch on the login code</button>
      </form></li>
  </ol>
  <button class="btn-link" type="button" id="code-stop">Cancel</button>
</div>`;

P.signup = () => ({
  title: 'Open an account · Fort Wallet',
  current: '/signup',
  scripts: [
    '/vendor/ethers.umd.min.js',
    '/vendor/qrcode.js',
    '/js/solana-lite.js',
    '/js/bitcoin-lite.js',
    '/js/logincode.js',
    '/js/signup.js',
  ],
  body: `
<section class="auth"><div class="auth-card" id="signup">
  <div data-step="form">
    <p class="eyebrow">Open an account</p>
    <h1>Your wallet, created on this device</h1>
    <p class="muted">Your password locks your wallet before anything leaves this screen. We never see it, so we cannot reset it.</p>
    <p class="note-box small" id="invited" hidden>You were invited by a Fort Wallet member. Welcome.</p>
    <form id="signup-form" novalidate>
      <fieldset class="seg" id="login-kind"><legend>Sign up with</legend>
        <label><input type="radio" name="kind" value="email" checked><span>Email</span></label>
        <label><input type="radio" name="kind" value="username"><span>Username</span></label>
      </fieldset>
      <label class="field" for="email"><span id="email-label">Email</span><input id="email" name="email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <p class="small muted" id="username-rules" hidden>3 to 24 characters: letters, numbers, dots, dashes or underscores. No email means no one can phish you through it, but your username, password and 12 words are then the only way in.</p>
      <fieldset class="seg" id="wallet-kind"><legend>Your wallet</legend>
        <label><input type="radio" name="wallet" value="new" checked><span>New wallet</span></label>
        <label><input type="radio" name="wallet" value="import"><span>I already have one</span></label>
      </fieldset>
      <div id="import-box" hidden>
        <label class="field" for="import-phrase"><span>The 12 words of your wallet (MetaMask, Phantom, Trust Wallet…)</span><textarea id="import-phrase" rows="3" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"></textarea></label>
        <p class="small muted">Your words stay on this device: they are encrypted here with your password, and we never receive them. Check that the address bar says <strong>www.fortwallet.app</strong> before you type them. You get the first account of that wallet; its funds do not move, and it keeps working in your other app.</p>
      </div>
      ${field('password', 'Password (12 characters or more)', 'password', 'autocomplete="new-password" minlength="12" required')}
      <div class="meter" aria-hidden="true"><span id="meter-bar"></span></div>
      <p class="small muted" id="meter-text">Use a long passphrase, or a password manager.</p>
      ${field('password2', 'Repeat password', 'password', 'autocomplete="new-password" required')}
      <label class="check" id="no-email-row" hidden><input type="checkbox" id="no-email-ok"><span>I understand there is no email on this account: if I forget my username, nobody can look it up for me.</span></label>
      <label class="check"><input type="checkbox" id="agree" required><span>I understand that Fort Wallet cannot recover my wallet if I lose both my password and my 12 words. I accept the <a href="/terms">terms</a>.</span></label>
      <p class="form-error" id="signup-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit" id="create-btn">Create my wallet</button>
    </form>
    <p class="small muted center">Already have an account? <a href="/login">Log in</a></p>
  </div>

  <div data-step="working" hidden>
    <div class="spinner" aria-hidden="true"></div>
    <h2>Creating and locking your wallet…</h2>
    <p class="muted">This takes a few seconds on purpose: strong encryption is slow to break.</p>
  </div>

  <div data-step="phrase" hidden>
    <p class="eyebrow">Step 2 of 3</p>
    <h1>Write down your 12 words</h1>
    <p class="muted">These words are the master key to your wallet. Write them on paper, in order, and keep it somewhere safe. Never type them into a website, a chat or an email.</p>
    <ol class="words" id="words"></ol>
    <label class="check"><input type="checkbox" id="wrote"><span>I wrote down my 12 words, in order, on paper.</span></label>
    <button class="btn btn-safe btn-block" type="button" id="to-verify" disabled>Continue</button>
    <button class="btn-link" type="button" id="skip-backup">I'll do it later</button>
  </div>

  <div data-step="verify" hidden>
    <p class="eyebrow">Step 3 of 3</p>
    <h1>Check your words</h1>
    <p class="muted">Type the words in these positions, from your paper.</p>
    <form id="verify-form" novalidate>
      <div id="verify-fields"></div>
      <p class="form-error" id="verify-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit">Finish</button>
    </form>
    <button class="btn-link" type="button" id="back-to-words">Show my words again</button>
  </div>

  <div data-step="code" hidden>
    <p class="eyebrow">Your wallet is ready</p>
    <h1>Do you want a second lock?</h1>
    <p class="muted">With a login code, your password alone is not enough: the first time a device logs in, Fort Wallet asks for 6 digits that only your phone shows. It is free, and it is up to you.</p>
    <div id="code-choice">
      <button class="btn btn-safe btn-block" type="button" id="code-yes">Yes, set it up</button>
      <button class="btn btn-neutral btn-block" type="button" id="code-no">No, not now</button>
      <p class="small muted center code-after">You can change your mind at any time, in Protect, "Devices and password".</p>
      <p class="form-error" id="code-error" role="alert"></p>
    </div>
    ${codeSteps()}
  </div>
</div></section>`,
});

P.login = () => ({
  title: 'Log in · Fort Wallet',
  current: '/login',
  scripts: ['/js/login.js'],
  body: `
<section class="auth"><div class="auth-card">
  <div id="login-first">
  <p class="eyebrow">Welcome back</p>
  <h1>Log in</h1>
  <form id="login-form" novalidate>
    ${field('email', 'Email or username', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false" required')}
    ${field('password', 'Password', 'password', 'autocomplete="current-password" required')}
    <p class="form-error" id="login-error" role="alert"></p>
    <button class="btn btn-safe btn-block" type="submit">Log in</button>
  </form>
  <p class="small muted center">Forgot your password? <a href="/recover">Recover with your 12 words</a></p>
  <p class="small muted center">New here? <a href="/signup">Open an account</a></p>
  </div>
  <div id="login-second" hidden>
  <p class="eyebrow">New device</p>
  <h1>Type your login code</h1>
  <p class="muted">Open your authenticator app and type the 6 digits it shows for Fort Wallet.</p>
  <form id="code-form" novalidate>
    <label class="field" for="login-code"><span>Code</span><input id="login-code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123 456"></label>
    <label class="check"><input type="checkbox" id="code-trust" checked><span>Do not ask again on this device. Untick it on a computer you share.</span></label>
    <p class="form-error" id="code-login-error" role="alert"></p>
    <button class="btn btn-safe btn-block" type="submit">Log in</button>
  </form>
  <p class="small muted center code-after">Lost your phone? <a href="/recover">Open your account with your 12 words</a>. The code is then switched off.</p>
  <button class="btn-link" type="button" id="code-back">Back</button>
  </div>
</div></section>`,
});

P.recover = () => ({
  title: 'Recover an account · Fort Wallet',
  current: '/recover',
  scripts: ['/vendor/ethers.umd.min.js', '/js/solana-lite.js', '/js/bitcoin-lite.js', '/js/recover.js'],
  body: `
<section class="auth"><div class="auth-card">
  <p class="eyebrow">Recover an account</p>
  <h1>Set a new password with your 12 words</h1>
  <p class="muted">Your words stay on this device. They are used here to prove the wallet is yours, then forgotten.</p>
  <form id="recover-form" novalidate>
    ${field('email', 'Email or username of the account', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false" required')}
    <label class="field" for="phrase"><span>Your 12 words, separated by spaces</span><textarea id="phrase" rows="3" autocomplete="off" autocapitalize="none" spellcheck="false" required></textarea></label>
    ${field('password', 'New password (12 characters or more)', 'password', 'autocomplete="new-password" minlength="12" required')}
    ${field('password2', 'Repeat new password', 'password', 'autocomplete="new-password" required')}
    <p class="form-error" id="recover-error" role="alert"></p>
    <button class="btn btn-safe btn-block" type="submit">Recover my account</button>
  </form>
  <p class="small muted center" id="recover-working" hidden>Checking your words and locking your wallet with the new password…</p>
</div></section>`,
});

P.app = () => ({
  title: 'My wallet · Fort Wallet',
  area: 'app',
  current: '/app',
  scripts: ['/vendor/ethers.umd.min.js', '/js/solana-lite.js', '/js/bitcoin-lite.js', '/js/moves.js', '/js/app.js'],
  body: `
<section class="app-wrap"><div class="wrap">
  <div class="banner-warn" id="backup-warn" hidden>
    <strong>Your 12 words are not backed up yet.</strong> If you forget your password, they are the only way back in.
    <a class="btn btn-danger btn-sm" href="/app/export">Back up now</a>
  </div>
  <h1 class="sr-only">Wallet</h1>
  ${pocketOn() ? '<article class="card x-note" id="pk-note" hidden><p id="pk-note-text"></p><a class="btn btn-safe btn-sm" href="/app/pockets">See it</a></article>' : ''}
  ${postOn() ? '<article class="card x-note" id="x-note" hidden><p id="x-note-text"></p><a class="btn btn-safe btn-sm" id="x-note-go" href="/app/x">Open</a></article>' : ''}
  <p class="signed-in">Signed in as <span id="hello"></span></p>
  ${appsHero('app-apps', '/app/connect')}

  <article class="card portfolio">
    <div class="pf-head">
      <div>
        <p class="label">Total balance</p>
        <p class="pf-total" id="total">…</p>
        <p class="small muted" id="pf-note">Live balances on every network.</p>
        <p class="small muted" id="pf-updating" hidden>Updating the slower networks…</p>
      </div>
      <div class="pf-more">
        <button class="btn btn-sm btn-ghost" type="button" id="refresh">Refresh</button>
      </div>
    </div>
    <nav class="quick" aria-label="Quick actions">
      <a class="quick-main" href="/app/send">${NAV.icon('send')}<span>Send</span></a>
      <a href="/app/receive">${NAV.icon('receive')}<span>Receive</span></a>
      ${
        process.env.TRADE_ENABLED === '1'
          ? `<a href="/app/buy">${NAV.icon('buy')}<span>Buy / Sell</span></a>
      <a href="/app/trade">${NAV.icon('swap')}<span>Swap &amp; Bridge</span></a>`
          : ''
      }
      <a href="/app/menu">${NAV.icon('more')}<span>All actions</span></a>
    </nav>
    <div class="assets" id="assets" role="table" aria-label="Your assets"></div>
    <p class="small muted" id="empty-note" hidden>Nothing here yet. Use Receive to get your addresses.</p>
    <p class="small muted pf-small" id="small-note" hidden><span id="small-text"></span> <button type="button" class="btn-link pf-toggle" id="small-toggle">Show</button></p>
    <p class="small add-net"><a href="/app/networks">+ Add a network or a token</a></p>
    <p class="small add-net"><a href="/app/wallets#import">+ Import another wallet</a></p>
    ${process.env.TRADE_ENABLED === '1' ? '<p class="small add-net"><a href="/app/pnl">Gains and losses</a></p>' : ''}
  </article>

  <article class="card" id="start-here" hidden>
    <h2>Start here</h2>
    <ol class="steps">
      <li id="start-backup"><strong>Save your 12 words.</strong> Write them on paper: they open your wallet even without us. <a href="/app/export">Back up now</a></li>
      <li><strong>Receive your first crypto.</strong> Copy your address, and send to it from an exchange or another wallet. <a href="/app/receive">Show my address</a></li>
      <li><strong>Then use it.</strong> ${postOn() ? 'Send, buy a token, pay with a tweet, or connect to other sites.' : 'Send, buy a token, or connect to other sites.'} <a href="/app/menu">See everything you can do</a></li>
    </ol>
  </article>

  <div class="app-grid">
    <article class="card">
      <h2>Your addresses</h2>
      <div class="addr-row" id="evm-row"><img class="ident" id="ident-evm" alt="" width="36" height="36"><div><p class="label">${EVM_ICONS}Robinhood Chain and EVM networks</p><p class="address mono small-addr" id="address">…</p></div><button type="button" class="btn btn-neutral btn-sm copy-btn" data-copy="#address" id="copy-evm" aria-label="Copy EVM address">Copy</button></div>
      <div class="addr-row" id="sol-row"><img class="ident" id="ident-sol" alt="" width="36" height="36"><div><p class="label">${netImg('solana', 14, 'addr-label-ico')}Solana (dedicated key)</p><p class="address mono small-addr" id="sol-address">…</p></div><button type="button" class="btn btn-neutral btn-sm copy-btn" data-copy="#sol-address" id="copy-sol" aria-label="Copy Solana address" hidden>Copy</button></div>
      <form id="sol-activate" class="card inset" hidden novalidate>
        <p><strong>Activate your Solana wallet.</strong> It gets its own key, created on this device from your 12 words.</p>
        <label class="field" for="sol-pass"><span>Password</span><input id="sol-pass" type="password" autocomplete="current-password"></label>
        <p class="form-error" id="sol-error" role="alert"></p>
        <button class="btn btn-safe btn-sm" type="submit">Activate Solana</button>
      </form>
      <div class="addr-row" id="btc-row" hidden><img class="ident" id="ident-btc" alt="" width="36" height="36"><div><p class="label">${netImg('bitcoin', 14, 'addr-label-ico')}Bitcoin (dedicated key)</p><p class="address mono small-addr" id="btc-address">…</p></div><button type="button" class="btn btn-neutral btn-sm copy-btn" data-copy="#btc-address" id="copy-btc" aria-label="Copy Bitcoin address" hidden>Copy</button></div>
      <form id="btc-activate" class="card inset" hidden novalidate>
        <p><strong>Activate your Bitcoin wallet.</strong> It gets its own key, created on this device from your 12 words (standard bc1q address, the same as in BlueWallet or Sparrow).</p>
        <label class="field" for="btc-pass"><span>Password</span><input id="btc-pass" type="password" autocomplete="current-password"></label>
        <p class="form-error" id="btc-error" role="alert"></p>
        <button class="btn btn-safe btn-sm" type="submit">Activate Bitcoin</button>
      </form>
    </article>

    <article class="card" id="w-card" hidden>
      <h2>An imported wallet</h2>
      <p class="muted" id="w-card-text"></p>
      <p class="small muted">The 12 words of your account do not replace its key in another app: keep both.</p>
      <div class="cta-row"><a class="btn btn-neutral btn-sm" href="/app/export">Show its key</a><a class="btn btn-ghost btn-sm" href="/app/wallets">Name or remove it</a></div>
    </article>
    <article class="card" id="score-card">
      <h2>Security score</h2>
      <div class="score"><span id="score-num">…</span><span class="muted">/ 100</span></div>
      <ul class="checklist" id="score-list"></ul>
    </article>
  </div>

  <div class="app-grid">
    <article class="card">
      <h2>Latest operations</h2>
      <ul class="mvs" id="txs"><li class="muted">Loading…</li></ul>
      <p class="small"><a href="/app/history">See the whole history</a></p>
    </article>
    <article class="card">
      <h2>Security activity</h2>
      <ul class="activity" id="activity"><li class="muted">Loading…</li></ul>
      <p class="small"><a href="/app/permissions">See who can spend your tokens</a></p>
      <p class="small"><a href="/app/emergency">Something is wrong: emergency button</a></p>
      <p class="small muted">Something you don't recognise? Change your password in <a href="/app/settings">Devices and password</a>.</p>
    </article>
  </div>

  <article class="card" id="invite-card" hidden>
    <h2>Invite friends, swap free for good</h2>
    <p class="muted" id="inv-text"></p>
    <div class="inv-bar" role="img" id="inv-bar"></div>
    <p class="small mono inv-link" id="inv-link"></p>
    <div class="cta-row"><button type="button" class="btn btn-safe btn-sm" data-copy="#inv-link">Copy my invite link</button><button type="button" class="btn btn-neutral btn-sm" id="inv-share" hidden>Share</button></div>
    <ul class="txs" id="inv-list"></ul>
    <p class="small muted">A friend counts once they opened an account with your link, created their Fort Vault and made a first swap of $20 or more. Accounts opened from your own internet connection do not count.</p>
  </article>

  <article class="card">
    <h2>Vault protections</h2>
    <ul class="prot">
      <li><span>Fort Check on every send (typos, look-alike addresses, contracts, simulation)</span><span class="stamp stamp-safe">Live</span></li>
      <li><span>Holds on large transfers, daily limit, trusted addresses</span><span class="stamp stamp-safe">Live</span></li>
      <li><span>Guardians and emergency key</span><span class="stamp stamp-safe">Live</span></li>
    </ul>
  </article>
</div></section>`,
});

P.networks = () => ({
  title: 'Networks and tokens · Fort Wallet',
  area: 'app',
  current: '/app/networks',
  scripts: ['/js/networks.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="networks">
  <p class="eyebrow">Networks and tokens</p>
  <h1>Add a network</h1>
  <p class="muted">Your EVM address is the same on every network here, so nothing new to back up. Networks in this list are checked by Fort Wallet: once added, you can hold and send on them, and buy or swap a token whenever an exchange has it.</p>
  <article class="card">
    <label class="field" for="n-q"><span>Search a network</span><input id="n-q" type="search" autocomplete="off" spellcheck="false" placeholder="Avalanche, HyperEVM, Linea, Sonic…"></label>
    <p class="form-error" id="n-error" role="alert"></p>
    <ul class="net-list" id="n-list"><li class="muted">Loading…</li></ul>
    <button type="button" class="btn-link" id="n-more" hidden>Show all networks</button>
  </article>
  <article class="card">
    <h2>Your networks</h2>
    <ul class="net-list" id="n-mine"></ul>
  </article>
  <article class="card">
    <h2>Add a token</h2>
    <p class="muted">Follow any token by its contract address. Its picture is shown when one is available. A token you buy here is added by itself.</p>
    <form id="t-form" novalidate>
      <label class="field" for="t-net"><span>Network</span><select id="t-net"></select></label>
      <label class="field" for="t-ca"><span>Token contract address</span><input id="t-ca" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="0x…"></label>
      <p class="form-error" id="t-error" role="alert"></p>
      <button class="btn btn-safe" type="submit">Add this token</button>
    </form>
    <ul class="net-list" id="t-list"></ul>
  </article>
  <article class="card">
    <h2>Add a network by hand</h2>
    <p class="muted">For an EVM network that is not in the list above. You can receive, hold and send on it. To buy tokens there, the wallet looks for a well-known exchange by itself, or you can give it the address of one.</p>
    <div class="note-box"><strong>Only use a network address from the project's official documentation.</strong> Whoever runs it can show you false balances or see your address. It can never take your keys.</div>
    <form id="c-form" novalidate>
      <label class="field" for="c-rpc"><span>Network address (RPC URL)</span><input id="c-rpc" type="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…"></label>
      <button class="btn btn-neutral" type="button" id="c-check">Check this address</button>
      <p class="small" id="c-found" aria-live="polite"></p>
      <div id="c-rest" hidden>
        <label class="field" for="c-name"><span>Name</span><input id="c-name" type="text" maxlength="32" autocomplete="off"></label>
        <label class="field" for="c-symbol"><span>Symbol of its coin</span><input id="c-symbol" type="text" maxlength="10" autocomplete="off" placeholder="ETH"></label>
        <label class="field" for="c-explorer"><span>Block explorer (optional)</span><input id="c-explorer" type="url" autocomplete="off" placeholder="https://…"></label>
        <button class="btn btn-safe" type="submit">Add this network</button>
      </div>
      <p class="form-error" id="c-error" role="alert"></p>
    </form>
  </article>
</div></section>`,
});

// several wallets in one account (lib/wallets.js)
P.wallets = () => ({
  title: 'Your wallets · Fort Wallet',
  area: 'app',
  current: '/app/wallets',
  scripts: ['/vendor/ethers.umd.min.js', '/js/solana-lite.js', '/js/bitcoin-lite.js', '/js/wallets.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="wl-root">
  <p class="eyebrow">Your wallets</p>
  <h1>One login, several wallets</h1>
  <p class="muted">The name at the top of each page says which wallet you are using. Press it to choose another one.</p>
  <p class="form-ok" id="wl-ok" role="status"></p>
  <ul class="wl-list" id="wl-list"><li class="muted">Loading…</li></ul>

  <article class="card" id="import">
    <h2>Import a wallet</h2>
    <p class="muted">Bring a wallet you already have in another app. It keeps working there, and its money does not move.</p>
    <form id="wl-form" novalidate>
      <label class="field" for="wl-key"><span>Its private key, or its recovery words</span><textarea id="wl-key" class="wl-hide" rows="3" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore></textarea></label>
      <p class="wl-tools"><button type="button" class="btn-link" id="wl-show">Show what I typed</button></p>
      <p class="form-error" id="wl-bad" role="alert"></p>
      <div class="note-box" id="wl-seen" hidden></div>
      <label class="field" for="wl-name"><span>Its name here (optional)</span><input id="wl-name" type="text" maxlength="24" autocomplete="off"></label>
      <label class="field" for="wl-pass"><span>Your Fort Wallet password</span><input id="wl-pass" type="password" autocomplete="current-password"></label>
      <label class="check"><input type="checkbox" id="wl-mine"><span>This wallet is mine, and I keep its key or its words somewhere else too.</span></label>
      <p class="form-error" id="wl-error" role="alert"></p>
      <button class="btn btn-safe" type="submit" id="wl-go">Import this wallet</button>
    </form>
    <p class="small muted">The key is read on this page and locked on this device. We only receive the locked box, and cannot open it.</p>
  </article>

  <div class="banner-warn"><strong>Someone gave you a key?</strong> It is a trap, even if you can see money in that wallet. What you send there to pay the network fee is taken within seconds. Import only a wallet that is yours.</div>

  <article class="card">
    <h2>Where do I find the key?</h2>
    <ul class="prose-list">
      <li><strong>MetaMask</strong>: open the account, then "Account details" and "Show private key".</li>
      <li><strong>Phantom</strong>: Settings, "Manage accounts", choose the account, then "Show private key".</li>
      <li><strong>Another app</strong>: look for "Export private key" or "Recovery phrase" in its security settings.</li>
    </ul>
    <p class="small muted">With the 12 or 24 words of a wallet, you bring its first EVM, Solana and Bitcoin addresses at once. With a private key, you bring one address. Bitcoin keys open the bc1q address only.</p>
  </article>
</div></section>`,
});

// a page that the wallet in use cannot open. why: 'evm', 'main' or 'swap' (NEEDS)
const UNFIT = {
  evm: 'This page works on Ethereum-type networks. The wallet you are using holds only a Solana key or a Bitcoin key.',
  main: 'Payments by tweet belong to your main wallet: one X account, one wallet.',
  swap: 'A Bitcoin key cannot swap tokens. Choose a wallet that works on other networks.',
};
P.otherwallet = (why, asked) => ({
  title: asked.title,
  area: 'app',
  current: asked.current,
  body: `
<section class="app-wrap"><div class="wrap narrow">
  <h1>Choose another wallet</h1>
  <p class="lede">${UNFIT[why]}</p>
  <div class="card"><ul class="wl-list" id="nw-list" data-need="${why}"><li class="muted">Loading…</li></ul></div>
  <p class="small"><a href="/app">Back to my wallet</a></p>
</div></section>`,
});

P.anubis = () => ({
  title: 'Bridge to Anubis Chain · Fort Wallet',
  area: 'app',
  current: '/app/trade',
  scripts: ['/vendor/ethers.umd.min.js', '/js/anubislib.js', '/js/anubis.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="anubis">
  <div data-step="form">
    <p class="eyebrow">Bridge · high risk</p>
    <h1>Anubis Chain</h1>
    <p class="muted">Move DAI, USDT or USDC between Ethereum, BNB Chain or Polygon and Anubis Chain, through that project's own bridge. Fort Wallet does not run it, does not control it and earns nothing on it.</p>
    <form id="a-form" class="card" novalidate>
      <div class="subnav" role="tablist" aria-label="Direction"><button type="button" role="tab" id="a-in" aria-selected="true">To Anubis</button><button type="button" role="tab" id="a-out" aria-selected="false">From Anubis</button></div>
      <div class="two-fields">
        <label class="field" for="a-net"><span id="a-net-lbl">From</span><select id="a-net"></select></label>
        <label class="field" for="a-token"><span>Token</span><select id="a-token"><option>DAI</option><option>USDT</option><option>USDC</option></select></label>
      </div>
      <label class="field" for="a-amount"><span>Amount</span><input id="a-amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0"></label>
      <p class="small muted"><span id="a-balance"></span> <button type="button" class="btn-link" id="a-max">Max</button></p>
      <p class="small" id="a-get" aria-live="polite"></p>
      <p class="form-error" id="a-error" role="alert"></p>
      <button class="btn btn-safe" type="submit" id="a-go" disabled>Review and read the risks</button>
    </form>
    <p class="small muted">Going there for the first time? Bridge DAI: it is also what pays the network fees on Anubis Chain. Start with a very small amount.</p>
  </div>
  <div data-step="review" hidden>
    <p class="eyebrow">Review</p>
    <h1>Read this before you bridge</h1>
    <article class="card"><dl class="summary"><div><dt>You send</dt><dd id="v-send"></dd></div><div><dt>You receive</dt><dd id="v-get"></dd></div><div><dt>Through</dt><dd>Anubis Bridge (not run by Fort Wallet)</dd></div></dl></article>
    <article class="card"><h2>Fort Check</h2><ul class="checks" id="checks"></ul></article>
    <div class="banner-warn"><strong>High risk: you could lose everything you bridge.</strong> Anubis Chain and its bridge are run by third parties. Public reports accuse Origin (LGNS), the main project on this network, of being a Ponzi scheme. Fort Wallet did not verify these reports and does not recommend this network.</div>
    <form id="sign-form" class="card" novalidate>
      <label class="check"><input type="checkbox" data-risk="1"><span>I understand that this network and its bridge are not run or checked by Fort Wallet, and that I could lose the whole amount.</span></label>
      <label class="check"><input type="checkbox" data-risk="2"><span>I understand that a transfer cannot be cancelled, and that Fort Wallet can neither recover nor refund it.</span></label>
      <label class="check"><input type="checkbox" data-risk="3"><span>I made my own research, I decide freely, and I take full responsibility for this transfer and for what I do on Anubis Chain.</span></label>
      <label class="field" for="password"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
      <p class="form-error" id="sign-error" role="alert"></p>
      <div class="cta-row"><button class="btn btn-safe" type="submit" id="sign-btn" disabled>I accept the risk: sign and bridge</button><button class="btn btn-danger" type="button" id="cancel">Cancel</button></div>
      <p class="small muted">The date of your acceptance is kept with your account.</p>
    </form>
    <div id="blocked" hidden><p class="muted">Fort Check blocked this transfer. Nothing was signed.</p><button class="btn btn-neutral" type="button" id="back">Go back</button></div>
  </div>
  <div data-step="sending" hidden><div class="spinner" aria-hidden="true"></div><h2 id="sending-title">Signing on this device…</h2></div>
  <div data-step="sent" hidden>
    <p class="eyebrow">Submitted</p><h1 id="sent-title">Sent</h1>
    <article class="card"><p class="muted" id="sent-status" aria-live="polite">Waiting for the network…</p><p class="mono address small-addr" id="sent-hash"></p>
      <div id="claim" hidden><label class="field" for="claim-pw"><span>Password (to sign)</span><input id="claim-pw" type="password" autocomplete="current-password"></label><p class="form-error" id="claim-error" role="alert"></p><button class="btn btn-safe btn-sm" type="button" id="claim-btn">Claim my tokens</button></div>
      <div class="cta-row"><a class="btn btn-neutral btn-sm" id="sent-link" target="_blank" rel="noopener noreferrer">View on explorer</a><button class="btn btn-ghost btn-sm" type="button" id="new">New transfer</button><a class="btn btn-safe btn-sm" href="/app">Back to wallet</a></div></article>
  </div>
</div></section>`,
});

P.permissions = () => ({
  title: 'Token permissions · Fort Wallet',
  area: 'app',
  current: '/app/permissions',
  scripts: ['/vendor/ethers.umd.min.js', '/js/permissions.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="permissions">
  ${NAV.protectTabs(has(), '/app/permissions')}
  <p class="eyebrow">Token permissions</p>
  <h1>Who can spend your tokens</h1>
  <p class="muted">When you use an app, you often allow its contract to move one of your tokens. That permission stays until you remove it, even if you never use the app again. Remove the ones you do not need, the unlimited ones first.</p>
  <article class="card">
    <div id="p-pass" hidden><label class="field" for="password"><span>Password (to sign)</span><input id="password" type="password" autocomplete="current-password"></label></div>
    <p class="form-error" id="p-error" role="alert"></p>
    <p class="note-box small" id="p-tweets" hidden></p>
    <ul class="net-list" id="p-list"><li class="muted">Reading the blockchains…</li></ul>
    <p class="small muted" id="p-unread"></p>
    <button type="button" class="btn-link" id="p-refresh">Refresh</button>
  </article>
  <p class="small muted">This page lists the permissions given in transactions sent with Fort Wallet, on the website or in the extension. It does not show those given with another wallet app, or by a signature alone (Permit). If you brought a wallet from elsewhere, check it on an independent tool such as revoke.cash too.</p>
</div></section>`,
});

P.gas = () => ({
  title: 'Get gas · Fort Wallet',
  area: 'app',
  current: '/app/gas',
  scripts: ['/js/gas.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="gs-root">
  ${NAV.tradeTabs('/app/gas')}
  <p class="eyebrow">Get gas</p>
  <h1>The coin that pays the fees</h1>
  <p class="muted">Every network takes its fees in its own coin, called gas: ETH on Base, BNB on BNB Chain. Without a little of it, your tokens there cannot move. Bring some from what you already hold.</p>
  <article class="card" id="gs-stuck-box" hidden><h2>Stuck right now</h2><ul class="note-list" id="gs-stuck"></ul></article>
  <article class="card">
    <label class="field" for="gs-net"><span>Network that needs gas</span><select id="gs-net"></select></label>
    <p class="small muted" id="gs-have">Reading your balances…</p>
    <p class="label">How much</p>
    <div class="sw-presets" id="gs-amounts"><button type="button" data-usd="2" aria-pressed="false">$2</button><button type="button" data-usd="5" aria-pressed="true">$5</button><button type="button" data-usd="10" aria-pressed="false">$10</button></div>
    <div id="gs-pick" hidden><p class="label">Take it from</p><ul class="note-list" id="gs-from"></ul><p class="small muted">The next page shows the exact price and asks for your signature. On Ethereum itself, fees can be higher: $10 is safer there.</p></div>
    <p class="note-box small" id="gs-none" hidden>Nothing you hold can pay for this exchange: the network it starts from also needs a little of its own coin. Send some from an exchange or a friend to <a href="/app/receive">your address</a>.</p>
    <p class="form-error" id="gs-error" role="alert"></p>
  </article>
</div></section>`,
});

P.emergency = () => ({
  title: 'Emergency · Fort Wallet',
  area: 'app',
  current: '/app/emergency',
  scripts: [
    '/vendor/ethers.umd.min.js',
    ...(postOn() ? ['/js/solana-lite.js', '/js/setcode.js', '/js/xpay-rules.js'] : []),
    '/js/emergency.js',
  ],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="em-root"${process.env.TRADE_ENABLED === '1' ? ' data-trade="1"' : ''}>
  ${NAV.protectTabs(has(), '/app/emergency')}
  <p class="eyebrow">Emergency</p>
  <h1>Something is wrong</h1>
  <p class="muted">You signed something strange, or see a device you do not know? ${postOn() ? 'One button does four things: it logs out all your other devices, forgets the sites connected with WalletConnect, makes every tweet ask you first again, and takes back every token permission given through Fort Wallet, with the limits of your tweets.' : 'One button does three things: it logs out all your other devices, forgets the sites connected with WalletConnect, and takes back every token permission given through Fort Wallet.'}</p>
  <article class="card">
    <p id="em-count" role="status">Reading the blockchains…</p>
    <form id="em-form" novalidate>
      <label class="field" for="password"><span>Password (to sign)</span><input id="password" type="password" autocomplete="current-password"></label>
      <p class="small muted">Taking back a permission is a small transaction: each one costs a network fee, usually a few cents, more on Ethereum.</p>
      <p class="form-error" id="em-error" role="alert"></p>
      <button class="btn btn-danger btn-block" type="submit" id="em-go">Stop everything now</button>
    </form>
    <ul class="checks" id="em-steps"></ul>
    <p class="form-ok" id="em-done" role="status" hidden></p>
  </article>
  <article class="card">
    <h2>What this button cannot fix</h2>
    <p><strong>Someone saw your 12 words or a private key?</strong> Then they can sign like you, and nothing can stop them. Open a new wallet on a clean device and send everything there right away, the largest amounts first.</p>
    <p><strong>You have a Fort Vault?</strong> <a href="/app/vault">Freeze it now</a>: nothing can leave it until you decide.</p>
${postOn() ? `    <p><strong>Someone is in your X account?</strong> <a href="/app/x">Unlink it now</a>: its tweets then order nothing. Take your X account back afterwards.</p>\n` : ''}    <p><strong>You signed a permission by message only (Permit), or with another wallet app?</strong> It does not appear here. Check your address on an independent tool such as revoke.cash.</p>
    <p class="muted small">What was already taken cannot be brought back, by us or by anyone. People who promise to recover it for a fee are scammers.</p>
  </article>
</div></section>`,
});

P.connect = () => ({
  title: 'Connect an app · Fort Wallet',
  area: 'app',
  current: '/app/connect',
  scripts: appsOn() ? ['/vendor/ethers.umd.min.js', '/js/walletconnect.js', '/js/fortrequest.js', '/js/connect.js'] : ['/js/connect.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="wc-root">
  <p class="eyebrow">Connect an app</p>
  <h1>Use any site with your wallet</h1>
  <p class="muted">On the site, press "Connect wallet" and choose WalletConnect. Then scan its QR code here, or paste its link. Fort Check reads every request before you sign.</p>
  <p class="note-box small" id="wc-off" hidden>This is not switched on yet.</p>
  <p class="form-ok" id="wc-say" role="status"></p><p class="form-error" id="wc-error" role="alert"></p>

  <article class="card" id="wc-ask" hidden>
    <p class="eyebrow" id="wc-kind"></p><h2 id="wc-title"></h2>
    <dl class="summary" id="wc-facts"></dl>
    <pre class="wc-text" id="wc-text" translate="no" hidden></pre>
    <h3>Fort Check</h3>
    <ul class="checks" id="wc-checks"></ul>
    <details id="wc-raw-box" hidden><summary>Show the raw request</summary><pre class="wc-text" id="wc-raw" translate="no"></pre></details>
    <label class="check" id="wc-risk-box" hidden><input type="checkbox" id="wc-risk"><span>I understand the risk and still want to continue.</span></label>
    <div id="wc-pass-box" hidden><label class="field" for="wc-pass"><span>Password (to sign)</span><input id="wc-pass" type="password" autocomplete="current-password"></label></div>
    <p class="form-error" id="wc-ask-error" role="alert"></p>
    <div class="cta-row"><button class="btn btn-safe" type="button" id="wc-yes">Connect</button><button class="btn btn-ghost" type="button" id="wc-no">Refuse</button></div>
  </article>

  <article class="card" id="wc-new" hidden>
    <h2>New connection</h2>
    <form id="wc-form" novalidate>
      <label class="field" for="wc-uri"><span>Link from the site (starts with wc:)</span><input id="wc-uri" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="wc:…"></label>
      <div class="cta-row"><button class="btn btn-safe" type="submit">Connect</button><button class="btn btn-neutral site-only" type="button" id="wc-scan">Scan the QR code</button><label class="btn btn-ghost wc-file">Choose a picture<input type="file" id="wc-pic" accept="image/*"></label></div>
    </form>
    <div id="wc-cam" hidden><video id="wc-video" playsinline muted></video><p class="small muted">Point the camera at the code. The picture stays on this device.</p></div>
    <p class="small muted">Site open on this same phone? In its WalletConnect window choose "Copy link", come back here and paste it.</p>
  </article>
  <article class="card" id="wc-sites" hidden><h2>Connected sites</h2><ul class="note-list" id="wc-list"></ul><p class="small muted">Keep this page open while you use a site: requests arrive here. A connection ends by itself after 7 days.</p></article>
  <p class="small muted">Works with Ethereum-type networks. For Solana sites on a computer, use the browser extension. Messages travel encrypted through WalletConnect's relay, which can see your internet address. Portions © 2025 Reown, Inc. All Rights Reserved. <a href="/walletconnect-license.txt">License</a></p>
</div></section>`,
});

// the map of the wallet, by need (views/nav.js)
P.menu = (user, lang) => ({
  title: 'What do you want to do? · Fort Wallet',
  area: 'app',
  current: '/app/menu',
  scripts: ['/js/menu.js'],
  body: `
<section class="app-wrap"><div class="wrap">
  <h1>What do you want to do?</h1>
  <form id="need-form" class="need-form" role="search" novalidate><label class="field" for="need-q"><span class="sr-only">Search an action</span><input id="need-q" type="search" autocomplete="off" spellcheck="false" placeholder="Search: send, password, bridge…"></label></form>
  <p class="note-box small" id="need-none" hidden>Nothing has this name here. Try another word, or ask in the <a href="/app/chat">chat</a>.</p>
  <div class="need-groups">
    ${NAV.needs(has())
      .map((g) => `<section class="need-group" id="need-${g.id}"><h2>${g.title}</h2>${NAV.cards(g.list)}</section>`)
      .join('\n    ')}
  </div>
  <div class="cta-row need-end"><span class="embed-only">${langMenu(lang)}</span><button class="btn btn-neutral" type="button" data-action="logout">Log out</button></div>
</div></section>`,
});

P.protect = () => ({
  title: 'Protect your wallet · Fort Wallet',
  area: 'app',
  current: '/app/protect',
  body: `
<section class="app-wrap"><div class="wrap narrow">
  <h1>Protect your wallet</h1>
  <p class="muted">Start with your 12 words. For larger amounts, add a Vault.</p>
  ${NAV.cards(NAV.needs(has()).find((g) => g.id === 'protect').list)}
</div></section>`,
});

// what came in and went out (lib/moves.js, lib/history.js)
P.history = () => ({
  title: 'History · Fort Wallet',
  area: 'app',
  current: '/app/history',
  scripts: ['/js/moves.js', '/js/history.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow">
  <h1>History</h1>
  <p class="muted">What you received, sent and swapped, on every network, with its value in dollars that day.</p>
  <form id="hs-form" class="hs-tools" novalidate>
    <fieldset class="seg hs-kinds"><legend class="sr-only">Show</legend>
      <label><input type="radio" name="hs-kind" value="" checked><span>All</span></label>
      <label><input type="radio" name="hs-kind" value="in"><span>Received</span></label>
      <label><input type="radio" name="hs-kind" value="out"><span>Sent</span></label>
      <label><input type="radio" name="hs-kind" value="swap"><span>Swaps</span></label>
    </fieldset>
    <label class="field" for="hs-q"><span class="sr-only">Search in the history</span><input id="hs-q" type="search" autocomplete="off" spellcheck="false" placeholder="Search: a name, a token, an address…"></label>
  </form>
  <article class="card">
    <p class="small muted" id="hs-reading" role="status" hidden>Reading the networks…</p>
    <ul class="mvs" id="hs-list"><li class="muted">Loading…</li></ul>
    <button class="btn btn-neutral btn-block" type="button" id="hs-more" hidden>Older</button>
    <p class="small muted" id="hs-hidden" hidden><span id="hs-hidden-text"></span> <button type="button" class="btn-link pf-toggle" id="hs-hidden-btn">Show them</button></p>
  </article>
  <article class="card">
    <h2>A file for your taxes</h2>
    <p class="muted small">Every operation of the year, one per line: date, amounts, value in dollars, fees, network, name and transaction number. It opens in Excel, Google Sheets or Numbers.</p>
    <form id="hs-file" novalidate>
      <div class="two-fields">
        <label class="field" for="hs-year"><span>Year</span><select id="hs-year"></select></label>
        <label class="field" for="hs-format"><span>Numbers written as</span><select id="hs-format"><option value="standard">1234.56</option><option value="european">1234,56 (Europe)</option></select></label>
      </div>
      <p class="form-error" id="hs-file-error" role="alert"></p>
      <button class="btn btn-safe" type="submit">Download the file</button>
    </form>
    <p class="small muted hs-note">Dates are in UTC. Values come from public prices and can differ a little from your exchange. This file is a help for your declaration, not tax advice.</p>
  </article>
  <article class="card">
    <h2>Older operations</h2>
    <p class="muted small" id="hs-since"></p>
    <p class="muted small">If you brought a wallet you already had, its older operations are on the networks' own sites:</p>
    <p class="small" id="hs-explorers"></p>
    <p class="muted small">On networks you added by hand, only what you send from Fort Wallet is listed.</p>
    <div class="note-box small" id="hs-holes" hidden></div>
  </article>
</div></section>`,
});

// "Where is my money?" (lib/find.js)
P.find = () => ({
  title: 'Where is my money? · Fort Wallet',
  area: 'app',
  current: '/app/find',
  scripts: ['/js/moves.js', '/js/find.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow">
  <h1>Where is my money?</h1>
  <p class="muted">Money rarely disappears. Most of the time it arrived on a network your wallet does not show, or it is still on its way.</p>
  <article class="card">
    <h2>Search every network</h2>
    <p class="muted small">Your address is the same on every EVM network. This looks at it on all the networks Fort Wallet knows, about 60, with their main tokens. It takes about 15 seconds.</p>
    <button class="btn btn-safe" type="button" id="fd-scan">Search my money</button>
    <p class="small muted" id="fd-wait" role="status" hidden>Looking at every network…</p>
    <p class="form-error" id="fd-scan-error" role="alert"></p>
    <div id="fd-found" aria-live="polite"></div>
  </article>
  <article class="card">
    <h2>Someone says "I have sent it"</h2>
    <p class="muted small">Ask for the transaction number (also called hash, TxID or signature), or a link to it, and paste it here. The answer says where the money went, and whether it is yours.</p>
    <form id="fd-form" novalidate>
      <label class="field" for="fd-text"><span>Transaction number or link</span><textarea id="fd-text" class="mono" rows="2" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></textarea></label>
      <p class="form-error" id="fd-error" role="alert"></p>
      <button class="btn btn-safe" type="submit">Look for it</button>
    </form>
    <div id="fd-answer" aria-live="polite"></div>
  </article>
  <article class="card">
    <h2>Still nothing?</h2>
    <ul class="fd-tips">
      <li><strong>It comes from an exchange.</strong> Look at the withdrawal in the exchange: while it says "processing", nothing has been sent yet. Once it is sent, the exchange shows a transaction number: paste it above.</li>
      <li><strong>The sender used another kind of network.</strong> Tron, TON, XRP, Cardano or Lightning use other addresses: money sent there never comes to this wallet. Only the sender, or the exchange, can take it back.</li>
      <li><strong>The address was wrong.</strong> Compare the address the sender used with yours, on the <a href="/app/receive">Receive</a> page.</li>
      <li><strong>Nobody can find lost crypto for a fee.</strong> People who promise it, here or on social networks, are thieves. Never give your 12 words to anyone.</li>
    </ul>
  </article>
</div></section>`,
});

// asking for money, and the page that a request opens (lib/asks.js)
P.request = () => ({
  title: 'Ask for money · Fort Wallet',
  area: 'app',
  current: '/app/request',
  scripts: ['/vendor/qrcode.js', '/js/paylink.js', '/js/moves.js', '/js/request.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow">
  ${NAV.moveTabs(has(), '/app/request')}
  <h1>Ask for money</h1>
  <p class="muted">You make a link, you send it, they pay in a few presses. Good for a shared bill, a rent or a sale.</p>
  <form class="card" id="rq-form" novalidate>
    <fieldset class="seg"><legend class="sr-only">Who pays</legend>
      <label><input type="radio" name="rq-kind" value="one" checked><span>One person</span></label>
      <label><input type="radio" name="rq-kind" value="split"><span>Split a bill</span></label>
    </fieldset>
    <div class="two-fields">
      <label class="field" for="rq-amount"><span id="rq-amount-label">Amount</span><input id="rq-amount" inputmode="decimal" autocomplete="off" placeholder="20"></label>
      <label class="field" for="rq-unit"><span>In</span><select id="rq-unit"><option value="USD">Dollars</option><option value="ETH">ETH</option><option value="SOL">SOL</option><option value="BTC">BTC</option><option value="BNB">BNB</option><option value="POL">POL</option></select></label>
    </div>
    <p class="small muted" id="rq-unit-note"></p>
    <div id="rq-split" hidden><label class="field" for="rq-people"><span>How many people share it, you included</span><input id="rq-people" type="number" inputmode="numeric" min="2" max="21" value="4"></label><p id="rq-share" class="rq-share" role="status"></p></div>
    <label class="field" for="rq-name"><span>Your name, as they know you</span><input id="rq-name" autocomplete="off" maxlength="30"></label>
    <label class="field" for="rq-note"><span>What is it for? (optional)</span><input id="rq-note" autocomplete="off" maxlength="80" placeholder="Pizza on Friday"></label>
    <label class="check" id="rq-x-row" hidden><input type="checkbox" id="rq-x"><span id="rq-x-text"></span></label>
    <p class="form-error" id="rq-error" role="alert"></p>
    <button class="btn btn-safe btn-block" type="submit">Create the link</button>
    <p class="small muted hs-note">Whoever has the link sees your name, your message and your public address. The link works for 30 days, and you can close it at any time.</p>
  </form>
  <article class="card" id="rq-new" hidden>
    <h2>Your link is ready</h2>
    <p id="rq-new-text"></p>
    <div id="rq-new-link"></div>
    <button class="btn-link" type="button" id="rq-again">Ask for something else</button>
  </article>
  <article class="card">
    <h2>My requests</h2>
    <ul class="mvs" id="rq-list"><li class="muted">Loading…</li></ul>
  </article>
</div></section>`,
});

// shared pockets (lib/pockets.js, evm/src/FortPocket.sol)
P.pockets = () => ({
  title: 'Shared pockets · Fort Wallet',
  area: 'app',
  current: '/app/pockets',
  scripts: [
    '/vendor/ethers.umd.min.js',
    '/vendor/qrcode.js',
    '/js/paylink.js',
    '/js/pocketlib.js',
    '/js/solana-lite.js',
    '/js/pocketsol.js',
    '/js/pockets.js',
  ],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="pk-root">
  ${NAV.moveTabs(has(), '/app/pockets')}
  <p class="eyebrow">Shared pockets</p>
  <h1>Money set aside for several wallets</h1>
  <p class="muted">Someone puts money in a contract, and names the wallets that can come and take some. Each one has a maximum, fixed for good. Taking money costs them nothing: the pocket pays the network fee.</p>
  <div class="pk-beta" id="pk-beta" hidden><span class="stamp stamp-warn">Test version</span> <p>The contracts are new: use small amounts, never money that you cannot afford to lose.</p><ul class="pk-nets" id="pk-nets"></ul></div>
  <p class="muted" id="pk-wait">Loading…</p>

  <article class="card" id="pk-terms" hidden>
    <h2>Read this, then sign it</h2>
    <p class="muted" id="pk-terms-why"></p>
    <ol class="pk-points" id="pk-points" translate="no"></ol>
    <form id="pk-terms-form" novalidate>
      <label class="check"><input type="checkbox" id="pk-accept"> <span id="pk-accept-text" translate="no"></span></label>
      <label class="field" for="pk-terms-pass"><span>Password</span><input id="pk-terms-pass" type="password" autocomplete="current-password"></label>
      <p class="form-error" id="pk-terms-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit" id="pk-terms-go">Sign with my wallet</button>
    </form>
    <p class="small muted">You do this once. Signing is free, and nothing is sent to the network. The text and your signature are kept with your account.</p>
  </article>

  <p class="note-box" id="pk-missing" hidden>None of the wallets of your account is on the list of this pocket. Is the right one in another app? <a href="/app/wallets#import">Import it here</a>, then come back to this page.</p>
  <section id="pk-for" hidden><h2>For you</h2><ul class="pk-list" id="pk-you"></ul></section>
  <section id="pk-own" hidden><h2>Pockets you opened</h2><ul class="pk-list" id="pk-mine"></ul></section>
  <article class="card" id="pk-none" hidden><h2>Nothing for you yet</h2><p class="muted">When someone opens a pocket for one of your wallets, it appears here and you get a message. A wallet that you have in another app counts too, once it is <a href="/app/wallets#import">imported here</a>.</p></article>
  <p class="note-box small" id="pk-closed" hidden></p>

  <article class="card" id="pk-new" hidden>
    <h2>Open a pocket</h2>
    <p class="small muted" id="pk-test" hidden></p>
    <form id="pk-form" novalidate>
      <div class="two-fields">
        <label class="field" for="pk-net"><span>Network</span><select id="pk-net"></select></label>
        <label class="field" for="pk-money"><span>Money</span><select id="pk-money"></select></label>
      </div>
      <h3>Who can take money</h3>
      <p class="small muted">Write the address of each wallet, and the most it can take in all. Its owner takes the money on this page, with the main wallet of their account or with one they imported. Never write an address at an exchange: nobody could take that money.</p>
      <ul class="pk-rows" id="pk-rows"></ul>
      <div class="cta-row pk-tools"><button type="button" class="btn btn-neutral btn-sm" id="pk-add">Add a wallet</button><button type="button" class="btn btn-ghost btn-sm" id="pk-paste-open">Paste a list</button></div>
      <div id="pk-paste-box" hidden>
        <label class="field" for="pk-paste"><span>One wallet per line: its address, the most it can take, a name if you like</span><textarea id="pk-paste" rows="4" autocomplete="off" spellcheck="false" placeholder="0x…  20  Marie"></textarea></label>
        <button type="button" class="btn btn-neutral btn-sm" id="pk-paste-go">Add these wallets</button>
      </div>
      <div class="own-row" id="pk-known" hidden><span class="small muted">People and wallets you know:</span> <span id="pk-known-list"></span></div>
      <label class="field" for="pk-same"><span>The same maximum for all (optional)</span><input id="pk-same" type="text" inputmode="decimal" autocomplete="off"></label>

      <h3>The money</h3>
      <label class="field" for="pk-amount"><span id="pk-amount-label">What you put in</span><input id="pk-amount" type="text" inputmode="decimal" autocomplete="off"></label>
      <p class="small muted" id="pk-sum"></p>
      <label class="field" for="pk-back"><span>When can you take back what is left?</span><select id="pk-back"><option value="0">At any time</option><option value="7">In 7 days at the earliest</option><option value="30">In 30 days at the earliest</option><option value="90">In 90 days at the earliest</option></select></label>

      <fieldset class="pk-cost" id="pk-cost" hidden>
        <legend>What it costs to open</legend>
        <p class="small muted">Paid once to Fort Wallet, when the pocket opens. Taking money stays free for everyone.</p>
        <div class="pk-ways" id="pk-ways"></div>
        <p class="small muted" id="pk-have"></p>
      </fieldset>

      <h3>For them</h3>
      <label class="field" for="pk-name"><span>Your name, as they know you</span><input id="pk-name" autocomplete="off" maxlength="30"></label>
      <label class="field" for="pk-text"><span>What is it for? (optional)</span><input id="pk-text" autocomplete="off" maxlength="80" placeholder="Holidays with the team"></label>
      <p class="form-error" id="pk-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit" id="pk-check">Check before opening</button>
    </form>

    <div id="pk-review" hidden>
      <p class="eyebrow">Review</p>
      <h3>Read this before you sign</h3>
      <dl class="summary">
        <div><dt>You put in</dt><dd id="pr-put"></dd></div>
        <div id="pr-cost-row" hidden><dt>Price of the opening</dt><dd><span id="pr-cost"></span><span class="small muted pr-to"><span>To Fort Wallet:</span> <span class="mono" id="pr-to" translate="no"></span></span></dd></div>
        <div><dt>Network</dt><dd id="pr-net"></dd></div>
        <div><dt>Wallets</dt><dd><ul class="pr-wallets" id="pr-wallets"></ul></dd></div>
        <div><dt>Kept for their network fees</dt><dd id="pr-fees"></dd></div>
        <div><dt>You can take back what is left</dt><dd id="pr-back"></dd></div>
        <div><dt>Your network fee (estimate)</dt><dd id="pr-fee"></dd></div>
      </dl>
      <ul class="checks" id="pr-checks"></ul>
      <form id="pk-sign" novalidate>
        <label class="field" for="password"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
        <p class="form-error" id="pk-sign-error" role="alert"></p>
        <div class="cta-row"><button class="btn btn-safe" type="submit" id="pk-go">Open the pocket</button><button class="btn btn-neutral" type="button" id="pk-edit">Edit</button></div>
      </form>
    </div>
    <div id="pk-work" hidden><ul class="checks" id="pk-steps"></ul><p class="small muted">Keep this page open. It takes a few seconds.</p></div>
    <div id="pk-done" hidden>
      <h3>Your pocket is open</h3>
      <p>The people whose wallets are already in Fort Wallet have a message. For the others, send this link:</p>
      <div id="pk-link"></div>
      <button class="btn-link" type="button" id="pk-again">Open another pocket</button>
    </div>
  </article>
  <details class="pk-more" id="pk-signed" hidden><summary id="pk-signed-when"></summary><pre class="pk-signed-text" id="pk-signed-text" translate="no"></pre><p class="small muted">Signature: <span class="mono small-addr" id="pk-signature" translate="no"></span></p></details>
</div></section>`,
});

// the link of a pocket, for someone who may not have an account yet
P.pocket = () => ({
  title: 'A shared pocket · Fort Wallet',
  current: '/pocket',
  noindex: true,
  scripts: ['/js/pocket.js'],
  body: `
<section class="auth"><div class="auth-card pay-card">
  <div data-pk="wait"><p class="muted">Loading…</p></div>
  <div data-pk="on" hidden>
    <p class="eyebrow">A shared pocket</p>
    <h1><span id="po-name" translate="no"></span> <span>set money aside</span></h1>
    <p class="py-note" id="po-note" translate="no" hidden></p>
    <p id="po-text"></p>
    <p class="risk-box small" id="po-reported" hidden>Several people reported this pocket. Never pay anything to take money from it.</p>
    <a class="btn btn-safe btn-block" id="po-go" href="/login">See what is for me</a>
    <p class="small muted">No account yet? <a id="po-new" href="/signup">Open one</a>: it is free, and takes a minute. The wallet on the list is in MetaMask or in another app? Import it in your account with its private key or its words, on the page "Your wallets".</p>
    <div class="pk-beta" id="po-beta" hidden><span class="stamp stamp-warn">Test version</span> <p>The contract is new, and you will be asked to accept that risk.</p></div>
    <div class="note-box small py-care"><p><strong>Do you know this person?</strong> They typed their name and their message themselves. Taking money from a pocket never costs anything: if someone asks you to pay first, it is a scam.</p><p>Fort Wallet never asks you for your words or your password, except on its own pages.</p></div>
  </div>
  <div data-pk="over" hidden><h1 id="po-over-title"></h1><p class="muted" id="po-over-text"></p><a class="btn btn-neutral btn-block" href="/">What is Fort Wallet?</a></div>
</div></section>`,
});

P.pay = () => ({
  title: 'A payment request · Fort Wallet',
  current: '/pay',
  noindex: true,
  scripts: ['/vendor/qrcode.js', '/js/paylink.js', '/js/pay.js'],
  body: `
<section class="auth"><div class="auth-card pay-card">
  <div data-pay="wait"><p class="muted">Loading…</p></div>
  <div data-pay="ask" hidden>
    <p class="eyebrow">A payment request</p>
    <h1><span id="py-name" translate="no"></span> <span>asks you for</span></h1>
    <p class="py-amount" id="py-amount"></p><p class="small muted" id="py-usd"></p>
    <p class="py-note" id="py-note" translate="no" hidden></p>
    <p class="small py-x" id="py-handle" hidden><strong id="py-handle-name" translate="no"></strong> <span>on X, checked by Fort Wallet</span></p>
    <p class="small muted" id="py-count" hidden></p>
    <p class="note-box small" id="py-just" role="status" hidden>A payment has just arrived. Thank you!</p>
    <p class="risk-box small" id="py-reported" hidden>Several people reported this request. Do not pay it unless you are sure of who sent it.</p>
    <p class="note-box small" id="py-mine" hidden>This is your own request. <a href="/app/request">See who has paid</a></p>
    <a class="btn btn-safe btn-block" id="py-go" href="/login">Pay with Fort Wallet</a>
    <details class="py-other"><summary>Pay with another wallet</summary>
      <label class="field" for="py-way"><span>Pay in</span><select id="py-way"></select></label>
      <div class="qr" id="py-qr"></div>
      <p class="small muted">Scan it with your wallet app, or <a id="py-open">open the app on this phone</a>. Some wallets cannot read it: copy these instead.</p>
      <dl class="sw-details">
        <div><dt>Network</dt><dd id="py-net"></dd></div>
        <div><dt>Exact amount</dt><dd><span id="py-exact"></span> <button type="button" class="btn btn-neutral btn-sm" data-py="amount">Copy</button></dd></div>
        <div><dt>Address</dt><dd><span class="mono small-addr" id="py-to" translate="no"></span> <button type="button" class="btn btn-neutral btn-sm" data-py="to">Copy</button></dd></div>
      </dl>
      <p class="small muted">Send the exact amount: this page then says "Paid" by itself, in about a minute.</p>
    </details>
    <div class="note-box small py-care"><p><strong>Do you know this person?</strong> They typed their name and their message themselves. If you were not expecting this request, ask them another way before you pay: a payment cannot be taken back.</p><p>Fort Wallet never asks you for money. <button type="button" class="btn-link" id="py-report">Report this request</button></p></div>
  </div>
  <div data-pay="over" hidden>
    <h1 id="py-over-title"></h1><p class="muted" id="py-over-text"></p>
    <a class="btn btn-neutral btn-block" href="/">What is Fort Wallet?</a>
  </div>
</div></section>`,
});

P.receive = () => ({
  title: 'Receive · Fort Wallet',
  area: 'app',
  current: '/app/receive',
  scripts: ['/vendor/qrcode.js', '/js/receive.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow">
  ${NAV.moveTabs(has(), '/app/receive')}
  <p class="eyebrow">Receive</p>
  <h1>Your addresses</h1>
  <div class="tabs" role="tablist">
    <button class="tab" role="tab" aria-selected="true" data-tab="evm" type="button">${netImg('robinhood')}${netImg('ethereum')}Robinhood Chain &amp; EVM</button>
    <button class="tab" role="tab" aria-selected="false" data-tab="sol" type="button">${netImg('solana')}Solana</button>
    <button class="tab" role="tab" aria-selected="false" data-tab="btc" type="button">${netImg('bitcoin')}Bitcoin</button>
  </div>
  <article class="card receive-card">
    <div class="qr" id="qr" aria-label="QR code of your address"></div>
    <div class="receive-info">
      <p class="label" id="r-label">Robinhood Chain and every EVM network</p>
      <p class="address mono" id="r-address">…</p>
      <button class="btn btn-neutral btn-sm" type="button" id="r-copy">Copy address</button>
      <p class="small muted" id="r-note">Works on Robinhood Chain, Ethereum, Base, Arbitrum, OP Mainnet, Polygon and BNB Chain. Check that the sender uses one of these networks.</p>
    </div>
  </article>
${postOn() ? `  <p class="note-box small x-warn" id="r-tweets" hidden>Your tweets pay straight from this address. While this is on, some exchanges cannot send ETH, BNB or POL to it. If a withdrawal fails, switch it off in <a href="/app/x">Send by tweet</a>, then try again.</p>\n` : ''}  <div class="note-box"><strong>Never</strong> mix networks: Solana assets only to the Solana address, bitcoin only to the Bitcoin address, EVM assets only to the EVM address. Exchanges ask you to pick the network: choose the one shown here.</div>
</div></section>`,
});

P.send = () => ({
  title: 'Send · Fort Wallet',
  area: 'app',
  current: '/app/send',
  scripts: ['/vendor/ethers.umd.min.js', '/js/solana-lite.js', '/js/bitcoin-lite.js', '/js/gaslesslib.js', '/js/send.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="send">
  <div data-step="form">
    ${NAV.moveTabs(has(), '/app/send')}
    <p class="eyebrow">Send</p>
    <h1>Send crypto</h1>
    <p class="muted">Every send goes through <strong>Fort Check</strong> before you sign: address typos, look-alike addresses, contracts, balance and a live simulation.</p>
    <article class="card ask-banner" id="ask-banner" hidden>
      <p><strong id="ask-title"></strong></p>
      <p class="small" id="ask-note" translate="no"></p>
      <p class="small muted" id="ask-help"></p>
      <label class="field" for="ask-name" id="ask-name-row"><span>Your name, so that they know who paid (optional)</span><input id="ask-name" maxlength="30" autocomplete="off"></label>
    </article>
    <form id="send-form" class="card" novalidate>
      <div class="two-fields">
        <label class="field" for="network"><span>Network</span><select id="network"></select></label>
        <label class="field" for="asset"><span>Asset</span><select id="asset"></select></label>
      </div>
      <p class="small add-net"><a href="/app/networks">+ Add a network or a token</a></p>
      <label class="field" for="to"><span>Recipient address</span><input id="to" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" list="contacts" placeholder="0x… or Solana address"></label>
      <datalist id="contacts"></datalist>
      <div class="own-row" id="own-row" hidden><span class="small muted">Or one of your wallets:</span> <span id="own-list"></span></div>
      <label class="field" for="amount"><span>Amount</span>
        <div class="amount-row"><input id="amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0.00"><button class="btn btn-sm btn-ghost" type="button" id="max">Max</button></div>
      </label>
      <p class="small muted" id="balance-line">Balance: …</p>
      <p class="small muted" id="fee-line" hidden></p>
      <p class="form-error" id="send-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit">Review with Fort Check</button>
    </form>
  </div>

  <div data-step="checking" hidden>
    <div class="spinner" aria-hidden="true"></div>
    <h2>Fort Check is reviewing this transfer…</h2>
  </div>

  <div data-step="review" hidden>
    <p class="eyebrow">Review</p>
    <h1>Check before you sign</h1>
    <article class="card">
      <dl class="summary">
        <div><dt>Network</dt><dd id="rv-network"></dd></div>
        <div><dt>You send</dt><dd id="rv-amount"></dd></div>
        <div><dt>To</dt><dd><span class="ident-inline"><img id="rv-ident" alt="" width="22" height="22"></span><span class="mono chunked" id="rv-to"></span></dd></div>
        <div><dt>Network fee (estimate)</dt><dd id="rv-fee"></dd></div>
        <div><dt>Balance change</dt><dd id="rv-change"></dd></div>
      </dl>
    </article>
    <article class="card">
      <h2>Fort Check</h2>
      <ul class="checks" id="checks"></ul>
    </article>
    <form id="sign-form" class="card" novalidate>
      <div id="confirm-box" hidden>
        <label class="field" for="confirm-last"><span id="confirm-label">Type the last 4 characters of the recipient address</span><input id="confirm-last" type="text" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      </div>
      <label class="field" for="contact-label"><span>Save this address as (optional)</span><input id="contact-label" type="text" maxlength="40" autocomplete="off" placeholder="e.g. My Coinbase account"></label>
      <label class="field" for="password"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
      <p class="form-error" id="sign-error" role="alert"></p>
      <div class="cta-row">
        <button class="btn btn-safe" type="submit" id="sign-btn">Sign and send</button>
        <button class="btn btn-neutral" type="button" id="back">Edit</button>
      </div>
    </form>
  </div>

  <div data-step="sending" hidden>
    <div class="spinner" aria-hidden="true"></div>
    <h2>Signing on this device and sending…</h2>
  </div>

  <div data-step="sent" hidden>
    <p class="eyebrow">Sent</p>
    <h1 id="sent-title">Transfer sent</h1>
    <article class="card">
      <p class="muted" id="sent-status">Waiting for the network to confirm…</p>
      <p class="form-ok" id="sent-ask" role="status" hidden></p>
      <p class="mono address small-addr" id="sent-hash"></p>
      <div class="cta-row"><a class="btn btn-neutral btn-sm" id="sent-link" target="_blank" rel="noopener noreferrer">View on explorer</a><a class="btn btn-safe btn-sm" href="/app">Back to wallet</a></div>
    </article>
  </div>
</div></section>`,
});

// (i) buttons: a tap shows a short explanation under the item (common.js). Text only, no HTML.
const info = (t) =>
  `<button type="button" class="info" data-info="${t.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" aria-label="What is this?" aria-expanded="false">i</button>`;

P.vault = () => ({
  title: 'Vault · Fort Wallet',
  area: 'app',
  current: '/app/vault',
  scripts: ['/vendor/ethers.umd.min.js', '/js/vault.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="vault">
  ${NAV.protectTabs(has(), '/app/vault')}
  <p class="eyebrow">Vault</p>
  <h1>Your vault</h1>
  <div class="notice notice-warn" id="vault-beta"><strong>Test network.</strong> This network uses test tokens that have no value: try every feature of the vault here, safely, before using real money.</div>
  <div class="notice notice-danger" id="vault-mainnet" hidden><strong>REAL MONEY, NOT AUDITED.</strong> This network uses real funds and the vault contracts have not been audited yet. Only use amounts you can afford to lose.</div>
  <div class="notice notice-warn" id="vault-audited" hidden><strong>Real money.</strong> Vault contracts audited by <span id="vault-auditor"></span>. An audit lowers the risk but never removes it: start with small amounts.</div>
  <p class="muted" id="vault-off" hidden>Vaults are not available yet.</p>

  <div id="vault-main" hidden>
    <label class="field" for="v-network"><span>Network ${info('The blockchain your vault lives on. Test networks use tokens with no value. On real networks, start with small amounts: no security review removes every risk.')}</span><select id="v-network"></select></label>
    <p class="small muted" id="v-faucet" hidden>Need test ETH for fees? Use the <a id="v-faucet-link" target="_blank" rel="noopener noreferrer">official faucet</a>, then come back. <button type="button" class="btn btn-neutral btn-sm" id="v-mint" hidden>Get 1,000 test dollars</button></p>
    <p class="small muted" id="v-wallet-bal"></p>
    <div class="v-status" aria-live="polite"><p class="form-error" id="v-error" role="alert"></p><p class="small" id="v-ok" role="status"></p><p class="small muted" id="v-busy"></p></div>

    <!-- guardian of someone else's vault (opened from a link the owner sent) -->
    <div id="v-guard" hidden>
      <article class="card">
        <h2>You are a guardian ${info('You were chosen as a guardian of this vault. You can approve what the owner asks, cancel withdrawals they did not ask for, or freeze the vault. Always call the owner before approving.')}</h2>
        <p class="small muted">Vault <span class="mono" id="g-vault"></span>, owned by <span class="mono" id="g-owner"></span>.</p>
        <p id="g-status"></p>
      </article>
      <article class="card notice-danger" id="g-alerts" hidden>
        <h2>Needs your attention ${info('An emergency exit, a new emergency key, a recovery or a guardian change is waiting. Call the owner on a channel you trust before you act. Back an exit or vote a recovery only if the owner asked you to.')}</h2>
        <ul class="vault-list" id="g-alerts-list"></ul>
      </article>
      <article class="card" id="g-recover-card">
        <h2>Help the owner recover ${info("If the owner lost their phone or password, they make a new Fort Wallet account and send you its address. When enough guardians vote for it, the vault goes to that address after the waiting time. The owner's paper key can back it, so a thief cannot stop it.")}</h2>
        <label class="field" for="g-rec-addr"><span>The owner's new address (ask them by phone or in person)</span><input id="g-rec-addr" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
        <button type="button" class="btn btn-neutral" id="g-rec-vote">Vote to give the vault to this address</button>
      </article>
      <article class="card" id="g-approve-card" hidden>
        <h2>Approve a trusted address</h2>
        <p>The owner asks you to trust this address, so they can send to it at once:</p>
        <p class="mono address small-addr" id="g-approve-addr"></p>
        <p class="small"><strong>Before approving, call the owner or ask them in person</strong> to read you the last 6 characters of this address. A thief who stole their phone could send you this same request.</p>
        <p class="small muted" id="g-approve-state"></p>
      </article>
      <article class="card" id="g-pay-card" hidden>
        <h2>Approve a payment now</h2>
        <p>The owner asks you to let this payment leave now instead of waiting:</p>
        <p id="g-pay-what"></p>
        <p class="mono address small-addr" id="g-pay-to"></p>
        <p class="small"><strong>Before approving, call the owner or ask them in person</strong> to confirm the amount and the last 6 characters of the recipient. A thief who stole their phone could send you this same request.</p>
        <p class="small muted" id="g-pay-state"></p>
        <button type="button" class="btn btn-safe" id="g-pay" hidden>Approve this payment</button>
      </article>
      <article class="card" id="g-set-card" hidden>
        <h2>Approve a change of settings</h2>
        <p>The owner asks you to apply this looser setting now instead of waiting:</p>
        <p id="g-set-what"></p>
        <p class="small"><strong>Before approving, call the owner or ask them in person</strong> to confirm the new amounts or waiting time. A thief who stole their phone could send you this same request.</p>
        <p class="small muted" id="g-set-state"></p>
        <button type="button" class="btn btn-safe" id="g-set" hidden>Approve this change</button>
      </article>
      <label class="field" for="v-gpass"><span>Your password (unlocks signing for 5 minutes on every page)</span><input id="v-gpass" type="password" autocomplete="current-password"></label>
      <div class="cta-row"><button type="button" class="btn btn-safe" id="g-approve" hidden>Approve this address</button><button type="button" class="btn btn-danger" id="g-freeze">Freeze this vault</button></div>
      <article class="card">
        <h2>Waiting withdrawals</h2>
        <p class="small muted">If the owner did not ask for one, cancel it.</p>
        <ul class="vault-list" id="g-held"></ul>
      </article>
    </div>

    <!-- no vault yet -->
    <form id="v-create" class="card" novalidate hidden>
      <h2>Create your vault</h2>
      <p class="muted">Money in the vault follows rules that live on the blockchain. They hold even if your password or this website is compromised.</p>
      <fieldset class="seg" id="v-mode"><legend>How do you want to protect withdrawals? ${info('How money can leave the vault. Limit and waiting time: small amounts leave at once, bigger ones wait and can be cancelled. Limit only: same, with the shortest wait this network allows. Waiting time only: every withdrawal waits, whatever the amount.')}</legend>
        <label><input type="radio" name="mode" value="both" checked><span>Limit and waiting time</span></label>
        <label><input type="radio" name="mode" value="limit"><span>Limit only</span></label>
        <label><input type="radio" name="mode" value="delay"><span>Waiting time only</span></label>
      </fieldset>
      <p class="small muted" id="v-mode-help"></p>
      <div id="v-limits-box"><h3>Limits ${info('Instant up to (per send): the largest single amount that can leave at once. Instant per 24 h: the most that can leave at once over any 24 hours. Anything above waits and can be cancelled. This is the most a thief with your phone could take quickly, so keep it low.')}</h3><div id="v-limits"></div></div>
      <label class="field" for="v-delay"><span>Waiting time for everything else ${info('How long a withdrawal above your limits waits before it can leave. During that time you or a guardian can cancel it. Longer is safer; 24 hours is the minimum on this network.')}</span><select id="v-delay"></select></label>
      ${info('Off (default): a send within your limits leaves at once to any address, after a warning if the address is new. On: only addresses you trusted in advance get instant sends; everything else waits.')}<label class="check"><input type="checkbox" id="v-strict"><span>Stricter: instant sends only to trusted addresses. Every new recipient then waits the waiting time (or a guardian's approval). Without it, a send within your limits leaves at once to any address.</span></label>
      <h3>Guardians ${info('People you trust, each with their own wallet (a Fort Wallet account is easiest). A guardian can freeze your vault, cancel a waiting withdrawal, approve something at once, and help move your vault to a new phone. A guardian can never take your money.')}</h3>
      <p class="small muted">People you trust (their own wallet addresses). Each can freeze the vault and cancel a waiting withdrawal. Enough of them together can give the vault to your new phone if you lose this one. They can never take your money.</p>
      <label class="field" for="v-g1"><span>Guardian 1 (recommended)</span><input id="v-g1" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
      <label class="field" for="v-g2"><span>Guardian 2 (optional)</span><input id="v-g2" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
      <label class="field" for="v-g3"><span>Guardian 3 (optional)</span><input id="v-g3" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
      <label class="field" for="v-threshold"><span>Guardians needed to recover the vault ${info('How many guardians must agree to give your vault to a new phone if you lose this one. 0 means no guardian: possible, but nobody can help you if your phone or password is stolen.')}</span><select id="v-threshold"><option value="0">0 (no guardian)</option><option value="1" selected>1</option><option value="2">2</option><option value="3">3</option></select></label>
      <div class="notice notice-warn" id="v-noguard-box" hidden>
        <p><strong>No guardian?</strong> It is possible, but less safe. If your phone or password is stolen, nobody can freeze your vault or cancel a withdrawal for you. Nobody can approve a payment or a new setting at once (looser settings wait 3 days). And you cannot move the vault to a new phone: only the 7-day emergency exit works.</p>
        <p><strong>Tip:</strong> create a second Fort Wallet account yourself, ideally on another device, with another email or a username, and use its wallet address here. You can also add guardians later.</p>
        <label class="check"><input type="checkbox" id="v-noguard"><span>I understand. Create my vault without a guardian.</span></label>
      </div>
      <h3>Emergency key ${info('A spare key written on paper and kept away from this device. If this website disappears or your phone is lost, it can move everything out of the vault, with a 7-day warning that you or a guardian can stop. Fort Wallet only stores its address, never the 12 words.')}</h3>
      <p class="small muted">A key kept on paper, away from this device. With it you can always get your money out, even if this website disappears. Fort Wallet only stores its address.</p>
      <fieldset class="seg" id="v-ek-mode"><legend>Emergency key</legend>
        <label><input type="radio" name="ekmode" value="new" checked><span>Create one now</span></label>
        <label><input type="radio" name="ekmode" value="have"><span>I already have one</span></label>
      </fieldset>
      <div id="v-ek-new">
        <p class="small muted">Safest: create the paper key on another device (or offline) and paste only its address with "I already have one". Created here, it is made in this browser like your wallet.</p>
        <button type="button" class="btn btn-neutral btn-sm" id="v-ek-gen">Create my emergency key</button>
        <div id="v-ek-show" hidden>
          <p class="small"><strong>Write these 12 words on paper, in order.</strong> They will not be shown again. Anyone who has them can start emptying your vault (with a 7-day warning).</p>
          <ol class="words" id="v-ek-words"></ol>
          <p class="small muted">Its address: <span class="mono" id="v-ek-addr"></span></p>
          <label class="check"><input type="checkbox" id="v-ek-wrote"><span>I wrote the 12 words on paper.</span></label>
        </div>
      </div>
      <label class="field" for="v-ek" id="v-ek-have" hidden><span>Emergency key address</span><input id="v-ek" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
      <label class="field" for="v-pass-create"><span>Password</span><input id="v-pass-create" type="password" autocomplete="current-password"></label>
      <button class="btn btn-safe btn-block" type="submit">Create my vault</button>
    </form>

    <!-- vault exists -->
    <form id="v-recovered" class="card" novalidate hidden>
      <h2>Was a vault recovered to this account? ${info('After a recovery, your vault belongs to this account but the vault directory still lists your old one. Enter the vault address once: the app checks on the blockchain that you are its owner.')}</h2>
      <label class="field" for="v-rec-addr"><span>Vault address</span><input id="v-rec-addr" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
      <label class="field" for="v-rec-words"><span>The 12 words of this vault's paper key ${info("Needed to open a vault you did not create here: it proves the vault's safety key is yours. Nobody from Fort Wallet will ever send you a vault address to open. If someone did, it is a scam.")}</span><textarea id="v-rec-words" rows="2" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea></label>
      <div class="cta-row"><button type="submit" class="btn btn-neutral">Open this vault</button><a class="btn btn-ghost" id="v-emerg-link" href="/app/vault?emergency=1">Use my paper key</a></div>
    </form>
    <div id="v-emerg" hidden>
      <article class="card notice-danger">
        <h2>Emergency: use your paper key ${info("Your paper key (12 words) is the vault's emergency key. It can stop things (cancel a withdrawal, an exit, a change), back a recovery so a thief cannot cancel it, and start the 7-day emergency exit to a safe address. It can never send money directly. The 12 words stay on this device: they are never sent to our server.")}</h2>
        <label class="field" for="e-vault"><span>Vault address</span><input id="e-vault" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
        <p class="notice notice-warn" id="e-linkwarn" hidden>This vault address came from a link: <strong class="mono" id="e-linkaddr"></strong>. Check it against the address written on your paper sheet before you type your words.</p>
        <label class="field" for="e-words"><span>The 12 words of your paper key</span><textarea id="e-words" rows="3" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea></label>
        <p class="small muted">The words are cleared from the screen once read, and forgotten after 2 minutes or when you leave this tab.</p>
        <button type="button" class="btn btn-neutral" id="e-open">Open</button>
        <div id="e-state" hidden>
          <p class="small">Paper key address: <span class="mono" id="e-addr"></span>. <span id="e-gas"></span></p>
          <p id="e-summary"></p>
          <ul class="vault-list" id="e-list"></ul>
          <p class="small muted" id="e-howto"></p>
          <h3>Emergency exit ${info('Moves everything in the vault to a safe address after 7 days. The owner (or a guardian) can ask to cancel it; if your guardians back it, nobody can cancel it. Use an address you control, never one someone sent you.')}</h3>
          <label class="field" for="e-exit-to"><span>Safe address for the exit</span><input id="e-exit-to" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
          <div class="cta-row"><button type="button" class="btn btn-danger" id="e-exit">Start the 7-day exit</button><button type="button" class="btn btn-safe" id="e-freeze">Freeze the vault</button></div>
        </div>
      </article>
    </div>

    <div id="v-has" hidden>
      <article class="card">
        <div class="addr-row"><div><p class="label">Vault address ${info('Your vault is a smart contract: its own address on the blockchain, with your rules written into it. Nobody can change those rules quickly, not even Fort Wallet: that is what protects you if your phone, password or this website is attacked.')}</p><p class="address mono small-addr" id="v-addr"></p></div><button type="button" class="btn btn-ghost btn-sm copy-btn" data-copy="#v-addr">Copy</button></div>
        <p id="v-status"></p>
        <div id="v-balances"></div>
        <dl class="summary" id="v-rules"></dl>
      </article>
      <article class="card notice-danger" id="v-alerts" hidden>
        <h2>Safety alerts ${info('Things waiting on your vault that could take it away from you if nobody reacts in time: an emergency exit, a new emergency key, a recovery or a guardian change. If you did not ask for it, cancel it now and call your guardians.')}</h2>
        <ul class="vault-list" id="v-alerts-list"></ul>
      </article>

      <label class="field" for="v-pass"><span>Password (unlocks signing for 5 minutes on every page) ${info('Your Fort Wallet password unlocks your wallet on this device to sign. It stays unlocked for 5 minutes on every page, then locks again. It is never sent to our server.')}</span><input id="v-pass" type="password" autocomplete="current-password"></label>
      <p class="small muted" id="v-unlock-state">Locked. Your password is asked once, then signing stays unlocked for 5 minutes on every page.</p>
      <button type="button" class="btn btn-ghost btn-sm" id="v-lock" hidden>Lock now</button>

      <form id="v-deposit" class="card" novalidate>
        <h2>Deposit ${info('Moves money from your normal wallet into the vault. It arrives in a few seconds. Your wallet needs a little ETH to pay the network fee.')}</h2>
        <p class="small muted">From your wallet into the vault.</p>
        <div class="two-fields">
          <label class="field" for="v-dep-asset"><span>Asset</span><select id="v-dep-asset"></select></label>
          <label class="field" for="v-dep-amount"><span>Amount</span><input id="v-dep-amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0.00"></label>
        </div>
        <label class="check" id="v-dep-risk-box" hidden><input type="checkbox" id="v-dep-risk"><span>I understand this vault is not audited and I could lose this money.</span></label>
        <button class="btn btn-neutral" type="submit">Deposit</button>
      </form>

      <form id="v-send" class="card" novalidate>
        <h2>Withdraw or send ${info('Takes money out of the vault. Within your limits it leaves at once; above them it waits your waiting time and can be cancelled, or a guardian can approve it at once. A new address shows a warning first.')}</h2>
        <p class="small muted" id="v-send-help"></p>
        <div class="two-fields">
          <label class="field" for="v-send-asset"><span>Asset</span><select id="v-send-asset"></select></label>
          <label class="field" for="v-send-amount"><span>Amount</span><input id="v-send-amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0.00"></label>
        </div>
        <label class="field" for="v-send-to"><span>To</span><input id="v-send-to" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
        <button type="button" class="btn btn-ghost btn-sm" id="v-send-me">To my wallet</button>
        <div class="notice-warn notice" id="v-send-risk" hidden>
          <p><strong>Unknown recipient.</strong> This vault has never trusted this address. If it is wrong or belongs to a scammer, the money is gone and nobody can bring it back: <strong>you take this risk</strong>.</p>
          <p id="v-send-plan"></p>
          <label class="check"><input type="checkbox" id="v-send-ok"><span>I checked the address and I take the risk.</span></label>
        </div>
        <button class="btn btn-safe" type="submit">Send from the vault</button>
      </form>

      <article class="card">
        <h2>Waiting withdrawals ${info('Withdrawals waiting for their time. Cancel any you did not ask for. Once the wait is over, press Run it now within 14 days, or it expires. A guardian can also approve one so it leaves at once.')}</h2>
        <p class="small muted">A waiting withdrawal can be cancelled until it runs. Once its wait is over it can run for 14 days, then it expires.</p>
        <ul class="vault-list" id="v-held"></ul>
      </article>

      <article class="card">
        <h2>Trusted addresses ${info('Addresses you send to often. They matter if you turned on the stricter option. Adding one waits your waiting time, or a guardian can approve it at once.')}</h2>
        <p class="small muted">Addresses you send to often. They matter most if you chose the stricter option (instant sends only to trusted addresses). Adding one waits your waiting time, or a guardian's approval.</p>
        <ul class="vault-list" id="v-trusted"></ul>
        <form id="v-trust" novalidate class="inline-form">
          <label class="field" for="v-trust-addr"><span>New trusted address</span><input id="v-trust-addr" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
          <button class="btn btn-neutral btn-sm" type="submit">Add</button>
        </form>
      </article>

      <form id="v-settings" class="card" novalidate>
        <h2>Limits and waiting time ${info('Stricter settings apply at once. Looser ones (higher amounts, shorter wait, turning the stricter option off) need your 12 words and wait 3 days, unless a guardian approves them.')}</h2>
        <p class="small muted">Stricter settings apply at once. Looser settings (higher amounts, shorter wait) need your 12 words and wait 3 days, unless a guardian approves them. Your guardians can also cancel them.</p>
        <div id="v-set-limits"></div>
        <label class="field" for="v-set-delay"><span>Waiting time</span><select id="v-set-delay"></select></label>
        <label class="check"><input type="checkbox" id="v-set-strict"><span>Instant sends only to trusted addresses (stricter; turning it off later waits 3 days or a guardian's approval)</span></label>
        <label class="field" for="v-words" id="v-words-box"><span>Your 12 words (only for looser settings; checked on this device, never sent)</span><textarea id="v-words" rows="2" autocomplete="off" autocapitalize="none" spellcheck="false"></textarea></label>
        <ul class="vault-list" id="v-pending"></ul>
        <button class="btn btn-safe" type="submit">Save</button>
      </form>

      <article class="card">
        <h2>Freeze ${info("Stops every withdrawal at once, for example if your phone is stolen. Lifting your own freeze takes your waiting time, so a thief cannot simply undo it. A guardian's freeze lasts 7 days.")}</h2>
        <p class="small muted">Stops every withdrawal at once. Lifting your own freeze takes your waiting time, so a thief cannot simply undo it.</p>
        <div class="cta-row"><button type="button" class="btn btn-danger" id="v-freeze">Freeze my vault</button><button type="button" class="btn btn-ghost" id="v-unfreeze-req" hidden>Ask to unfreeze</button><button type="button" class="btn btn-safe" id="v-unfreeze" hidden>Unfreeze</button></div>
      </article>

      <article class="card">
        <h2>Guardians and emergency key ${info('Who protects your vault. Adding or replacing a guardian waits 48 hours (or your waiting time if longer), and the other guardians can stop it.')}</h2>
        <p class="notice notice-warn" id="v-noguard-warn" hidden>Your vault has no guardian. Nobody can freeze it or cancel a withdrawal for you if your phone or password is stolen. Tip: create a second Fort Wallet account yourself (ideally on another device) and add its address below.</p>
        <dl class="summary" id="v-people"></dl>
        <ul class="vault-list" id="v-gchange"></ul>
        <form id="v-addguard" novalidate class="inline-form">
          <label class="field" for="v-addguard-addr"><span>Add a guardian (takes effect after 48 h or your waiting time)</span><input id="v-addguard-addr" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
          <button class="btn btn-neutral btn-sm" type="submit">Add guardian</button>
        </form>
      </article>
    </div>

    <form id="g-open" class="card" novalidate>
      <h2>Guardian of someone's vault? ${info('If someone made you their guardian, open the link they sent you, or paste their vault address here.')}</h2>
      <p class="small muted">Open the link the owner sent you, or paste their vault address.</p>
      <div class="inline-form"><label class="field" for="g-open-addr"><span>Vault address</span><input id="g-open-addr" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label><button class="btn btn-ghost btn-sm" type="submit">Open</button></div>
    </form>
  </div>
</div></section>`,
});

P.chat = () => ({
  title: 'Chat · Fort Wallet',
  area: 'app',
  current: '/app/chat',
  scripts: ['/js/chat.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="chat">
  <p class="eyebrow">Members</p>
  <h1>Chat ${info('A public room for Fort Wallet members. Others only see your chat name: never your email, username or wallet address. Fort Guard, our automatic moderator, removes insults, spam and scams, and says why.')}</h1>

  <form id="c-name" class="card" novalidate hidden>
    <h2>Choose your chat name ${info('This is the only thing other members see. Do not use your real name, email or wallet address. You can change it once a week.')}</h2>
    <p class="muted">Pick a name for the chat. Keep your personal details private.</p>
    <label class="field" for="c-nick"><span>Chat name (3 to 20 characters)</span><input id="c-nick" type="text" maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
    <div class="cta-row"><button class="btn btn-safe" type="submit" id="c-join">Join the chat</button><button class="btn btn-ghost" type="button" id="c-cancel" hidden>Cancel</button></div>
  </form>

  <div id="c-room" hidden>
    <article class="card c-rules">
      <p class="small"><span class="c-guard-badge">🛡️ Fort Guard</span> keeps this room safe: no insults, no spam, no outside links. <strong>Nobody from Fort Wallet will ever ask for your 12 words or a private key</strong>: anyone who does is a scammer. ${info('Removed messages are replaced by a notice saying why. Three removals in 24 hours mute you for an hour, more for a day. Three reports from different members hide a message.')}</p>
      <p class="small muted">You are <strong id="c-me"></strong>. <button type="button" class="btn btn-ghost btn-sm" id="c-rename">Change name</button></p>
    </article>
    <ol class="c-list" id="c-list" aria-live="polite"></ol>
    <p class="small muted" id="c-muted" hidden></p>
    <form id="c-send" class="c-send" novalidate>
      <label class="field" for="c-text"><span class="sr-only">Message</span><textarea id="c-text" rows="2" maxlength="500" placeholder="Write a message…"></textarea></label>
      <div class="c-send-row"><span class="small muted" id="c-count">0 / 500</span><button class="btn btn-safe" type="submit">Send</button></div>
    </form>
  </div>
  <div class="v-status" aria-live="polite"><p class="form-error" id="c-error" role="alert"></p><p class="small" id="c-ok" role="status"></p></div>
</div></section>`,
});

P.trade = (mode) => ({
  title: mode === 'buy' ? 'Buy / Sell a token · Fort Wallet' : 'Swap & Bridge · Fort Wallet',
  area: 'app',
  current: mode === 'buy' ? '/app/buy' : '/app/trade',
  scripts: ['/vendor/ethers.umd.min.js', '/js/solana-lite.js', '/js/dexlib.js', '/js/trade.js'],
  body: `
<section class="app-wrap"><div class="wrap sw-wrap" id="trade"${mode === 'buy' ? ' data-mode="buy"' : ''}>
  <div data-step="form">
    ${NAV.tradeTabs(mode === 'buy' ? '/app/buy' : '/app/trade')}
    <div class="sw-head">
      <h1 class="sw-title" id="sw-title">${mode === 'buy' ? 'Buy a token' : 'Swap'}</h1>
      <button type="button" class="sw-icon" id="open-slippage" aria-label="Slippage settings"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg></button>
    </div>
    ${
      mode === 'buy'
        ? `<div class="sw-panel buy-panel" id="buy-panel">
      <div class="subnav" role="tablist" aria-label="Buy or sell"><button type="button" role="tab" id="b-tab-buy" aria-selected="true">Buy</button><button type="button" role="tab" id="b-tab-sell" aria-selected="false">Sell</button></div>
      <p class="small muted" id="b-intro">Like in MetaMask: choose the network, paste the token's contract address (CA), then the amount you pay. ${info("Memecoins are very risky: anyone can create a token with any name, many are made so you cannot sell them, and prices can drop to zero in minutes. Only buy with money you can afford to lose. Copy the contract address from the project's official page, never from a message someone sent you.")}</p>
      <div><label class="field" for="b-net"><span>Network</span><select id="b-net"></select></label><p class="small add-net"><a href="/app/networks">+ Add another network</a></p></div>
      <label class="field" id="b-held-box" for="b-held" hidden><span>Your tokens on this network</span><select id="b-held"></select></label>
      <label class="field" for="b-ca"><span id="b-ca-lbl">Token contract address (CA)</span><input id="b-ca" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="0x… or a Solana mint address"></label>
      <div class="stk-box" id="b-stocks" hidden>
        <div class="stk-head">
          <button type="button" class="stk-toggle" id="b-stk-toggle" aria-expanded="false" aria-controls="b-stk-body"><strong>Stocks on Robinhood Chain</strong><span class="stk-hint" id="b-stk-hint">Show the list</span><span class="stk-chev" aria-hidden="true">▾</span></button>
          ${info("Robinhood Stock Tokens are issued by Robinhood Assets (Jersey) Limited. They follow the price of the share but are not the share itself: they give no voting or ownership rights. They are not available in every country: check that you are eligible where you live. Only the contracts in Robinhood's official list are shown here.")}
        </div>
        <div id="b-stk-body" hidden>
          <label class="sr-only" for="b-stk-q">Search a stock</label>
          <input id="b-stk-q" type="search" autocomplete="off" spellcheck="false" placeholder="Search: Tesla, NVDA, SpaceX…">
          <ul class="stk-list" id="b-stk-list"></ul>
        </div>
      </div>
      <p class="small" id="b-note" aria-live="polite"></p>
      <div class="note-box small" id="b-find" hidden>You can still try the exchange where it trades: <a id="b-find-link" href="https://dexscreener.com/" target="_blank" rel="noopener noreferrer">look it up on DexScreener</a>, open that exchange's own site on a computer, and connect with the <a href="/#extension">Fort Wallet extension</a>. Fort Check reads every request there too.<span id="b-find-add" hidden> Or <a href="/app/networks">give the wallet that exchange's address</a> to buy from here.</span></div>
      <article class="buy-card" id="b-card" hidden>
        <div class="buy-card-head"><span id="b-badge" class="buy-badge"></span><div><strong id="b-sym"></strong> <span class="muted" id="b-name"></span><p class="small" id="b-status"></p></div></div>
        <div class="trap-box" id="b-trap" aria-live="polite" hidden><strong id="b-trap-title"></strong><ul id="b-trap-notes"></ul></div>
        <dl class="buy-facts" id="b-facts"></dl>
        <div class="cta-row"><button type="button" class="btn btn-ghost btn-sm" id="b-copy">Copy address</button><a class="btn btn-ghost btn-sm" id="b-alert" href="/app/alerts">Set an alert</a><a class="btn btn-ghost btn-sm" id="b-explorer" target="_blank" rel="noopener noreferrer">View on the explorer</a></div>
      </article>
      <label class="field" for="b-pay"><span><span id="b-pay-lbl">Pay with</span> ${info("Buying: the token you spend, the network's own coin (ETH, POL or SOL), USDC or another token you hold on this network. Selling: what you get back, the network's own coin or USDC.")}</span><select id="b-pay"></select></label>
    </div>`
        : ''
    }
    <form id="trade-form" novalidate>
      <div class="sw-panel">
        <div class="sw-top"><span class="sw-lbl">You pay</span><label class="sw-chain"><span class="sr-only">Network you pay from</span><select id="from-chain"></select></label></div>
        <div class="sw-main">
          <input id="amount" class="sw-amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0" aria-label="Amount you pay">
          <button type="button" class="sw-token" id="from-token" data-address=""></button>
        </div>
        <div class="sw-bot">
          <button type="button" class="sw-usd" id="usd-toggle" aria-label="Type the amount in dollars or in tokens"><span id="from-usd">$0.00</span><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M5 2v12M2 5l3-3 3 3M11 14V2M8 11l3 3 3-3"/></svg></button>
          <span class="sw-bal"><span id="from-balance">…</span><button type="button" class="sw-max" id="max">Max</button></span>
        </div>
      </div>
      <div class="sw-flip-row"><button type="button" class="sw-flip" id="flip" aria-label="Swap what you pay and what you receive"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M12 4v16M6 14l6 6 6-6"/></svg></button></div>
      <div class="sw-panel">
        <div class="sw-top"><span class="sw-lbl">You receive</span><label class="sw-chain"><span class="sr-only">Network you receive on</span><select id="to-chain"></select></label></div>
        <div class="sw-main">
          <output id="out-amount" class="sw-amount sw-out" aria-live="polite">0</output>
          <button type="button" class="sw-token" id="to-token" data-address=""></button>
        </div>
        <div class="sw-bot"><span id="to-usd">$0.00</span><span class="mono sw-addr" id="to-token-addr"></span></div>
      </div>

      <dl class="sw-details" id="details" hidden>
        <div><dt>Rate <span class="sw-timer" id="timer" title="The price refreshes when this reaches 0:00"></span></dt><dd><button type="button" class="sw-link" id="rate"></button></dd></div>
        <div><dt>Network fee</dt><dd id="d-gas"></dd></div>
        <div><dt>Slippage</dt><dd><button type="button" class="sw-link" id="d-slip"></button></dd></div>
        <div><dt>Minimum received</dt><dd id="d-min"></dd></div>
        <div><dt>Price impact</dt><dd id="d-impact"></dd></div>
        <div><dt>Fees</dt><dd id="d-fees"></dd></div>
        <div><dt>Route</dt><dd id="d-route"></dd></div>
        <div data-bridge><dt>Bridge</dt><dd id="d-bridge"></dd></div>
        <div data-bridge><dt>Estimated time</dt><dd id="d-time"></dd></div>
        <div data-bridge><dt>Networks</dt><dd id="d-path"></dd></div>
        <div data-bridge><dt>Arrives at</dt><dd class="mono sw-addr" id="d-dest"></dd></div>
        <div data-bridge><dt>Steps</dt><dd><ol class="sw-steps" id="d-steps"></ol></dd></div>
        <div data-bridge><dt>If it fails</dt><dd class="small" id="d-refund"></dd></div>
      </dl>

      ${mode === 'buy' ? '' : '<label class="check sw-gas" id="gas-row" hidden><input type="checkbox" id="gas-on"><span id="gas-text"></span></label>'}
      <p class="form-error" id="trade-error" role="alert"></p>
      <button class="btn btn-safe btn-block sw-go" type="submit" id="go" disabled>Enter an amount</button>
      <p class="small muted center sw-fee" id="fee-line"></p>
      <p class="small center sw-fee" id="hold-line" hidden></p>
      ${mode === 'buy' ? '' : '<p class="small center"><a href="/app/gas">No coin to pay the fees? Get gas</a></p><p class="small center"><a href="/app/anubis">Bridge to or from Anubis Chain (high risk)</a></p>'}
    </form>
  </div>

  <div class="sw-sheet" id="slip-sheet" hidden role="dialog" aria-modal="true" aria-labelledby="slip-title">
    <div class="sw-sheet-card">
      <h2 id="slip-title">Slippage</h2>
      <p class="small muted">The most the price may move against you before the trade is cancelled on-chain. A lower value protects you; too low and the trade may fail.</p>
      <div class="sw-presets" id="slip-presets">
        <button type="button" data-slip="0.001">0.1%</button><button type="button" data-slip="0.005">0.5%</button><button type="button" data-slip="0.01">1%</button><button type="button" data-slip="0.03">3%</button>${mode === 'buy' ? '<button type="button" data-slip="0.05">5%</button><button type="button" data-slip="0.1">10%</button><button type="button" data-slip="0.2">20%</button>' : ''}
      </div>
      <label class="field" for="slip-custom"><span>Custom (0.1% to ${mode === 'buy' ? '20' : '3'}%)</span><input id="slip-custom" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. 0.8"></label>
      <p class="small" id="slip-note"></p>
      <div class="cta-row"><button type="button" class="btn btn-safe" id="slip-save">Save</button><button type="button" class="btn btn-ghost" id="slip-close">Cancel</button></div>
    </div>
  </div>

  <div class="sw-sheet" id="tk-sheet" hidden role="dialog" aria-modal="true" aria-labelledby="tk-title">
    <div class="sw-sheet-card sw-tk-card">
      <div class="sw-head"><h2 id="tk-title">Choose a token</h2><button type="button" class="sw-icon" id="tk-close" aria-label="Close">×</button></div>
      <label class="field" for="tk-search"><span class="sr-only">Search</span><input id="tk-search" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Name, symbol, or paste a contract address"></label>
      <p class="small muted" id="tk-note"></p>
      <ul class="sw-tk-list" id="tk-list"></ul>
    </div>
  </div>

  <div data-step="checking" hidden><div class="spinner" aria-hidden="true"></div><h2>Getting a fresh price and running Fort Check…</h2></div>

  <div data-step="review" hidden>
    <p class="eyebrow">Review</p>
    <h1 id="rv-title">Check before you sign</h1>
    <article class="card">
      <dl class="summary">
        <div><dt>You pay</dt><dd id="rv-pay"></dd></div>
        <div><dt>You receive (estimate)</dt><dd id="rv-get"></dd></div>
        <div><dt>Guaranteed minimum</dt><dd id="rv-min"></dd></div>
        <div><dt>Slippage</dt><dd id="rv-slip"></dd></div>
        <div><dt>Route</dt><dd id="rv-route"></dd></div>
        <div><dt>Fees</dt><dd id="rv-fees"></dd></div>
        <div id="rv-time-row"><dt>Estimated time</dt><dd id="rv-time"></dd></div>
        <div><dt>Arrives in</dt><dd id="rv-to"></dd></div>
      </dl>
    </article>
    <article class="card"><h2>Fort Check</h2><ul class="checks" id="checks"></ul></article>
    <form id="sign-form" class="card" novalidate>
      <label class="check" id="risk-box" hidden><input type="checkbox" id="risk-ok"><span>I understand the risks of this token and I want to buy it anyway.</span></label>
      <label class="field" for="password"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
      <p class="form-error" id="sign-error" role="alert"></p>
      <div class="cta-row">
        <button class="btn btn-safe" type="submit" id="sign-btn">Sign and execute</button>
        <button class="btn btn-danger" type="button" id="cancel">Cancel</button>
      </div>
      <p class="small muted">If the price moves beyond your slippage, the trade is cancelled on-chain and only the network fee is spent.</p>
    </form>
  </div>

  <div data-step="sending" hidden><div class="spinner" aria-hidden="true"></div><h2 id="sending-title">Signing on this device…</h2></div>

  <div data-step="sent" hidden>
    <p class="eyebrow">Submitted</p>
    <h1 id="sent-title">Trade sent</h1>
    <article class="card">
      <p class="muted" id="sent-status">Waiting for the network…</p>
      <p class="mono address small-addr" id="sent-hash"></p>
      <div class="cta-row"><a class="btn btn-neutral btn-sm" id="sent-link" target="_blank" rel="noopener noreferrer">View on explorer</a><a class="btn btn-ghost btn-sm" href="/app/trade">New trade</a><a class="btn btn-safe btn-sm" href="/app">Back to wallet</a></div>
    </article>
  </div>
</div></section>`,
});

P.export = () => ({
  title: 'Back up & export · Fort Wallet',
  area: 'app',
  current: '/app/export',
  scripts: ['/vendor/ethers.umd.min.js', '/js/solana-lite.js', '/js/bitcoin-lite.js', '/js/export.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow">
  ${NAV.protectTabs(has(), '/app/export')}
  <p class="eyebrow">Back up &amp; export</p>
  <h1>Your keys, unlocked on this device only</h1>
  <p class="muted">Enter your password to unlock your wallet here. Nothing you see on this page is sent to our servers.</p>

  <form id="unlock-form" class="card" novalidate>
    <label class="field" for="password"><span>Password</span><input id="password" name="password" type="password" autocomplete="current-password" required></label>
    <p class="form-error" id="unlock-error" role="alert"></p>
    <button class="btn btn-safe" type="submit">Unlock</button>
    <p class="small muted" id="unlock-working" hidden>Unlocking… this takes a few seconds.</p>
  </form>

  <div id="secrets" hidden>
    <div class="banner-warn"><strong>Anyone who sees these can take everything.</strong> Check that nobody is watching your screen, and never share them, even with Fort Wallet.</div>

    <article class="card" id="ex-words">
      <h2 id="ex-words-title">12-word recovery phrase</h2>
      ${walletLogos('metamask', 'rabby', 'phantom', 'blue')}
      <p class="note-box small" id="ex-others" hidden></p>
      <p class="muted small">Restores everything: your EVM, Solana and Bitcoin wallets. Works in MetaMask, Rabby, Phantom, BlueWallet and most wallets ("Import wallet" → "Recovery phrase").</p>
      <div class="secret" id="phrase-box"><ol class="words" id="words"></ol><button class="reveal" type="button" data-reveal="phrase-box">Click to reveal</button></div>
      <label class="check" id="confirm-row"><input type="checkbox" id="confirm-backup"><span>I wrote these 12 words down on paper.</span></label>
    </article>

    <article class="card" id="ex-evm">
      <h2>EVM private key</h2>
      <p class="label">${EVM_ICONS}</p>
      ${walletLogos('metamask', 'rabby')}
      <p class="muted small">Robinhood Chain, Ethereum, Base, Arbitrum, OP, Polygon, BNB Chain. MetaMask or Rabby: "Import account" → "Private key".</p>
      <div class="secret" id="pk-box"><p class="mono address" id="pk"></p><button class="reveal" type="button" data-reveal="pk-box">Click to reveal</button></div>
      <button class="btn btn-neutral btn-sm" type="button" id="copy-pk">Copy EVM private key</button>
    </article>

    <article class="card" id="ex-sol">
      <h2>${netImg('solana', 26)} Solana private key</h2>
      ${walletLogos('phantom', 'solflare')}
      <p class="muted small">Your dedicated Solana key, in the format Phantom and Solflare import ("Add account" → "Import private key"). Address: <span class="mono" id="sol-addr"></span></p>
      <div class="secret" id="sol-box"><p class="mono address" id="sol-pk"></p><button class="reveal" type="button" data-reveal="sol-box">Click to reveal</button></div>
      <button class="btn btn-neutral btn-sm" type="button" id="copy-sol">Copy Solana private key</button>
      <p class="small muted">Copied keys stay in your clipboard. We clear it after 60 seconds when the browser allows.</p>
    </article>

    <article class="card" id="ex-btc">
      <h2>${netImg('bitcoin', 26)} Bitcoin private key</h2>
      ${walletLogos('blue')}
      <p class="muted small" id="ex-btc-own" hidden>The Bitcoin key you imported, in WIF format. Electrum: type <span class="mono">p2wpkh:</span> before this key. Address: <span class="mono" id="btc-own-addr"></span></p>
      <p class="muted small" id="ex-btc-text">Your dedicated Bitcoin key (native SegWit, path m/84'/0'/0'/0/0), in WIF format. Simplest: import your 12 words into BlueWallet or Sparrow. Electrum: type <span class="mono">p2wpkh:</span> before this key. Address: <span class="mono" id="btc-addr"></span></p>
      <div class="secret" id="btc-box"><p class="mono address" id="btc-pk"></p><button class="reveal" type="button" data-reveal="btc-box">Click to reveal</button></div>
      <button class="btn btn-neutral btn-sm" type="button" id="copy-btc">Copy Bitcoin private key</button>
    </article>

    <article class="card" id="ex-file">
      <h2>Keystore file (EVM)</h2>
      ${walletLogos('metamask')}
      <p class="muted small">An encrypted file, locked with your current password. MetaMask: "Import account" → "JSON file".</p>
      <button class="btn btn-neutral btn-sm" type="button" id="download-ks">Download keystore file</button>
    </article>

    <button class="btn btn-danger" type="button" id="lock-again">Hide and lock again</button>
  </div>
</div></section>`,
});

P.settings = () => ({
  title: 'Devices and password · Fort Wallet',
  area: 'app',
  current: '/app/settings',
  scripts: ['/vendor/ethers.umd.min.js', '/vendor/qrcode.js', '/js/logincode.js', '/js/settings.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow">
  ${NAV.protectTabs(has(), '/app/settings')}
  <p class="eyebrow">Devices and password</p>
  <h1>Account and devices</h1>
  <article class="card"><p class="label" id="email-label">Email</p><p id="email">…</p><p class="label">EVM address</p><p class="mono address small-addr" id="address">…</p><p class="label">Solana address</p><p class="mono address small-addr" id="sol-address">…</p></article>

  <article class="card">
    <p class="note-box small">Something looks wrong? <a href="/app/emergency">Open the emergency page</a>: one button logs out the other devices and takes back every token permission.</p>
    <div class="wallet-head"><h2>Logged-in devices</h2><button class="btn btn-danger btn-sm" type="button" id="revoke-others">Log out all other devices</button></div>
    <ul class="devices" id="devices"><li class="muted">Loading…</li></ul>
  </article>

  <article class="card" id="login-code">
    <div class="wallet-head"><h2>Login code</h2><span class="stamp stamp-neutral" id="code-stamp" hidden></span></div>
    <p class="muted small">A second lock, if you want one. Your password alone is then not enough: the first time a device logs in, Fort Wallet asks for 6 digits that only your phone shows, in a free authenticator app. It is up to you, and you can switch it off at any time.</p>
    <p id="code-state" class="small" role="status">Loading…</p>
    <p class="note-box small" id="code-backup" hidden>First <a href="/app/export">save your 12 words</a>: they are the only way back in if you lose your phone.</p>
    <form id="code-start-form" novalidate hidden>
      <label class="field" for="code-pass"><span>Your password, to set it up</span><input id="code-pass" type="password" autocomplete="current-password"></label>
      <p class="small muted">Your other devices are logged out. Each of them asks for the code once.</p>
      <button class="btn btn-safe" type="submit">Set it up</button>
    </form>
    ${codeSteps()}
    <div id="code-on" hidden>
      <p class="small muted" id="code-devices"></p>
      <button class="btn btn-neutral btn-sm" type="button" id="code-forget">Ask again on every device</button>
      <details class="small code-off"><summary>Switch it off, or use another phone</summary>
        <p class="muted">For a new phone: switch it off, then set it up again.</p>
        <form id="code-off-form" novalidate>
          <label class="field" for="code-off-pass"><span>Your password</span><input id="code-off-pass" type="password" autocomplete="current-password"></label>
          <label class="field" for="code-off-code"><span>Code shown by your app</span><input id="code-off-code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="7"></label>
          <button class="btn btn-danger btn-sm" type="submit">Switch off the login code</button>
        </form>
        <p class="muted">Lost the phone? <a href="/recover">Open your account with your 12 words</a>: the code is then switched off.</p>
      </details>
    </div>
    <p class="form-error" id="code-error" role="alert"></p><p class="form-ok" id="code-ok" role="status"></p>
  </article>

  <article class="card" id="face-card">
    <h2>Face ID or fingerprint</h2>
    <p class="muted small">Sign without typing your password: your face, your finger or this device's own code unlocks your wallet for 5 minutes. A locked copy of your 12 words is kept in this browser only, and only this device can open it. Nothing about it reaches our servers. Your password always keeps working.</p>
    <p class="muted small">Anyone who can unlock this device with its code could use it too: switch it on only on a device that is yours alone.</p>
    <p id="face-state" class="small" role="status">Checking this device…</p>
    <form id="face-form" novalidate hidden>
      <label class="field" for="face-pass"><span>Your password, to switch it on</span><input id="face-pass" type="password" autocomplete="current-password"></label>
      <button class="btn btn-safe" type="submit">Switch on</button>
    </form>
    <button class="btn btn-danger btn-sm" type="button" id="face-off" hidden>Switch off on this device</button>
    <p class="form-error" id="face-error" role="alert"></p>
  </article>

  <form id="password-form" class="card" novalidate>
    <h2>Change password</h2>
    <p class="muted small">Your wallet is unlocked with the old password and locked again with the new one, on this device. Your other devices are logged out. New passwords are checked against known data breaches without ever being sent (k-anonymity).</p>
    <label class="field" for="current"><span>Current password</span><input id="current" type="password" autocomplete="current-password" required></label>
    <label class="field" for="new1"><span>New password (12 characters or more)</span><input id="new1" type="password" autocomplete="new-password" minlength="12" required></label>
    <label class="field" for="new2"><span>Repeat new password</span><input id="new2" type="password" autocomplete="new-password" required></label>
    <p class="form-error" id="password-error" role="alert"></p>
    <p class="form-ok" id="password-ok" role="status"></p>
    <button class="btn btn-safe" type="submit">Change password</button>
  </form>

  <form id="delete-form" class="card danger-zone" novalidate>
    <h2>Delete account</h2>
    <p class="muted small">This removes your account and your sealed wallet from our servers. Your funds stay on the blockchains, but you will only reach them with your 12 words. Back them up first.</p>
    <p class="note-box small" id="del-wallets" hidden></p>
    <label class="field" for="delpass"><span>Password</span><input id="delpass" type="password" autocomplete="current-password" required></label>
    <label class="check"><input type="checkbox" id="del-confirm"><span>I have my 12 words and I want to delete my account.</span></label>
    <p class="form-error" id="delete-error" role="alert"></p>
    <button class="btn btn-danger" type="submit">Delete my account</button>
  </form>
</div></section>`,
});

P.alerts = () => ({
  title: 'Alerts · Fort Wallet',
  area: 'app',
  current: '/app/alerts',
  scripts: ['/js/alerts.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow">
  <p class="eyebrow">Alerts</p>
  <h1>Know it when it happens</h1>
  <p class="muted">${postOn() ? 'Get a message when a token reaches your price, when a bridge has arrived, or when a tweet waits for you.' : 'Get a message when a token reaches your price, or when a bridge has arrived.'} An alert only informs you: it never buys or sells anything.</p>
  <article class="card"><h2>Latest messages</h2><ul class="note-list" id="notes"><li class="muted">Loading…</li></ul></article>

  <form class="card" id="alert-form" novalidate>
    <h2>New price alert</h2>
    <label class="field" for="al-net"><span>Network</span><select id="al-net"></select></label>
    <label class="field" for="al-token"><span>Token</span><select id="al-token"></select></label>
    <label class="field" for="al-ca" id="al-ca-box" hidden><span>Token contract address</span><input id="al-ca" autocomplete="off" spellcheck="false" maxlength="64"></label>
    <div class="al-when">
      <label class="field" for="al-kind"><span>Tell me when</span><select id="al-kind"><option value="up">It goes up by</option><option value="down">It goes down by</option><option value="price">It reaches the price of</option></select></label>
      <label class="field" for="al-value"><span id="al-unit">%</span><input id="al-value" inputmode="decimal" autocomplete="off" value="20"></label>
    </div>
    <p class="form-error" id="al-error" role="alert"></p><p class="form-ok" id="al-ok" role="status"></p>
    <button class="btn btn-safe" type="submit">Create the alert</button>
    <p class="small muted">Prices are checked about once a minute. In a very fast move, the message can come after the price has already changed again.</p>
  </form>

  <article class="card"><h2>My price alerts</h2><ul class="note-list" id="alerts"><li class="muted">Loading…</li></ul></article>

  <article class="card">
    <h2>Where to receive them</h2>
    <div class="al-way"><div><strong>Notifications on this device</strong><p class="small muted" id="push-state">Checking this device…</p></div><button class="btn btn-neutral btn-sm" type="button" id="push-btn" hidden>Switch on</button></div>
    <div class="al-way" id="tg-row" hidden><div><strong>Telegram</strong><p class="small muted" id="tg-state"></p></div><button class="btn btn-neutral btn-sm" type="button" id="tg-btn">Link Telegram</button></div>
    <label class="check al-moves"><input type="checkbox" id="al-moves" checked><span>Tell me when money arrives in my wallet</span></label>
    <button class="btn btn-neutral btn-sm" type="button" id="al-test">Send me a test</button>
    <p class="form-error" id="way-error" role="alert"></p>
  </article>
</div></section>`,
});

P.discover = () => ({
  title: 'Discover · Fort Wallet',
  area: 'app',
  current: '/app/discover',
  scripts: ['/js/discover.js'],
  body: `
<section class="app-wrap"><div class="wrap">
  <p class="eyebrow">Discover</p>
  <h1>What people trade right now</h1>
  <p class="muted">The most active tokens of each network, after our safety check. Popular does not mean good: most new tokens lose almost all their value. This is information, not advice.</p>
  <label class="field dc-net" for="dc-net"><span>Network</span><select id="dc-net"></select></label>
  <p class="small muted" id="dc-note" role="status">Loading…</p>
  <ul class="dc-list" id="dc-list"></ul>
  <p class="small muted">Trends: GeckoTerminal. Checks: a simulated purchase and sale on the blockchain where possible, and GoPlus Security. A check says what is true now, not what will be true tomorrow.</p>
</div></section>`,
});

P.pnl = () => ({
  title: 'Gains and losses · Fort Wallet',
  area: 'app',
  current: '/app/pnl',
  scripts: ['/js/pnl.js'],
  body: `
<section class="app-wrap"><div class="wrap">
  <p class="eyebrow">Wallet</p>
  <h1>Gains and losses</h1>
  <p class="muted">Worked out from the trades you made in Fort Wallet, with the average price you paid. Trades made before this page existed, tokens you received and network fees are not included. This is not a tax document.</p>
  <div class="pnl-tot"><article class="card"><p class="label">On what you hold</p><p class="pnl-big" id="pnl-open">…</p></article><article class="card"><p class="label">On what you sold</p><p class="pnl-big" id="pnl-done">…</p></article></div>
  <p class="small muted" id="pnl-note" role="status"></p>
  <ul class="dc-list" id="pnl-list"></ul>
</div></section>`,
});

// payments by tweet (lib/xpay). The warning has a version (RISK_VERSION in lib/xpay): change the text, change the number, and everybody reads it again.
P.post = () => {
  const X = require('../lib/xpay').settings();
  return {
    title: 'Send by tweet · Fort Wallet',
    area: 'app',
    current: '/app/x',
    scripts: [
      '/vendor/ethers.umd.min.js',
      '/js/solana-lite.js',
      '/js/bitcoin-lite.js',
      '/js/setcode.js',
      '/js/xpay-rules.js',
      '/js/xpay-all.js',
      '/js/xpay.js',
    ],
    body: `
<section class="app-wrap"><div class="wrap narrow" id="x-root" data-handle="${X.handle}">
  ${NAV.moveTabs(has(), '/app/x')}
  <p class="eyebrow">Send by tweet</p>
  <h1>Write a tweet, send crypto</h1>
  <p class="muted">Mention @${X.handle}, an amount and a person. If they have no wallet yet, the money waits for them.</p>
  <p class="x-sample mono" id="x-sample" translate="no">@${X.handle} send 5 USDC to @friend</p>
  <p class="x-beta"><span class="stamp">Beta</span> <span class="small muted">New. Its contracts were audited by the AI Claude Opus 5.6 at its maximum effort, not by an independent company. Send small amounts.</span></p>
  <p class="form-ok" id="x-say" role="status"></p><p class="form-error" id="x-error" role="alert"></p>
  <p class="note-box small" id="x-paused" hidden>Payments by tweet are paused right now. Money that waits in the contract stays safe there.</p>

  <article class="card" id="x-link" hidden>
    <h2>Link your X account</h2>
    <p>Linking says that this X account and this wallet belong together, so that payments to your X name arrive here. Fort Wallet reads your account number and your name once, then gives the permission back. It cannot tweet for you or read your messages.</p>
    <p class="small muted">Someone sent you money with a tweet? Link the account they named: it waits there for you.</p>
    <button class="btn btn-safe" type="button" id="x-link-btn">Link my X account</button>
    <p class="small muted x-privacy">People who pay you by tweet can see your wallet address, and so what it holds. To keep the two apart, link another wallet.</p>
  </article>

  <section id="x-ask" hidden><h2 id="x-ask-title">To confirm</h2><div id="x-ask-list"></div></section>
  <section id="claims" hidden><h2>Waiting for you</h2><article class="card"><ul class="note-list" id="x-claims"></ul><div id="x-claim-box"></div></article></section>

  <article class="card" id="x-write" hidden>
    <h2>Write your tweet</h2>
    <div class="two-fields">
      <label class="field" for="x-to"><span>To (their X name)</span><input id="x-to" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="80" placeholder="@friend"></label>
      <label class="field" for="x-amount"><span id="x-amount-name">Amount</span><input id="x-amount" type="text" inputmode="decimal" autocomplete="off" value="5"></label>
    </div>
    <div class="two-fields">
      <label class="field" for="x-coin"><span>Coin or stock</span><select id="x-coin"></select></label>
      <label class="field" for="x-net"><span>Network</span><select id="x-net"></select></label>
    </div>
    <p class="small" id="x-swap" role="status" hidden></p>
    <p class="small muted" id="x-worth" hidden></p>
    <p class="x-sample mono" id="x-text" translate="no"></p>
    <a class="btn btn-safe" id="x-open" target="_blank" rel="noopener noreferrer" href="https://x.com/intent/post">Open X with this tweet</a>
    <p class="small muted x-after">You can also write it yourself, in your language and in your own words, or answer someone's tweet with an amount.</p>
  </article>

  <article class="card" id="x-mode" hidden>
    <h2>How your tweets pay</h2>
    <label class="x-choice"><input type="radio" name="x-mode" value="confirm" checked><span><strong>Ask me every time</strong><small>Your tweet prepares the payment. Nothing leaves before you confirm it here.</small></span></label>
    <label class="x-choice"><input type="radio" name="x-mode" value="auto"><span><strong>Pay without asking me, coin by coin</strong><small>You choose each coin and its limits. Then a complete tweet is enough, even with other words around it. You take the whole risk.</small></span></label>
    <label class="x-choice"><input type="radio" name="x-mode" value="all"><span><strong>Pay without asking me, for everything</strong><span class="stamp stamp-danger">Very high risk</span><small>Every coin and every stock that a tweet can send, on every network, in one go. One set of limits, in dollars.</small></span></label>
    <div id="x-autos"></div>
    <form id="x-auto-form" novalidate hidden>
      <div id="xa-limits">
      <h3>Your limits</h3>
      <p class="small muted">They are written in the contract, on the public blockchain, with the number of your X account: nobody can go past them, not even us.</p>
      <div class="two-fields">
        <label class="field" for="xa-net"><span>Network</span><select id="xa-net"></select></label>
        <label class="field" for="xa-coin"><span>Coin or stock</span><select id="xa-coin"></select></label>
      </div>
      <div class="x-three">
        <label class="field" for="xa-each"><span>Most per tweet</span><input id="xa-each" type="text" inputmode="decimal" autocomplete="off"></label>
        <label class="field" for="xa-day"><span>Most in 24 hours</span><input id="xa-day" type="text" inputmode="decimal" autocomplete="off"></label>
        <label class="field" for="xa-all"><span>Most in total</span><input id="xa-all" type="text" inputmode="decimal" autocomplete="off"></label>
      </div>
      <label class="field" for="xa-days"><span>Ends by itself after</span><select id="xa-days"><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option></select></label>
      <p class="small muted" id="xa-note"></p>
      <p class="small muted" id="xa-worth" hidden></p>
      <p class="small muted" id="xa-pocket" hidden>On Solana, a little SOL also goes to your pocket in the contract. It opens an account for the people you pay when they have none, about 0.0008 SOL each time. What is left comes back when you switch everything off there.</p>
      </div>
      <div class="risk-box" role="group" aria-labelledby="x-risk-title">
        <h3 id="x-risk-title">Read this before you switch it on</h3>
        <ul>
          <li>Anyone who gets into your X account can spend this money, without your password. So can any app that you allowed to post for you there: remove the ones you do not use in your X settings.</li>
          <li>A tweet that says how much, of what and to whom pays at once, even with a few friendly words around it. When we do not understand every word, we ask you first, and we can get that wrong.</li>
          <li>Nobody can cancel or refund such a payment: not after a mistake, a joke or a hack.</li>
          <li>Fort Wallet will not pay you back. The whole risk is yours.</li>
          <li>The contract that pays was audited by the AI Claude Opus 5.6 at its maximum effort, not by an independent company. It can still have a flaw.</li>
        </ul>
        <label class="check"><input type="checkbox" class="x-tick"><span>I understand that a tweet from my X account is enough to spend this money.</span></label>
        <label class="check"><input type="checkbox" class="x-tick"><span>I accept that such a payment can never be cancelled or refunded.</span></label>
        <label class="check"><input type="checkbox" class="x-tick"><span>I take the whole risk myself.</span></label>
      </div>
      <div id="xa-sign"></div>
      <div class="cta-row" id="xa-again" hidden><button class="btn btn-danger" type="button" id="xa-accept">Accept, at my own risk</button></div>
    </form>
    <div id="x-all-form" hidden>
      <div id="xl-what">
        <h3>Your limits, in dollars</h3>
        <p class="small muted">The same for every coin, stock and network. Each coin also gets its own limit on the public blockchain, with the number of your X account: nobody can go past it, not even us.</p>
        <div class="x-three">
          <label class="field" for="xl-each"><span>Most per tweet</span><input id="xl-each" type="text" inputmode="decimal" autocomplete="off" value="20"></label>
          <label class="field" for="xl-day"><span>Most in 24 hours, all together</span><input id="xl-day" type="text" inputmode="decimal" autocomplete="off" value="100"></label>
          <label class="field" for="xl-days"><span>Ends by itself after</span><select id="xl-days"><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option></select></label>
        </div>
        <div id="xl-ways" role="radiogroup" aria-labelledby="xl-ways-title">
          <h3 id="xl-ways-title">How the money leaves</h3>
          <label class="x-choice"><input type="radio" name="x-way" value="pocket" checked><span><strong>With permissions and a pocket</strong><small>Your wallet stays as it is. Coins and stocks stay in it, and our contract may take them within your limits. Nobody can take ETH, BNB, POL or SOL from a wallet this way: you set a little aside in the contract, for each network.</small></span></label>
          <label class="x-choice"><input type="radio" name="x-way" value="own"><span><strong>Straight from my wallet</strong><small>Nothing to set aside, and one signature for each network. Your address itself follows your limits. On Solana this does not exist, so the pocket stays there.</small></span></label>
          <p class="small muted" id="xl-locked" hidden>To change this choice, switch everything off first.</p>
        </div>
        <div class="note-box small x-warn" id="xl-own" hidden><p>While your address follows these limits, some exchanges cannot send ETH, BNB or POL to it: the transfer fails and the money stays with them. A few bridges and tokens may also treat it as a contract.</p><p>And if our contract had a flaw, everything in this address on these networks could be at risk, not only your limits. Switching everything off makes your address ordinary again.</p></div>
        <h3>Networks</h3>
        <p class="small muted" id="xl-pocket">Put 0 to set nothing aside: tweets in that coin then ask you first, and everything else still pays by itself. What is left comes back when you switch everything off.</p>
        <div id="xl-nets"></div>
        <p class="small" id="xl-total" role="status"></p>
      </div>
      <div class="risk-box" role="group" aria-labelledby="xl-risk-title">
        <h3 id="xl-risk-title">Read this before you allow everything</h3>
        <ul>
          <li>This is a very high risk. Anyone who gets into your X account can spend every coin and stock of this wallet, up to these limits, day after day, without your password. So can any app that you allowed to post for you there: remove the ones you do not use in your X settings.</li>
          <li>A tweet that says how much, of what and to whom pays at once, even with other words around it. We can misread it.</li>
          <li>Nobody can cancel or refund such a payment: not after a mistake, a joke or a hack.</li>
          <li>Our server keeps the limits in dollars, at the prices of the moment. The contracts only know a limit for each coin, with a quarter more for prices that move. If our server was hacked, each coin could go to the wrong person, up to its own limit, every day.</li>
          <li>The contracts are new. They were audited by the AI Claude Opus 5.6 at its maximum effort, not by an independent company. They can still have a flaw.</li>
          <li>Fort Wallet will not pay you back. The whole risk is yours. What is in your Fort Vault is not concerned.</li>
        </ul>
        <label class="check"><input type="checkbox" class="xl-tick"><span>I understand that a tweet from my X account is enough to spend any coin or stock of this wallet.</span></label>
        <label class="check"><input type="checkbox" class="xl-tick"><span>My X account is protected with two-factor authentication.</span></label>
        <label class="check"><input type="checkbox" class="xl-tick"><span>I accept that such a payment can never be cancelled or refunded.</span></label>
        <label class="check"><input type="checkbox" class="xl-tick"><span>I take this very high risk myself, all of it.</span></label>
      </div>
      <div id="xl-sign"></div>
      <div class="cta-row" id="xl-again" hidden><button class="btn btn-danger" type="button" id="xl-accept">Accept, at my own risk</button></div>
    </div>
  </article>

  <section id="x-list-box" hidden><h2>Your payments by tweet</h2><article class="card"><ul class="note-list" id="x-list"></ul></article></section>

  <article class="card" id="x-me" hidden><h2>Your X account</h2><div class="al-way"><div><strong id="x-name" translate="no"></strong><p class="small muted">Linked to this wallet. Payments to this name arrive here.</p></div><button class="btn btn-ghost btn-sm" type="button" id="x-unlink">Unlink</button></div>
    <p class="small muted" id="x-tell">To know at once when a tweet is ready, switch on notifications or Telegram in <a href="/app/alerts">Alerts</a>.</p>
    <label class="check"><input type="checkbox" id="x-answers" checked><span>Answer once under my tweets, in public. You can also write "stop" or "start" to our account on X.</span></label></article>

  <details class="card x-more"><summary>How it works, and what can go wrong</summary>
    <ul class="x-facts">
      <li>Your X account must be public: we cannot see the tweets of a private account.</li>
      <li>If the person has a Fort Wallet with their X account linked, the money goes straight to it.</li>
      <li>If not, it waits in a contract on the blockchain, for their X account only. They have 30 days. After that you can take it back, and also during the first hour.</li>
      <li>Claims over about $50 arrive after 24 hours. Until then the sender can take the money back, in case the X account was hacked.</li>
      <li>${X.solana ? 'This works on Solana and on seven other networks. On Bitcoin the person needs a wallet first, and you always confirm.' : 'This works on seven networks. On Solana and Bitcoin the person needs a wallet first, and you always confirm.'}</li>
      <li>Stocks travel by tweet too, on Robinhood Chain: "send $5 of NVDA to", then their X name. A Stock Token follows the price of a share but is not the share. It is not available in every country: check that you, and the person you pay, may hold it. Robinhood can pause a Stock Token: until it starts again, it cannot be sent, claimed or taken back.</li>
      <li>Our server says which X account belongs to which wallet. If it was hacked, money waiting in the contract could go to the wrong person: that is why amounts are limited.</li>
      <li>Tweets and blockchains are public: anyone can see who paid whom, how much, and which wallet belongs to which X account.</li>
      <li>We take no fee on these payments. You pay the network fee when you confirm.</li>
    </ul>
  </details>
</div></section>`,
  };
};

P.buy = () => P.trade('buy');

P.notfound = () => ({
  title: 'Page not found · Fort Wallet',
  body: `<section class="page-head"><div class="wrap narrow"><p class="eyebrow">404</p><h1>This page does not exist</h1><p><a class="btn btn-neutral" href="/">Back to the home page</a></p></div></section>`,
});

// What a page needs from the wallet in use (server.js): an EVM address, the main wallet of the account, or an address where tokens are traded.
const NEEDS = { vault: 'evm', permissions: 'evm', connect: 'evm', anubis: 'evm', gas: 'evm', post: 'main', trade: 'swap', buy: 'swap' };
// The pages about the account itself, whatever the wallet: they speak for the main one, and do not show which one is in use.
const ACCOUNT = new Set(['settings', 'chat', 'emergency', 'admin']);
function render(name, { user, lang = 'en', why = null } = {}) {
  const p =
    name === 'home'
      ? P.home(user)
      : name === 'menu'
        ? P.menu(user, lang)
        : name === 'otherwallet'
          ? P.otherwallet('evm', { title: 'Fort Wallet', current: '/app' })
          : P[name]();
  return layout({
    ...(why ? P.otherwallet(why, p) : p),
    user,
    lang,
    english: name === 'terms' || name === 'privacy',
    account: ACCOUNT.has(name),
  });
}

module.exports = { render, PAGES: Object.keys(P), NEEDS, ACCOUNT };
