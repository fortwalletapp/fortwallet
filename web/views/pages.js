'use strict';
// Server-side page templates. Pages never contain user data: the account area fills itself
// from the API in the browser (with textContent), so nothing a user types is ever injected here.

/** the fonts that every page needs at once: asked for before the style sheet is read (public/css/site.css has them all) */ const FONTS = [
  'inter-latin.48b61f0c.woff2',
  'manrope-latin.f2aba2fc.woff2',
  'newsreader-name.22f94400.woff2',
]
  .map((f) => `<link rel="preload" href="/fonts/${f}" as="font" type="font/woff2" crossorigin>`)
  .join('\n');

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
const { crown } = require('./marks');
const amount = require('./amount');
const has = () => ({
  trade: process.env.TRADE_ENABLED === '1',
  vault: !!process.env.VAULT_FACTORIES,
  apps: appsOn(),
  post: postOn(),
  pocket: pocketOn(),
  claim: claimOn(),
  pact: pactOn(),
  earn: rewardsOn(),
  lock: lockOn(),
  track: trackOn(),
  news: newsOn(),
  market: marketOn(),
  launch: launchOn(),
  sale: saleOn(),
  bet: betOn(),
  opps: oppsOn(),
  perps: perpsOn(),
  world: worldOn(),
  hunt: huntOn(),
  thanks: thanksOn(),
  clean: cleanOn(),
  agent: agentOn(),
  tbot: tbotOn(),
}); // what this server offers
const doorsOn = () => process.env.DOORS !== '0' && !!(Coin.live() || process.env.HOLDER_TOKEN); // what our token opens (lib/doors.js)
const doorHold = () => {
  const v = process.env.DOORS_HOLD;
  return v !== undefined && v !== '' && Number(v) >= 0 ? Math.floor(Number(v)) : 50_000;
};
const passLeast = () => {
  const v = process.env.DOORS_PASS_USD;
  return v !== undefined && v !== '' && Number(v) >= 0 ? Number(v) : 4;
};
const passMost = () => Math.max(passLeast(), Number(process.env.DOORS_PASS_MOST_USD) > 0 ? Number(process.env.DOORS_PASS_MOST_USD) : 20);
/** whether one needs our token, in one or two sentences, everywhere the same */
const tries = () => require('../lib/doors').triesOf(process.env);
const someTries = () => tries() > 0;
const tokenNeed = () =>
  doorsOn()
    ? `<p class="small muted"><span>${someTries() ? `Sending, receiving, buying, swapping and the vault never need it. For all the rest, free tries for every account:</span> ${nt(tries())}<span>. After them, hold` : 'Sending, receiving, buying, swapping and the vault never need it. To open the other sections, hold'}</span> ${nt(doorHold().toLocaleString('en-US'))} <span>of it in your wallets.</span></p>`
    : '';
/** the sections that it opens: [mark, name] */
const DOORS = () =>
  [
    launchOn() && ['launch', 'Fort Launch'],
    saleOn() && ['sale', 'Fort Sale'],
    betOn() && ['bet', 'Fort Bet'],
    oppsOn() && ['opps', 'Opportunities'],
    has().pocket && ['pocket', 'Shared pockets'],
    has().pact && ['pact', 'Pacts'],
    has().post && ['post', 'Pay by tweet'],
    lockOn() && ['lock', 'Token locker'],
    trackOn() && ['track', 'Wallet tracker'],
    agentOn() && ['agent', 'Agents'],
    has().trade && ['alerts', 'Alerts'],
  ].filter(Boolean);
const worldOn = () => process.env.WORLD !== '0'; // Fort City (views/world.js)
const perpsOn = () => process.env.PERPS !== '0';
/** what the perps cost: our part of an order in %, the key of the bots in dollars, the highest leverage (lib/perps reads the same settings) */ const perpPart =
  () => {
    const v = process.env.PERPS_FEE;
    const n = v === undefined || v === '' ? 0.05 : Number(v);
    return Number.isFinite(n) ? Math.min(0.1, Math.max(0, n)) : 0.05;
  };
const perpKey = () => {
  const v = process.env.PERPS_KEY_USD;
  const n = v === undefined || v === '' ? 5 : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 5;
};
const { levSay } = require('../lib/perps/land'); // perpetual contracts on Hyperliquid (lib/perps, views/perps.js)
const listOn = () => {
  if (process.env.POCKETS_SOLANA && process.env.POCKETS_PAY_TO_SOLANA) return true;
  try {
    return Object.keys(JSON.parse(process.env.POCKETS || '{}') || {}).length > 0;
  } catch {
    return false;
  }
};
const claimOn = () => {
  if (process.env.POCKETS_SOLANA && process.env.POCKETS_PAY_TO_SOLANA) return true;
  try {
    return Object.keys(JSON.parse(process.env.CLAIMS || '{}') || {}).length > 0;
  } catch {
    return false;
  }
};
/* the pockets with a list, and those to claim from (lib/claims.js) */ const pocketOn = () => listOn() || claimOn(); // the shared pockets
const pactOn = () => {
  try {
    return Object.keys(JSON.parse(process.env.PACTS || '{}') || {}).length > 0;
  } catch {
    return false;
  }
}; // money under conditions (lib/pacts.js): a test version, for everyone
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
  return `    <div class="pt-row" role="row"><span role="cell">${claimOn() ? 'Open a pocket (test version), for the wallets you choose or for the first who come' : 'Open a shared pocket (test version)'}</span><span role="cell"><strong translate="no">$${p.usd}</strong></span></div>
${
  p.half
    ? `    <div class="pt-row" role="row"><span role="cell"><span>The same, paid in our own token</span> ${nt(mine ? `$${c.symbol}` : '$FORT')}</span><span role="cell"><strong>${mine ? `<span translate="no">$${p.half}</span>` : 'Coming soon'}</strong> <span class="stamp stamp-safe pt-off">${p.off}% less</span></span></div>
`
    : ''
}    <div class="pt-row" role="row"><span role="cell">Take money from a shared pocket</span><span role="cell"><strong>Free</strong></span></div>
${
  claimOn()
    ? `    <div class="pt-row" role="row"><span role="cell">Claim your share from a pocket left open to everyone, or to those who have its link</span><span role="cell"><strong>0.25%</strong> <span>of what you take, counted by the contract. Your wallet pays the network fee.</span></span></div>
`
    : ''
}`;
};
/** 50 when the pacts of a sale and of a pot leave 0.5 % of what they pay (evm/src/pacts/WithPart.sol) */ const pactPart = () => {
  try {
    const { partOf } = require('../public/js/pactlib');
    const types = (process.env.PACTS_TYPES || 'deal,goal').split(',');
    return pactOn() && ['deal', 'goal'].some((t) => types.includes(t))
      ? Math.max(0, ...Object.values(JSON.parse(process.env.PACTS || '{}') || {}).map(partOf))
      : 0;
  } catch {
    return 0;
  }
};
const pactFee = () => {
  const n = (v, d) => (v !== undefined && v !== '' && Number(v) >= 0 ? Number(v) : d);
  const usd = n(process.env.POCKETS_PRICE_USD, 4);
  const half = n(process.env.POCKETS_PRICE_TOKEN_USD, 2);
  if (!pactOn() || !usd) return '';
  const c = Coin.live();
  const mine = c && c.chainId === 4663;
  return `    <div class="pt-row" role="row"><span role="cell">Open a pact (test version)</span><span role="cell"><strong translate="no">$${usd}</strong>${half > 0 && half < usd && mine ? ` <span class="small muted"><span>or</span> ${nt(`$${half}`)} <span>in our own token</span></span>` : ''}</span></div>
    <div class="pt-row" role="row"><span role="cell">Act in a pact, take your part</span><span role="cell"><strong>Free</strong></span></div>${
      pactPart()
        ? `
    <div class="pt-row" role="row"><span role="cell">Be paid by a pact, as the seller or as the person who receives a pot</span><span role="cell"><strong>0.5%</strong> <span>of what is paid. Nothing when money goes back.</span></span></div>`
        : ''
    }
`;
};
const postOn = () => {
  const c = require('../lib/xpay').settings();
  return c.clientId.length > 5 && c.clientSecret.length > 5;
}; // payments by tweet: once the owner's X keys are in .env (same test as lib/xpay)
const talkOn = () => postOn() && process.env.X_TALK !== '0' && String(process.env.ANTHROPIC_API_KEY || '').trim().length > 20; // open questions on X (lib/xpay/talk.js)
const appsOn = () => /^[0-9a-f]{32}$/i.test(String(process.env.WALLETCONNECT_PROJECT_ID || '').trim());
// the language menu: English, Chinese, Spanish, Italian. The choice is kept in a cookie on this device (common.js)
const langMenu = (lang) =>
  `<label class="lang" translate="no"><span class="sr-only">Language</span><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg><select data-lang aria-label="Language">${I18N.LANGS.map(([c, n]) => `<option value="${c}" lang="${I18N.HTML_LANG[c]}"${c === lang ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`;
// The wallet in use, and the others one press away (public/js/walletmenu.js fills it: a page never holds a name or an address)
/** keys: what stands on the right of it, on the page of the wallet */
const walletBar = (narrow, keys = '') =>
  `<div class="wrap${narrow ? ' narrow' : ''} w-bar${keys ? ' has-keys' : ''}" id="w-bar"><div class="w-box"><button class="w-pill" id="w-pill" type="button" aria-expanded="false" aria-controls="w-menu" hidden><img class="ident" id="w-ident" alt="" width="28" height="28"><span class="w-who"><span class="sr-only">Wallet in use:</span> <strong id="w-name"></strong><span class="mono" id="w-addr"></span></span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><div class="w-menu" id="w-menu" hidden></div></div>${keys}<p class="w-other small" id="w-other" role="status" hidden></p></div>`;
const walletKeys = () =>
  appsOn() ? `<a class="w-key" id="app-apps" href="/app/connect">${NAV.icon('apps')}<span>Connect apps</span></a>` : '';
// The window of the assistant. Never on a page where someone types words, a key or a password (sign up, log in, recover, the wallet)
const ASK = new Set([
  '/',
  '/agents',
  '/bots',
  '/faq',
  '/fees',
  '/security',
  '/score',
  '/check',
  '/quantum',
  '/cleanup',
  '/lock',
  '/pnl',
  '/news',
]);
const askTips = () => [
  'Who holds my keys?',
  'What does Fort Wallet cost?',
  ...(postOn() ? ['How do I send crypto with a tweet?'] : []),
  ...(Coin.live() ? ['Does Fort Wallet have a token?'] : []),
  'Has Fort Wallet been audited?',
];
const askBox = () => `<div class="as" id="as">
<button class="as-open" id="as-open" type="button" aria-haspopup="dialog" aria-controls="as-box"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.500a7.500 7.500 0 0 1-11 6.600L4 19.500l1.400-4.400A7.500 7.500 0 1 1 20 11.500z"/><path d="M9.200 11.500h.01M12.500 11.500h.01M15.800 11.500h.01"/></svg><span>Ask a question</span></button>
<section class="as-box" id="as-box" role="dialog" aria-labelledby="as-title" hidden>
  <header class="as-head"><img src="/img/logo.svg" alt="" width="28" height="28"><div><h2 id="as-title">Fort Wallet assistant</h2><p>An AI. It can be wrong.</p></div><button type="button" id="as-new">Start again</button><button type="button" id="as-close" class="as-x" aria-label="Close"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>
  <ol class="as-list" id="as-list" role="log" aria-live="polite"><li class="as-m is-bot"><p>Hello. Ask me anything about Fort Wallet, in your own language: your keys, the fees, the networks, or how to do something.</p></li></ol>
  <div class="as-tips" id="as-tips">${askTips()
    .map((x) => `<button type="button">${x}</button>`)
    .join('')}</div>
  <form class="as-form" id="as-form"><textarea id="as-q" rows="1" maxlength="500" placeholder="Your question" aria-label="Your question"></textarea><button type="submit" aria-label="Send"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></form>
  <p class="as-note">Never write your 12 words, a key or a password here. Nobody at Fort Wallet asks for them.</p>
</section></div>`;
/** who we are, for the search engines (schema.org): the name that they show above the site, and our only accounts elsewhere. Another wallet has almost the same name: they have to tell us apart */
const WHO = () => {
  const U = 'https://www.fortwallet.app/';
  const same = [
    'https://x.com/fortwalletapp',
    ...(source() ? [source()] : []),
    ...(group() ? [group()] : []),
    ...EXT.map(([, url]) => url).filter(Boolean),
  ];
  return `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${U}#org`,
        name: 'Fort Wallet',
        url: U,
        logo: `${U}img/app-512.png`,
        email: 'fortwalletapp@gmail.com',
        sameAs: same,
      },
      {
        '@type': 'WebSite',
        '@id': `${U}#site`,
        name: 'Fort Wallet',
        alternateName: ['fortwallet.app', 'Fort Wallet app', 'fortwalletapp'],
        url: U,
        inLanguage: I18N.CODES.map((c) => I18N.HTML_LANG[c]),
        publisher: { '@id': `${U}#org` },
      },
      {
        '@type': 'WebApplication',
        name: 'Fort Wallet',
        url: U,
        applicationCategory: 'FinanceApplication',
        operatingSystem: 'Any',
        description: 'A self-custody crypto wallet: keys made on your device, each transaction checked before you sign.',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        publisher: { '@id': `${U}#org` },
      },
    ],
  }).replace(/</g, '\\u003c')}</script>`;
};
/** the code that Google gives to the owner of a site (Search Console, HTML tag). It is not a secret */ const GOOGLE =
  process.env.GOOGLE_SITE_CODE || '';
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
  image = 'og.png',
  picture = null,
  styles = [],
  shared = null /* the title of a shared link, when it is not the one of the page */,
  path = null,
}) {
  const own = area === 'site' && !!current && (path === null || path === current); // a page that is its own address: not one token or one lock among thousands
  const link = (href, label) => `<a href="${href}"${current === href ? ' aria-current="page"' : ''}>${label}</a>`;
  const siteNav = `
    <nav class="nav nav-site" aria-label="Main menu">
      ${NAV.siteNav(has(), current)}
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
<meta property="og:title" content="${shared || title}">
<meta property="og:description" content="${description || 'The self-custody crypto vault: keys on your device, every send checked before you sign, always a way out.'}">
<meta property="og:image" content="https://www.fortwallet.app${picture || `/img/${image}`}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://www.fortwallet.app${picture || `/img/${image}`}">
<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">
<link rel="manifest" href="/site.webmanifest">${own ? `\n<link rel="canonical" href="https://www.fortwallet.app${current}${lang === 'en' ? '' : `?lang=${lang}`}">${I18N.CODES.map((c) => `<link rel="alternate" hreflang="${I18N.HTML_LANG[c]}" href="https://www.fortwallet.app${current}${c === 'en' ? '' : `?lang=${c}`}">`).join('')}<link rel="alternate" hreflang="x-default" href="https://www.fortwallet.app${current}">` : ''}${current === '/' ? `\n${GOOGLE ? `<meta name="google-site-verification" content="${GOOGLE.replace(/[^\w-]/g, '')}">\n` : ''}${WHO()}` : ''}
<link rel="apple-touch-icon" href="/img/app-180.png">
<meta name="apple-mobile-web-app-title" content="Fort Wallet">
<script src="${v('/js/embed.js')}"></script>
${FONTS}
<link rel="stylesheet" href="${v('/css/site.css')}">${styles.map((x) => `\n<link rel="stylesheet" href="${v(x)}">`).join('')}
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
${english && lang !== 'en' ? '<div class="wrap narrow"><p class="note-box small">This legal text exists in English only.</p></div>' : ''}${area === 'app' && user && !account && !body.includes('id="w-bar"') ? walletBar(/<div class="wrap narrow/.test(body), current === '/app' ? walletKeys() : '') : ''}
${crown(body)}
${area === 'app' ? '' : `<p class="embed-only embed-lang">${langMenu(lang)}</p>`}</main>
<footer class="foot">
  <div class="wrap foot-grid">
    <div>
      <a class="brand" href="/"><img src="/img/logo.svg" alt="" width="28" height="28"><span>Fort Wallet</span></a>
      <p class="muted small">A self-custody crypto vault. Your keys are created and kept on your device.</p>
      ${footMarks()}
    </div>
    ${NAV.site(has())
      .map(
        (g) =>
          `<div class="foot-links"><p class="foot-h">${g.title}</p>${g.list.map(([h, , n]) => `<a href="${h}">${n}</a>`).join('')}${g.id === 'learn' ? `${Coin.view() ? '<a href="/#utility">What our token is for</a>' : ''}${source() ? `<a href="${source()}" target="_blank" rel="noopener noreferrer">Source code</a>` : ''}` : ''}</div>`
      )
      .join('\n    ')}
    <div class="foot-links foot-law">
      <a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/recover">Recover an account</a>
    </div>
  </div>
  <div class="wrap foot-note">
    <p class="small muted">Fort Wallet is new. Its vault contracts were audited by Claude (Anthropic) in two rounds, with every finding fixed; a professional audit firm is still planned.${postOn() ? ' The contracts of the payments by tweet were audited by the AI Claude Opus 5.6 at its maximum effort, not by an independent company.' : ''} Start with amounts you can afford to lose. Nothing on this site is financial advice.</p>
  </div>
</footer>
${area === 'app' && user ? NAV.tabBar(has(), current) : ''}${area === 'site' && askOn() && ASK.has(current) ? askBox() : ''}
${lang !== 'en' ? `<!--words--><script src="${v('/js/i18n.js')}"></script>\n` : ''}<script src="${v('/js/common.js')}"></script>${area === 'site' && askOn() && ASK.has(current) ? `<script src="${v('/js/seedwords.js')}"></script><script src="${v('/js/assist.js')}"></script>` : ''}
${
  area === 'app' && user
    ? `<script src="${v('/js/keybox.js')}"></script>${account ? '' : `<script src="${v('/js/walletmenu.js')}"></script>`}${current === '/app/world' ? '' : `<script src="${v('/js/huntlib.js')}"></script><script src="${v('/js/gifthint.js')}"></script>`}
`
    : ''
}${[...(doorsOn() && (area === 'app' || ['/pnl', '/opportunities'].includes(current)) && current !== '/app/world' ? ['/js/door.js'] : []), ...scripts].map((s) => `<script src="${v(s)}"></script>`).join('\n')}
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
/** our public group on Telegram, once it is there: TELEGRAM_GROUP=@name in web/.env */ const group = () => {
  const m = /^@([A-Za-z]\w{4,31})$/.exec(String(process.env.TELEGRAM_GROUP || '').trim());
  return m ? `https://t.me/${m[1]}` : '';
};
/** where people find us, each with its own mark: [mark, name, what one does there, link]. What is not there yet does not show */ const spots =
  () => [
    ...(source() ? [['github', 'GitHub', 'Read our code', source()]] : []),
    ...(group() ? [['telegram', 'Telegram', 'Join our group', group()]] : []),
  ];
const openRow = () => {
  const l = spots();
  return l.length
    ? `<div class="hero-open">${l.map(([k, n, t, u]) => `<a href="${u}" target="_blank" rel="noopener noreferrer" data-open="${k}"><img src="${v(`/img/links/${k}.svg`)}" width="28" height="28" alt=""><span><strong translate="no">${n}</strong><small>${t}</small></span></a>`).join('')}</div>`
    : '';
};
const footMarks = () =>
  `<p class="foot-marks">${[...spots(), ['x', 'X', 'Follow us', 'https://x.com/fortwalletapp']].map(([k, n, , u]) => `<a href="${u}" target="_blank" rel="noopener noreferrer" aria-label="${n}" translate="no"><img src="${v(`/img/links/${k}.svg`)}" width="20" height="20" alt="" loading="lazy"></a>`).join('')}</p>`;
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
const MAIN_NETS = [
  ['robinhood', 'Robinhood Chain'],
  ['ethereum', 'Ethereum'],
  ['bitcoin', 'Bitcoin'],
  ['solana', 'Solana'],
  ['binance-smart-chain', 'BNB Chain'],
  ['base', 'Base'],
  ['arbitrum-one', 'Arbitrum'],
  ['polygon', 'Polygon'],
  ['optimism', 'OP Mainnet'],
];
const mainChips = () =>
  MAIN_NETS.map(
    ([f, n]) => `<li><img src="${v(`/img/crypto/networks/${f}.svg`)}" alt="" width="22" height="22" loading="lazy">${n}</li>`
  ).join('');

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
/** the community sale that is open (lib/thanks.js): js/home.js keeps its numbers alive */
function saleBand(user) {
  const s = saleNow();
  if (!s) return '';
  const one = 10n ** BigInt(s.decimals);
  const n = (r) => Number(BigInt(r) / one);
  return `<section class="band ths" id="community-sale"><div class="wrap ths-in">
    <img src="/img/coins.webp" alt="" width="860" height="676" loading="lazy">
    <div><h2>Community sale</h2>
      <p class="ths-n" translate="no">${n(s.each).toLocaleString('en-US')} <span>$${esc(s.symbol)}</span></p>
      <p>For each person who uses Fort Wallet, at one fixed price. It is written in the contract and never changes.</p>
      <dl class="ths-f"><div><dt>At a market cap of</dt><dd id="ths-cap" translate="no">…</dd></div><div><dt>A whole share</dt><dd id="ths-usd" translate="no">…</dd></div></dl>
      <div class="ths-bar" role="img" id="ths-bar"><i></i></div>
      <p class="small ths-left" id="ths-left" data-left="${n(s.left)}" data-all="${n(s.amount)}">&nbsp;</p>
      <div class="cta-row"><a class="btn btn-safe" href="${user ? '/app/claim#sale' : '/signup?next=share'}">${user ? 'Take my share' : 'Open an account to take part'}</a><span class="small muted">One share for each account, after one operation of $1 or more.</span></div></div>
  </div></section>
`;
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
  return `<section class="band tk-band" id="token"><div class="wrap two-col">
    <div>
      <p class="eyebrow">Our token</p>
      <h2>${nt(`${c.name === c.symbol ? '' : `${c.name} `}$${c.symbol}`)}</h2>
      <p class="muted">The token of Fort Wallet is live. This is its only official address. Copies appear within minutes: compare every character before you buy.</p>
      <div class="tk-ca"><span class="small"><span>Contract address (CA) on</span> ${nt(c.network)}</span><code id="token-ca" translate="no">${esc(c.address)}</code><button type="button" class="btn btn-safe" data-copy="#token-ca">Copy the address</button></div>
      <div class="cta-row">${has().trade ? '<a class="btn btn-safe" href="/app/token">Buy it in Fort Wallet</a>' : ''}${chart ? out(chart + c.address, 'Chart') : ''}${scan ? out(scan + c.address, 'Explorer', 'btn btn-ghost') : ''}</div>
    </div>
    <div class="tk-words">
      <dl class="sw-details tk-facts"><div><dt>Total supply</dt><dd>${nt(amount(c.supply))}</dd></div>${c.chainId === 4663 && pocketPrice() && pocketPrice().half ? `<div><dt>Opening a shared pocket, paid with it</dt><dd><span>${nt(`$${pocketPrice().half}`)} <span>instead of</span> ${nt(`$${pocketPrice().usd}`)}</span> <span class="stamp stamp-safe pt-off">${pocketPrice().off}% less</span></dd></div>` : ''}${c.steps ? `<div><dt>Fort Wallet fee on swaps, if you hold it</dt><dd><a href="#utility">${nt([...new Set([c.steps[0], c.steps[c.steps.length - 1]].map((x) => `${+(x.fee * 100).toFixed(2)}%`))].join(' → '))}</a></dd></div>` : ''}</dl>
      <p class="small muted">A new token can lose all its value within minutes: never put in more than you can lose. ${doorsOn() ? 'This is information, not financial advice. Nobody from Fort Wallet will ever send you its address in a private message.' : 'This is information, not financial advice. You do not need this token to use Fort Wallet. Nobody from Fort Wallet will ever send you its address in a private message.'}</p>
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
  if (!p && !steps && !doorsOn()) return '';
  const row = (hold, fee) =>
    `<tr${fee ? '' : ' class="tk-free"'}><th scope="row">${hold}</th><td><strong>${pc(fee * 100)}</strong></td><td>${pc(PROVIDERS)}</td><td>${pc(fee * 100 + PROVIDERS)}</td></tr>`;
  return `<section class="band tk-use" id="utility"><div class="wrap">
    <h2 class="section-title">${nt(name)} <span>and what it is for</span></h2>
    ${soon ? '<p class="muted">All of this starts with the launch of the token.</p>' : ''}
    <div class="tk-use-grid">
      ${
        doorsOn() && !soon
          ? `<article class="card tk-doors"><div><span class="stamp stamp-safe">Live</span>${someTries() ? `<h3><span>Free tries for every account:</span> ${nt(tries())}</h3><p>New or old, each account uses them on whatever it likes, with no token at all. What normally costs a few dollars is free too: you only pay the network.</p>` : '<h3>One key for every door</h3>'}<p><span>${someTries() ? 'After them, hold' : 'Hold'}</span> <strong>${nt(`${doorHold().toLocaleString('en-US')} ${name}`)}</strong><span>, in all the wallets of your account together, and ${someTries() ? 'every section stays open, without a limit' : 'these sections open at once'}. The tokens stay in your wallet: nothing is spent, nothing is locked.</span></p>${passLeast() ? `<p class="small muted"><span>Without them: 30 days of open doors, paid in USDC, USDG or USDT on the network you like, at twice what they cost.</span> ${nt(`$${passLeast()} – $${passMost()}`)}</p>` : ''}</div><ul class="tk-keys">${DOORS()
              .map(([k, n]) => `<li>${NAV.mark(k)}<span>${n}</span></li>`)
              .join('')}</ul></article>`
          : ''
      }
      ${p ? `<article class="card tk-half"><span class="stamp stamp-safe">${soon ? 'At the launch' : 'Live'}</span><h3>Always half the price</h3><p class="tk-price"><s class="muted">${nt(`$${p.usd}`)}</s> <strong>${nt(`$${p.half}`)}</strong></p><p>What Fort Wallet sells costs ${p.off}% less, always, when you pay for it with our token.</p><p class="muted">${doorsOn() ? 'It is true for a lock, a launch, a pocket, a pact and a question. You can also pay the full price in USDC, USDG or USDT, on the network you like. You see the amount before you sign.' : pactOn() ? 'Today it is the opening of a shared pocket or of a pact, on Robinhood Chain. The amount follows the price of the token at that moment, and you see it before you sign.' : 'Today it is the opening of a shared pocket, on Robinhood Chain. The amount follows the price of the token at that moment, and you see it before you sign.'}</p></article>` : ''}
      ${
        steps
          ? `<article class="card tk-steps"><span class="stamp stamp-safe">${soon ? 'At the launch' : 'Live'}</span><h3>The more you hold, the less you pay on swaps</h3>
        <div class="tk-scroll"><table><thead><tr><th scope="col">You hold</th><th scope="col">Fort Wallet fee</th><th scope="col">Our providers</th><th scope="col">In all</th></tr></thead><tbody>${row('<span>Nothing</span>', 0.005)}${steps.map((t) => row(nt(t.min.toLocaleString('en-US')), t.fee)).join('')}</tbody></table></div>
        <p class="small muted">It works at once: as soon as your wallet holds it, your fee is lower. Your Fort Vault and the wallets you imported count too. Nothing to sign.</p></article>`
          : ''
      }
      ${lockOn() && !soon && lockHolder() ? `<article class="card tk-lock"><div><span class="stamp stamp-safe">Live</span><h3>Token locker</h3><p>Lock tokens until a date, or let them go little by little, with a page that proves it</p><p class="small muted">${lockHolder()}</p></div><div><p class="tk-price"><s class="muted">${nt(`$${lockUsd()}`)}</s> <strong>${nt('$0')}</strong></p><a class="btn btn-neutral" href="/lock">Open the locker</a></div></article>` : ''}
    </div>
    <p class="note-box small">The ${pc(PROVIDERS)} goes to our providers, who find the route of each swap (LI.FI). It cannot be avoided, even when the Fort Wallet fee is 0%. The network fee and the fees of the exchanges used come on top, as everywhere. All of it is shown before you sign.</p>
    ${tokenNeed()}<p class="small muted">${doorsOn() ? 'A new token can lose all its value: this is information, not financial advice.' : 'You do not need this token to use Fort Wallet. A new token can lose all its value: this is information, not financial advice.'}</p>
  </div></section>
`;
}
// the great novelties, each in its own light: on the home page (js/home.js opens the explanation) and on the wallet page
const thanksOn = () => {
  try {
    return process.env.THANKS_OFF !== '1' && Object.keys(JSON.parse(process.env.THANKS || '{}') || {}).length > 0;
  } catch {
    return false;
  }
};
let saleNow = () => null; // the community sale (lib/thanks.js), and the one that is open, told by the server
const huntOn = () => {
  try {
    return process.env.HUNT_OFF !== '1' && Object.keys(JSON.parse(process.env.HUNT || '{}') || {}).length > 0;
  } catch {
    return false;
  }
}; // the chests of Fort City and the reward of the day (lib/hunt.js)
const rewardsOn = () => {
  try {
    return Object.keys(JSON.parse(process.env.REWARDS || '{}') || {}).length > 0;
  } catch {
    return false;
  }
}; // our fees shared with those who bring people (lib/rewards.js)
const cleanOn = () => process.env.SOLANA_ENABLED !== '0'; // the deposits of Solana's token accounts (lib/cleanup.js)
const lockOn = () => {
  try {
    return Object.keys(JSON.parse(process.env.LOCKS || '{}') || {}).length > 0;
  } catch {
    return false;
  }
}; // tokens locked by a contract (lib/locks.js)
const lockUsd = () => {
  const v = process.env.LOCKS_PRICE_USD;
  return v !== undefined && v !== '' && Number(v) >= 0 ? Number(v) : 4;
};
const lockFree = () => {
  const v = process.env.LOCKS_FREE_TOKENS;
  return v !== undefined && v !== '' && Number(v) >= 0 ? Math.floor(Number(v)) : 100_000;
};
const oppsOn = () => process.env.OPPS !== '0'; // price gaps and dollar rates (lib/opps.js)
const betOn = () => process.env.BETS === '1'; // free points on what the blockchain will say (lib/bets.js)
/** the token bots live on the lists of Fort Trade */ const tbotOn = () => process.env.TOKEN_BOTS !== '0' && marketOn();
const botUsd = () => {
  const n = Number(process.env.TOKEN_BOTS_PRICE_USD);
  return process.env.TOKEN_BOTS_PRICE_USD !== undefined && process.env.TOKEN_BOTS_PRICE_USD !== '' && n >= 0 ? n : 4;
};
const agentOn = () => {
  try {
    return Object.values(JSON.parse(process.env.AGENTS || '{}') || {}).some((a) => /^0x[0-9a-f]{40}$/i.test(a));
  } catch {
    return false;
  }
};
const agentUsd = () => {
  const v = process.env.AGENTS_PRICE_USD;
  return v !== undefined && v !== '' && Number(v) >= 0 ? Number(v) : 4;
}; // programs that pay in somebody's name (lib/agents)
const launchOn = () => {
  try {
    return Object.keys(JSON.parse(process.env.LAUNCH || '{}') || {}).length > 0;
  } catch {
    return false;
  }
};
const fairOn = () => launchOn() && /0x[0-9a-f]{40}/i.test(process.env.LAUNCH_FAIR || ''); // tokens launched here (lib/launch.js), and those that open at one price (lib/fair.js)
const saleOn = () => {
  try {
    return Object.keys(JSON.parse(process.env.SALES || '{}') || {}).length > 0;
  } catch {
    return false;
  }
};
const salePart = () => {
  try {
    const { shopOf } = require('../public/js/salelib');
    return Math.max(0, ...Object.values(JSON.parse(process.env.SALES || '{}') || {}).map((a) => (shopOf(a) || { part: 0 }).part));
  } catch {
    return 0;
  }
}; /* 50: 0.5 % of what is sold there */ // tokens sold by an address (lib/sales.js)
const marketOn = () => process.env.MARKET !== '0' && process.env.TRADE_ENABLED === '1'; // the trading pages (lib/market)
const askOn = () => process.env.ASSIST !== '0'; // the assistant of the public pages (lib/assist.js). Without a key, the FAQ answers
const newsOn = () => process.env.NEWS !== '0'; // the official channels of Telegram, crypto only (lib/news.js)
const trackOn = () => /^[\w-]{16,80}$/.test(process.env.ALCHEMY_KEY || ''); // what any wallet gained (lib/track.js)
/** who does not pay, in one sentence. Nothing while our token is not there */
const lockHolder = () => {
  const c = Coin.live();
  return c && lockFree() && lockUsd()
    ? `<span>Free for whoever holds</span> ${nt(`${lockFree().toLocaleString('en-US')} $${c.symbol}`)}<span>, in all the wallets of their account together. It is checked at that moment: no waiting.</span>`
    : '';
};
const STARS = () =>
  [
    marketOn() && [
      'trade',
      '/app/market',
      'candles',
      'Fort Trade',
      'Charts with the faces of those who buy',
      [
        'Look at what people trade on eight networks, with live charts and the pictures of the tokens.',
        'See the faces of the members where they bought and where they sold, and follow them.',
        'Buy or sell beside the chart. Your keys stay on your device, and each trade is checked first.',
      ],
      '/market',
    ],
    perpsOn() && [
      'perps',
      '/app/perps',
      'perps',
      'Fort Perps',
      'Trade the rise or the fall',
      [
        'Choose a market of Hyperliquid: it goes up, or it goes down. Deposit with any crypto of your wallet.',
        'Each order leaves with its stop. You see what you can lose before you sign.',
        'Or let a bot do it: our model, or your own rules. It begins with paper money.',
      ],
      '/perps',
    ],
    launchOn() && [
      'launch',
      '/app/launch',
      'rocket',
      'Fort Launch',
      'A token nobody can drain',
      [
        'Give a name and a picture, choose how it starts, and sign once. It can be traded a few seconds later.',
        'Nobody can take its liquidity out: not its creator, not us.',
        'Each exchange pays 1%, and 70% of it is for the creator.',
      ],
      '/launch',
    ],
    saleOn() && [
      'sale',
      '/app/sale',
      'sale',
      'Fort Sale',
      'Send ETH, tokens come back',
      [
        'Put tokens in a contract, with your price and a maximum for one wallet.',
        'You get an address. Whoever sends coins to it receives tokens back in the same transaction.',
        'Nobody has to connect a wallet. You close it whenever you want, and take back the rest.',
      ],
      '/sale',
    ],
    betOn() && [
      'bet',
      '/app/bet',
      'bet',
      'Fort Bet',
      'What will the blockchain say?',
      [
        'Choose a question: a price, a duel, Satoshi’s coins, the next blocks.',
        'Bet points on it. They are free, and worth no money.',
        'The network gives the answer, with its proof. The best ones are in the ranking.',
      ],
      '/bet',
    ],
    oppsOn() && [
      'opps',
      '/app/opportunities',
      'opps',
      'Opportunities',
      'What is left, once all is paid',
      [
        'Type your amount: $100, $300 or more.',
        'See the coins that are cheaper elsewhere, and where dollars earn more than they cost.',
        'Every fee is taken away first, and the risks are written. Often, nothing is left.',
      ],
      '/opportunities',
    ],
    has().vault && [
      'vault',
      '/app/vault',
      'vault',
      'Fort Vault',
      'Time to stop a thief',
      [
        'Put your savings in a vault that is yours alone.',
        'Choose an amount: above it, a transfer waits, and you can cancel it.',
        'Lost phone or stolen password? People you trust, or an emergency key, get you back in.',
      ],
    ],
    has().pocket && [
      'pocket',
      '/app/pockets',
      'pocket',
      'Shared pockets',
      'Money for several people',
      claimOn()
        ? [
            'Put a coin or a token of your wallet in a contract.',
            'Name the wallets that can take some, or leave it to the first who come.',
            'Each wallet has a maximum. Nobody can change it afterwards.',
          ]
        : [
            'Put money in a contract, and name the wallets that can take some.',
            'Each one has a maximum. Nobody can change it afterwards.',
            'They press one button and receive it, without any network fee.',
          ],
    ],
    has().pact && [
      'pact',
      '/app/pacts',
      'pact',
      'Pacts',
      'Money that follows rules',
      [
        'Choose a condition: a job is done, a promise is kept, a long silence.',
        'Lock the money in a contract. Nobody can touch the rules afterwards.',
        'When the condition is met, the money goes where you decided.',
      ],
    ],
    agentOn() && [
      'agent',
      '/app/agents',
      'agent',
      'Agents',
      'Your AI pays, your wallet stays closed',
      [
        'Open a small pocket for it, with limits that a contract keeps.',
        'Connect Claude, ChatGPT, Grok or another one with one address. Or let ours pay on the day that you choose.',
        'It pays within your limits. Somebody new? It asks you first.',
      ],
      '/agents',
    ],
    tbotOn() && [
      'tbot',
      '/app/bots',
      'tbot',
      'Token bots',
      'They watch, you write the rules',
      [
        'Choose one: cautious, balanced or bold. Then change everything you like.',
        'It buys and sells on the real market, with pretend money.',
        botsRealNow()
          ? 'Real money when you decide: in a pocket with limits, that only you can empty.'
          : 'Ours run in the open: look at their whole record first.',
      ],
      '/bots',
    ],
    has().post && [
      'post',
      '/app/x',
      'at',
      'Pay by tweet',
      'Send crypto by its @name',
      [
        'Link your X account. We can read, never tweet for you.',
        'Write: send 5 USDC to @friend.',
        'Confirm. No wallet yet? The money waits for them.',
      ],
    ],
    lockOn() && [
      'lock',
      '/app/locks',
      'lock',
      'Token locker',
      'Lock tokens, and prove it',
      [
        'Choose a token, an amount and a date: one year, ten years, or little by little.',
        'A contract keeps it. Nobody can take it out before, not even you.',
        'Share the page that proves it: anyone can check it on the blockchain.',
      ],
      '/lock',
    ],
    trackOn() && [
      'track',
      '/app/tracker',
      'radar',
      'Wallet tracker',
      'The gains of any wallet',
      [
        'Paste the address of any wallet, or choose one of yours.',
        'See what it gained or lost on the tokens it bought, over a day, a week or a month.',
        'Look at its best buys, and follow the wallets that interest you.',
      ],
      '/pnl',
    ],
    cleanOn() && [
      'clean',
      '/app/cleanup',
      'broom',
      'Clean up',
      'SOL that sleeps in old accounts',
      [
        'Each token you ever held on Solana left a small deposit behind it. It is yours.',
        'See in a few seconds how much sleeps in your wallet, or in any other.',
        'Take it back with one signature. Fort Wallet keeps nothing of it.',
      ],
      '/cleanup',
    ],
    [
      'people',
      '/app/people',
      'people',
      'Top wallets',
      'Follow the best ones',
      [
        'See the five best wallets of the last five days, in percent.',
        'Follow them, and hear of it when they buy.',
        'Share your own performance if you like: never your amounts.',
      ],
    ],
    rewardsOn() && [
      'earn',
      '/app/rewards',
      'gift',
      'Share our fees',
      'Bring people, get paid',
      [
        'Send your invite link. Five friends who swap $20 each are enough.',
        'Each week, 80% of our swap fee goes to the people who bring others.',
        'You receive it in digital dollars, straight in your wallet.',
      ],
    ],
  ].filter(Boolean);
const starsHome = (user) => {
  const l = STARS();
  return `<div class="stars-box"><div class="hero-mark" aria-hidden="true"><img src="/img/logo.svg" alt="" width="320" height="320"></div>
      <p class="eyebrow">What makes it different</p>
      <div class="stars">${l.map(([k, href, icon, name, line, , open]) => `<a class="star star-${k}" href="${user ? href : open || '/signup'}" data-star="${k}">${NAV.mark(k)}<strong>${name}</strong><span class="star-line">${line}</span></a>`).join('')}</div>
      ${l.map(([k, href, icon, name, line, steps, open]) => `<dialog class="star-more star-${k}" id="star-${k}" aria-label="${name}"><button type="button" class="star-close" data-close aria-label="Close">×</button>${NAV.mark(k)}<h2>${name}</h2><p class="star-sub">${line}</p><ol class="steps">${steps.map((t) => `<li>${t}</li>`).join('')}</ol>${['pocket', 'pact', 'agent', 'tbot'].includes(k) ? '<p class="small muted">Test version: small amounts only.</p>' : ''}<a class="btn btn-safe btn-block" href="${user ? href : open || '/signup'}">${user ? 'Open it' : k === 'lock' ? 'Open the locker' : open ? 'Look, without an account' : 'Open an account'}</a>${user ? '' : open ? (k === 'clean' ? '<p class="small muted center">Only a public address. Nothing to sign.</p>' : '') : '<p class="small muted center">Free. No documents, no card.</p>'}</dialog>`).join('')}
    </div>`;
};
// Fort City, by its picture (views/world.js): one tile in the wallet, a large one on the public page
const townTile = () =>
  worldOn()
    ? '<a class="star star-world" href="/app/world"><span class="star-pic"><img src="/img/town-s.jpg" alt="" width="560" height="320"></span><strong>Fort City</strong><span class="star-line">' +
      (chestsSay() || 'Your wallet as a town, in 3D') +
      '</span></a>'
    : '';
let botsPast = () => null;
/* what the token bots learned on (lib/tradebots/past.js), told by the server */ let botsRealNow = () => null;
/* the networks where they may trade with real money here (lib/tradebots/real.js) */ let botsSeenNow = () => null;
/* how many tokens they looked at */ let chestsLeft = () => null;
/* how many chests wait in the town (lib/hunt.js), told by the server */ const chestsSay = () => {
  const t = chestsLeft();
  return t && t.n ? `${nt(`${t.n} / ${t.of}`)} <span>chests of $FORT are still hidden</span>` : '';
};
const townWide = () =>
  worldOn()
    ? '<a class="town" href="/world"><img src="/img/world.jpg" srcset="/img/world.jpg 1200w, /img/town.jpg 1680w" sizes="(max-width:1200px) 100vw, 1160px" alt="A town in 3D by the sea: a castle, the round door of a giant vault, an arena, a rocket, and balloons in the sky" width="1200" height="630" loading="lazy"><span class="town-t"><strong>Fort City</strong><span>Your wallet is also a town. Press a building to use it, and watch your money arrive.</span></span>' +
      (chestsSay()
        ? '<span class="town-chest"><img src="/img/chest/legend-s.webp" alt="" width="72" height="57" loading="lazy"><span>' +
          chestsSay() +
          '<br><small>The first who finds one opens it.</small></span></span>'
        : '') +
      '<span class="btn btn-safe">Walk in</span></a>'
    : '';
const starsApp = () =>
  `<nav class="stars stars-app" aria-label="What makes it different">${townTile()}${STARS()
    .map(
      ([k, href, icon, name, line]) =>
        `<a class="star star-${k}" href="${href}">${NAV.mark(k)}<strong>${name}</strong><span class="star-line">${line}</span></a>`
    )
    .join('')}</nav>`;
// "How easy is your wallet to hack?" (lib/score.js): the same field on the home page and on its own page. The address never goes in a link: js/score.js takes it
const scoreForm = (at) =>
  `<form class="sc-form${at === 'home' ? ' sc-home' : ''}" id="sc-form" action="/score" novalidate>${at === 'home' ? '<div><h2>How easy is your wallet to hack?</h2><p class="muted">Paste its public address. No account, and nothing to sign.</p></div>' : ''}<div class="sc-row"><label class="sr-only" for="sc-address">Public address of a wallet</label><input id="sc-address" class="mono" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="200" placeholder="0x…"><button class="btn btn-safe" type="submit" id="sc-go">Test it</button></div>${at === 'home' ? '<p class="form-error" id="sc-error" role="alert"></p>' : ''}</form>`;
const SC_IMG = (n) =>
  n === null ? 'score.png' : `score-${n >= 90 ? 'strong' : n >= 70 ? 'good' : n >= 50 ? 'fair' : n >= 25 ? 'weak' : 'danger'}.png`;
P.score = (got = null, user = null) => ({
  title: got === null ? 'How easy is your wallet to hack? · Fort Wallet' : `This wallet got ${got} out of 100. And yours? · Fort Wallet`,
  current: '/score',
  image: SC_IMG(got),
  description:
    'Paste a public address and get a mark out of 100: the doors left open, and how to close them. Free, no account, nothing to sign.',
  scripts: ['/js/score.js'],
  body: `
<section class="wrap narrow sc-page" id="score" data-in="${user ? '1' : ''}">
  <p class="eyebrow">Wallet test</p>
  <h1>How easy is your wallet to hack?</h1>
  <p class="lede">A permission you gave two years ago can still empty your wallet tonight. Paste a public address, from any wallet app: you get a mark out of 100, and the doors to close.</p>
  ${scoreForm('page')}
  <p class="small sc-calm">Only the public address, the one you give to be paid. Never your 12 words, never a private key. We write it nowhere. The public nodes and GoPlus Security receive this address, never who asks.${user ? ' <button type="button" class="btn-link" id="sc-mine">Test the wallet I use here</button>' : ''}</p>
  <p class="form-error" id="sc-error" role="alert"></p>
  <article class="card sc-wait" id="sc-wait" hidden><span class="sc-spin" aria-hidden="true"></span><p id="sc-wait-text" role="status">Reading seven networks…</p></article>
  <div id="sc-result" hidden>
    <article class="card sc-card"><div class="sc-ring" id="sc-ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/><circle cx="60" cy="60" r="52" id="sc-arc" pathLength="100"/></svg><p><strong id="sc-num"></strong><span>out of 100</span></p></div>
      <div><h2 id="sc-title"></h2><p class="mono small sc-who" id="sc-who" translate="no"></p><p id="sc-say"></p><div class="cta-row"><button type="button" class="btn btn-safe" id="sc-share">Share my mark on X</button><button type="button" class="btn btn-ghost" id="sc-image">Save the picture</button></div><p class="small muted">Your address is never on the picture or in the link.</p></div></article>
    <article class="card"><h2>Why this mark</h2><ul class="sc-lines" id="sc-lines"></ul><p class="small muted" id="sc-seen"></p></article>
    <article class="card" id="sc-perms-box" hidden><h2>Who can take your tokens today</h2><p class="muted" id="sc-perms-say"></p><ul class="net-list" id="sc-perms"></ul><button type="button" class="btn btn-ghost btn-sm" id="sc-more" hidden></button>
      <p class="small muted">${user ? 'If it is a wallet you use here, remove them on the page <a href="/app/permissions">Token permissions</a>. For another wallet,' : 'To remove them, import this wallet in Fort Wallet and open Token permissions, or'} use an independent tool such as revoke.cash. Type its address yourself: false copies exist.</p></article>
    <article class="card sc-next"><h2>Make it harder for a thief</h2><p>${has().vault ? 'In an ordinary wallet, one stolen key takes everything in a minute. In a Fort Vault, a large transfer has to wait: you see it, and you cancel it.' : 'Fort Wallet checks every transaction before you sign, and says in plain words what it allows.'}</p><a class="btn btn-safe" href="${user ? (has().vault ? '/app/vault' : '/app') : '/signup'}">${user ? 'Open it' : 'Open an account'}</a>${user ? '' : '<p class="small muted">Free. No documents, no card.</p>'}</article>
  </div>
  <article class="note-box small"><p><strong>What this test cannot see.</strong> Someone who already has your words, a virus on your phone, a false site you will meet tomorrow, or a permission given by a signature alone. A mark of 100 means that we found no open door in what is public. It does not mean that nobody can hack you.</p>
    <p>The permissions are read on Ethereum, Base, Arbitrum, Polygon and BNB Chain, from the public list of GoPlus Security, then checked one by one on the network. On Robinhood Chain and OP Mainnet, only the money and the code of the address are read. Solana and Bitcoin are not covered.</p></article>
</section>`,
});

// "Is this token a trap?" (lib/tokencheck.js): the same answer as @fortwalletapp under a tweet
/** the answer of the check (public/js/check.js): on its own page, and beside the chart of a token (views/market.js) */
const checkCard =
  () => `<article class="card sc-wait" id="ck-wait" hidden><span class="sc-spin" aria-hidden="true"></span><p role="status">Buying it and selling it again, in a simulation…</p></article>
  <article class="card ck-card" id="ck-result" hidden>
    <div class="ck-top"><div class="sc-ring ck-ring" id="ck-ring" hidden><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/><circle cx="60" cy="60" r="52" id="ck-arc" pathLength="100"/></svg><p><strong id="ck-mark"></strong><span>out of 100</span></p></div>
      <div><p class="stamp" id="ck-stamp"></p><h2 id="ck-title"></h2><p class="small muted"><span id="ck-name" translate="no"></span> <span id="ck-net" translate="no"></span></p><p class="mono small sc-who" id="ck-who" translate="no"></p></div></div>
    <div class="ck-now" id="ck-now" hidden><p class="ck-price"><strong id="ck-price" translate="no"></strong> <span id="ck-move" translate="no"></span></p><div class="ck-chart" id="ck-chart"></div></div>
    <dl class="ck-stats" id="ck-stats" hidden></dl>
    <p class="ck-lock" id="ck-lock" hidden></p><h3 class="ck-h" id="ck-bad-h" hidden>What to look at</h3><ul class="ck-list is-bad" id="ck-notes"></ul><h3 class="ck-h" id="ck-good-h" hidden>What we found in order</h3><ul class="ck-list is-good" id="ck-good"></ul><p class="small muted" id="ck-fine"></p>
    <div class="cta-row"><button type="button" class="btn btn-safe" id="ck-share">Share on X</button><a class="btn btn-ghost" id="ck-explorer" target="_blank" rel="noopener noreferrer" hidden>See it on the explorer</a></div></article>`;
P.check = (user = null, got = null) => ({
  title: got && got.title ? `${esc(got.title)} · Fort Wallet` : 'Is this token a trap? · Fort Wallet',
  current: '/check',
  image: 'check.png',
  picture: got && got.title ? `/check/${got.address}/card.png` : null,
  description:
    'Paste the contract address of a token. Fort Wallet buys and sells it in a simulation, and says what it found: its market, who holds it, what its owner can do. Free, no account.',
  scripts: ['/js/check.js'],
  body: `
<section class="wrap narrow sc-page" id="check" data-in="${user ? '1' : ''}">
  <p class="eyebrow">Token check</p>
  <h1>Is this token a trap?</h1>
  <p class="lede">Some tokens can be bought and never sold. Paste a contract address: we buy it and sell it again in a simulation, then we look at its market, at who holds it, and at what its owner can do to you.</p>
  <form class="sc-form" id="ck-form" novalidate><div class="sc-row"><label class="sr-only" for="ck-address">Contract address of the token</label><input id="ck-address" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="400" placeholder="0x…"><button class="btn btn-safe" type="submit" id="ck-go">Check it</button></div></form>
  <p class="small muted">The address, or a link from DexScreener or another site that holds it. Solana works too.</p>
  <p class="form-error" id="ck-error" role="alert"></p>
  ${checkCard()}
  ${postOn() ? `<article class="card"><h2>Do it from X</h2><p>Someone praises a token in a tweet? Answer with these words, and we post the same analysis there. You need no account.</p><p class="x-sample mono" translate="no">@fortwalletapp check</p><p>Or ask about a token by its name or its address:</p><p class="x-sample mono" translate="no">@fortwalletapp $PEPE ?</p>${talkOn() ? '<p>Or ask in your own words, under any tweet:</p><p class="x-sample mono" translate="no">@fortwalletapp is this project worth it?</p><p class="x-sample mono" translate="no">@fortwalletapp how is the market today?</p>' : ''}<p class="small muted">Many tokens share a name: we take the largest one, and say which. Five answers a day for each person. We never post a link, and we never say that a token is safe.</p></article>` : ''}
  <article class="note-box small"><p><strong>What this check cannot promise.</strong> It says what is true now. An honest-looking token can still fall to zero in a minute, its creator can sell everything, and a new rule can appear when its owner kept that power. This is information, not advice.</p></article>
</section>`,
});

// how much SOL sleeps behind an address, for anyone (lib/cleanup.js). The shared link carries the amount alone, never the address
P.cleanupcheck = (got = null, user = null) => ({
  title:
    got === null
      ? 'How much SOL sleeps in your wallet? · Fort Wallet'
      : `${got} SOL was sleeping in this wallet. And in yours? · Fort Wallet`,
  current: '/cleanup',
  image: 'cleanup.png',
  description:
    'Each token you ever held on Solana left a small deposit behind it. Paste a public address and see how much comes back to you. Free, no account, nothing to sign.',
  scripts: ['/js/cleanup-check.js'],
  body: `
<section class="wrap narrow sc-page cu" id="cu-check" data-in="${user ? '1' : ''}">
  <p class="eyebrow">Sleeping SOL</p>
  <h1>How much SOL sleeps in your wallet?</h1>
  <p class="lede">Each token you ever held on Solana left a small deposit behind it. In September 2026, Solana began to lower this deposit: the difference is yours, and it waits. Paste a public address to see how much.</p>
  <form class="sc-form" id="cc-form" novalidate><div class="sc-row"><label class="sr-only" for="cc-address">Public address of a Solana wallet</label><input id="cc-address" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="400" placeholder="Solana address"><button class="btn btn-safe" type="submit" id="cc-go">Look</button></div></form>
  <p class="small sc-calm">Only the public address, the one you give to be paid. Never your 12 words, never a private key. We write it nowhere. A public node of Solana receives this address, never who asks.${user ? ' <button type="button" class="btn-link" id="cc-mine">Look at the wallet I use here</button>' : ''}</p>
  <p class="form-error" id="cc-error" role="alert"></p>
  <article class="card sc-wait" id="cc-wait" hidden><span class="sc-spin" aria-hidden="true"></span><p role="status">Reading its token accounts…</p></article>
  <div id="cc-result" hidden>
    <article class="cu-total"><p class="cu-cap" id="cc-cap">Sleeping in this wallet</p><p class="cu-num"><strong id="cc-num"></strong> <span translate="no">SOL</span></p><p class="cu-usd" id="cc-usd"></p><div class="cu-bar" id="cc-bar" aria-hidden="true"></div><p class="mono small sc-who" id="cc-who" translate="no"></p></article>
    <article class="card"><h2>Where it comes from</h2><ul class="sc-lines cu-lines" id="cc-lines"></ul></article>
    <article class="card sc-next" id="cc-next"><h2>Take it back</h2><p id="cc-next-say">${user ? 'If it is a wallet you use here, open Clean up. Else import it first, with its key or its recovery words: they are locked on your device, and never reach us.' : 'Open an account, then import this wallet with its key or its recovery words. They are locked on your device, and never reach us. You sign once, and the SOL is in your wallet. We keep nothing of it.'}</p><a class="btn btn-safe" href="${user ? '/app/cleanup' : '/signup'}">${user ? 'Open Clean up' : 'Open an account'}</a>${user ? '' : '<p class="small muted">Free. No documents, no card.</p>'}</article>
    <div class="cta-row"><button type="button" class="btn btn-neutral" id="cc-share">Share the amount on X</button><button type="button" class="btn btn-ghost" id="cc-image">Save the picture</button></div><p class="small muted">Your address is never on the picture or in the link.</p>
  </div>
  <article class="note-box small"><p><strong>What this is not.</strong> It is not a gift, a reward or an airdrop: it is your own deposit, and a hundred old accounts hold about 0.13 SOL. Someone who promises you more, or who asks for your words to "claim" it, is a thief.</p>
    <p>Fort Wallet never writes to you first about it. On the other networks (Ethereum, Base, BNB Chain, Bitcoin), no such deposit exists: burning a token there gives nothing back.</p></article>
</section>`,
});

/** the trading desk on the home page: real pictures of it, one at a time, then what people trade right now (js/home.js) */
const DESK = () =>
  [
    marketOn() && [
      'trade',
      'Tokens',
      '/market',
      'Open Fort Trade',
      'The page of a token in Fort Trade: its chart, its live trades and the form to buy it',
      [
        ['What its creator did.', 'Sold, sent or locked: it is marked on the chart, at the right moment.'],
        ['Who holds it.', 'The largest wallets, the ten first together, and its last trades.'],
        ['A sale is tried first.', 'We buy it and sell it again in a simulation, before you pay.'],
      ],
    ],
    perpsOn() && [
      'perps',
      'Perps',
      '/perps',
      'Open Fort Perps',
      'Fort Perps: the chart of Bitcoin, the order book and an order',
      [
        ['The real order book.', 'Hyperliquid, line by line, with its last trades.'],
        ['A stop on each order.', 'Pull it on the chart: you read what you can lose before you sign.'],
        ['Or a bot.', 'Our model, or your own rules. It begins with paper money.'],
      ],
    ],
    launchOn() && [
      'launch',
      'Launchpad',
      '/launch',
      'Open Fort Launch',
      'Fort Launch: a token being prepared, and what its buyers will read',
      [
        ['Liquidity nobody can take out.', 'Not its creator, not us: the contract has no way to do it.'],
        fairOn()
          ? ['Nobody first.', 'It can open at one price for everybody: twenty wallets pay the same as one.']
          : ['A start that is fair.', 'It opens when you say, and each wallet can only take a small part at first.'],
        ['70% of the fees for its creators.', 'Shared between up to six people, or used to buy the token back.'],
      ],
    ],
  ].filter(Boolean);
const deskBand = () => {
  const l = DESK();
  if (!l.length) return '';
  return `<section class="band desk" id="desk"><div class="wrap">
    <div class="desk-h"><h2>A trading desk inside your wallet</h2><p class="lede">Live charts, the order book and the whole story of a token, beside your own keys. Look around, no account needed.</p>${l.length > 1 ? `<div class="desk-tabs" role="tablist" aria-label="What to look at">${l.map(([k, n], i) => `<button type="button" role="tab" id="desk-t-${k}" aria-controls="desk-${k}" aria-selected="${!i}"${i ? ' tabindex="-1"' : ''}>${n}</button>`).join('')}</div>` : ''}</div>
    ${l.map(([k, , href, go, alt, facts], i) => `<div class="desk-p" role="tabpanel" id="desk-${k}" aria-labelledby="desk-t-${k}"${i ? ' hidden' : ''}><a class="desk-pic" href="${href}"><picture><source media="(max-width:640px)" srcset="${v(`/img/desk/${k}-p.webp`)}" width="780" height="1236"><img src="${v(`/img/desk/${k}.webp`)}" alt="${alt}" width="1800" height="1012" loading="lazy"></picture></a><ul class="desk-f">${facts.map(([a, b]) => `<li><strong>${a}</strong> ${b}</li>`).join('')}</ul><a class="btn btn-neutral" href="${href}">${go}</a></div>`).join('\n    ')}
    ${marketOn() ? '<div class="desk-now" id="desk-now" hidden><div class="desk-now-h"><h3>Trending right now</h3><a href="/market">See the whole list</a></div><div class="desk-list" id="desk-list"></div><p class="small muted">What people trade the most, on eight networks. It is information, not advice: most of these tokens lose almost everything.</p></div>' : ''}
  </div></section>
`;
};
P.home = (user) => ({
  title: 'Fort Wallet · Official site · Self-custody crypto wallet',
  shared: 'Fort Wallet · The self-custody crypto vault',
  description:
    'The official site of Fort Wallet, a self-custody crypto wallet: keys made on your device, each transaction checked before you sign, a vault for large amounts.',
  current: '/',
  scripts: ['/js/tour.js', '/js/home.js', '/js/score.js', ...(newsOn() ? ['/js/news.js'] : [])],
  body: `${tokenBar()}
<section class="hero" data-on="${Object.entries({ ...has(), user: !!user })
    .filter(([, yes]) => yes)
    .map(([k]) => k)
    .join(' ')}">
  <div class="wrap hero-grid">
    <div>
      <p class="eyebrow">Self-custody crypto vault</p>
      <h1>Built like a <em>fort</em>.<br>Trades like a wallet.</h1>
      <p class="lede">Hold, send and buy crypto on ${NET_TOTAL} networks. Every transfer is checked before you sign, and only you hold the keys.</p>
      <div class="cta-row">
        <a class="btn btn-safe" href="/signup">Open an account</a>
        <a class="btn btn-neutral" href="/login" id="hero-login">Log in</a>
        ${worldOn() ? '<a class="btn btn-ghost" href="/world">Visit Fort City</a>' : ''}
      </div>
      ${openRow()}
      ${askOn() ? '<form class="as-bar" id="as-bar"><label class="sr-only" for="as-first">Ask anything about Fort Wallet</label><input id="as-first" type="text" maxlength="500" autocomplete="off" placeholder="Ask anything about Fort Wallet"><button type="submit">Ask now</button></form>' : ''}
    </div>
    ${starsHome(user)}
  </div>
  ${worldOn() ? `<div class="wrap">${townWide()}</div>` : ''}
</section>
${newsLine('/news')}
${deskBand()}<section class="band band-top">
  <div class="wrap">${scoreForm('home')}<a class="qk-home" href="/quantum">${NAV.mark('quantum')}<span><strong>Is your public key already visible?</strong><small>Quantum check: paste an address and see if its key is already written on a blockchain. Free, no account.</small></span></a></div>
  <div class="wrap hero-more">
    <p class="small muted hero-login-note">Already have an account? <a href="/login">Log in</a> with your email or username. New here? <a href="#" data-action="tour">Take the 1-minute tour</a>.</p>
      <ul class="facts">
        <li><span>Who holds your keys</span><strong>Only you</strong></li>
        <li><span>What we can see</span><strong>Your public address</strong></li>
        <li><span>Networks</span><strong>${networkIcons()}<span class="net-names">${NET_TOTAL} networks, and any EVM network added by hand</span></strong></li>
      </ul>
    <div class="hero-links">${appsHero('hero-apps', user ? '/app/connect' : '#apps')}${extHero()}</div>
  </div>
</section>
${saleBand(user)}${tokenBand()}${tokenUse()}${
    postOn()
      ? `<section class="band" id="tweet">
  <div class="wrap two-col">
    <div>
      <p class="eyebrow">New</p>
      <h2>Send crypto with a tweet</h2>
      <p class="muted">Mention @fortwalletapp, say how much and to whom. The money goes straight to their wallet. No wallet yet? It waits for them.</p>
      <p class="x-sample mono" translate="no">@fortwalletapp send 5 USDC to @friend</p>
      <div class="cta-row"><a class="btn btn-safe" id="tweet-go" href="${user ? '/app/x' : '/signup'}">${user ? 'Send by tweet' : 'Open an account'}</a></div>
      <p class="muted">You can also share a gift between the first people who answer you:</p>
      <p class="x-sample mono" translate="no">@fortwalletapp drop 20 USDC for 10 people</p>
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
  }${
    marketOn()
      ? ''
      : `<section class="band band-alt" id="movers" hidden>
  <div class="wrap">
    <p class="eyebrow">Last 24 hours</p>
    <h2>Top 3 performers right now</h2>
    <div class="grid3" id="movers-list"></div>
    <p class="small muted">Among the 250 largest coins with at least $1M traded in a day, on the networks of Fort Wallet. A past rise says nothing about what comes next: this is information, not advice. <span id="movers-at"></span> Data from <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">CoinGecko</a>.</p>
  </div>
</section>

`
  }<section class="band band-alt" id="networks-home">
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

<section class="band" id="everyday">
  <div class="wrap">
    <h2 class="section-title">Small tools for every day</h2>
    <div class="grid3 snap">
      ${everyday()
        .map(
          ([icon, title, text]) =>
            `<article class="card"><div class="icon">${NAV.mark(icon)}</div><h3>${title}</h3><p>${text}</p></article>`
        )
        .join('\n      ')}
    </div>
  </div>
</section>

${
  appsOn()
    ? `<section class="band band-alt" id="apps">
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
}<section class="band">
  <div class="wrap">
    <h2 class="section-title">Three walls between your money and a thief</h2>
    <div class="grid3 snap">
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

<section class="band band-alt">
  <div class="wrap two-col">
    <div>
      <p class="eyebrow">Fort Check</p>
      <h2>Every send is checked before you sign</h2>
      <p class="muted">Most losses are not hacks. They are one wrong character, a copied look-alike address, or tokens sent to a contract. Fort Check stops these before they leave your wallet.</p>
      <a class="btn btn-neutral" href="/security">How it protects you</a>
    </div>
    <ul class="checks checks-demo">
      <li class="ck-block"><strong>Address typo caught.</strong> A mistyped capital letter breaks the address checksum: blocked.</li>
      <li class="ck-danger"><strong>Look-alike address.</strong> Same first and last characters as someone you know, but different in the middle: you see both, with the letters that differ, and you must confirm.</li>
      <li class="ck-block"><strong>Token sent to its own contract.</strong> A classic way to lose USDC forever: blocked.</li>
      <li class="ck-warn"><strong>New recipient.</strong> First time? You type the last 4 characters to prove you checked.</li>
      <li class="ck-ok"><strong>Live simulation.</strong> The transfer is run on the network first, so you see the result before signing.</li>
    </ul>
  </div>
</section>

<section class="band only-wide">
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

<section class="band band-alt">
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

<section class="band">
  <div class="wrap">
    <h2 class="section-title">Honest about where we are</h2>
    <div class="status-list status-two">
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

<section class="band band-alt" id="extension">
  <div class="wrap two-col">
    <div>
      <p class="eyebrow">Browser extension</p>
      <h2>Fort Wallet in your browser</h2>
      <p class="muted">A free browser extension, like MetaMask or Phantom: your wallet in a side panel, and dApps on Robinhood Chain, Ethereum and Solana with Fort Check reviewing every request before you sign. ${EXT[1][1] ? '<strong class="ext-now">Available now on Microsoft Edge and Google Chrome.</strong>' : '<strong class="ext-now">Available now on Microsoft Edge.</strong> The Chrome version is in review.'}</p>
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
<section class="page-head"><div class="wrap">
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
  <h3>The day a quantum computer is large enough</h3>
  <p>No ordinary wallet on Bitcoin, Ethereum or Solana is ready for that day, ours included: each network has to change how its wallets sign. Nothing known today can break their keys. Your saved wallet and your private messages in Fort City have locks made to last longer. <a href="/quantum">See where each network stands, and check an address</a>.</p>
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
    description: rewardsOn()
      ? 'Fort Wallet fees: free to hold, send and receive. 0.5% on swaps, and 80% of it goes to the people who bring others.'
      : 'Fort Wallet fees: free to hold, send and receive. 0.5% on swaps, free for good after five referrals.',
    current: '/fees',
    body: `
<section class="page-head"><div class="wrap">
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
${doorsOn() && someTries() ? '    <div class="pt-row" role="row"><span role="cell">The free tries of every account, for whatever it likes</span><span role="cell"><strong>Free</strong>: ' + nt(tries()) + '</span></div>\n' : ''}${
      doorsOn()
        ? `    <div class="pt-row" role="row"><span role="cell"><span>Open every section, if you hold</span> ${nt(`${doorHold().toLocaleString('en-US')} $${(Coin.live() || { symbol: 'FORT' }).symbol}`)}</span><span role="cell"><strong>Free</strong>: they stay in your wallet</span></div>
${
  passLeast()
    ? `    <div class="pt-row" role="row"><span role="cell">Open every section for 30 days, without our token</span><span role="cell"><strong translate="no">$${passLeast()} – $${passMost()}</strong> <span>in digital dollars: twice what the tokens cost at that moment. It does not renew by itself.</span></span></div>
`
    : ''
}`
        : ''
    }${
      saleOn()
        ? `    <div class="pt-row" role="row"><span role="cell">Open a sale at an address, for any token</span><span role="cell">${lockUsd() ? `<strong translate="no">$${lockUsd()}</strong> <span>for a sale, whatever its size.</span>${doorsOn() ? ' <span>Half of it when you pay in our token.</span>' : ''}` : '<strong>Free</strong>'}${salePart() ? ` <span>Then ${salePart() / 100}% of what is sold, taken from what the seller receives.</span>` : ''} <span>Buying from one costs nothing more.</span></span></div>
`
        : ''
    }${
      perpsOn()
        ? `    <div class="pt-row" role="row"><span role="cell">Perps on Hyperliquid, by hand or with a bot</span><span role="cell">${perpPart() ? `<strong>${perpPart()}%</strong> <span>of each order at most, only after you accept it. Hyperliquid takes its own fee beside it, 0.045% of an order at the market.</span>` : '<strong>Free</strong> <span>Hyperliquid takes its own fee, 0.045% of an order at the market.</span>'}</span></div>
    <div class="pt-row" role="row"><span role="cell">Automatic bots</span><span role="cell"><strong>Free</strong> <span>with paper money.</span>${perpKey() ? ` <strong translate="no">$${perpKey()}</strong> <span>once for your account, to use them with real money.</span>${doorsOn() ? ' <span>Half of it when you pay in our token.</span>' : ''}` : ''}</span></div>
`
        : ''
    }${
      huntOn()
        ? `    <div class="pt-row" role="row"><span role="cell">Open a chest of Fort City, or the chest of the day</span><span role="cell"><strong>0.5%</strong> <span>of what is inside. You also pay the network fee.</span></span></div>
`
        : ''
    }${
      lockOn()
        ? `    <div class="pt-row" role="row"><span role="cell">Lock tokens until a date, or little by little</span><span role="cell">${lockUsd() ? `<strong translate="no">$${lockUsd()}</strong> <span>for a lock, whatever its length.</span>${doorsOn() ? ' <span>Half of it when you pay in our token.</span>' : ''}${Coin.live() && lockFree() ? ` <span>Free if you hold</span> ${nt(`${lockFree().toLocaleString('en-US')} $${Coin.live().symbol}`)}` : ''}` : '<strong>Free</strong>'}</span></div>
`
        : ''
    }${
      cleanOn()
        ? `    <div class="pt-row" role="row"><span role="cell">Clean up: take back the deposits of your Solana accounts, for every wallet you use here</span><span role="cell"><strong>Free</strong>: we keep nothing of them</span></div>
`
        : ''
    }    <div class="pt-row" role="row"><span role="cell">Send dollars without the coin of the network</span><span role="cell"><strong>The network fee, in dollars</strong>: what it costs plus 30%, because it moves, and at least $0.01</span></div>
${pocketFee()}${pactFee()}${
      tbotOn()
        ? `    <div class="pt-row" role="row"><span role="cell">A token bot with pretend money</span><span role="cell"><strong>Free</strong></span></div>
${
  botsRealNow()
    ? `    <div class="pt-row" role="row"><span role="cell">A token bot with real money (test version)</span><span role="cell">${botUsd() ? `<strong translate="no">$${botUsd()}</strong> <span>once, for each bot.</span>${doorsOn() ? ' <span>Half of it when you pay in our token.</span>' : ''} ` : ''}<span>Then 0.5% of each purchase and each sale.</span></span></div>
`
    : ''
}`
        : ''
    }${
      agentOn()
        ? `    <div class="pt-row" role="row"><span role="cell">Set up an agent that pays for you (test version)</span><span role="cell">${agentUsd() ? `<strong translate="no">$${agentUsd()}</strong> <span>once, for each agent.</span>${doorsOn() ? ' <span>Half of it when you pay in our token.</span>' : ''}` : '<strong>Free</strong>'}</span></div>
    <div class="pt-row" role="row"><span role="cell">Each payment of an agent</span><span role="cell"><strong>The network fee</strong>, <span>out of its pocket: what it costs plus 30%, and at least $0.01</span></span></div>
`
        : ''
    }    <div class="pt-row" role="row"><span role="cell">Export your keys, recover your account</span><span role="cell"><strong>Free</strong></span></div>
    <div class="pt-row" role="row"><span role="cell">Swap (buy a token)</span><span role="cell"><span><strong>0.5%</strong> of the amount, taken from what you spend</span> ${beside()}</span></div>
${
  rewardsOn()
    ? ''
    : `    <div class="pt-row" role="row"><span role="cell">Swap, after 5 friends joined</span><span role="cell"><strong>Free for good</strong> ${beside()}</span></div>
`
}    ${holdRule ? (holdRule.tiers || Holder.TIERS).map((t) => `<div class="pt-row" role="row"><span role="cell"><span>Swap, if you hold at least</span> ${nt(`${t.min.toLocaleString('en-US')} ${holdRule.name}`)}</span><span role="cell"><strong>${t.fee ? `${+(t.fee * 100).toFixed(2)}%` : 'Free'}</strong> ${beside()}</span></div>`).join('\n    ') : ''}
  </div>
  <p class="muted small">Every blockchain also charges a network fee (gas), and routes include the fees of the exchanges and bridges used plus a 0.25% fee from our routing partner LI.FI. On the few networks LI.FI does not cover, and on networks you add by hand, your wallet calls the exchange itself: no Fort Wallet fee and no routing fee. All of them are shown before you confirm.</p>
  ${holdRule ? `<p class="muted small">Tokens held means our own token, in all the wallets of your account together: the main one, those you imported, their Fort Vaults, and what you locked in our token locker. We read it on the blockchain each time a price is shown: it counts at once, and it stops as soon as you sell. Beware of copies, only this one counts:</p><p class="small mono inv-link" translate="no">${holdRule.name} · ${holdNet} · ${holdRule.address}</p>` : ''}
</div></section>
${
  rewardsOn()
    ? `<section class="band band-alt" id="share"><div class="wrap two-col">
  <div><h2>Bring people, share our fees</h2></div>
  <div class="prose">
    <p>Each week, 80% of the Fort Wallet fee earned on swaps goes to the people who bring others. You take part once 5 friends opened an account with your link and swapped $20 or more each.</p>
    <p>Your part follows what your friends swap. Holding our token makes it larger, but earns nothing by itself. It is paid in digital dollars, straight in your wallet.</p>
    <p class="muted small">Fees paid with the coin of a network or with a token of our short list count: anyone can invent a token and its price. An account opened from the same internet connection as yours does not count. Nobody receives more than the fees counted for them, and what is left goes to the next week. We can change or stop this: the weeks already finished are paid.</p>
    <div class="cta-row"><a class="btn btn-safe" href="/app/rewards">Get my invite link</a></div>
  </div>
</div></section>`
    : `<section class="band band-alt"><div class="wrap two-col">
  <div><h2>Invite five friends, swap free forever</h2></div>
  <div class="prose">
    <p>A friend counts once they have opened an account with your invite, created their Fort Vault and made a first swap of $20 or more. Each person counts once, for one referrer only.</p>
    <p class="muted small">Your invite link and your counter are on your wallet page. An account opened from the same internet connection as yours does not count. The network fees and our routing partner's 0.25% fee still apply.</p>
  </div>
</div></section>`
}`,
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
  [
    'Can other members see my wallet?',
    'Only if you choose to share one, on the page <a href="/app/people">People and top wallets</a>. They then see your public name, your photo and the performance of that wallet in percent, never an amount, an address or an email. You can also let those who follow you know when this wallet buys something. Purchases are public on the blockchain, so someone patient could find the address of a wallet that is shared. You stop with one press, and what was worked out is deleted.',
  ],
  [
    'How is the mark of the wallet test worked out?',
    'From what anyone can read about a public address. It starts at 100 and loses points for each open door: a permission held by an address known for thefts or by an ordinary wallet, a contract that hides its code, an unlimited permission, a program we do not know, a lot of money behind one key. Tokens without any market are left out. The test cannot see a stolen seed phrase, a virus or a false site: 100 does not mean that nobody can hack you. <a href="/score">Try it</a>.',
  ],
  [
    'Can you tell me if a token is a trap?',
    'We can look for one. <a href="/check">Paste its address</a>: we buy it and sell it again in a simulation, and we read what a public database knows of its contract. We say what we found, never that a token is safe: an honest-looking one can still fall to zero.',
  ],
];
const faqPost = () => [
  [
    'What is an envelope?',
    'A gift to several people, by tweet. Write "@fortwalletapp drop 20 USDC for 10 people" and fill it in your wallet: one part per person is locked in the contract of the payments by tweet. The first people who answer your tweet, open Fort Wallet and link their X account take one part each, without any network fee. What nobody takes comes back to you in the first hour, or after 30 days. A part needs an X account older than 30 days, one per person: this slows programs down, but someone with several old accounts can take several parts.',
  ],
  [
    'What does "@fortwalletapp check" do?',
    'Answer a tweet that praises a token with these two words, or ask about a token by its name or its address. Our account answers there with an analysis: price, market, who holds it, what its owner can do, a mark out of 100 and the reasons of that mark. Anyone can ask, five times a day, without an account. It never posts a link, and never says that a token is safe.',
  ],
  ...(talkOn()
    ? [
        [
          'What can I ask @fortwalletapp on X?',
          'Ask in your own words, in any language: how the market is, what rises or falls the most, the news, two coins side by side, what a word of crypto means, or what the token of a tweet is worth looking at. An AI reads your question to understand what you need. The answer is made by our program, in English, with the numbers of that minute. It never tells you to buy or sell. Mention us in your tweet: we never answer somebody who did not ask. Write "stop" and we never answer you again.',
        ],
      ]
    : []),
  [
    'How do I send crypto with a tweet?',
    'In your wallet, open Send / Receive, then By tweet, and link your X account. Then mention @fortwalletapp with an amount and a person, for example "send 5 USDC to", then their X name. Fort Wallet prepares the payment, and you confirm it in your wallet.',
  ],
  [
    'Someone paid me with a tweet. Where is my money?',
    'If your X account is linked to a Fort Wallet, it is already in your wallet. If not, it waits in a contract for your X account only: open an account, link your X account in Send / Receive, By tweet, and claim it. After 30 days without a claim, the sender can take it back.',
  ],
  [
    'What if a thief uses an X name that looks like the one of my friend?',
    'Each X account has a number, and the payment goes to that number, never to the written name. The first time you pay someone, Fort Wallet shows who it is on X before you confirm: the name, the age of the account and its followers. If the name looks like the one of someone you already paid, it says so and asks you to tick a box, and your tweets never pay it by themselves.',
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
const faqToken = () => [
  'Does Fort Wallet have a token?',
  doorsOn()
    ? 'Yes, one. Its only official address is on our home page, in the part "Our token": compare every character before you buy, because copies exist. Like any new token, it can lose all its value.'
    : 'Yes, one. Its only official address is on our home page, in the part "Our token": compare every character before you buy, because copies exist. You do not need it to use Fort Wallet, and like any new token it can lose all its value.',
];
const faqDoors = () => [
  'What do I need $FORT for?',
  'Sending, receiving, buying, swapping, the vault and your backup never need it, and you can always take back money that is yours. ' +
    (someTries()
      ? 'You can use every other section with no $FORT too: each account, new or old, has free tries for whatever it likes, such as launching a token, locking tokens, playing Fort Bet or reading a wallet. What normally costs a few dollars is free with them, and the page shows how many are left. After them, a small amount of $FORT in the wallets of your account opens them all.'
      : 'A small amount of $FORT in the wallets of your account opens all the other sections, such as Fort Launch, Fort Bet, the opportunities or the wallet tracker.') +
    ' The page Fees says how much. The tokens stay in your wallet: nothing is spent. If you do not want them, you can pay for 30 days of open doors in digital dollars.',
];
const faqPay = () => [
  'How do I pay for something on Fort Wallet?',
  'You choose. In $FORT, it costs half. In USDC, USDG or USDT, or in the coin of a network, you pay the full price, on the network where you have money. Each payment is one transaction that you sign yourself: nothing renews by itself.',
];
const faqPocket = [
  'What is a shared pocket?',
  'It is a test version, on the networks that its page names. Someone puts a coin or a token of their wallet in a contract and names the wallets that can take some, each one up to a maximum fixed for good. You open "Pockets" in Send / Receive, and one press takes the most that the contract allows you. The pocket pays the network fee when it holds the coin of the network or digital dollars, and always on Solana. For another token, your wallet pays it. It works with your main wallet and with the wallets you imported. The contract is new and no independent company has reviewed it: use small amounts, at your own risk.',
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
const faqClaim = [
  'What is a pocket to claim from?',
  'Someone puts a coin or a token in a contract and fixes the most that one wallet can take. Whoever comes first claims a share, until nothing is left. The person who opens it chooses who can come: only those who have the link, everyone, or only those who hold a token. The wallet that claims pays the network fee, and 0.25% of what it takes goes to Fort Wallet: the contract counts it. On networks of the Ethereum type, a pocket open to everyone also works from any other wallet: send 0 to its address, and the tokens come back. One person can come with several wallets: a blockchain does not know people. The contract is new and no independent company has reviewed it.',
];
const faqPocketSol = [
  'How do shared pockets work on Solana?',
  'With SOL, USDC or another token of your wallet, for up to 15 wallets. You sign once: the price in USDC, the pocket and its money leave together, or not at all. A small deposit in SOL keeps the pocket open, as for every account on Solana, and it comes back to you when you close the pocket. The wallets on the list take their money without any SOL.',
];
const faqPact = () => {
  const on = (process.env.PACTS_TYPES || 'bond,legacy,deal,reward,goal,circle,challenge').split(',');
  return [
    [
      'What is a pact?',
      'A test version. It is a contract that holds money and lets it go only under the conditions you chose, for example: someone gives no sign of life, a job is done, a promise is broken. Nobody can change the conditions afterwards, not even Fort Wallet, and anyone can check them on the blockchain. You open "Pacts" in Send / Receive. The contracts are new and no independent company has reviewed them: use small amounts, at your own risk.',
    ],
    ...(on.includes('bond')
      ? [
          [
            'How does an anti-rug bond protect me?',
            'The maker of a token locks money and promises that their wallets keep a certain amount of the token until a date. If these wallets go below it, anyone can have it written in the contract. Then those who hold the token can give it up and take their share of the money. It has limits: the maker can hide other wallets, recovers the share that matches the tokens they still have, and the money locked can be small. Read the amounts, not the badge.',
          ],
        ]
      : []),
    ...(on.includes('legacy')
      ? [
          [
            'How does the inheritance work?',
            'You put money in a contract and name the people, with a part for each. The money stays yours: you add or take back when you want. You give a sign of life by pressing a button, and we remind you. If you give none for the time you chose, from three months to two years, each person can take their part with their own wallet. Nobody needs your password or your 12 words. It does not replace a will.',
          ],
        ]
      : []),
    ...(on.includes('deal')
      ? [
          [
            'What if we disagree, in "Paid when it is done"?',
            'The seller says that it is done, and the buyer has the time agreed to object. Without an objection, the seller takes the money. With one, you can agree on a split, or the person you both named decides. If you named nobody and find no agreement, after 90 days each of you can have the money cut in half.',
          ],
        ]
      : []),
    ...(pactPart()
      ? [
          [
            'Does Fort Wallet keep a part of what a pact pays?',
            'In two of them only. In "Paid when it is done", 0.5% of what the seller receives goes to Fort Wallet. In a pot with a goal, 0.5% of what the person named receives. The contract does it by itself, nobody can raise it, and nothing is taken from money that goes back to the people who put it in. Pacts opened before this rule keep the old one: no part.',
          ],
        ]
      : []),
  ];
};
const faqEarn = [
  'How do I share the fees of Fort Wallet?',
  'Open "Share our fees" in your wallet and send your invite link. Once 5 friends have opened an account with it and swapped $20 or more each, you take part: each week, 80% of our swap fee is shared between active people like you, in proportion of what their friends swap. You are paid in digital dollars. Holding our token makes your part larger, but it is not needed and earns nothing by itself.',
];
const faqClean = [
  'What is "Clean up"?',
  'Each token you ever held on Solana has an account of its own, with a small deposit of SOL inside. Solana now asks for a smaller deposit than before, and gives all of it back when an empty account closes. Open "Clean up" in More: it shows how much sleeps in your wallet and in the wallets you imported, and one signature brings it back. Fort Wallet keeps nothing of it. You can also destroy tokens that you do not want any more: nothing is chosen for you, and a burned token is gone for good. The other networks keep no such deposit: there, it looks for wrapped coins and small leftovers that still have a price. Without an account, <a href="/cleanup">paste an address</a> to see its amount.',
];
/** what a lock costs, in one sentence. free: who does not pay */
const lockPrice = () => {
  const c = Coin.live();
  const free =
    c && lockFree()
      ? ` It is free for whoever holds ${lockFree().toLocaleString('en-US')} $${c.symbol} at that moment, in all the wallets of their account together: no waiting.`
      : '';
  return lockUsd()
    ? `$${lockUsd()}, whatever its length, paid once by the same transaction, in dollars or in the coin of the network.${free}`
    : 'Nothing: it is free.';
};
const faqKeys = () => [
  [
    'Who holds my keys?',
    'Only you. Your wallet is made on your device from 12 words, and locked with your password before anything is saved. We keep a sealed file that we cannot open. So nobody here can move your money, and nobody can give it back if you lose both your password and your 12 words: write them on paper.',
  ],
  [
    'What does Fort Wallet cost?',
    `Opening an account, receiving, sending, asking for money and exporting your keys are free. A swap costs 0.5% for Fort Wallet, plus 0.25% for our routing partner and what the exchanges take.${Holder.settings() ? ' Whoever holds enough of our token pays less.' : ''} Each blockchain also asks for its own network fee, which is not for us. Everything is shown before you confirm. All the prices are on the page <a href="/fees">Fees</a>.`,
  ],
];
const faqTrack = [
  'What does the wallet tracker count?',
  'The tokens that a wallet bought in the period you choose: a day, a week or a month. What they cost, what their sale brought back, and what is left, at the price that the market would really pay for it. It does not count the tokens bought before, or received without paying, nor the network fees. It works for any public address, on seven networks and on Solana. A good result can be made on purpose, to sell you a token: it is information, never advice.',
];
const faqPerps = () => [
  [
    'What is Fort Perps?',
    `A page to trade the perpetual contracts of Hyperliquid from your own wallet. You win when the price of a crypto rises, or when it falls: you choose the side. You first put money on your own Hyperliquid account, with any crypto of your wallet, and you take it back whenever you want. Each order leaves with a stop, which closes the position when the price goes too far against you, and the leverage ${levSay()}. The more leverage, the smaller the move that takes everything. You can still lose all that you put in, in a few minutes. In some countries the law does not allow it: the page asks where you live before any real money. It is a beta, and it is not advice.`,
  ],
  [
    'What is an automatic bot, and does it make money?',
    'A program that opens and closes positions by itself, day and night. There is our own model, which follows the trend of BTC, ETH and SOL with one decision a day, and there are the bots that you build yourself with signals, filters and limits. Each one begins with paper money, stays off until you switch it on, and can be tested on past prices. Nobody can promise that it makes money. Played on the past six years, our model lost money in two of them, and its worst fall was 33% with its middle risk. The next years can be worse.',
  ],
  [
    'Can an automatic bot take my money away?',
    'No. To trade with real money while you sleep, the bot needs a key. You allow it with one signature on Hyperliquid. This key is made and kept on our server, locked. It can open and close positions on your Hyperliquid account, and Hyperliquid never lets it withdraw your money or send it. If somebody stole it, they could make bad trades with what you left there: leave only what you can afford to lose. The permission ends after 180 days, and you can take it back at any time. The keys of your wallet stay on your device, as always.',
  ],
];
/** the three quests (lib/quests.js) */ const questOn = () =>
  huntOn() && process.env.QUESTS !== '0' && !!(source() || process.env.TELEGRAM_GROUP);
const faqQuest = [
  'What are the quests?',
  'Three things to do once, on the page Claim, each with a gift in $FORT: look at our contracts in the public code, join our group on Telegram, link your X account. They are for accounts that have done one operation of $1 or more. To follow us on X is not one of them: it is your choice, and nothing is given for it. The tokens wait in a contract. When none is left, the quests are over.',
];
const faqHunt = [
  [
    'What are the chests of Fort City?',
    'Chests full of $FORT are hidden in the 3D town. While you ride, a small gauge says how warm it is. The first who finds a chest opens it: one a day for each person and for each internet connection. From then on, what is inside can only go to your wallet. You have two days to take it: after that, it is hidden again. You pay the network fee, and 0.5% of the tokens go to Fort Wallet. When all of them are found, the team can hide others.',
  ],
  [
    'Why does a chest ask me for an operation of $1 first?',
    'Some of the biggest chests are kept for people who already use their wallet. One operation is enough, once: a swap, a payment sent or a payment received, worth $1 or more, with any token that has a known price. We see it about a minute after the network confirms it. Money moved between your own wallets does not count. It keeps away those who would open many accounts only to take the chests. For the same reason, a chest that somebody saw and left moves elsewhere a few minutes later.',
  ],
  [
    'What is the chest of the day?',
    'A chest that opens after your first operation of $10 or more of the day: a swap, a bridge, a payment sent or received, with any token that has a known price. We read it on the network itself, about a minute after it is confirmed. It is one a day for each person and for each internet connection, for as long as the team keeps it open. Money moved between your own wallets does not count, nor do perpetual contracts.',
  ],
];
const faqThanks = [
  [
    'What is the community sale?',
    'The team sells a part of its own $FORT to the people who use Fort Wallet, each up to the same maximum, at one fixed price. The tokens wait in a contract on Robinhood Chain. The price and the maximum were written when the sale opened, and nobody can change them. You pay in ETH, and the tokens reach your wallet in the same transaction. The account must have done one operation of $1 or more. One account is one person, whatever its wallets, and two people a day at most can buy from one internet connection. The team can stop the sale and take back what nobody bought. What you bought is yours.',
  ],
  [
    'Can I lose money in the community sale?',
    'Yes. The page shows two numbers side by side: the market cap at the price of the sale, and the one of the market at this moment. The price of a young token moves a lot in a few minutes, and can fall to zero. There is little money in its market: selling a large amount moves the price. Never put in more than you can lose.',
  ],
];
const faqTalk = [
  [
    'Can I talk with the other people of Fort City?',
    'Yes. The chat of the town is on the Map, and behind the button Chat while you ride. What you write there also crosses the sky as a balloon, that everybody can ride through. You choose a name once, and accept three rules. Everybody can read this chat, even without an account. To write to one person only, press the button above them when you ride near them, or press their face on the Map.',
  ],
  [
    'Who can read my private messages?',
    'You, and the person you write to. Your device seals each message for the devices of the two of you, and only they can open it. Since 1 January 2027 it closes them with two locks, and a thief would have to break both: the usual one, and ML-KEM, a standard made against quantum computers. Our server carries them without being able to read them. It knows who wrote to whom, and when. Everything disappears after 30 days. A new phone or another browser cannot open the messages that arrived before it. Somebody who writes to you for the first time can send two messages at most, until you accept or refuse.',
  ],
  [
    'Somebody in the chat says that they work for Fort Wallet. Is it true?',
    'No. Fort Wallet never writes to anybody, in the chat, in private or anywhere else, and never asks for a key, a password or 12 words. Fort Guard, our automatic moderator, reads each public message and removes what looks like a scam. In private, your own device does this work, and hides the message with a warning. It does not see everything: check what people say before you buy, sign or send anything, and never send money first.',
  ],
  [
    'What are the prices in the chat?',
    'Write $ and the name of a token, or its address: its price of now, and what it did in 24 hours, appear next to your message, and inside its balloon. The name of a token belongs to nobody, and anyone can copy it: look at the network and the address before you buy. A price is not advice.',
  ],
];
const faqQuantum = [
  [
    'Can a quantum computer break my wallet?',
    'Not today. Nothing known goes from a public key back to the private key that moves the money. One day a large quantum computer could do it, or a discovery in the math. This is true for every wallet on Bitcoin, Ethereum or Solana, in every app. Only the networks can change how wallets sign, and most of them have announced new keys. The page Quantum check says where each one stands.',
  ],
  [
    'What does Quantum check look at?',
    'Whether the public key of an address is already written on a blockchain: that is where an attack would start. On Ethereum and its family, and on Bitcoin, the key appears the first time the address sends something. On Solana it is always visible. You paste a public address, without an account, and we do not keep it.',
  ],
  [
    'What is a reserve address?',
    'Another address made from your same 12 words: open Protect, then Quantum check. As long as it only receives, its public key is on no blockchain, which makes it a good place for savings that you do not touch. The day you send from it, send everything at once and make a new one. It is made on your device, and there is nothing new to write down.',
  ],
];
const faqBadge = [
  'What is my badge?',
  'It shows how active you are: Common, Rare, Epic, then Legendary. Each swap, bridge, payment sent or received of $1 or more gives 10 points, for three operations a day at most, and a day with the three of them gives 10 more. Points only go up. The others see your badge beside your name, and above you in Fort City. The higher it is, the more chances you have to receive a reward from the team: it is a surprise, not a promise.',
];
const faqSale = () => [
  [
    'What is Fort Sale?',
    `A contract that sells a token by itself. The seller puts tokens in it, writes a price, for example 100,000 tokens for 0.001 ETH, and the most that one wallet can buy. The sale has its own address. Whoever sends coins to this address, from their own wallet, receives the tokens in the same transaction: there is no site to connect to and nothing to sign. Another amount gives its share: half more coins, half more tokens. What is above the maximum, or above what is left, comes back in coins at once. The seller can close the sale and take back the rest, and can never change its price. ${lockUsd() ? `Opening a sale costs $${lockUsd()}. ` : ''}${salePart() ? `${salePart() / 100}% of what is sold goes to Fort Wallet, taken from what the seller receives. ` : ''}Buying costs only the network fee.`,
  ],
  [
    'Can I send from an exchange to a sale?',
    'No. The tokens go back to the address that sent the coins. From an exchange, this address belongs to the exchange: it would receive the tokens, and you would get nothing. Send from a wallet that is yours, on the network that the page of the sale names, and only the coin of this network. The contract is new: it was tested and reviewed by an AI, not by an independent company. Fort Wallet does not choose or recommend the tokens that people sell there.',
  ],
];
const faqLaunch = [
  [
    'What is Fort Launch?',
    'A page to launch a token on Robinhood Chain: a name, a picture and one signature. A contract makes one billion tokens and puts them in a market of Uniswap, for ever, except what the creator buys or sets aside in the same transaction, in sight of everybody. Nobody can take this liquidity out: not the creator, not Fort Wallet. Nobody can make more tokens, block somebody or take a tax. Each address begins with F027, for FORT. A few letters prove nothing: anyone can make an address that looks like it. What proves a launch here is its page. It is a beta: the contract was tested and reviewed by an AI, not by an independent company.',
  ],
  [
    'What can the creator of a token choose?',
    'What all its tokens are worth at the first second, from about 1 to 30 ETH. When people can buy: right away, or at a moment within 7 days. A first purchase, a tenth of the tokens at most, which can be locked. Tokens set aside for a team or a community, a fifth at most, locked for 30 days or more. Who shares what it earns, and a part that buys the token back and destroys it. All of this is written in the contract with the launch, and shown on the page of the token. Nobody can change it afterwards: a creator can only pass their share on to somebody, or give it up.',
  ],
  [
    'What is the rule of the first minutes?',
    'Programs often buy a large part of a new token in the first seconds, then sell it to the others. The creator can choose that, for a few minutes, a wallet that buys cannot hold more than a small part, for example 1%. The token itself refuses a larger purchase. Selling is free from the first second, and the rule ends by itself. It is one limit for each wallet: somebody with many wallets can still go around it.',
  ],
  [
    'What does the creator of a token earn?',
    'Each exchange pays 1% to the market of the token. Uniswap can keep a part of it, a sixth today. Of the rest, what was paid in the coin of the network goes for 70% to the creator, and to the people and the purchases that they chose at the launch, and for 30% to Fort Wallet. What was paid in tokens is destroyed. The creator takes the money whenever they want, on the page Fort Launch.',
  ],
  [
    'Does Fort Wallet check the tokens launched here?',
    'No. Anyone can launch one, and most new tokens lose almost all their value. That the liquidity cannot leave does not mean that the price will hold: people who bought early can still sell. We refuse names that pass for a famous project, and we can hide a page that was reported. Nobody can delete a token from a blockchain.',
  ],
];
const faqFair = [
  'Can a token open at the same price for everybody?',
  'Yes. On Fort Launch, its creator can choose “One price for everybody”. For a time that they choose, between 10 minutes and 7 days, anybody puts coins in, and says the highest value of the whole token at which they still buy. Until the last minutes, they can take their coins back, except the creator. Then its market opens once: all those who buy receive tokens at the same price, and all the coins that bought go in this market, with as many tokens, for ever. When too little came, or when nobody opened it in a week, everybody takes their coins back. So nobody can be first, not even with twenty wallets. Somebody can still buy a large part: its page shows who is in, and which wallets look like one person, while everybody can still leave. After the opening, its price can fall to almost nothing, as for any new token. It is a beta: the contract was tested and reviewed by an AI, not by an independent company.',
];
const faqBundle = [
  'What is a bundle?',
  'One person who buys a new token with many wallets in its first second, before everybody, then sells to whoever arrives after. On the page of a token in Fort Trade, First seconds shows who bought at its birth, which wallets look like one person, and what they still hold. In the lists, the tokens where we saw it have a red mark. We cannot see everything: a wallet paid from an exchange looks like a stranger. So nothing found is not a promise.',
];
const faqMarket = [
  [
    'What is Fort Trade?',
    'The trading pages of Fort Wallet, as a beta: what people trade on eight networks, with live charts, the pictures of the tokens, and a form to buy and sell beside the chart. The trade goes through the same checks as everywhere in the wallet, and is signed on your device. On Robinhood Chain, we read each trade on the blockchain itself. Elsewhere, the prices come from public sources and can be a few seconds late. Anyone can look, without an account.',
  ],
  [
    'Who sees what I buy and sell?',
    'Nobody on our site, unless you choose it. In Fort Trade or in People, you can show your trades: your public name and your photo then appear on the chart, at the moment and at the price where you bought or sold, and everybody sees them. You choose whether the amount is shown too. When you stop, everything that was shown is deleted at once. The trade itself is always public on its blockchain, under your address, as with any wallet.',
  ],
];
const faqBots = () => [
  [
    'What is a token bot?',
    `A program that looks at the tokens traded on four networks, buys the few that fit the rules that you wrote, and sells them by your rules too. It starts with pretend money, on the real market, and this is free. Three of ours run in the open on the page <a href="/bots">Token bots</a>, with their whole record, good or bad.${botsRealNow() ? ' With real money, it costs 0.5% of each purchase and each sale.' : ''}`,
  ],
  ...(botsRealNow()
    ? [
        [
          'Can a token bot empty my wallet?',
          'It never has the key of your wallet. With real money, it works from a pocket: a contract that holds only what you put in it, and that can only trade, within limits that you signed. But it can lose everything that is in this pocket: most small tokens end near zero. You can stop it and take the rest back at any moment, with one signature.',
        ],
      ]
    : []),
  ...((botsRealNow() || []).includes(501)
    ? [
        [
          'Which tokens does a bot buy on Solana?',
          'With pretend money, it looks at all of them. With real money, it only trades the tokens of pump.fun: on their own curve, then in the pool that pump.fun opens for them. Both addresses are checked by our program, so nobody can lead a pocket to a false pool.',
        ],
      ]
    : []),
  [
    'Do the token bots earn money?',
    'Nobody can promise it. Most small tokens end near zero, and about half of the trades of our small ones lose. Their rules were chosen on the past, which flatters them. Look at their record, try yours with pretend money for some weeks, and never put in what you cannot lose.',
  ],
];
const faqAgents = () => [
  [
    'Can an AI pay with Fort Wallet?',
    'Yes, as a test version. Open <a href="/agents">Agents</a>, choose Claude, ChatGPT, Grok or another one, and put a little money in a pocket for it: a smart contract that holds nothing else of yours. You write how much it can pay at once and in 24 hours, and the contract refuses the rest. Then give its address to your agent, and ask it to pay somebody. When it wants to pay somebody new, or more than its limits, it asks you first.',
  ],
  [
    'Can an agent empty my wallet?',
    'No. It never has the key of your wallet, and it cannot see it. It can only pay what is in its own pocket, within the limits that you wrote there. But an agent can be fooled by a page or a message that it reads, and pay the wrong person: put in only what you can lose. You can stop it, give it a new key or take the money back at any moment.',
  ],
  [
    'What is Fort Agent?',
    'Our own agent. It is not an AI: it pays what you ordered. For example 20 USDC to a friend every Friday, ten times. Or 50 USDC when the price of ETH goes under a number. Or 20 more when a wallet has less than 10. The person, the amount and the number of times are written in the contract, so our server cannot change them. It can be late, when a network or our server does not answer.',
  ],
  ...(agentUsd()
    ? [
        [
          'What does an agent cost?',
          `$${agentUsd()} for each agent, once${doorsOn() ? ', or half of it in our token' : ''}.${doorsOn() && someTries() ? ' It counts among your free tries.' : ''} Each payment also pays its own network fee, about a cent on the networks that we offer, out of its pocket. We take no part of what it pays.`,
        ],
      ]
    : []),
];
const faqNews = [
  'Where does the crypto news come from?',
  'From the official Telegram channels of newsrooms, exchanges and data companies, such as Watcher Guru, Cointelegraph, CoinDesk, The Block and Whale Alert. A robot reads them all the time and keeps what is about crypto. It leaves out advertising, contests and any message with an address in it. You see the first lines and a link to the original, and after 72 hours the message is deleted. Fort Wallet does not write these messages and does not check them: they are information, not advice.',
];
const faqLock = () => [
  [
    'What is the token locker?',
    'A contract that keeps tokens until a day you choose, or lets them go little by little (vesting). Nobody can take them out before, neither you nor Fort Wallet: it has no owner, no pause and no way out. A date can be moved later, never sooner. Each lock has a public page that proves it: the amount, its share of all the tokens, the dates and who receives. You can lock with your Fort Wallet wallet, with a wallet that you imported, or with your usual one, such as MetaMask, on the page <a href="/lock/new">Lock tokens</a>. The contract is new and no independent company has reviewed it: start with a small amount.',
  ],
  ['How much does it cost to lock tokens?', lockPrice()],
];
const faqOpps = [
  [
    'What does the page Opportunities show?',
    'Two things, live. First, a coin that is cheaper on one exchange than on another: we compare about a thousand coins on seven exchanges and on the pools of six blockchains, and we keep only those that can really travel from one to the other. Then, where digital dollars can be borrowed or placed, and at what rate. You type your amount, and the page takes away the fees of the trades, of the withdrawal and of the network.',
  ],
  [
    'Can I earn money with the page Opportunities?',
    'Sometimes a little, often nothing, and you can lose. The price moves while a coin travels, an exchange can stop a withdrawal, a rate changes every day, a protocol can be hacked. With a small amount, the fees often eat the difference. The page shows estimates, not advice, and it promises nothing.',
  ],
];
const faqBet = [
  [
    'What is Fort Bet?',
    'A game with free points. Our site asks questions about what a blockchain will say: a price, a duel between two coins, the coins of Satoshi, the network fees, the next blocks. You choose a side. At the end, our program reads the answer on the network and shows where. Those who were right share the points of the others, and a tenth of what they win is destroyed.',
  ],
  [
    'Are the points of Fort Bet worth money?',
    'No, and they never will be. You receive some every day. Nobody can buy, sell, send or exchange them, and nothing here turns them into a token. It is a game, with a ranking.',
  ],
  [
    'Who decides the answer of a bet?',
    'The network, never a person. A price is the one that Chainlink wrote on Arbitrum. A move of old bitcoins is a transaction that anyone can open. Each result shows its numbers and a link. When an answer cannot be read, everybody gets the points back.',
  ],
  [
    'How do I ask my own question on Fort Bet?',
    'On the page Fort Bet, choose what to look at and for how long. It costs $4 in the coin of Robinhood Chain, or half of it in our token, which is then destroyed for good. You pay for the question: it gives you no points and no gain, and it is not paid back.',
  ],
];
const questions = () => [
  ...(source() ? faq.flatMap((x) => (x[0] === 'Has Fort Wallet been audited?' ? [x, faqCode] : [x])) : faq),
  ...(pocketOn()
    ? [
        faqPocket,
        ...(faqPrice() ? [faqPrice()] : []),
        ...(claimOn() ? [faqClaim] : []),
        ...(process.env.POCKETS_SOLANA ? [faqPocketSol] : []),
      ]
    : []),
  ...(pactOn() ? faqPact() : []),
  ...(marketOn() ? [...faqMarket, faqBundle] : []),
  ...(agentOn() ? faqAgents() : []),
  ...(tbotOn() ? faqBots() : []),
  ...(launchOn() ? faqLaunch.flatMap((x, i) => (i === 2 && fairOn() ? [x, faqFair] : [x])) : []),
  ...(saleOn() ? faqSale() : []),
  ...(perpsOn() ? faqPerps() : []),
  ...(huntOn() && worldOn() ? [faqHunt[0]] : []),
  ...(huntOn() ? [faqHunt[1]] : []),
  ...(questOn() ? [faqQuest] : []),
  ...(thanksOn() ? faqThanks : []),
  ...(worldOn() ? faqTalk : []),
  faqBadge,
  ...(betOn() ? faqBet : []),
  ...(oppsOn() ? faqOpps : []),
  ...(trackOn() ? [faqTrack] : []),
  ...(newsOn() ? [faqNews] : []),
  ...(lockOn() ? faqLock() : []),
  ...(cleanOn() ? [faqClean] : []),
  ...(rewardsOn() ? [faqEarn] : []),
  ...(Coin.live() ? [faqToken()] : []),
  ...(doorsOn() ? [faqDoors(), faqPay()] : []),
  ...faqQuantum,
  ...faqKeys(),
];
P.faq = () => {
  const faq = questions();
  return {
    title: 'FAQ · Fort Wallet',
    current: '/faq',
    body: `
<section class="page-head"><div class="wrap narrow"><p class="eyebrow">FAQ</p><h1>Questions, straight answers</h1></div></section>
<section class="band"><div class="wrap narrow faq">
  ${(postOn() ? [[faq[0][0], `${faq[0][1]} There is one exception, and only you can switch it on: tweets that pay without asking you, within limits you sign.`], ...faq.slice(1, 5), ...faqPost(), ...faq.slice(5)] : faq).map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('\n  ')}
</div></section>`,
  };
};

P.terms = () => {
  let k = postOn() ? 6 : 5;
  const no = () => (k += 1);
  return {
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
    ? `  <h2>6. Payments by tweet (beta)</h2><p>If you link an X account, a tweet that mentions us can prepare a payment, which you confirm in your wallet. If you switch on payments without confirmation, such a tweet is enough to pay, within the limits you signed: you then carry the whole risk, including the misuse of your X account, a mistake or a joke, and such payments can be neither cancelled nor refunded. If you allow every coin and stock at once, this covers all of them, on every network. If you let your own address follow your limits, it borrows the code of a smart contract until you switch this off: some services may then be unable to send money to it, and a flaw in that code could reach everything it holds. These smart contracts were audited by an AI, Claude Opus 5.6, not by an independent company: this is not a guarantee. Money sent to an X account that has no wallet waits in one of them; its sender can take it back under the rules shown on the page. We state which X account belongs to which wallet, and we can pause the service. An envelope is a gift from its author to people who answered a tweet: Fort Wallet does not organise it, does not choose who takes part beyond the rules shown on the page, and does not guarantee that a part is still free. Its author must follow the rules of X and the law of their country on gifts and promotions. The answers of our account about a token are an automatic reading of public data at one moment: they can be wrong, and they are not advice. X is a third party: it can change or stop its service, or suspend an account, at any time. Stock Tokens are issued by Robinhood under its own terms: they are not shares, they are not available in every country, and Robinhood can pause them, also while they wait in the contract.</p>
`
    : ''
}  <h2>${no()}. Requests for money</h2><p>The name and the message of a request are written by the person who makes it. We do not check them, and we are not a party to what is paid. You may not use requests to deceive someone or to pass for someone else. We can close a request; we can never take back a payment.</p>
${
  pocketOn()
    ? `  <h2>${no()}. Shared pockets (test version)</h2><p>A shared pocket is a smart contract that you open yourself, on one of the networks that its page offers. You choose the wallets that can take money from it, and the most that each one can take: none of this can be changed afterwards. We hold neither the money nor any right on it, so we cannot give it back, block it or recover it. The contract is new: it was tested and reviewed by an AI, not by an independent company. Use small amounts. Opening a pocket has a price, shown before you sign, in dollars or for less in our own token. It is paid by the same transaction that opens the pocket: if the opening fails, nothing is paid. Once the pocket is open, the price is not given back. The amount in our own token follows its price at that moment. Before the first use, you read a text about these risks, tick a box and sign it with your wallet; we keep that text and your signature. The name and the message of a pocket are written by the person who opened it: we do not check them. You may not use them to deceive someone or to pass for someone else. We can stop offering this at any time: the contracts already open keep working without us.</p>
${claimOn() ? '<p>A pocket to claim from is the same kind of contract, for whoever comes first. The person who opens it fixes the most that one wallet can take, when it starts, and whether a link or a token is needed: none of this can be changed afterwards. They are responsible for what they give and for what they promise about it, and must have the right to give it. The wallet that claims pays the network fee itself. The contract sends 0.25% of each claim to Fort Wallet. Anybody can come with several wallets, and a link can be passed on: we cannot prevent it. A token that is given for free can be worth nothing. We do not show the page of a pocket whose token takes the name of a famous one, advertises a site, or cannot be sold; showing a page is not a recommendation. Do not use these pockets to collect money, to advertise a scam or to give what the law of your country forbids to give.</p>' : ''}
`
    : ''
}${
      pactOn()
        ? `  <h2>${no()}. Pacts (test version)</h2><p>A pact is a smart contract that you open yourself, and that lets money go under the conditions you chose. Nobody can change these conditions afterwards. We hold neither the money nor any right on it: we are not a bank, an escrow agent, a notary, a judge or a party to what people agree, and we cannot give money back, decide or recover it. The contracts are new: they were tested and reviewed by an AI, not by an independent company. Use small amounts. Opening a pact has a price, shown before you sign. It is paid by the same transaction: if the opening fails, nothing is paid. Afterwards it is not given back.${pactPart() ? ' In the pacts "Paid when it is done" and "Pot with a goal" opened from 31 December 2026, the contract also sends 0.5% of what the seller or the person named receives to an address of Fort Wallet; nothing is taken from money that goes back to those who put it in.' : ''} A bond does not prove that a token is a good or an honest one: its maker can hold more in other wallets, and recovers the share of the money that matches the tokens they still have. A pact for your heirs does not replace a will or the law of your country, and it is not a tax arrangement. Collecting money from others, a savings circle or a penalty can be regulated where you live: you answer for the pacts you open. Before the first use, you read a text about these risks, tick a box and sign it with your wallet; we keep that text and your signature. The name and the message of a pact are written by the person who opened it: we do not check them. You may not use them to deceive someone or to pass for someone else. We can stop offering this at any time: the contracts already open keep working without us.</p>
`
        : ''
    }${
      agentOn()
        ? `  <h2>${no()}. Agents (test version)</h2><p>An agent is a program that pays for you from a smart contract that you open and fill yourself. You choose the agent, its limits and the people that it can pay, and you answer for what it does: a payment that it makes within your limits is yours, and can be neither cancelled nor refunded. Agents such as Claude, ChatGPT or Grok belong to other companies, with their own terms. They are not our partners, and we do not answer for what they say, do or understand. An agent can be wrong, or fooled by what it reads. Its key is shut with a secret that only the agent has, and our server opens it for the time of a signature: a flaw in our server, in the agent or in your device could let somebody else use what this agent can use, within the limits of the contract. We hold neither the money nor any right on it, and you can take it back at any time with your wallet, without us. The orders of Fort Agent are carried out by our server when it can: it can be late, or miss one. When an agent pays a page of another site, we are not a party to that purchase. The contract is new: it was tested and reviewed by an AI, not by an independent company. Use small amounts. The price of an agent is shown before you sign, and is not given back. We can stop offering this at any time: the contracts that exist do not depend on us.</p>
`
        : ''
    }${
      tbotOn()
        ? `  <h2>${no()}. Token bots (test version)</h2><p>A token bot is a program that follows the settings that you chose. It is not advice, and we do not manage money for anybody: you decide what it looks for, how much it can use and when it stops, and you answer for what it does. With pretend money, nothing is bought. The prices, the costs and the delays are close to the real ones, and can differ from them. What a bot won in the past, ours included, says nothing of what it will do.</p>${
            botsRealNow()
              ? `
<p>With real money, a bot works from a smart contract that you open and fill yourself. Its program runs on our server with a small wallet of its own, and can trade with what is in this contract, within the limits that you signed. You can lose all that you put there, in a very short time. Tokens can become impossible to sell, a pool can be emptied in one second, a network or our server can stop, and a stop order can be executed far from its price or never. Somebody who broke into our server could lose, in bad trades, what the contract holds in tokens and what your limits allow in a day, until you stop the bot. The contract is new: it was tested and reviewed by an AI, not by an independent company. You can stop the bot and take everything back at any moment, without us. Each purchase and each sale gives 0.5% to Fort Wallet, and no trade can be cancelled or refunded.${(botsRealNow() || []).includes(501) ? ' On Solana, a bot only trades at pump.fun, which belongs to other people and can change its own programs at any time: trading can then stop, and you can still take everything back.' : ''} We can hold back the purchases of every bot, at any time. Automatic trading may be limited or forbidden where you live: you must check that you have the right to use it.</p>`
              : ''
          }
`
        : ''
    }  <h2>${no()}. Network fee in dollars</h2><p>When you pay a network fee in USDC or USDG, you sign two transfers: your payment, and our fee, shown before you sign. We may stop offering this at any time, on any network.</p>
  <h2>${no()}. History and file for taxes</h2><p>They are made from public data and public prices. They can miss an operation or give an approximate value: check them before you use them.</p>
${
  lockOn()
    ? `  <h2>${no()}. Token locker</h2><p>A lock is a smart contract that you use yourself. It keeps tokens until the date you chose: nobody can take them out before, change this date to a sooner one, or give them back, and neither can we. We hold neither the tokens nor any right on them. A mistake in an amount, a date or an address cannot be repaired. The contract is new: it was tested and reviewed by an AI, not by an independent company. Some tokens can be stopped, changed or taxed by those who made them, and can then be impossible to take out. A lock has a price, shown before you sign, or none for those who hold our token. It is paid by the same transaction: if the lock fails, nothing is paid. Afterwards it is not given back. The page of a lock says what the blockchain says. It is not a recommendation, a guarantee or an opinion on a token or on the people behind it. You may not use it to deceive anyone. We can stop offering this at any time: the locks that exist do not depend on us.</p>
`
    : ''
}${
      cleanOn()
        ? `  <h2>${no()}. Clean up</h2><p>The amounts come from the public data of the networks at one moment, and depend on rules that these networks can change. A token that you burn is destroyed for good: nobody can bring it back, not even us. You choose each one. "No market found" is an automatic reading, not an opinion on what a token is worth or will be worth.</p>
`
        : ''
    }  <h2>${no()}. Profiles and followed wallets</h2><p>If you share a wallet, the other members see your public name, your photo and its performance in percent. Use only a photo that you have the right to use: nothing violent, sexual or hateful, and nobody else's face or brand. We can remove a photo or close a profile. The performance is worked out from public data and public prices: it can be wrong. What other people buy, and the ranking, are not a recommendation: someone can buy a token to make others buy it.</p>
  <h2>${no()}. Chat and private messages</h2><p>The chat is a public room: everybody can read what you write there, for 30 days. Private messages are sealed on your device: we carry them and cannot read them. The people who write are other users. We do not know who they are and do not check what they say, and we are not responsible for it, nor for what you do after you read it. Fort Wallet never contacts anybody there, and never asks for a key, a password or recovery words. An automatic moderator, Fort Guard, removes what looks like a scam, an insult or an advertisement. It can be wrong, both ways. We can remove a message, silence an account or close the chat at any time. Do not write anything illegal, anything about the private life of somebody, or an invitation to send money. The price beside the name of a token comes from public markets: it can be late or wrong, and it is not advice.</p>
${
  doorsOn()
    ? `  <h2>${no()}. Access with our token, and payments</h2><p>${someTries() ? 'Each account has a number of free tries, shown on the page Fees, for the sections that it likes. After them, these sections open' : 'Some sections open'} when the wallets of your account hold a number of our token, shown on the page Fees, or after a payment for a number of days. Holding the token gives this access and nothing else: no share of our income, no interest, and no right on Fort Wallet. We can change this number, the list of these sections and the prices. What you have paid stays valid until its end.</p>${someTries() ? '<p>The free tries are counted for each account, and we can change how many there are.</p>' : ''}<p>What you pay for here starts at once, because you ask for it, as soon as the network confirms your payment. It does not renew by itself, and it is not paid back once it has started. What is sold in the shop of Fort City, the helicopter included, is decoration: it has no value, and it cannot be sold or exchanged.</p>
`
    : ''
}${
      rewardsOn()
        ? `  <h2>${no()}. Sharing of our fees</h2><p>Each week we share a part of our own swap fee with the members who invited others, under the rules shown on its page. It is a payment for bringing people, not an interest, a dividend or a return on a token: holding our token only changes the size of the part of someone who is active, and gives no right on our income. You may not open accounts to invite yourself, send unwanted messages, promise gains or hide that you earn from your link. We can leave out an account that breaks these rules, and change or stop the sharing at any time: the weeks already finished are paid. What you receive can be taxed, and declaring it is up to you.</p>
`
        : ''
    }${
      betOn()
        ? `  <h2>${no()}. Fort Bet</h2><p>Fort Bet is a free game. Its points are given, have no value in money, cannot be bought, sold, sent or exchanged, and can be reset. No stake costs money and no gain is worth any. The answers are read on public networks by our program: when one cannot be read, or in case of a fault, the bet is cancelled and the points come back. Whoever pays to ask a question buys its publication, not a chance to win: this price is shown before you sign and is not given back. We can close the game to an account that cheats, with several accounts for instance. Nothing there is advice about a price.</p>
`
        : ''
    }${
      launchOn()
        ? `  <h2>${no()}. Fort Launch</h2><p>You launch a token yourself, with your own wallet and with a smart contract. You are its only creator, and you answer for it: its name, its picture, what you say of it, your taxes, and the rules of your country. In the European Union, whoever offers a crypto-asset to the public can have to publish a document first (the MiCA regulation). You may not use a name, a brand or a picture that belongs to somebody else, pass for another project, promise a gain, or launch a token to deceive. A token, its name and its liquidity cannot be changed, given back or deleted, by you or by us.${fairOn() ? ' When a token opens at one price, a smart contract keeps the coins that people put in until its opening: we cannot hold them, give them back, or open its market in your place.' : ''} What you lock, set aside, share or give up cannot be taken back either, and what goes to a wrong address is lost. The price of a launch is shown before you sign, and is not given back. The contract is new: it was tested and reviewed by an AI, not by an independent company.</p>
  <p>A token on these pages is not checked, chosen, sold or recommended by Fort Wallet. Anyone can report a page. We can hide its picture and its words, and take it out of our lists, when it breaks these terms or the law. Its creator can write to us if they think that it is a mistake.</p>

`
        : ''
    }${saleOn() ? `  <h2>${no()}. Fort Sale</h2><p>You sell tokens yourself, with your own wallet and with a smart contract. You are the seller, and you answer for the sale: the token, its price, what you say of it, your taxes, and the rules of your country. In the European Union, whoever offers a crypto-asset to the public can have to publish a document first (the MiCA regulation). You may not sell a token that passes for another one, promise a gain, or deceive. Whoever buys sends coins to a contract: the exchange is made by the network at once, and neither you nor we can undo it. Coins that are sent from an exchange, on another network, or to a wrong address can be lost, and we cannot give them back. Fort Wallet is not a party to these sales, holds neither the tokens nor the coins, and does not check or recommend a token. The price of a page is shown before you sign, and is not given back. ${salePart() ? `The contract sends ${salePart() / 100}% of each payment to Fort Wallet and the rest to the seller. ` : ''}The contract is new: it was tested and reviewed by an AI, not by an independent company.</p>` : ''}${
      perpsOn()
        ? `  <h2>${no()}. Fort Perps and automatic bots</h2><p>You trade yourself, with your own wallet, on Hyperliquid, a network that does not belong to us. Your orders and your money are there. Fort Wallet is not a broker, an investment firm or an adviser, does not hold your money, and is not the other side of your trades. A perpetual contract uses borrowed money: you can lose all that you put in, in a few minutes. You choose the leverage, up to the maximum that Hyperliquid allows for each market: with 40 times your money, a move of about 1% against you takes everything. In the European Economic Area, the page keeps it to 2 for private persons. A stop limits a loss, but when the price jumps it can be done much further than the price that you chose. Hyperliquid, a network or our server can be slow or stop working at the worst moment.</p>
  <p>An automatic bot is a program. It opens and closes positions with the rules that you chose, without asking you again, and it can be wrong. Our model and the tests on the past are statistics about prices that are gone: they are not advice, and they promise nothing. For real money, you allow on Hyperliquid a key that is made and kept on our server. It can trade with the money that you left there, and it can never withdraw it. You can switch the bot off and take this permission back at any time. The price of the access to the bots with real money is shown before you pay, and is not given back.</p>
  <p>In some countries the law forbids offering these contracts, or automatic trading, to private persons without a licence, which we do not have. The page asks where you live and keeps real money closed in the countries that it lists. You must answer truthfully, and you may not use this section where the law of your country forbids it. We can change this list, and stop the bots or this section at any time: what is open on Hyperliquid stays yours, and you can close it there with the same wallet. Your gains can be taxed, and declaring them is up to you. Fort Wallet is an independent product: Hyperliquid and its logos are trademarks of Hyper Foundation.</p>
`
        : ''
    }${
      huntOn()
        ? `  <h2>${no()}. Chests, reward of the day and badges</h2><p>These are gifts of the team. Nothing has to be bought or paid to look for a chest, and what you receive is not a salary, an interest or a return on anything. The tokens wait in a smart contract. Each chest and each reward goes to the first who opens it, for one person and one internet connection a day, while there are some left. The team decides how many there are and what is in them, and can change, pause or stop them at any time. What you have opened stays yours until its date. After that, it is hidden again.</p>${questOn() ? '<p>The quests are gifts too. Each one counts once for a person, an X account, a Telegram account and an internet connection. We never ask you to follow, like, repost or star anything, and we pay nobody for what they say of us. The team can change, pause or stop the quests at any time.</p>' : ''}
  <p>Some of the chests are kept for accounts that have already done one operation of $1 or more. This money stays yours: nothing of it goes to the team, apart from the fee that Fort Wallet takes on a swap.</p>
  <p>You may not use a program that looks for the chests in your place, several accounts, or operations made between people who agreed on them, to receive more than your part. We can leave out an account that does. Do not make an operation that you would not have made without this reward: the fees of the network and of the exchange can cost more than what you receive. The price of the token moves and can fall to zero. You answer for your taxes, and you may not take part where the law of your country forbids it.</p>
  <p>A badge says how active you are in Fort Wallet. It is not money and cannot be sold. It gives no right to a reward: the team can offer one to some members, chooses to whom and when, and promises nothing.</p>
`
        : ''
    }${
      thanksOn()
        ? `  <h2>${no()}. Community sale</h2><p>The team sells tokens of its own, for the people who have an account here. The price, in the coin of the network, and the most that one person can buy are written in a smart contract when the sale opens. We cannot change them. What you pay goes to the wallet of the team in the same transaction, 0.5% of it to Fort Wallet, and it is not given back. We can stop a sale and take back what nobody bought. We can decide that a sale is over before you came.</p>
  <p>One person has one share. You may not use several accounts, or accounts of other people, to have more. We can leave out an account that does. A token is not a share of a company, a loan or a deposit: it gives you no right on Fort Wallet, on its income or on its decisions. We promise no price, no return and no market where you could sell it. Its price can fall to zero. You answer for your taxes, and you may not take part where the law of your country forbids it.</p>
`
        : ''
    }${
      marketOn()
        ? `  <h2>${no()}. Fort Trade</h2><p>The lists, the prices and the charts come from public sources and from the blockchains. They can be late, incomplete or wrong. We do not choose the tokens that appear there, we are paid by none of them, and a place in a list is not a recommendation. Anyone can create a token: most of them lose almost everything. What other people buy or sell is not advice either. If you show your trades, do not use them to make others buy: we can close a profile that does.</p>
`
        : ''
    }${
      trackOn()
        ? `  <h2>${no()}. Wallet tracker</h2><p>The results come from public data and from prices that change every minute. They can miss a trade or give an approximate value. Past gains, of anyone, say nothing about the next ones, and a wallet can be made to look good on purpose.</p>
`
        : ''
    }${
      askOn()
        ? `  <h2>${no()}. Assistant</h2><p>The assistant of our pages is an AI. It answers from what this site says, and it can be wrong or incomplete: for money, trust the pages and what your wallet shows before you sign. What it says is not advice and binds nobody.</p>
`
        : ''
    }${
      newsOn()
        ? `  <h2>${no()}. Crypto news</h2><p>The messages are written and published by the channels named beside them, and belong to them. We show their first lines with a link to the original. We do not check or recommend them, we can leave any of them out, and we remove a message when its channel deletes it or asks us to.</p>
`
        : ''
    }  <h2>${no()}. No advice</h2><p>Nothing in Fort Wallet is financial, legal or tax advice.</p>
  <h2>${no()}. Contact</h2><p>Write to <a href="mailto:fortwalletapp@gmail.com">fortwalletapp@gmail.com</a>.</p>
</div></section>`,
  };
};

P.privacy = () => ({
  title: 'Privacy · Fort Wallet',
  current: '/privacy',
  body: `
<section class="page-head"><div class="wrap narrow"><p class="eyebrow">Legal</p><h1>Privacy</h1>
<p class="muted">Last updated: 1 January 2027. This policy covers the website www.fortwallet.app and the Fort Wallet browser extension for Chrome and Edge.</p></div></section>
<section class="band"><div class="wrap narrow prose">
  <h2>The short version</h2>
  <p>Fort Wallet is self-custody: your keys are created and encrypted on your own device and we cannot open them. We keep only what is needed to run your account. We do not sell your data, we show no ads and we do not track you.</p>
  <h2>What we store</h2>
  <ul>
    <li>Your email address or username, used as your login name.</li>
    <li>Your wallet's public addresses (EVM networks, Solana, Bitcoin).</li>
    <li>Your wallet in sealed form, encrypted on your device with your password. We cannot open it.</li>
    <li>If you import other wallets: their public addresses, the names you give them, and their keys in sealed form, encrypted on your device with a key made from your 12 words. We cannot open them. Removing a wallet deletes all of it.</li>
    <li>A slow hash of a login key derived from your password. Never the password itself.</li>
    <li>Session records and a security log (event, time, IP address), so you can see where your account is used. Our server finds the country of an IP address by itself, without asking anybody, and the person who runs Fort Wallet sees it beside your account. The security log is deleted after 90 days.</li>
    <li>The transactions you send through Fort Wallet (network, transaction hash, recipient, amount), to show your history.</li>
    <li>What comes in and goes out of your public addresses, read on the networks from the day you opened your account, with its value in dollars, to show your history and tell you when money arrives. These movements are public on the blockchains.</li>
    <li>If you switch on the login code: its key, encrypted with a key made from your password. For each device you ask us to remember: a mark of its cookie, the kind of browser and two dates (deleted after 90 days without a login).</li>
    <li>The requests for money you make: the name and the message you typed, the amount, your X name if you chose to show it, and the payments received with the name typed by the payer. Whoever has the link can read them, except who paid. Deleted 90 days after they expire, or when you delete them.</li>
    ${pactOn() ? '<li>The pacts you open or keep on your page: your name and message, the names you gave to the people (each of them sees only what concerns them), the public address of the contract, and the price you paid. The text about the test version that you signed, with your signature and the date, and the reports you send. The rules, the addresses and the amounts are public on the blockchain.</li>' : ''}
    ${pocketOn() ? '<li>The shared pockets you open: your name and message, the names you gave to the wallets (only you see them), the public address of the contract, and the price you paid to open them. The text about the test version that you signed, with your signature and the date. The requests you make to take money, and the reports you send.</li>' : ''}
    ${tbotOn() ? '<li>The token bots that you make: their name, their settings, what they decided, and each trade. With real money: the address of their pocket, and what was signed for it, which is public on the blockchain. Nobody else sees that a bot is yours. All of it is deleted with your account; what is on the blockchain stays there.</li>' : ''}
    ${agentOn() ? '<li>The agents you set up: their name and colour, the people that you let them know, and what they did: the payments, the requests and the words that the agent wrote with them. For each connection: the name and the address of the agent, and when it came. The key of an agent is kept shut with a secret that we do not have. All of it is deleted with your account; what is on the blockchain stays there.</li>' : ''}
    ${claimOn() ? '<li>The pockets to claim from that you open: your name and message, the public address of the contract, its rules, and the price you paid. If you chose a link, its key is made on your device and never sent to us. And, when you claim on our page with your account, which pocket it was, so that you find it again.</li>' : ''}
    ${lockOn() ? '<li>The locks you make: the transaction, what you said the tokens are for, and your account if you have one. The token, the amount, the dates and the addresses are public on the blockchain, and shown on the page of the lock. With a wallet from outside, we read what its public address holds to know whether the lock is free, and keep nothing about it.</li>' : ''}
    <li>The payments whose network fee you paid in dollars: the transaction and the fee.</li>
    <li>How many people visit the site each day: only a number. To count nobody twice, our own server makes a mark from your connection and your browser, with a secret that changes every day. The marks and the secret are deleted when the next day begins. No cookie, no other company.</li>
    <li>The date you accepted a high-risk warning, when you did.</li>
    <li>Your address book, and the tokens you bought so we can show them in your wallet.</li>
    <li>The networks and tokens you add to your wallet.</li>
${rewardsOn() ? `    <li>If you joined with an invite: who invited you, and whether your swaps reached $20. The person who invited you sees only the date you joined and whether you count, never your name, your address or your swaps. For the sharing of our fees: the fee of your swaps, your part of each week, and the payments made to your main address, which are public on the blockchain.</li>` : `    <li>If you joined with an invite: who invited you, and whether you created a vault and made a first swap of $20 or more. The person who invited you sees only the date you joined and these two steps, never your name or address.</li>`}
    <li>If you choose a profile photo: a small copy of it, cut on your device, without the place or the date. If you share a wallet: which one, the date you agreed, its performance in percent for 9 days, and the list of tokens and quantities that lets us work it out. Other members see your public name, your photo and the percentage; if you agreed to it, those who follow you are told the token and the network of its purchases, never the amount. When you stop sharing, the performance and the list are deleted at once. Who you follow is seen by nobody else.</li>
    <li>If you use the chat: your chat name and your messages, which everybody who visits Fort City can read. They are deleted after 30 days.</li>
    <li>If you write private messages in Fort City: who wrote to whom and when, and the messages themselves sealed on your device, so that we cannot read them. They are deleted after 30 days. If you report somebody, you send us the last messages of that conversation.</li>
    <li>The value in dollars of the trades you make in Fort Wallet, to show your gains and losses.</li>
${
  postOn()
    ? `    <li>If you link an X account: its number, its name and the date. We read them once, then give the access back to X. For each tweet that mentions us: its number, its author's number and what we did with it, never its text (deleted after 30 days). For each payment it prepared: who paid whom, the amount and the transaction. If you let tweets pay without asking you: your limits, and when you accepted the warning. If you write "stop" to our account on X, or switch its answers off here, we keep your X number, only to never answer you again. Writing "start" deletes it.</li>
    <li>If you drop an envelope by tweet, or answer one: the number and name of the X account that answered, who took which part and when, deleted at the latest 40 days after the envelope closes. To allow only two parts per internet connection, we keep a mark of the connection that took a part, made with a secret so that it cannot be turned back into an address, for 31 days.</li>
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
    <li>CoinGecko for prices (DefiLlama when it does not answer), mempool.space and Blockstream for Bitcoin data.</li>
    <li>Robinhood's public Stock Token API, for the official list and prices of Stock Tokens on Robinhood Chain. Our server asks for the whole list; nothing about you is sent.</li>
    <li>Token logos come from Trust Wallet, DexScreener, the logos in LI.FI's token list, Robinhood, and Financial Modeling Prep (company logos of stock tokens). Our server fetches them, so your browser never contacts these services.</li>
    <li>To show the change over 24 hours, our server keeps the prices it sees (one about every 10 minutes per token, for 8 days). These are market prices, not data about you.</li>
    <li>When you choose a password, its first 5 hash characters (never the password) are checked against Have I Been Pwned, to warn you about leaked passwords.</li>
    <li>GoPlus Security, for the public security record of a token you look at, and DexScreener and GeckoTerminal for token prices and trends. Our server asks. GoPlus Security also receives the public address of a wallet, without your name or your connection, when someone tests it on the page /score, and when you open your own page Token permissions or Emergency: it answers with the permissions that this address gave.</li>
    <li>If you test an address on the page /score or /quantum: we use it for the answer, keep that answer in memory for ten minutes at most, and write it nowhere. We do not know whether it is yours. To answer, our server asks the public nodes of the networks, and an index of Bitcoin (mempool.space or Blockstream), which see the address and not you.</li>
${
  talkOn()
    ? `    <li>If you ask our account a question on X: the text of your tweet, and of the tweet that you answer, goes to the company whose AI sorts the questions (Anthropic), without your name and without the number of your account. We keep the number of the tweet, not its words.</li>
`
    : ''
}${
    askOn()
      ? `    <li>If you ask the assistant a question: the question, and the few before it in the same window, go to the company whose AI writes the answer (Anthropic), without your name, your account or your IP address. We do not keep the conversation, and it is not used to teach the AI. A question that it could not answer is kept for 30 days, without anything that says who asked, so that we can add the answer. Words that look like a recovery phrase or a key are stopped in your browser.</li>
`
      : ''
  }${
    newsOn()
      ? `    <li>The crypto news are read on Telegram by our server: your browser asks nothing to Telegram, and we do not note what you read. If you open an original, Telegram sees your visit.</li>
`
      : ''
  }${
    betOn()
      ? `    <li>Fort Bet: your points, the sides you chose and your results. The others see how many people play, never who, unless you choose to show your public name, your photo and your points in the ranking and on the bets.</li>
`
      : ''
  }${
    launchOn()
      ? `    <li>The tokens you launch: the name, the picture, the words and the links are public, for as long as the token has a page. So is the address of your wallet, on the blockchain. Your public name is shown only if you show your trades. When somebody reports a page, we keep the reason and their words, and a code that does not say who they are.</li>
`
      : ''
  }${
    agentOn()
      ? `    <li>If you connect an agent (Claude, ChatGPT, Grok or another one): the company behind it receives what the pocket of this agent holds, its limits, its payments, and the names and addresses of the people that you let it know. It receives neither your name, nor your email, nor your other wallets. When an agent opens a page that asks for a payment, our server asks for this page: the site sees our server, and the address that pays.</li>
`
      : ''
  }${
    saleOn()
      ? `    <li>The sales you open: the transaction and your account. The token, the price, the addresses and each purchase are public on the blockchain, and shown on the page of the sale. Your public name is shown only if you show your trades. When somebody reports a page, we keep the reason, and a code that does not say who they are.</li>
`
      : ''
  }${
    perpsOn()
      ? `    <li>If you use Fort Perps: the country where you say that you live, and the dates when you accepted the risks. Your automatic bots: their settings, their trades and their notes. If you allow them to use real money: the trading key that we make for them, locked, which can never withdraw your money. The messages that you send to the team about the bots, with the way to reach you if you wrote one. The orders that you make by hand go from your device to Hyperliquid, and we do not keep them. What an address does on Hyperliquid is public there.</li>
`
      : ''
  }${
    huntOn()
      ? `    <li>The chests of Fort City and the chest of the day: what you opened, the day, the operation that opened the chest of the day, and the wallet that receives the tokens, which is public on the blockchain. Your internet connection is kept with it for two days, to give one a day for each connection, then erased. Where you ride in the town stays in memory for a few seconds and is written nowhere.</li>
${questOn() ? '    <li>The quests: which ones you did, and the wallet that receives the tokens. So that each one counts once, a mark of your X account, of your Telegram account and of your internet connection, made with a secret: nobody can read in it whose it is. In our public group on Telegram, our bot reads each message once to take scams away, and keeps nothing of it.</li>\n' : ''}`
      : ''
  }${
    thanksOn()
      ? `    <li>If you buy in the community sale: the amount, the date, the transaction and the wallet, which are public on the blockchain. The contract also shows a number that stands for your account. Only our server can tell whose it is, and it is another one in each sale. Your internet connection is kept with it for two days, then erased.</li>
`
      : ''
  }${
    marketOn()
      ? `    <li>If you choose to show your trades in Fort Trade: your public name, your photo, the token, whether you bought or sold, the moment and the price are shown to everybody, even without an account, for up to 90 days. The amount too, if you ticked it. When you stop, all of it is deleted from our server at once. The tokens of your watchlist are kept with your account. The tokens that you look at are written nowhere. The sources of prices (DexScreener, GeckoTerminal, GMGN, Coinbase) receive the address of a token from our server, never who asks.</li>
`
      : ''
  }${
    trackOn()
      ? `    <li>If you look at a wallet in the wallet tracker: our provider of public data (Alchemy) receives its address, never who asks. We keep the answer in memory for five minutes, and write it nowhere. The wallets that you follow, with the names you give them, are kept with your account until you remove them. A link that you share shows the address of the wallet.</li>
`
      : ''
  }${
    cleanOn()
      ? `    <li>If you look at an address on the page /cleanup: a public node of Solana receives it, never who asks. We use it for the answer, keep that answer in memory for two minutes, and write it nowhere. In your wallet, when you open the list of the tokens to burn, our server asks DexScreener, GeckoTerminal and LI.FI for the prices of these tokens, without your address.</li>
`
      : ''
  }    <li>Your badge: how many of your operations count each day, worked out from your history. The others see the badge, never the operations: beside your name if you chose to show one, and above your character in Fort City.</li>
    <li>If you switch on notifications: your browser's own service (Google, Mozilla, Microsoft or Apple) carries an empty wake-up signal. The text of the message is read from our site and never goes through them. If you link Telegram, the messages go through Telegram.</li>
    <li>If you use "Connect an app": WalletConnect (Reown) carries the messages between the site and your browser. They are encrypted end to end; its servers see your IP address and the address of the site. Your browser speaks to them only on that page.</li>
${
  postOn()
    ? `    <li>X (x.com), if you use payments by tweet: our server reads the tweets that mention our account and answers them. These answers are public: they name you, the person you paid and the amount. The payments themselves are public on the blockchain, so anyone can connect your X account with your wallet address.</li>
`
    : ''
}  </ul>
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
  description:
    'Open a Fort Wallet account: a self-custody crypto wallet, made on your device in a few minutes. Only at www.fortwallet.app.',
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
  description: 'Log in to Fort Wallet, the self-custody crypto wallet. Only at www.fortwallet.app: no other address is ours.',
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
  styles: ['/css/chest.css'],
  scripts: [
    '/vendor/ethers.umd.min.js',
    '/js/solana-lite.js',
    '/js/bitcoin-lite.js',
    '/js/moves.js',
    '/js/people.js',
    '/js/app.js',
    ...(newsOn() ? ['/js/news.js'] : []),
  ],
  body: `
<section class="app-wrap"><div class="wrap">
  <div class="banner-warn" id="backup-warn" hidden>
    <strong>Your 12 words are not backed up yet.</strong> If you forget your password, they are the only way back in.
    <a class="btn btn-danger btn-sm" href="/app/export">Back up now</a>
  </div>
  <h1 class="sr-only">Wallet</h1>
  ${pocketOn() ? '<article class="card x-note" id="pk-note" hidden><p id="pk-note-text"></p><a class="btn btn-safe btn-sm" href="/app/pockets">See it</a></article>' : ''}
  ${postOn() ? '<article class="card x-note" id="x-note" hidden><p id="x-note-text"></p><a class="btn btn-safe btn-sm" id="x-note-go" href="/app/x">Open</a></article>' : ''}
  <div class="hq">
    <div class="hq-main">
      <article class="card portfolio">
        <div class="pf-head">
          <div>
            <p class="label">Total balance</p>
            <p class="pf-total" id="total">…</p>
            <p class="pf-day" id="pf-day" hidden></p>
            <p class="small muted" id="pf-note">Live balances on every network.</p>
            <p class="small muted" id="pf-updating" hidden>Updating the slower networks…</p>
          </div>
          <button class="pf-re" type="button" id="refresh" aria-label="Refresh"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.300-4.400L3.500 9M4 13a8 8 0 0 0 14.300 4.400L20.500 15"/><path d="M3.500 4.500V9H8M20.500 19.500V15H16"/></svg></button>
        </div>
        <nav class="quick" aria-label="Quick actions">
          <a class="quick-main" href="/app/send">${NAV.icon('send')}<span>Send</span></a>
          <a href="/app/receive">${NAV.icon('receive')}<span>Receive</span></a>
          ${
            process.env.TRADE_ENABLED === '1'
              ? `<a href="/app/buy">${NAV.icon('buy')}<span>Buy / Sell</span></a>
          <a href="/app/trade">${NAV.icon('swap')}<span>Swap</span></a>`
              : ''
          }
        </nav>
        ${doorsOn() ? '<div class="dr-key" id="dr-home" hidden></div>' : ''}
        <div class="assets" id="assets" role="table" aria-label="Your assets"></div>
        <p class="small muted" id="empty-note" hidden>Nothing here yet. Use Receive to get your addresses.</p>
        <p class="small muted pf-small" id="small-note" hidden><span id="small-text"></span> <button type="button" class="btn-link pf-toggle" id="small-toggle">Show</button></p>
        <p class="small muted pf-small" id="other-note" hidden><span id="other-text"></span> <button type="button" class="btn-link pf-toggle" id="other-toggle">Show</button></p>
        <p class="add-net pf-links"><a href="/app/networks">Add a network or a token</a><a href="/app/wallets#import">Import another wallet</a>${process.env.TRADE_ENABLED === '1' ? '<a href="/app/pnl">Gains and losses</a>' : ''}</p>
      </article>

      <article class="card" id="start-here" hidden>
        <h2>Start here</h2>
        <ol class="steps">
          <li id="start-backup"><strong>Save your 12 words.</strong> Write them on paper: they open your wallet even without us. <a href="/app/export">Back up now</a></li>
          <li><strong>Receive your first crypto.</strong> Copy your address, and send to it from an exchange or another wallet. <a href="/app/receive">Show my address</a></li>
          <li><strong>Then use it.</strong> ${postOn() ? 'Send, buy a token, pay with a tweet, or connect to other sites.' : 'Send, buy a token, or connect to other sites.'} <a href="/app/menu">See everything you can do</a></li>
        </ol>
      </article>

      <article class="card hq-last">
        <h2>Latest operations</h2>
        <ul class="mvs" id="txs"><li class="muted">Loading…</li></ul>
        <p class="small"><a href="/app/history">See the whole history</a></p>
      </article>
    </div>
    <div class="hq-side">
      ${thanksOn() ? '<a class="card gf-home is-ready" id="th-home" href="/app/claim#sale" hidden></a>' : ''}<a class="card gf-home" id="gf-home" href="/app/claim" hidden></a>
      ${newsLine('/app/news')}
      <section class="hq-doors"><h2>Everything in your wallet</h2>${starsApp()}</section>
    </div>
  </div>

  <div class="app-grid app-even">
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

  <div class="app-grid app-even">
    <article class="card">
      <h2>Security activity</h2>
      <p class="signed-in">Signed in as <span id="hello"></span></p>
      <ul class="activity" id="activity"><li class="muted">Loading…</li></ul>
      <p class="small"><a href="/app/permissions">See who can spend your tokens</a></p>
      <p class="small"><a href="/app/emergency">Something is wrong: emergency button</a></p>
      <p class="small muted">Something you don't recognise? Change your password in <a href="/app/settings">Devices and password</a>.</p>
    </article>
    <article class="card" id="top5" hidden>
      <h2>The five best wallets of the last 5 days</h2>
      <ol class="pp-list pp-rank" id="top5-list"></ol>
      <p class="muted" id="top5-none" hidden>Share a wallet and enter the first ranking. The others see a percentage, never your amounts.</p>
      <div class="cta-row"><a class="btn btn-neutral btn-sm" href="/app/people">People and top wallets</a></div>
    </article>
  </div>

${
  rewardsOn()
    ? `  <article class="card" id="earn-card">
    <h2>Bring people, share our fees</h2>
    <p class="muted">Each week, 80% of our swap fee goes to the people who bring others. Five friends are enough to take part.</p>
    <div class="cta-row"><a class="btn btn-safe btn-sm" href="/app/rewards">My invite link and my part</a></div>
  </article>`
    : `  <article class="card" id="invite-card" hidden>
    <h2>Invite friends, swap free for good</h2>
    <p class="muted" id="inv-text"></p>
    <div class="inv-bar" role="img" id="inv-bar"></div>
    <p class="small mono inv-link" id="inv-link"></p>
    <div class="cta-row"><button type="button" class="btn btn-safe btn-sm" data-copy="#inv-link">Copy my invite link</button><button type="button" class="btn btn-neutral btn-sm" id="inv-share" hidden>Share</button></div>
    <ul class="txs" id="inv-list"></ul>
    <p class="small muted">A friend counts once they opened an account with your link, created their Fort Vault and made a first swap of $20 or more. Accounts opened from your own internet connection do not count.</p>
  </article>`
}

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
      ${amount({ id: 'a-amount', label: 'Amount', top: '<p id="a-balance"></p>', unitId: 'a-unit', max: 'a-max' })}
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
  <p class="small muted">This page lists the permissions given in transactions sent with Fort Wallet, on the website or in the extension. On Ethereum, Base, Arbitrum, Polygon and BNB Chain, it also lists those given with another wallet app, as a public database knows them. It does not show those given by a signature alone (Permit). If you brought a wallet from elsewhere, check it on an independent tool such as revoke.cash too.</p>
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
${postOn() ? `    <p><strong>Someone is in your X account?</strong> <a href="/app/x">Unlink it now</a>: its tweets then order nothing. Take your X account back afterwards.</p>\n` : ''}    <p><strong>You signed a permission by message only (Permit), or with another wallet app?</strong> It does not appear here, except for permissions given with another app on Ethereum, Base, Arbitrum, Polygon and BNB Chain. Check your address on an independent tool such as revoke.cash.</p>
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
// "Clean up" (lib/cleanup.js): the SOL kept by token accounts, wrapped coins, small leftovers. Everything is written and signed by js/cleanup.js
P.cleanup = () => ({
  title: 'Clean up · Fort Wallet',
  area: 'app',
  current: '/app/cleanup',
  scripts: ['/vendor/ethers.umd.min.js', '/js/solana-lite.js', '/js/pocketsol.js', '/js/dexlib.js', '/js/cleanup.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow cu" id="cleanup"${process.env.TRADE_ENABLED === '1' ? ' data-trade="1"' : ''}>
  <p class="eyebrow">Clean up</p>
  <h1>Take back what sleeps here</h1>
  <p class="muted">Each token you ever held on Solana has an account of its own, with a small deposit of SOL inside. This deposit is yours. You take it back with one signature, and Fort Wallet keeps nothing of it.</p>
  <article class="cu-total" id="cu-total" aria-live="polite">
    <p class="cu-cap" id="cu-cap">Sleeping in this wallet</p>
    <p class="cu-num"><strong id="cu-num">…</strong> <span translate="no">SOL</span></p>
    <p class="cu-usd" id="cu-usd">Reading your token accounts…</p>
    <div class="cu-bar" id="cu-bar" aria-hidden="true"></div>
  </article>
  <p class="note-box" id="cu-none" hidden></p>
  <form class="card" id="cu-form" novalidate hidden>
    <h2>Choose what comes back</h2>
    <label class="cu-row cu-extra" data-k="extra"><input type="checkbox" checked><span class="cu-dot" aria-hidden="true"></span><span class="cu-what"><strong>Deposits in excess</strong><small class="cu-count"></small><small>Solana asks for a smaller deposit than before, and the difference is yours. Nothing closes, and your tokens do not move.</small></span><b class="mono"></b></label>
    <label class="cu-row cu-empty" data-k="empty"><input type="checkbox" checked><span class="cu-dot" aria-hidden="true"></span><span class="cu-what"><strong>Empty accounts</strong><small class="cu-count"></small><small>Nothing is left inside. They close, and a new one opens by itself the day you need it.</small></span><b class="mono"></b></label>
    <label class="cu-row cu-wsol" data-k="wsol"><input type="checkbox" checked><span class="cu-dot" aria-hidden="true"></span><span class="cu-what"><strong>Wrapped SOL</strong><small class="cu-count"></small><small>This money is already yours, in the form that exchanges use. It becomes ordinary SOL again.</small></span><b class="mono"></b></label>
    <details class="cu-burn" id="cu-burn" hidden>
      <summary><span class="cu-dot" aria-hidden="true"></span><span class="cu-what"><strong>Tokens that you do not want any more</strong><small id="cu-burn-say"></small></span><b class="mono" id="cu-burn-sol"></b></summary>
      <p class="note-box small cu-warn"><strong>Burning destroys them for good.</strong> Nobody can bring them back, not even us. "No market" means that nobody we know buys this token right now: it does not mean that it is worth nothing, or that it never will be. A token that still has a price is better sold.</p>
      <div class="cu-tools"><button type="button" class="btn btn-ghost btn-sm" id="cu-all">Choose those without a market</button><button type="button" class="btn btn-ghost btn-sm" id="cu-clear" hidden>Choose none</button></div>
      <ul class="cu-list" id="cu-list"></ul>
      <button type="button" class="btn btn-ghost btn-sm" id="cu-more" hidden>Show more</button>
      <details class="cu-pieces" id="cu-pieces" hidden><summary id="cu-pieces-title"></summary><p class="small muted">Pictures, tickets and other single things. We cannot tell what they are worth: look at each one before you choose it.</p><ul class="cu-list" id="cu-pieces-list"></ul></details>
      <label class="field cu-word" id="cu-word" hidden><span id="cu-word-say"></span><input id="cu-word-in" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" translate="no"></label>
    </details>
    <p class="small muted" id="cu-left" hidden></p>
    <dl class="sw-details cu-sum"><div><dt>You get back</dt><dd><strong id="cu-back"></strong></dd></div><div><dt>Network fee</dt><dd id="cu-fee"></dd></div><div><dt>Fort Wallet fee</dt><dd>Free</dd></div></dl>
    <label class="field" for="password"><span>Password (to sign)</span><input id="password" type="password" autocomplete="current-password"></label>
    <p class="form-error" id="cu-error" role="alert"></p>
    <button class="btn btn-safe btn-block" type="submit" id="cu-go">Take it back</button>
  </form>
  <article class="card" id="cu-run" hidden>
    <h2 id="cu-run-title">On its way</h2>
    <p class="muted" id="cu-run-say" role="status">Keep this page open. If it closes, nothing is lost: what is left shows here again.</p>
    <div class="cu-track" aria-hidden="true"><span id="cu-track"></span></div>
    <ul class="cu-lots" id="cu-lots"></ul>
    <div class="cta-row" id="cu-after" hidden><button type="button" class="btn btn-safe" id="cu-share">Tell it on X</button><button type="button" class="btn btn-ghost" id="cu-again">Look again</button><a class="btn btn-ghost" href="/app/history">See my history</a></div>
  </article>
  <article class="card" id="cu-others" hidden><h2>Your other wallets</h2><ul class="note-list" id="cu-others-list"></ul></article>
  <article class="card" id="cu-evm" hidden>
    <h2>On the other networks</h2>
    <p class="muted">Ethereum, Base, BNB Chain and the others keep no deposit behind a token. Burning one there gives nothing back, and costs a fee: we never propose it. Two things can really be recovered: wrapped coins, and small leftovers that still have a price.</p>
    <button type="button" class="btn btn-neutral" id="cu-evm-look">Look on the other networks</button>
    <form id="cu-evm-form" novalidate hidden>
      <div id="cu-evm-nets"></div>
      <div id="cu-evm-sign" hidden>
        <label class="field" for="cu-pass2"><span>Password (to sign)</span><input id="cu-pass2" type="password" autocomplete="current-password"></label>
        <p class="small muted">Each sale is two signatures on this device: a permission for the exact amount, then the sale. A price that became bad, or a sale that would cost more than it gives, is left aside.</p>
        <button class="btn btn-safe btn-block" type="submit" id="cu-evm-go"></button>
      </div>
      <p class="form-error" id="cu-evm-error" role="alert"></p>
    </form>
    <p class="small muted">A permission that you gave to an app can still empty your wallet years later: look at your <a href="/app/permissions">token permissions</a> too. On Bitcoin, there is nothing to take back.</p>
  </article>
</div></section>`,
});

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

// ---- token locker (lib/locks.js, public/js/locks.js, public/js/lock.js) ----
/** the form that locks: the same with a wallet of Fort Wallet ('in') and with somebody's usual wallet ('out') */
const lockForm = (mode) => `
  <article class="card lk-form" id="lk-new" hidden${mode === 'in' ? ' data-door="lock"' : ''}>
    <h2>Lock tokens</h2>
    <form id="lk-form" novalidate>
      <h3><span class="lk-step">1</span> <span>The token</span></h3>
      ${mode === 'in' ? '<div class="lk-mine" id="lk-mine" hidden></div>' : ''}
      <div class="two-fields">
        <label class="field" for="lk-net"><span>Network</span><select id="lk-net"></select></label>
        <label class="field" for="lk-token"><span>Address of the token</span><input id="lk-token" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="60" placeholder="0x…"></label>
      </div>
      <div class="lk-what" id="lk-what" hidden></div>
      <p class="form-error" id="lk-token-error" role="alert"></p>
      ${amount({
        id: 'lk-amount',
        label: 'How many',
        unitId: 'lk-unit',
        sub: '<p id="lk-share"></p>',
        chipsId: 'lk-parts',
        chipsHidden: true,
        chipsAttr: 'data-part',
        chips: [
          [25, '25%'],
          [50, '50%'],
          [75, '75%'],
          [100, '100%'],
        ],
      })}
      <p class="form-error" id="lk-amount-error" role="alert"></p>
      <label class="field" for="lk-why"><span>What are these tokens for? People see it on the page of the lock</span><select id="lk-why"><option value="team">Team</option><option value="liquidity">Liquidity</option><option value="investors">Investors</option><option value="treasury">Treasury</option><option value="marketing">Marketing</option><option value="other">Other</option></select></label>

      <h3><span class="lk-step">2</span> <span>Until when</span></h3>
      <div class="lk-modes" role="radiogroup" aria-label="Until when">
        <label class="lk-mode"><input type="radio" name="lk-mode" value="date" checked><span><strong>All at once, on one day</strong><small>Nothing can leave before that day.</small></span></label>
        <label class="lk-mode"><input type="radio" name="lk-mode" value="slow"><span><strong>Little by little (vesting)</strong><small>A part each day or each month. Usual for a team, after a wait.</small></span></label>
      </div>
      <div id="lk-by-date">
        <div class="lk-chips" id="lk-spans"><button type="button" class="btn btn-ghost btn-sm" data-months="6">6 months</button><button type="button" class="btn btn-ghost btn-sm" data-months="12" aria-pressed="true">1 year</button><button type="button" class="btn btn-ghost btn-sm" data-months="24">2 years</button><button type="button" class="btn btn-ghost btn-sm" data-months="60">5 years</button><button type="button" class="btn btn-ghost btn-sm" data-months="120">10 years</button></div>
        <label class="field" for="lk-date"><span>Or another day</span><input id="lk-date" type="date"></label>
      </div>
      <div id="lk-by-steps" hidden>
        <div class="two-fields">
          <label class="field" for="lk-wait"><span>Nothing leaves for</span><select id="lk-wait"><option value="0">No wait</option><option value="1">1 month</option><option value="3">3 months</option><option value="6">6 months</option><option value="12" selected>1 year</option><option value="24">2 years</option></select></label>
          <label class="field" for="lk-over"><span>Then, little by little, over</span><select id="lk-over"><option value="1">1 month</option><option value="3">3 months</option><option value="6">6 months</option><option value="12">1 year</option><option value="24">2 years</option><option value="36" selected>3 years</option><option value="48">4 years</option><option value="60">5 years</option><option value="120">10 years</option></select></label>
        </div>
        <div class="two-fields">
          <label class="field" for="lk-rhythm"><span>How it leaves</span><select id="lk-rhythm"><option value="month">A part each month</option><option value="day">A part each day</option><option value="second">Second by second</option></select></label>
          <label class="field" for="lk-first"><span>Share that leaves at once after the wait</span><select id="lk-first"><option value="0">None</option><option value="10">10%</option><option value="20">20%</option><option value="25">25%</option><option value="33.33">33.33%</option><option value="50">50%</option></select></label>
        </div>
      </div>
      <figure class="lk-curve" id="lk-curve" hidden><div id="lk-draw"></div><figcaption id="lk-say"></figcaption></figure>
      <p class="form-error" id="lk-date-error" role="alert"></p>

      <h3><span class="lk-step">3</span> <span>Who receives them on that day</span></h3>
      <div class="lk-modes" role="radiogroup" aria-label="Who receives them on that day">
        <label class="lk-mode"><input type="radio" name="lk-to" value="me" checked><span><strong>This wallet</strong><small class="mono" id="lk-me" translate="no"></small></span></label>
        <label class="lk-mode"><input type="radio" name="lk-to" value="one"><span><strong>Another address</strong><small>Someone else, or another wallet of yours.</small></span></label>
        <label class="lk-mode"><input type="radio" name="lk-to" value="many"><span><strong>Several people</strong><small>A team: each one has a part, with the same dates.</small></span></label>
      </div>
      <label class="field" for="lk-other" id="lk-other-box" hidden><span>Address</span><input id="lk-other" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="60" placeholder="0x…"></label>
      <div id="lk-many" hidden><ul class="pc-people" id="lk-people"></ul><button type="button" class="btn btn-neutral btn-sm" id="lk-add">Add a person</button></div>
      <p class="form-error" id="lk-to-error" role="alert"></p>
      <label class="check"><input type="checkbox" id="lk-fixed"> <span>Who receives can never change. Without this, that person can give their place to another address.</span></label>

      <fieldset class="pk-cost" id="lk-cost" hidden><legend>What it costs</legend><p class="lk-free" id="lk-free" hidden></p><div class="pk-ways" id="lk-ways"></div><p class="small muted" id="lk-holder" hidden></p></fieldset>
      <p class="form-error" id="lk-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit" id="lk-check">Check before locking</button>
    </form>

    <div id="lk-review" hidden>
      <p class="eyebrow">Review</p>
      <h3>Read this before you sign</h3>
      <dl class="summary" id="lk-summary"></dl>
      <ul class="checks" id="lk-checks"></ul>
      <form id="lk-sign" novalidate>
        <label class="check"><input type="checkbox" id="lk-accept"> <span>I understand that nobody can take these tokens out before their date, neither me nor Fort Wallet, and that this contract is new: it was tested and reviewed by an AI, not by an independent company.</span></label>
        ${mode === 'in' ? '<label class="field" for="password"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>' : ''}
        <p class="form-error" id="lk-sign-error" role="alert"></p>
        <div class="cta-row"><button class="btn btn-safe" type="submit" id="lk-go">Lock them</button><button class="btn btn-neutral" type="button" id="lk-edit">Edit</button></div>
      </form>
    </div>
    <div id="lk-work" hidden><ul class="checks" id="lk-steps"></ul><p class="small muted">Keep this page open. It takes a few seconds.</p></div>
    <div class="lk-done" id="lk-done" hidden>
      <span class="lk-done-ic" aria-hidden="true">${NAV.icon('lock')}</span>
      <h3>They are locked</h3>
      <p>This page proves it. Anyone can open it, without an account.</p>
      <div id="lk-links"></div>
      <button class="btn-link" type="button" id="lk-again">Lock something else</button>
    </div>
  </article>`;
const lockNotes =
  () => `<article class="note-box small lk-notes"><p><strong>What a lock proves, and what it does not.</strong> It proves that these tokens cannot move before their date. It does not prove that the creator has no other tokens in other wallets, nor that this token is worth something: it can lose all its value while it is locked.</p>
    <p>There is no owner, no pause and no way out in this contract, not even for us. If you choose the wrong date, nobody can help. Start with a small amount.</p>
    <p>Do not lock a token whose balance changes by itself (stETH, aTokens, Ampleforth): what it earns would stay in the contract for good. The positions of Uniswap V3 and V4 cannot be locked here yet; the liquidity tokens of V2 can. Solana is coming.</p></article>`;
P.locks = () => ({
  title: 'Token locker · Fort Wallet',
  area: 'app',
  current: '/app/locks',
  scripts: ['/vendor/ethers.umd.min.js', '/vendor/qrcode.js', '/js/paylink.js', '/js/pocketlib.js', '/js/locklib.js', '/js/locks.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow lk" id="lk-root" data-mode="in">
  <p class="eyebrow">Token locker</p>
  <h1>Lock tokens, and prove it</h1>
  <p class="muted">A contract keeps your tokens until the day you choose. Nobody can take them out before, and anyone can check it. It works with the wallet chosen at the top of the page: your main one, or the wallet of a project that you imported.</p>
  <p class="muted" id="lk-wait0">Loading…</p>
  <section id="lk-own" hidden><h2>Your locks</h2><ul class="lk-list" id="lk-list"></ul></section>
  <p class="note-box small" id="lk-closed" hidden></p>
  ${lockForm('in')}
  <article class="card" id="lk-ways-in" hidden><h2>Your tokens are in another wallet?</h2><p class="muted">You do not have to give us its key. Send the tokens to this wallet and lock them from here, for any address you like. Or lock them straight from your usual wallet.</p><div class="cta-row"><a class="btn btn-neutral" href="/lock/new">Lock with my usual wallet</a><a class="btn btn-ghost" href="/app/wallets#import">Import a wallet</a></div></article>
  ${lockNotes()}
</div></section>`,
});
P.locknew = () => ({
  title: 'Lock tokens with your usual wallet · Fort Wallet',
  current: '/lock',
  image: 'lock.png',
  scripts: ['/vendor/ethers.umd.min.js', '/vendor/qrcode.js', '/js/paylink.js', '/js/pocketlib.js', '/js/locklib.js', '/js/locks.js'],
  description: 'Lock tokens until a date, or let them go little by little, with MetaMask, Rabby or any other wallet. No account.',
  body: `
<section class="wrap narrow sc-page lk" id="lk-root" data-mode="out">
  <p class="eyebrow">Token locker</p>
  <h1>Lock tokens with your usual wallet</h1>
  <p class="lede">MetaMask, Rabby or another one. No account, and your keys stay where they are: your wallet asks you before each signature.</p>
  <article class="card" id="lk-connect">
    <h2>Connect your wallet</h2>
    <div class="lk-wallets" id="lk-wallets"></div>
    <div id="lk-none" hidden><p class="muted">No wallet was found in this browser. On a phone, open this page inside the browser of your wallet app. On a computer, install its extension, then reload.</p><div class="cta-row"><a class="btn btn-neutral" id="lk-metamask" rel="noopener noreferrer">Open in MetaMask</a><a class="btn btn-ghost" href="/app/locks">Use Fort Wallet</a></div></div>
    <p class="form-error" id="lk-connect-error" role="alert"></p>
    <p class="small muted">Check that the address of this site is <strong translate="no">www.fortwallet.app</strong>. This page never asks for your words or your key.</p>
  </article>
  <p class="note-box small lk-with" id="lk-with" hidden><span>Connected:</span> <strong class="mono" id="lk-with-a" translate="no"></strong> <button type="button" class="btn-link" id="lk-leave">Change</button></p>
  <section id="lk-own" hidden><h2>The locks of this wallet</h2><ul class="lk-list" id="lk-list"></ul></section>
  <p class="note-box small" id="lk-closed" hidden></p>
  ${lockForm('out')}
  ${lockNotes()}
</section>`,
});
// the first page of the locker, for anyone: what it does, and the locks of a token
P.lockfind = (user = null) => ({
  title: 'Token locker: lock tokens, and prove it · Fort Wallet',
  current: '/lock',
  image: 'lock.png',
  scripts: ['/js/locklib.js', '/js/lockfind.js'],
  description:
    'Lock tokens until a date, or let them go little by little. A public page proves it. Nobody can take them out before, not even us.',
  body: `
<section class="wrap narrow sc-page lk" id="lf-root">
  <p class="eyebrow">Token locker</p>
  <h1>Lock tokens, and prove it</h1>
  <p class="lede">A contract keeps them until the day you choose: one year, ten years, or little by little for a team. A public page proves it. Nobody can take them out before, not even us.</p>
  <div class="cta-row lk-cta"><a class="btn btn-safe" href="${user ? '/app/locks' : '/lock/new'}">Lock tokens</a>${user ? '<a class="btn btn-neutral" href="/lock/new">With my usual wallet</a>' : '<a class="btn btn-neutral" href="/login?next=locks">With Fort Wallet</a>'}</div>
  ${lockUsd() ? `<p class="small muted lk-price"><span>${nt(`$${lockUsd()}`)} <span>for a lock, paid once.</span></span> ${lockHolder()}</p>` : ''}
  <article class="card"><h2>Is a token really locked?</h2><p class="muted">Paste its address: every lock made here, with its dates, read on the blockchain.</p>
    <form class="sc-form" id="lf-form" novalidate><div class="sc-row"><label class="sr-only" for="lf-address">Address of the token</label><input id="lf-address" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="400" placeholder="0x…"><button class="btn btn-safe" type="submit" id="lf-go">Look</button></div></form>
    <p class="form-error" id="lf-error" role="alert"></p>
    <div id="lf-result" hidden></div></article>
  <div class="lk-why3"><article><h3>No way out</h3><p>The contract has no owner, no pause and no emergency exit. A date can be moved later, never sooner.</p></article><article><h3>For a team</h3><p>A wait, then a part each month, for up to 30 people in one signature.</p></article><article><h3>Proof, not words</h3><p>Each lock has its page: the amount, its share of all the tokens, the dates and who receives.</p></article></div>
  ${lockNotes()}
</section>`,
});
/** the page of one lock. seen: what lib/locks.js knows of it at once, for the title of a shared link */
P.lockpage = (seen = null) => {
  const t = seen && seen.token;
  const L = require('../public/js/locklib');
  const n = t ? Number(BigInt(seen.lock.amount) / 10n ** BigInt(Math.max(0, t.decimals))) : 0;
  const share = t && t.supply ? L.share(seen.lock.amount, t.supply) : null;
  const day = seen
    ? new Date(seen.lock.until * 1000).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
    : '';
  const name = t && !t.ad ? t.symbol : 'Tokens';
  return {
    title: seen ? `${t ? `${n.toLocaleString('en-US')} ` : ''}${name} locked until ${day} · Fort Wallet` : 'A lock · Fort Wallet',
    current: seen ? `/lock/${seen.n}` : '/lock',
    image: 'lock.png',
    picture: seen ? `/lock/${seen.n}/card.png` : null,
    scripts: ['/vendor/qrcode.js', '/js/paylink.js', '/js/locklib.js', '/js/lock.js'],
    description: seen
      ? `${share ? `${share} of all the tokens that exist. ` : ''}Nobody can take them out before their date. Check it on the blockchain.`
      : 'Tokens kept by a contract until a date.',
    body: `
<section class="wrap narrow sc-page lk lk-proof" id="lp-root" data-n="${seen ? seen.n : ''}">
  <div data-lp="wait"><p class="muted">Reading the blockchain…</p></div>
  <div data-lp="none" hidden><h1>There is no lock with this number</h1><p class="muted">Copy the link once more, or look for the token by its address.</p><a class="btn btn-neutral" href="/lock">Look for a token</a></div>
  <div data-lp="on" hidden>
    <p class="eyebrow"><span id="lp-why"></span> <span id="lp-net" translate="no"></span></p>
    <h1 class="lp-title"><span id="lp-amount" translate="no"></span></h1>
    <p class="lede" id="lp-share"></p>
    <article class="card lp-main"><div class="lp-ring" id="lp-ring"></div><div class="lp-state"><span class="stamp" id="lp-badge"></span><div id="lp-lines"></div><p class="small muted" id="lp-worth" hidden></p></div></article>
    <p class="risk-box small" id="lp-careful" hidden></p>
    <article class="card" id="lp-curve-box" hidden><h2>How they leave</h2><figure class="lk-curve"><div id="lp-curve"></div></figure><ul class="lk-next" id="lp-next"></ul></article>
    <article class="card"><h2>Check it yourself</h2><dl class="sw-details" id="lp-facts"></dl><div class="cta-row"><a class="btn btn-neutral btn-sm" id="lp-contract" target="_blank" rel="noopener noreferrer" hidden>The contract</a><a class="btn btn-ghost btn-sm" id="lp-tx" target="_blank" rel="noopener noreferrer" hidden>The transaction that locked them</a><a class="btn btn-ghost btn-sm" id="lp-token" target="_blank" rel="noopener noreferrer" hidden>The token</a></div>
      <p class="small muted">On the explorer, open "Read contract", then <span class="mono" translate="no">get</span>, and type <strong class="mono" id="lp-id" translate="no"></strong>: the same amount and the same dates, without us.</p></article>
    <article class="card" id="lp-risk" hidden><h2>What the creator can still do</h2><ul class="lk-risks" id="lp-risks"></ul></article>
    <article class="card" id="lp-others" hidden><h2>The other locks of this token</h2><ul class="lk-list" id="lp-list"></ul></article>
    <div class="cta-row lp-share"><button type="button" class="btn btn-safe" id="lp-x">Share it on X</button><button type="button" class="btn btn-neutral" id="lp-copy">Copy the link</button><button type="button" class="btn btn-ghost" id="lp-image">Save the picture</button></div>
    <article class="note-box small"><p><strong>What this does not prove.</strong> The creator can have more of these tokens in other wallets, and a locked token can lose all its value. Fort Wallet does not know the people behind it, and does not recommend it.</p></article>
    <p class="small muted center lp-foot"><a href="/lock">Lock your own tokens</a> · <a href="/check" id="lp-check">Is this token a trap?</a></p>
  </div>
</section>`,
  };
};

// crypto news, live (lib/news.js): in the wallet, and for anyone
const newsLine = (href) =>
  newsOn()
    ? `<a class="nw-strip" id="nw-strip" href="${href}" hidden><span class="nw-live" translate="no">Live</span><span class="nw-win"><span class="nw-roll" id="nw-roll"></span></span></a>`
    : '';
const newsBody = () => `
  <div class="nw-wall" id="nw-wall">
    <div class="nw-bar"><span class="nw-live" translate="no">Live</span><span class="nw-clock" id="nw-clock" translate="no"></span><span class="nw-last small muted" id="nw-last"></span><span class="nw-keys"><button type="button" id="nw-play" aria-pressed="true">Pause</button><button type="button" id="nw-full" class="nw-ico" aria-label="Full screen" title="Full screen" hidden><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg></button></span></div>
    <div class="nw-tape" id="nw-tape" hidden></div>
    <div class="nw-screen" id="nw-screen" tabindex="0" role="log" aria-live="off" aria-label="Crypto news"><ol class="nw-list" id="nw-list"></ol></div>
  </div>
  <div class="nw-chips" role="group" aria-label="Choose a subject"><button type="button" data-tag="" aria-pressed="true">All</button><button type="button" data-coin="BTC" aria-pressed="false" translate="no">Bitcoin</button><button type="button" data-coin="ETH" aria-pressed="false" translate="no">Ethereum</button><button type="button" data-coin="SOL" aria-pressed="false" translate="no">Solana</button><button type="button" data-tag="stable" aria-pressed="false">Stablecoins</button><button type="button" data-tag="markets" aria-pressed="false">Markets</button><button type="button" data-tag="rules" aria-pressed="false">Law</button><button type="button" data-tag="hacks" aria-pressed="false">Hacks</button><button type="button" data-tag="whales" aria-pressed="false">Whales</button></div>
  <p class="small muted" id="nw-state" role="status"></p>
  <article class="note-box small"><p><strong>Where it comes from.</strong> These are the first lines of what these channels publish on Telegram, in English. Their words are theirs: Fort Wallet does not write, check or recommend them. A robot keeps what is about crypto and leaves out advertising, contests and messages that hold an address. None of it is advice, and a channel can be hacked: never send money because of a message.</p><ul class="nw-sources" id="nw-from"></ul></article>`;
P.news = () => ({
  title: 'Crypto news, live · Fort Wallet',
  area: 'app',
  current: '/app/news',
  scripts: ['/js/news.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow nw" id="nw-root">
  <p class="eyebrow">News</p>
  <h1>Crypto news, live</h1>
  <p class="muted">What the official channels say, crypto only, as soon as they say it. It goes by itself: touch it to stop it. After 72 hours, a message is gone.</p>${newsBody()}
</div></section>`,
});
P.newspage = () => ({
  title: 'Crypto news, live · Fort Wallet',
  current: '/news',
  image: 'news.png',
  scripts: ['/js/news.js'],
  description: 'What the official channels of Telegram say about crypto, live, on one screen. No advertising, no account.',
  body: `
<section class="wrap narrow sc-page nw" id="nw-root">
  <p class="eyebrow">News</p>
  <h1>Crypto news, live</h1>
  <p class="lede">What the official channels say, crypto only, as soon as they say it. No advertising, no account.</p>${newsBody()}
  <p class="small muted center"><a href="/signup">Open a wallet</a> · <a href="/check">Is this token a trap?</a> · <a href="/score">Wallet test</a></p>
</section>`,
});
// what any wallet gained on the tokens it bought (lib/track.js): in the wallet, and for anyone
const trackBody = (mode, seen = null) => `
  <form class="sc-form" id="tr-form"${mode === 'in' ? ' data-door="track" data-look' : ''} novalidate><div class="sc-row"><label class="sr-only" for="tr-address">Address of a wallet</label><input id="tr-address" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="400" placeholder="0x…"><button class="btn btn-safe" type="submit" id="tr-go">Look</button></div></form>
  <p class="form-error" id="tr-error" role="alert"></p>
  ${mode === 'in' ? '<div class="tr-chips" hidden><p class="small muted">Your wallets</p><div class="lk-chips" id="tr-mine"></div></div><div class="tr-chips" hidden><p class="small muted">Wallets you follow</p><div class="lk-chips" id="tr-follows"></div></div>' : ''}
  <div class="tr-days" role="group" aria-label="Over how long"><button type="button" data-days="1" aria-pressed="false">24 hours</button><button type="button" data-days="7" aria-pressed="true">7 days</button><button type="button" data-days="30" aria-pressed="false">30 days</button></div>
  <div class="tr-wait" id="tr-wait" hidden><span></span><span></span><span></span><span></span><span></span><span></span><span></span><p class="muted">Reading the blockchains…</p></div>
  <article class="card tr-card" id="tr-result" hidden>
    <p class="tr-top"><strong id="tr-name" translate="no" hidden></strong> <span class="mono small small-addr" id="tr-who" translate="no"></span></p>
    <p class="tr-big"><span id="tr-sum" translate="no"></span> <span class="tr-pct" id="tr-pct" translate="no"></span></p>
    <p class="muted" id="tr-sub"></p>
    <div class="tr-sky-box" id="tr-sky"></div>
    <dl class="tr-stats" id="tr-stats"><div><dt>Tokens bought</dt><dd id="tr-n" translate="no"></dd></div><div><dt>In profit</dt><dd id="tr-up" translate="no"></dd></div><div><dt>Still in tokens</dt><dd id="tr-held" translate="no"></dd></div></dl>
    <section id="tr-best-box" hidden><div class="tr-head"><h2>Best buys</h2><div class="tr-sorts" id="tr-sorts"><button type="button" data-sort="gain" aria-pressed="true" translate="no">$</button><button type="button" data-sort="pct" aria-pressed="false" translate="no">%</button></div></div><ol class="tr-list" id="tr-best"></ol></section>
    <details class="tr-worst" id="tr-worst-box" hidden><summary>The ones that lost</summary><ol class="tr-list" id="tr-worst"></ol></details>
    <ul class="note-list small" id="tr-notes" hidden></ul>
    <div class="cta-row">${mode === 'in' ? '<button type="button" class="btn btn-safe" id="tr-follow" hidden>Follow this wallet</button>' : ''}<button type="button" class="btn ${mode === 'in' ? 'btn-neutral' : 'btn-safe'}" id="tr-share">Share it on X</button><button type="button" class="btn btn-ghost" id="tr-copy">Copy the link</button></div>
    ${mode === 'in' ? '<form class="tr-name-form" id="tr-name-form" hidden novalidate><label class="field" for="tr-name-in"><span>A name, that you alone see</span><input id="tr-name-in" type="text" maxlength="24" autocomplete="off"></label><button class="btn btn-safe btn-sm" type="submit">Follow</button></form>' : ''}
    <p class="small muted">The shared link shows the address of the wallet.</p>
  </article>
  <article class="note-box small"><p><strong>What is counted.</strong> The tokens bought in this period: what they cost, what their sale brought back, and what is left at the price that the market would really pay. A small pool cannot buy a large bag, so a paper fortune counts for little here.</p>
    <p>Not counted: the tokens bought before, or received without paying, the network fees, and the price of the coins themselves (ETH, SOL, BNB). An exchange across two networks is not seen as a purchase. This is information, not advice: someone can make a wallet look good to sell you a token.</p></article>${
      mode === 'out'
        ? `
  <p class="small muted center"><a href="/signup">Open a wallet</a> · <a href="/check">Is this token a trap?</a> · <a href="/score">Wallet test</a></p>`
        : ''
    }`;
P.tracker = () => ({
  title: 'Wallet tracker · Fort Wallet',
  area: 'app',
  current: '/app/tracker',
  scripts: ['/js/tracker.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow tr" id="tr-root" data-mode="in" data-trade="${has().trade ? 1 : 0}">
  <p class="eyebrow">Wallet tracker</p>
  <h1>What did this wallet gain?</h1>
  <p class="muted">Paste the address of any wallet: what it gained or lost on the tokens it bought, and its best buys. All of it is public on the blockchain.</p>${trackBody('in')}
  <p class="small muted center"><a href="/app/pnl">Your trades in Fort Wallet, since the first one</a></p>
</div></section>`,
});
/** the same for anyone. seen: { address, days, title, line } for a shared link */
P.trackpage = (seen = null) => ({
  title: seen && seen.title ? `${seen.title} · Fort Wallet` : 'What did this wallet gain? · Fort Wallet',
  current: seen ? `/pnl/${seen.address}` : '/pnl',
  image: 'pnl.png',
  picture: seen && seen.title ? `/pnl/${seen.address}/card.png${seen.days === 7 ? '' : `?days=${seen.days}`}` : null,
  scripts: ['/js/tracker.js'],
  description:
    (seen && seen.line) ||
    'Paste the address of any wallet: what it gained or lost on the tokens it bought in the last 7 days, and its best buys. No account.',
  body: `
<section class="wrap narrow sc-page tr" id="tr-root" data-mode="out"${seen ? ` data-address="${esc(seen.address)}" data-days="${seen.days}"` : ''}>
  <p class="eyebrow">Wallet tracker</p>
  <h1>What did this wallet gain?</h1>
  <p class="lede">Paste the address of any wallet: what it gained or lost on the tokens it bought, and its best buys. No account.</p>${trackBody('out')}
</section>`,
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
    ${amount({ id: 'rq-amount', label: 'Amount', labelId: 'rq-amount-label', ph: '20', pick: '<select id="rq-unit" aria-label="In"><option value="USD">Dollars</option><option value="ETH">ETH</option><option value="SOL">SOL</option><option value="BTC">BTC</option><option value="BNB">BNB</option><option value="POL">POL</option></select>' })}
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

/** the form of a pocket to claim from (lib/claims.js, public/js/claims.js) */
const claimForm = () => `<article class="card" id="cl-new" data-door="pocket" hidden><div id="cl-root">
    <h2>Open a pocket to claim from</h2>
    <p class="muted">You put a coin or a token in it, and you fix the most that one wallet can take. Whoever comes first claims it, and pays the network fee.</p>
    <p class="small muted" id="cl-test" hidden></p>
    <form id="cl-form" novalidate>
      <div class="two-fields">
        <label class="field" for="cl-net"><span>Network</span><select id="cl-net"></select></label>
        <label class="field" for="cl-money"><span>Coin or token of your wallet</span><select id="cl-money"></select></label>
      </div>
      <p class="note-box small" id="cl-nothing" hidden>There is nothing in this wallet on this network yet.</p>
      <div id="cl-fields">
      ${amount({ id: 'cl-amount', label: 'What you put in', unitId: 'cl-unit', worth: true, pct: [10, 25, 50, 100] })}
      ${amount({ id: 'cl-most', label: 'The most that one wallet can take', unitId: 'cl-unit2', small: true })}
      <p class="small muted" id="cl-sum"></p>

      <fieldset class="seg pk-kinds"><legend>Who can claim</legend>
        <label><input type="radio" name="cl-who" value="link" checked><span><strong>Only with my link</strong><small>You send it to the people you want</small></span></label>
        <label><input type="radio" name="cl-who" value="all"><span><strong>Everyone</strong><small>From any wallet, robots included</small></span></label>
      </fieldset>
      <details class="pk-more" id="cl-hold-box"><summary>Only for those who hold a token</summary>
        <label class="field" for="cl-hold"><span>Address of the token that they must hold</span><input id="cl-hold" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0x…"></label>
        <p class="small muted" id="cl-hold-say" role="status"></p>
        ${amount({ id: 'cl-atleast', label: 'How much of it, at least', unitId: 'cl-unit3', small: true })}
      </details>
      <div class="two-fields">
        <label class="field" for="cl-from"><span>When does it start?</span><select id="cl-from"><option value="now">As soon as it is open</option><option value="date">On a day that I choose</option></select></label>
        <label class="field" for="cl-back"><span>When can you take back what is left?</span><select id="cl-back"><option value="0">At any time</option><option value="7">In 7 days at the earliest</option><option value="30">In 30 days at the earliest</option><option value="90">In 90 days at the earliest</option></select></label>
      </div>
      <label class="field" for="cl-date" id="cl-date-row" hidden><span>Day and time</span><input id="cl-date" type="datetime-local"></label>

      <fieldset class="pk-cost" id="cl-cost" hidden>
        <legend>What it costs to open</legend>
        <p class="small muted">Paid once to Fort Wallet, when the pocket opens. Then 0.25% of each claim, taken from it.</p>
        <div class="pk-ways" id="cl-ways"></div>
        <p class="small muted" id="cl-have"></p>
      </fieldset>

      <label class="field" for="cl-name"><span>Your name, as they know you</span><input id="cl-name" autocomplete="off" maxlength="30"></label>
      <label class="field" for="cl-text"><span>What is it for? (optional)</span><input id="cl-text" autocomplete="off" maxlength="80" placeholder="Thank you for being early"></label>
      <p class="form-error" id="cl-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit" id="cl-check">Check before opening</button>
      </div>
    </form>
    <div id="cl-review" hidden>
      <h3>Read this before you sign</h3>
      <dl class="summary">
        <div><dt>You put in</dt><dd id="cr-put"></dd></div>
        <div><dt>The most for one wallet</dt><dd id="cr-most"></dd></div>
        <div><dt>Who can claim</dt><dd id="cr-who"></dd></div>
        <div id="cr-hold-row" hidden><dt>They must hold</dt><dd id="cr-hold" translate="no"></dd></div>
        <div><dt>It starts</dt><dd id="cr-from"></dd></div>
        <div id="cr-cost-row" hidden><dt>Price of the opening</dt><dd><span id="cr-cost"></span><span class="small muted pr-to"><span>To Fort Wallet:</span> <span class="mono" id="cr-to" translate="no"></span></span></dd></div>
        <div><dt>Network</dt><dd id="cr-net"></dd></div>
        <div><dt>You can take back what is left</dt><dd id="cr-back"></dd></div>
        <div><dt>Your network fee (estimate)</dt><dd id="cr-fee"></dd></div>
      </dl>
      <ul class="checks" id="cr-checks"></ul>
      <form id="cl-sign" novalidate>
        <label class="field" for="cl-pass"><span>Password</span><input id="cl-pass" type="password" autocomplete="current-password"></label>
        <p class="form-error" id="cl-sign-error" role="alert"></p>
        <div class="cta-row"><button class="btn btn-safe" type="submit" id="cl-go">Open the pocket</button><button class="btn btn-neutral" type="button" id="cl-edit">Edit</button></div>
      </form>
    </div>
    <div id="cl-work" hidden><ul class="checks" id="cl-steps"></ul><p class="small muted">Keep this page open. It takes a few seconds.</p></div>
    <div id="cl-done" hidden>
      <h3>Your pocket is open</h3>
      <p id="cl-link-note"></p>
      <div id="cl-link"></div>
      <button class="btn-link" type="button" id="cl-again">Open another pocket</button>
    </div>
  </div></article>`;
// shared pockets (lib/pockets.js, evm/src/FortPocket.sol)
P.pockets = () => ({
  title: 'Shared pockets · Fort Wallet',
  area: 'app',
  current: '/app/pockets',
  scripts: [
    '/vendor/ethers.umd.min.js',
    '/vendor/qrcode.js',
    '/js/paylink.js',
    '/js/solana-lite.js',
    '/js/pocketsol.js',
    '/js/alike.js',
    ...(listOn() ? ['/js/pocketlib.js', '/js/pockets.js'] : []),
    ...(claimOn() ? ['/js/claimlib.js', '/js/claims.js'] : []),
  ],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="pk-root">
  ${NAV.moveTabs(has(), '/app/pockets')}
  <p class="eyebrow">Shared pockets</p>
  <h1>Money set aside for several wallets</h1>
  <p class="muted">Someone puts money in a contract. Either they name the wallets that can take some, or the first who come take their share. Each wallet has a maximum, fixed for good. Any coin or token of your wallet can go in.</p>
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

  ${
    claimOn()
      ? `<section id="cl-own" hidden><h2>Your pockets to claim from</h2><ul class="pk-list" id="cl-mine"></ul></section>
  <section id="cl-seen" hidden><h2>Where you claimed</h2><ul class="pk-list" id="cl-came"></ul></section>`
      : ''
  }

  ${claimOn() ? `<fieldset class="seg pk-kinds" id="pk-kinds" hidden><legend>Open a pocket</legend>${listOn() ? '<label><input type="radio" name="pk-kind" value="list" checked><span><strong>For the wallets I choose</strong><small>A list, and a maximum for each</small></span></label>' : ''}<label><input type="radio" name="pk-kind" value="claim"${listOn() ? '' : ' checked'}><span><strong>For the first who come</strong><small>They claim it, one share each</small></span></label></fieldset>` : ''}

  <article class="card" id="pk-new" data-door="pocket" hidden>
    <h2>Open a pocket</h2>
    <p class="small muted" id="pk-test" hidden></p>
    <form id="pk-form" novalidate>
      <div class="two-fields">
        <label class="field" for="pk-net"><span>Network</span><select id="pk-net"></select></label>
        <label class="field" for="pk-money"><span>Money</span><select id="pk-money"></select></label>
      </div>
      <p class="small muted" id="pk-none" hidden></p>
      <h3>Who can take money</h3>
      <p class="small muted">Write the address of each wallet, and the most it can take in all. Its owner takes the money on this page, with the main wallet of their account or with one they imported. Never write an address at an exchange: nobody could take that money.</p>
      <ul class="pk-rows" id="pk-rows"></ul>
      <div class="cta-row pk-tools"><button type="button" class="btn btn-neutral btn-sm" id="pk-add">Add a wallet</button><button type="button" class="btn btn-ghost btn-sm" id="pk-paste-open">Paste a list</button></div>
      <div id="pk-paste-box" hidden>
        <label class="field" for="pk-paste"><span>One wallet per line: its address, the most it can take, a name if you like</span><textarea id="pk-paste" rows="4" autocomplete="off" spellcheck="false" placeholder="0x…  20  Marie"></textarea></label>
        <button type="button" class="btn btn-neutral btn-sm" id="pk-paste-go">Add these wallets</button>
      </div>
      <div class="own-row" id="pk-known" hidden><span class="small muted">People and wallets you know:</span> <span id="pk-known-list"></span></div>
      ${amount({ id: 'pk-same', label: 'The same maximum for all (optional)', unitId: 'pk-unit2', small: true })}

      <h3>The money</h3>
      ${amount({ id: 'pk-amount', label: 'What you put in', labelId: 'pk-amount-label', unitId: 'pk-unit', worth: true })}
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
  ${claimOn() ? claimForm() : ''}
  <details class="pk-more" id="pk-signed" hidden><summary id="pk-signed-when"></summary><pre class="pk-signed-text" id="pk-signed-text" translate="no"></pre><p class="small muted">Signature: <span class="mono small-addr" id="pk-signature" translate="no"></span></p></details>
</div></section>`,
});

// the page of a pocket to claim from (lib/claims.js), for anybody: public/js/claim.js
P.claim = (o = {}) => ({
  title: 'Claim your share · Fort Wallet',
  ...(o && o.user ? { area: 'app' } : {}),
  current: '/claim',
  noindex: true,
  scripts: [
    '/vendor/ethers.umd.min.js',
    '/vendor/qrcode.js',
    '/js/paylink.js',
    '/js/solana-lite.js',
    '/js/pocketsol.js',
    '/js/claimlib.js',
    '/js/claim.js',
  ],
  body: `
<section class="${o && o.user ? 'app-wrap' : 'auth'}"><div class="${o && o.user ? 'wrap narrow' : 'auth-card pay-card'} cl-page">
  <div data-cl="wait"><p class="muted">Loading…</p></div>
  <div data-cl="on" hidden>
    <p class="eyebrow">First come, first served</p>
    <h1><span id="cp-name" translate="no"></span> <span>left something for you</span></h1>
    <p class="py-note" id="cp-note" translate="no" hidden></p>
    <p class="risk-box small" id="cp-reported" hidden>Several people reported this pocket. Never pay anything to claim from it.</p>
    <div class="card cl-main">
      <p class="cl-coin" id="cp-coin" translate="no"></p>
      <p class="cl-big" id="cp-most" translate="no"></p><p class="muted cl-usd" id="cp-usd" translate="no"></p>
      <div class="cl-bar" aria-hidden="true"><i id="cp-bar"></i></div>
      <p class="cl-line small"><span id="cp-people"></span><strong id="cp-left"></strong></p>
      <p class="note-box" id="cp-say" role="status" hidden></p>
      <div class="cl-done" id="cp-done" hidden><strong>Claimed</strong><p id="cp-done-text"></p><a class="btn btn-neutral btn-sm" href="/app">See my wallet</a></div>
      <form id="cp-form" novalidate><div id="cp-in" hidden>
        <label class="field" for="cp-pass"><span>Password</span><input id="cp-pass" type="password" autocomplete="current-password"></label>
        <p class="form-error" id="cp-error" role="alert"></p>
        <button class="btn btn-safe btn-block" type="submit" id="cp-go">Claim</button>
        <p class="small muted"><span id="cp-fee"></span> <span>It arrives in</span> <span class="mono" id="cp-who" translate="no"></span></p>
      </div></form>
      <div id="cp-out" hidden>
        <a class="btn btn-safe btn-block" id="cp-signup" href="/signup">Open a wallet and claim</a>
        <p class="small muted center">It is free, and takes a minute. <a id="cp-login" href="/login">I already have one</a></p>
      </div>
      <div id="cp-any" hidden><details class="pk-more"><summary>With another wallet (MetaMask, Rabby…)</summary><p class="small" id="cp-any-text"></p><div class="rq-link"><div class="qr" id="cp-any-qr"></div><p class="mono small rq-url" id="cp-any-address" translate="no"></p><button type="button" class="btn btn-neutral btn-sm" id="cp-copy">Copy the address</button></div></details></div>
      <div id="cp-back" hidden><p class="small">Your claim kept a small deposit of SOL on Solana. This pocket is closed: you can take it back.</p><label class="field" for="cp-back-pass"><span>Password</span><input id="cp-back-pass" type="password" autocomplete="current-password"></label><p class="form-error" id="cp-back-error" role="alert"></p><button type="button" class="btn btn-neutral btn-sm" id="cp-back-go">Take back my deposit</button></div>
      <p class="small muted" id="cp-mine" hidden>You opened this pocket. <a href="/app/pockets#claim">Manage it</a></p>
    </div>
    <details class="pk-more"><summary>About this pocket</summary><dl class="sw-details">
      <div><dt>Network</dt><dd id="cp-net"></dd></div>
      <div id="cp-hold-row" hidden><dt>You must hold</dt><dd id="cp-hold" translate="no"></dd></div>
      <div><dt>For Fort Wallet, out of a full share</dt><dd><span id="cp-part" translate="no"></span> (0.25%)</dd></div>
      <div><dt>Opened by</dt><dd class="mono small-addr" id="cp-owner" translate="no"></dd></div>
      <div><dt>Contract</dt><dd class="mono small-addr" id="cp-address" translate="no"></dd></div>
    </dl><p class="small"><a id="cp-explorer" href="#" target="_blank" rel="noopener noreferrer">See it on the blockchain</a> · <button type="button" class="btn-link" id="cp-report">Report it</button></p></details>
    <div class="pk-beta" id="cp-test" hidden><span class="stamp stamp-warn">Test version</span> <p>The contract is new. You only risk the network fee of your claim.</p></div>
    <div class="note-box small py-care"><p><strong>Do you know this person?</strong> They typed their name and their message themselves. Claiming never asks for a payment, for your 12 words or for your private key. A token that nobody buys is worth nothing: do not pay to receive it.</p></div>
  </div>
  <div data-cl="over" hidden><h1 id="cp-over-title"></h1><p class="muted" id="cp-over-text"></p><p><a class="btn btn-neutral" href="/">Fort Wallet</a></p></div>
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

// our swap fees, shared with the people who bring others (lib/rewards.js). js/rewards.js fills it
P.rewards = () => ({
  title: 'Share our fees · Fort Wallet',
  area: 'app',
  current: '/app/rewards',
  scripts: ['/js/rewards.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="rw-root">
  <p class="eyebrow">Share our fees</p>
  <h1>Bring people, get paid</h1>
  <p class="muted">Each week, 80% of the Fort Wallet fee on swaps goes to the people who bring others. You receive digital dollars, straight in your wallet.</p>
  <p class="form-error" id="rw-error" role="alert"></p>
  <p class="note-box" id="rw-off" hidden>This is not open yet.</p>

  <article class="card star star-earn rw-main" id="rw-main" hidden>
    <p class="label" id="rw-main-label">Your part of this week, so far</p>
    <p class="pf-total" id="rw-mine">…</p>
    <p class="muted" id="rw-state"></p>
    <div class="inv-bar" role="img" id="rw-bar"></div>
  </article>

  <article class="card" id="rw-invite" hidden>
    <h2>Your invite link</h2>
    <p class="small mono inv-link" id="rw-link" translate="no"></p>
    <div class="cta-row"><button type="button" class="btn btn-safe btn-sm" data-copy="#rw-link">Copy my invite link</button><button type="button" class="btn btn-neutral btn-sm" id="rw-share" hidden>Share</button></div>
    <p class="small muted">When you post your link, say that you can earn from it: the law of many countries asks for it. Never promise gains, and never write to people who did not ask.</p>
    <ul class="txs" id="rw-friends"></ul>
  </article>

  <article class="card" id="rw-week" hidden>
    <h2>This week</h2>
    <dl class="sw-details"><div><dt>In the pot so far</dt><dd id="rw-pot" translate="no"></dd></div><div><dt>People who share it</dt><dd id="rw-people" translate="no"></dd></div><div><dt>It ends on</dt><dd id="rw-end" translate="no"></dd></div></dl>
    <p class="small muted">An estimate: it moves until the end of the week, when every swap is confirmed.</p>
  </article>

  <article class="card" id="rw-boost" hidden>
    <h2>A larger part, with our token</h2>
    <p class="muted">Holding it makes the part of an active person larger. Alone, it earns nothing.</p>
    <ul class="rw-steps" id="rw-steps"></ul>
    <p class="small muted">Read when the week is closed, on Monday morning, in all the wallets of your account together, their Fort Vaults and your locks. You do not need this token to take part. It can lose all its value: never buy it only for this.</p>
  </article>

  <article class="card" id="rw-past" hidden>
    <h2>Past weeks</h2>
    <ul class="txs" id="rw-list"></ul>
    <p class="small muted" id="rw-waits" hidden></p>
  </article>

  <article class="card" id="rw-rules" hidden>
    <h2>The rules</h2>
    <ol class="steps">
      <li><strong>5 friends.</strong> Each one opened an account with your link and swapped $20 or more in all. An account opened from your own internet connection does not count.</li>
      <li><strong>What counts.</strong> The Fort Wallet fee of their swaps, when it is paid with the coin of a network or with a token of our short list. Your own swaps count too, unless someone active invited you: then they count for that person.</li>
      <li><strong>The most.</strong> You never receive more than the fees counted for you that week. What is left goes to the next week.</li>
      <li><strong>The payment.</strong> Made by hand after each week, in digital dollars. Amounts under $1 wait for the next one.</li>
    </ol>
    <p class="small muted">We can change or stop this at any time: the weeks already finished are paid. Accounts made to cheat are left out. This money can be taxed where you live.</p>
  </article>
</div></section>`,
});

// money that a contract lets go under conditions (lib/pacts.js). js/pacts.js fills it: one form for each type
P.pacts = () => ({
  title: 'Pacts · Fort Wallet',
  area: 'app',
  current: '/app/pacts',
  scripts: [
    '/vendor/ethers.umd.min.js',
    '/vendor/qrcode.js',
    '/js/paylink.js',
    '/js/pocketlib.js',
    '/js/pactlib.js',
    '/js/alike.js',
    '/js/pacts.js',
  ],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="pc-root">
  ${NAV.moveTabs(has(), '/app/pacts')}
  <p class="eyebrow">Pacts</p>
  <h1>Money that follows rules</h1>
  <p class="muted">You put money in a contract and choose the condition. When the condition is met, the money goes where the rules say. Nobody can change them, not even Fort Wallet, and anyone can check them on the blockchain.</p>
  <div class="pk-beta"><span class="stamp stamp-warn">Test version</span> <p>The contracts are new: use small amounts, never money that you cannot afford to lose.</p></div>
  <p class="muted" id="pc-wait">Loading…</p>

  <article class="card" id="pc-terms" hidden>
    <h2>Read this, then sign it</h2>
    <p class="muted">Before you open a pact, or act in one, read this text, tick the box and sign.</p>
    <ol class="pk-points" id="pc-points" translate="no"></ol>
    <form id="pc-terms-form" novalidate>
      <label class="check"><input type="checkbox" id="pc-accept"> <span id="pc-accept-text" translate="no"></span></label>
      <label class="field" for="pc-terms-pass"><span>Password</span><input id="pc-terms-pass" type="password" autocomplete="current-password"></label>
      <p class="form-error" id="pc-terms-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit" id="pc-terms-go">Sign with my wallet</button>
    </form>
    <p class="small muted">You do this once. Signing is free, and nothing is sent to the network. The text and your signature are kept with your account.</p>
  </article>

  <p class="note-box" id="pc-missing" hidden>This pact does not concern any of the wallets of your account. Is the right one in another app? <a href="/app/wallets#import">Import it here</a>, then come back to this page.</p>
  <section id="pc-for" hidden><h2>For you</h2><ul class="pk-list" id="pc-you"></ul></section>
  <section id="pc-own" hidden><h2>Pacts you opened</h2><ul class="pk-list" id="pc-mine"></ul></section>
  <p class="note-box small" id="pc-closed" hidden></p>

  <article class="card" id="pc-new" data-door="pact" hidden>
    <h2>Open a pact</h2>
    <p class="small muted" id="pc-test" hidden></p>
    <div class="pc-types" id="pc-types"></div>
    <form id="pc-form" novalidate hidden>
      <h3 class="pc-title" id="pc-form-title"></h3>
      <div class="two-fields">
        <label class="field" for="pc-net"><span>Network</span><select id="pc-net"></select></label>
        <label class="field" for="pc-money" id="pc-money-box"><span>Money</span><select id="pc-money"></select></label>
      </div>
      <div id="pc-fields"></div>
      <h3>For the others</h3>
      <label class="field" for="pc-name"><span>Your name, as they know you</span><input id="pc-name" autocomplete="off" maxlength="30"></label>
      <label class="field" for="pc-text"><span>What is it for? (optional)</span><input id="pc-text" autocomplete="off" maxlength="80"></label>
      <fieldset class="pk-cost" id="pc-cost" hidden>
        <legend>What it costs to open</legend>
        <p class="small muted">${pactPart() ? 'Paid once to Fort Wallet, when the pact opens. After that, each action costs the fee of the network, and two kinds of pacts keep 0.5% of what they pay: you read it before you sign.' : 'Paid once to Fort Wallet, when the pact opens. After that, each action only costs the fee of the network.'}</p>
        <div class="pk-ways" id="pc-ways"></div>
        <p class="small muted" id="pc-have"></p>
      </fieldset>
      <p class="form-error" id="pc-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit" id="pc-check">Check before opening</button>
    </form>

    <div id="pc-review" hidden>
      <p class="eyebrow">Review</p>
      <h3>Read this before you sign</h3>
      <dl class="summary" id="pc-summary"></dl>
      <ul class="checks" id="pc-checks"></ul>
      <form id="pc-sign" novalidate>
        <label class="field" for="password"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
        <p class="form-error" id="pc-sign-error" role="alert"></p>
        <div class="cta-row"><button class="btn btn-safe" type="submit" id="pc-go">Open the pact</button><button class="btn btn-neutral" type="button" id="pc-edit">Edit</button></div>
      </form>
    </div>
    <div id="pc-work" hidden><ul class="checks" id="pc-steps"></ul><p class="small muted">Keep this page open. It takes a few seconds.</p></div>
    <div id="pc-done" hidden>
      <h3>Your pact is open</h3>
      <p id="pc-done-text"></p>
      <div id="pc-link"></div>
      <button class="btn-link" type="button" id="pc-again">Open another pact</button>
    </div>
  </article>
  <details class="pk-more" id="pc-signed" hidden><summary>The text of the test version that you signed</summary><pre class="pk-signed-text" id="pc-signed-text" translate="no"></pre><p class="small muted">Signature: <span class="mono small-addr" id="pc-signature" translate="no"></span></p></details>
</div></section>`,
});

// the link of a pact, for someone who may not have an account
P.pact = () => ({
  title: 'A pact · Fort Wallet',
  current: '/pact',
  noindex: true,
  scripts: ['/js/pactlib.js', '/js/pact.js'],
  body: `
<section class="auth"><div class="auth-card pay-card">
  <div data-pc="wait"><p class="muted">Loading…</p></div>
  <div data-pc="on" hidden>
    <p class="eyebrow">A pact</p>
    <h1 id="pu-type"></h1>
    <p class="py-note" id="pu-title" translate="no" hidden></p>
    <p class="small muted"><span>Opened by</span> <span id="pu-name" translate="no"></span> · <span id="pu-net" translate="no"></span></p>
    <p class="risk-box small" id="pu-reported" hidden>Several people reported this pact. Read its rules with care, and do not trust the words of its owner.</p>
    <div id="pu-state" hidden><p><span id="pu-badge" class="stamp"></span></p><div id="pu-lines"></div><dl class="sw-details" id="pu-rules"></dl><a class="btn btn-ghost btn-sm" id="pu-check" target="_blank" rel="noopener noreferrer" hidden>Check it on the blockchain</a></div>
    <p id="pu-private" hidden>This person named you, or one of your wallets, in a contract. Log in to read its rules and to see what you can do.</p>
    <a class="btn btn-safe btn-block" id="pu-go" href="/login">Open it in Fort Wallet</a>
    <p class="small muted">No account yet? <a id="pu-new" href="/signup">Open one</a>: it is free, and takes a minute.</p>
    <div class="note-box small py-care"><p><strong>Do you know this person?</strong> They typed their name and their message themselves. Only the rules written in the contract count.</p><p>Fort Wallet never asks you for your words or your password, except on its own pages.</p></div>
  </div>
  <div data-pc="over" hidden><h1 id="pu-over-title"></h1><p class="muted" id="pu-over-text"></p><a class="btn btn-neutral btn-block" href="/">What is Fort Wallet?</a></div>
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
  scripts: [
    '/vendor/ethers.umd.min.js',
    '/js/solana-lite.js',
    '/js/bitcoin-lite.js',
    '/js/gaslesslib.js',
    '/js/coinpick.js',
    '/js/alike.js',
    '/js/send.js',
  ],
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
      <div class="sp"><p class="sp-lab" id="sp-lab">What do you send?</p>
        <button type="button" class="sp-b" id="sp-b" aria-haspopup="dialog" aria-labelledby="sp-lab sp-sym sp-net"><span class="sp-mark" id="sp-mark"></span><span class="sp-t"><strong id="sp-sym" translate="no">…</strong><span id="sp-net" translate="no"></span></span><span class="sp-v"><strong id="sp-bal" translate="no">…</strong><span id="sp-usd" translate="no"></span></span><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        <div class="sp-quick" id="sp-quick" role="group" aria-label="The other tokens that you hold" hidden></div>
        <span class="sp-under"><select id="network" aria-label="Network" tabindex="-1"></select></span></div>
      <label class="field" for="to"><span>Recipient address</span><input id="to" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" list="contacts" placeholder="0x… or Solana address"></label>
      <datalist id="contacts"></datalist>
      <div class="own-row" id="own-row" hidden><span class="small muted">Or one of your wallets:</span> <span id="own-list"></span></div>
      ${amount({ id: 'amount', label: 'Amount', pick: '<span class="sp-under"><select id="asset" aria-label="Asset" tabindex="-1"></select></span><button type="button" class="amt-unit sp-coin" id="sp-coin" aria-haspopup="dialog" translate="no"></button>', top: '<p id="balance-line">Balance: …</p>', worth: true, pct: [25, 50, 75], max: 'max' })}
      <p class="small muted" id="fee-line" hidden></p>
      <p class="small add-net"><a href="/app/networks">+ Add a network or a token</a></p>
      <p class="form-error" id="send-error" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit">Review with Fort Check</button>
    </form>
    <div class="sw-sheet" id="sp-sheet" hidden role="dialog" aria-modal="true" aria-labelledby="sp-title">
      <div class="sw-sheet-card sw-tk-card">
        <div class="sw-head"><h2 id="sp-title">What do you send?</h2><button type="button" class="sw-icon" id="sp-shut" aria-label="Close">×</button></div>
        <label class="field" for="sp-find"><span class="sr-only">Search</span><input id="sp-find" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Name, symbol or network"></label>
        <div class="sp-nets" id="sp-nets" role="group" aria-label="Network" hidden></div>
        <ul class="sw-tk-list" id="sp-list"></ul>
        <p class="small muted" id="sp-none" hidden>Nothing with this name in your wallet.</p>
        <p class="small add-net"><a href="/app/networks">+ Add a network or a token</a></p>
      </div>
    </div>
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
  scripts: ['/vendor/ethers.umd.min.js', '/js/alike.js', '/js/vault.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="vault">
  ${NAV.protectTabs(has(), '/app/vault')}
  <p class="eyebrow">Vault</p>
  <h1>Your vault</h1>
  <div class="notice notice-warn" id="vault-beta"><strong>Test network.</strong> This network uses test tokens that have no value: try every feature of the vault here, safely, before using real money.</div>
  <div class="notice notice-danger" id="vault-mainnet" hidden><strong>REAL MONEY, NOT AUDITED.</strong> This network uses real funds and the vault contracts have not been audited yet. Only use amounts you can afford to lose.</div>
  <div class="notice notice-warn" id="vault-audited" hidden><strong>Real money.</strong> Vault contracts audited by <span id="vault-auditor"></span>. <span id="vault-ai" hidden>Claude is an AI: no independent company has audited them.</span> An audit lowers the risk but never removes it: start with small amounts.</div>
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
      <div class="check-i"><label class="check"><input type="checkbox" id="v-strict"><span>Stricter: instant sends only to trusted addresses. Every new recipient then waits the waiting time (or a guardian's approval). Without it, a send within your limits leaves at once to any address.</span></label>${info('Off (default): a send within your limits leaves at once to any address, after a warning if the address is new. On: only addresses you trusted in advance get instant sends; everything else waits.')}</div>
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
        ${amount({ id: 'v-dep-amount', label: 'Amount', pick: '<select id="v-dep-asset" aria-label="Asset"></select>' })}
        <label class="check" id="v-dep-risk-box" hidden><input type="checkbox" id="v-dep-risk"><span id="v-dep-risk-text">I understand this vault is not audited and I could lose this money.</span></label>
        <button class="btn btn-neutral" type="submit">Deposit</button>
      </form>

      <form id="v-send" class="card" novalidate>
        <h2>Withdraw or send ${info('Takes money out of the vault. Within your limits it leaves at once; above them it waits your waiting time and can be cancelled, or a guardian can approve it at once. A new address shows a warning first.')}</h2>
        <p class="small muted" id="v-send-help"></p>
        ${amount({ id: 'v-send-amount', label: 'Amount', pick: '<select id="v-send-asset" aria-label="Asset"></select>' })}
        <label class="field" for="v-send-to"><span>To</span><input id="v-send-to" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="0x…"></label>
        <button type="button" class="btn btn-ghost btn-sm" id="v-send-me">To my wallet</button>
        <div class="notice-warn notice" id="v-send-risk" hidden>
          <p><strong>Unknown recipient.</strong> This vault has never trusted this address. If it is wrong or belongs to a scammer, the money is gone and nobody can bring it back: <strong>you take this risk</strong>.</p>
          <div id="v-send-twin"></div>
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
  scripts: ['/js/guardlib.js', '/js/talklib.js', '/js/talkcards.js', '/js/chat.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="chat">
  <p class="eyebrow">Members</p>
  <h1>Chat ${info('The public room of Fort Wallet, the same one as in Fort City: whoever visits the town can read it. Others see your chat name, your figure in the town and your badge: never your email, username or wallet address. Fort Guard, our automatic moderator, removes insults, spam and scams, and says why.')}</h1>

  <form id="c-name" class="card" data-door="chat" novalidate hidden>
    <h2>Choose your chat name ${info('It is shown next to what you write, and above you when you ride in Fort City. Do not use your real name, email or wallet address. You can change it once a week.')}</h2>
    <p class="muted">Pick a name for the chat. Keep your personal details private.</p>
    <label class="field" for="c-nick"><span>Chat name (3 to 20 characters)</span><input id="c-nick" type="text" maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
    ${require('./chatrules')()}
    <label class="check"><input type="checkbox" id="c-rules"><span>I have read this, and I am responsible for what I do with what I read here.</span></label>
    <div class="cta-row"><button class="btn btn-safe" type="submit" id="c-join">Join the chat</button><button class="btn btn-ghost" type="button" id="c-cancel" hidden>Cancel</button></div>
  </form>

  <div id="c-room" hidden>
    <article class="card c-rules">
      <p class="small"><span class="c-guard-badge">🛡️ Fort Guard</span> keeps this room safe: no insults, no spam, no outside links. <strong>Fort Wallet never writes to anybody here, and never asks for a key, a password or 12 words</strong>: anyone who does is a scammer. The people here are users like you: be careful. ${info('Removed messages are replaced by a notice saying why. Three removals in 24 hours mute you for an hour, more for a day. Three reports from different members hide a message.')}</p>
      <p class="small muted">You are <strong id="c-me"></strong>. <button type="button" class="btn btn-ghost btn-sm" id="c-rename">Change name</button></p>
    </article>
    <ol class="c-list" id="c-list" aria-live="polite"></ol>
    <p class="small muted" id="c-muted" hidden></p>
    <form id="c-send" class="c-send" data-door="chat" novalidate>
      <label class="field" for="c-text"><span class="sr-only">Message</span><textarea id="c-text" rows="2" maxlength="500" placeholder="Write a message…"></textarea></label>
      <div class="c-send-row"><span class="small muted" id="c-count">0 / 500</span><button class="btn btn-safe" type="submit">Send</button></div>
    </form>
  </div>
  <div class="v-status" aria-live="polite"><p class="form-error" id="c-error" role="alert"></p><p class="small" id="c-ok" role="status"></p></div>
</div></section>`,
});

// people who follow each other (lib/people.js). The text about sharing has a version (VERSION in lib/people.js): change the text, change the number, and everybody reads it again
P.people = () => ({
  title: 'People and top wallets · Fort Wallet',
  area: 'app',
  current: '/app/people',
  styles: ['/css/chest.css'],
  scripts: ['/js/people.js'],
  body: `
<section class="app-wrap"><div class="wrap narrow" id="people">
  <p class="eyebrow">People</p>
  <h1 id="pp-title">Follow the best wallets</h1>
  <p class="form-error" id="pp-error" role="alert"></p>

  <article class="card pp-one" id="pp-one" hidden>
    <div class="pp-top"><span class="pp-face pp-big" id="pp-one-face"></span><div><h2 id="pp-one-name" translate="no"></h2><p class="pp-pct" id="pp-one-pct"></p><p class="small muted" id="pp-one-days"></p></div></div>
    <div class="pp-curve" id="pp-curve" hidden></div>
    <div class="cta-row"><button class="btn btn-safe" type="button" id="pp-one-follow">Follow</button><button class="btn btn-ghost btn-sm" type="button" id="pp-one-report">Report this profile</button></div>
    <label class="check" id="pp-one-tellbox" hidden><input type="checkbox" id="pp-one-tell"><span>Tell me when this wallet buys something</span></label>
    <div id="pp-one-tradebox" hidden><h3>What they bought and sold</h3><ul class="pp-trades" id="pp-one-trades"></ul></div>
    <p class="small muted">You see a percentage, and the trades of those who choose to show them: never an address or what the wallet holds. Past gains say nothing about tomorrow.</p>
    <p class="small"><a href="/app/people">Back to the ranking</a></p>
  </article>

  <article class="card" id="pp-topcard">
    <h2>The five best wallets of the last 5 days</h2>
    <ol class="pp-list pp-rank" id="pp-top"><li class="muted">Loading…</li></ol>
    <p class="small muted">In percent, among the people who chose to share a wallet, with at least $50 in it all along. Money added or taken out does not count, and neither does the rise of a token that hardly anybody trades. This is not advice.</p>
  </article>

  <article class="card" id="pp-mine">
    <h2>People you follow</h2>
    <ul class="pp-list" id="pp-following"><li class="muted">Loading…</li></ul>
    <label class="field" for="pp-q"><span>Find someone by name</span><input id="pp-q" type="search" maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
    <ul class="pp-list" id="pp-found"></ul>
    <p class="small muted">Messages about their purchases arrive on this site, and on your phone if you switch it on in <a href="/app/alerts">Alerts</a>. Never buy only because someone else did: a person can buy a token to make you buy it, then sell.</p>
  </article>

  <article class="card" id="pp-me">
    <h2>Your profile</h2>
    <div class="pp-top"><span class="pp-face pp-big" id="pp-face"></span><div><p><strong id="pp-name" translate="no"></strong></p><p class="small muted" id="pp-state"></p>
      <div class="cta-row"><button class="btn btn-neutral btn-sm" type="button" id="pp-pick">Choose a photo</button><button class="btn btn-ghost btn-sm" type="button" id="pp-nophoto" hidden>Remove the photo</button></div></div></div>
    <input type="file" id="pp-file" accept="image/*" hidden>
    <p class="form-error" id="pp-photo-error" role="alert"></p>

    <form id="pp-nameform" class="card inset" novalidate hidden>
      <label class="field" for="pp-nick"><span>Your public name (3 to 20 characters)</span><input id="pp-nick" type="text" maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      <p class="small muted">Do not use your real name. It is the same name as in the chat, and you can change it once a week.</p>
      <p class="form-error" id="pp-nick-error" role="alert"></p>
      <button class="btn btn-neutral btn-sm" type="submit">Keep this name</button>
    </form>

    <form id="pp-share" novalidate>
      <h3>Share a wallet</h3>
      <p class="muted" id="pp-share-now">Nothing is shared. Nobody sees your performance and nobody can follow you.</p>
      <label class="field" for="pp-wallet"><span>Wallet to share</span><select id="pp-wallet"></select></label>
      <ul class="pp-know small">
        <li><strong>What the other members see:</strong> your public name, your photo, and the performance of this wallet in percent. You can enter the ranking.</li>
        <li><strong>What they never see here:</strong> your email, your address, what you hold. Your amounts: only if you tick it below.</li>
        <li><strong>What you should know:</strong> purchases are public on the blockchain. Someone patient could find your address from what you buy and when, and then see all of this wallet. Share a wallet for which this does not matter.</li>
      </ul>
      <label class="check"><input type="checkbox" id="pp-buys"><span>Also tell the people who follow me when this wallet buys something: the token and the network, never the amount</span></label>
      ${
        marketOn()
          ? `<label class="check"><input type="checkbox" id="pp-open"><span>Show the purchases and sales of this wallet on the charts of <a href="/app/market">Fort Trade</a>, with my name and my photo. Everybody sees them, even without an account</span></label>
      <label class="check" id="pp-amountsbox" hidden><input type="checkbox" id="pp-amounts"><span>There, also show how much I bought or sold, in dollars</span></label>`
          : ''
      }
      <label class="check"><input type="checkbox" id="pp-agree"><span>I have read this, and I choose to share this wallet</span></label>
      <p class="form-error" id="pp-share-error" role="alert"></p><p class="form-ok" id="pp-share-ok" role="status"></p>
      <div class="cta-row"><button class="btn btn-safe" type="submit" id="pp-share-go">Share this wallet</button><button class="btn btn-danger" type="button" id="pp-share-stop" hidden>Stop sharing</button></div>
    </form>
  </article>

  <dialog class="pp-crop" id="pp-crop" aria-labelledby="pp-crop-title">
    <h2 id="pp-crop-title">Place your photo in the circle</h2>
    <canvas id="pp-canvas" width="560" height="560" tabindex="0" aria-label="Your photo. Drag it to move it, use the slider to make it bigger."></canvas>
    <label class="field" for="pp-zoom"><span>Size</span><input type="range" id="pp-zoom" min="0" max="100" value="0"></label>
    <p class="small muted">Move it with your finger or your mouse. Only this square leaves your device, very small, without the place or the date of the photo.</p>
    <p class="form-error" id="pp-crop-error" role="alert"></p>
    <div class="cta-row"><button class="btn btn-safe" type="button" id="pp-use">Use this photo</button><button class="btn btn-ghost" type="button" id="pp-cancel">Cancel</button></div>
  </dialog>
</div></section>`,
});

/** the form that buys, sells, exchanges and bridges (public/js/trade.js). quick: beside a chart, for one token already chosen (views/market.js) */
const tradeForm = (
  mode,
  quick = null
) => `<div class="wrap sw-wrap" id="trade"${mode === 'buy' ? ' data-mode="buy"' : ''}${quick ? ` data-quick="1" data-chain="${Number(quick.chainId)}" data-ca="${esc(quick.address)}"` : ''}>
  <div data-step="form">
    ${quick ? '' : NAV.tradeTabs(mode === 'buy' ? '/app/buy' : '/app/trade')}
    <div class="sw-head">
      <h1 class="sw-title" id="sw-title">${mode === 'buy' ? 'Buy a token' : 'Swap'}</h1>
      <button type="button" class="sw-icon" id="open-slippage" aria-label="Slippage settings"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg></button>
    </div>
    ${
      mode === 'buy'
        ? `<div class="sw-panel buy-panel" id="buy-panel">
      <div class="subnav" role="tablist" aria-label="Buy or sell"><button type="button" role="tab" id="b-tab-buy" aria-selected="true">Buy</button><button type="button" role="tab" id="b-tab-sell" aria-selected="false">Sell</button></div>
      <p class="small muted" id="b-intro">Like in MetaMask: choose the network, paste the token's contract address (CA), then the amount you pay. ${info("Memecoins are very risky: anyone can create a token with any name, many are made so you cannot sell them, and prices can drop to zero in minutes. Only buy with money you can afford to lose. Copy the contract address from the project's official page, never from a message someone sent you.")}</p>
      <div id="b-net-box"><label class="field" for="b-net"><span>Network</span><select id="b-net"></select></label><p class="small add-net"><a href="/app/networks">+ Add another network</a></p></div>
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
      ${quick ? `<div class="tk-quick" id="tk-quick" role="group" aria-label="Quick amounts"><button type="button" data-usd="10">$10</button><button type="button" data-usd="25">$25</button><button type="button" data-usd="50">$50</button><button type="button" data-usd="100">$100</button><button type="button" data-part="25" hidden>25%</button><button type="button" data-part="50" hidden>50%</button><button type="button" data-part="75" hidden>75%</button><button type="button" data-part="100" hidden>100%</button></div>` : ''}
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
        ${quick ? '' : '<div class="amt-chips" id="sw-parts"><button type="button" data-part="25" translate="no">25%</button><button type="button" data-part="50" translate="no">50%</button><button type="button" data-part="75" translate="no">75%</button><button type="button" data-part="100" translate="no">100%</button></div>'}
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
      ${quick ? '<p class="small muted tk-fund" id="tk-fund" hidden>Not enough on this network? <a href="/app/receive">Receive</a> · <a href="/app/trade">Bring it from another network</a></p>' : ''}<p class="small muted center sw-fee" id="fee-line"></p>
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
      ${amount({ id: 'slip-custom', label: `Custom (0.1% to ${mode === 'buy' ? '20' : '3'}%)`, ph: '0.8', unit: '%', small: true })}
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
      <div class="cta-row"><a class="btn btn-neutral btn-sm" id="sent-link" target="_blank" rel="noopener noreferrer">View on explorer</a>${quick ? '<button class="btn btn-safe btn-sm" type="button" id="sent-again">New trade</button>' : '<a class="btn btn-ghost btn-sm" href="/app/trade">New trade</a><a class="btn btn-safe btn-sm" href="/app">Back to wallet</a>'}</div>
    </article>
  </div>
</div>`;
const TRADE_SCRIPTS = ['/vendor/ethers.umd.min.js', '/js/solana-lite.js', '/js/dexlib.js', '/js/trade.js'];
P.trade = (mode) => ({
  title: mode === 'buy' ? 'Buy / Sell a token · Fort Wallet' : 'Swap & Bridge · Fort Wallet',
  area: 'app',
  current: mode === 'buy' ? '/app/buy' : '/app/trade',
  scripts: TRADE_SCRIPTS,
  body: `<section class="app-wrap">${tradeForm(mode)}</section>`,
});
const MARKET = require('./market')({
  esc,
  NAV,
  info,
  tradeForm,
  walletBar,
  checkCard,
  TRADE_SCRIPTS,
  has,
  sale: () => saleNow(),
  tradeOn: () => process.env.TRADE_ENABLED === '1',
});
P.market = MARKET.list;
P.markettoken = MARKET.token;
const QUANTUM = require('./quantum')({ esc, NAV, on: () => has() });
P.quantum = QUANTUM.check;
P.quantumapp = QUANTUM.mine;
const LAUNCH = require('./launch')({ esc, NAV, nt, usd: lockUsd, holder: lockHolder });
P.launches = LAUNCH.launches;
P.launch = LAUNCH.launch;
P.fair = require('./fair')({ esc }).page;
const TBOTS = require('./tradebots')({
  esc,
  past: () => botsPast(),
  real: () => botsRealNow(),
  seen: () => botsSeenNow(),
  usd: botUsd,
  ours: () => (Coin.live() ? 1 : 0),
});
P.tbots = TBOTS.site;
P.tbotsmine = TBOTS.page;
const AGENTS = require('./agents')({
  esc,
  usd: agentUsd,
  tries: () => (doorsOn() && someTries() ? tries() : 0),
  ours: () => (Coin.live() ? 1 : 0),
});
P.agents = AGENTS.site;
P.agentsno = AGENTS.refused;
P.agentsmine = AGENTS.page;
P.agentslink = AGENTS.connect;
const SALES = require('./sales')({ esc, NAV, nt, usd: lockUsd, holder: lockHolder, part: salePart });
P.sales = SALES.sales;
P.sale = SALES.sale;
P.sell = SALES.sell;
P.opps = require('./opps')({ NAV }).opps;
const PERPS = require('./perps')({ esc, NAV, nt, on: has, kinds: MARKET.kinds, walletBar });
P.perps = PERPS.perps;
P.perpsdesk = PERPS.perpsdesk;
P.perpsbots = PERPS.perpsbots;
P.bets = require('./bets')({ NAV, nt, L: require('../public/js/betlib') }).bets;
const WORLD = require('./world')({ esc, has, on: () => ({ clean: cleanOn(), earn: rewardsOn() }), coin: () => Coin.live() });
P.world = WORLD.page;

P.gifts = require('./gifts')({ nt, has }).page;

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
      <p class="note-box small" id="ex-reserve" hidden>Your reserve address comes back with these same words. In MetaMask or BlueWallet, add accounts until you see it.</p>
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

  <form class="card" id="alert-form" data-door="alerts" novalidate>
    <h2>New price alert</h2>
    <label class="field" for="al-net"><span>Network</span><select id="al-net"></select></label>
    <label class="field" for="al-token"><span>Token</span><select id="al-token"></select></label>
    <label class="field" for="al-ca" id="al-ca-box" hidden><span>Token contract address</span><input id="al-ca" autocomplete="off" spellcheck="false" maxlength="64"></label>
    <div class="al-when">
      <label class="field" for="al-kind"><span>Tell me when</span><select id="al-kind"><option value="up">It goes up by</option><option value="down">It goes down by</option><option value="price">It reaches the price of</option></select></label>
      ${amount({ id: 'al-value', label: 'How much', labelId: 'al-unit', value: '20', sign: '$', unit: '%', small: true })}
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
  <p class="muted">Worked out from the trades you made in Fort Wallet, with the average price you paid. Trades made before this page existed, tokens you received and network fees are not included. This is not a tax document.</p>${trackOn() ? '\n  <p><a class="btn btn-ghost btn-sm" href="/app/tracker">The gains of any wallet, on all networks</a></p>' : ''}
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
      '/js/xpay-drops.js',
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

  <section id="x-ask" data-door="post" hidden><h2 id="x-ask-title">To confirm</h2><div id="x-ask-list"></div></section>
  <section id="claims" hidden><h2>Waiting for you</h2><article class="card"><ul class="note-list" id="x-claims"></ul><div id="x-claim-box"></div></article></section>

  <section id="drops" hidden><h2>Envelopes</h2><div id="d-list"></div></section>

  <article class="card" id="x-write" data-door="post" hidden>
    <h2>Write your tweet</h2>
    <div class="two-fields">
      <label class="field" for="x-to"><span>To (their X name)</span><input id="x-to" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="80" placeholder="@friend"></label>
      <label class="field" for="x-net"><span>Network</span><select id="x-net"></select></label>
    </div>
    ${amount({ id: 'x-amount', label: 'Amount', labelId: 'x-amount-name', value: '5', pick: '<select id="x-coin" aria-label="Coin or stock"></select>', sub: '<p id="x-worth" hidden></p>' })}
    <p class="small" id="x-swap" role="status" hidden></p>
    <p class="x-sample mono" id="x-text" translate="no"></p>
    <a class="btn btn-safe" id="x-open" target="_blank" rel="noopener noreferrer" href="https://x.com/intent/post">Open X with this tweet</a>
    <p class="small muted x-after">You can also write it yourself, in your language and in your own words, or answer someone's tweet with an amount.</p>
  </article>

  <article class="card" id="d-write" data-door="post" hidden>
    <h2>Drop an envelope</h2><p class="stamp">New</p>
    <p>Give money to the first people who answer your tweet. Each one opens Fort Wallet, links an X account and takes a part.</p>
    ${amount({ id: 'd-amount', label: 'In total', value: '20', pick: '<select id="d-coin" aria-label="Coin"></select>' })}
    <label class="field" for="d-people"><span>For how many people</span><input id="d-people" type="number" inputmode="numeric" min="2" max="20" value="10"></label>
    <label class="check"><input type="checkbox" id="d-lucky"><span>Parts of different sizes, by chance</span></label>
    <p class="x-sample mono" id="d-text" translate="no"></p>
    <a class="btn btn-safe" id="d-open" target="_blank" rel="noopener noreferrer" href="https://x.com/intent/post">Open X with this tweet</a>
    <ul class="note-list small d-rules"><li>Your tweet prepares the envelope. You fill it here, with your key: the money is then locked in the contract of the payments by tweet, one part per person.</li><li>What nobody takes comes back to you: during the first hour, or after 30 days.</li><li>To keep programs away, a part needs an X account older than 30 days, one per person and two per internet connection. Someone with several old accounts can still take several parts.</li><li>From 2 to 20 people, 50 dollars at most for each one. Not on Ethereum, Solana or Bitcoin.</li></ul>
  </article>

  <article class="card" id="x-mode" data-door="post" hidden>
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
        ${amount({ id: 'xa-each', label: 'Most per tweet', small: true })}
        ${amount({ id: 'xa-day', label: 'Most in 24 hours', small: true })}
        ${amount({ id: 'xa-all', label: 'Most in total', small: true })}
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
          ${amount({ id: 'xl-each', label: 'Most per tweet', sign: '$', value: '20', small: true })}
          ${amount({ id: 'xl-day', label: 'Most in 24 hours, all together', sign: '$', value: '100', small: true })}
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
const NEEDS = {
  vault: 'evm',
  permissions: 'evm',
  connect: 'evm',
  anubis: 'evm',
  gas: 'evm',
  post: 'main',
  trade: 'swap',
  buy: 'swap',
  /* the trading pages open with any wallet: only the form asks for an address on that network */ cleanup: 'swap',
  locks: 'evm',
  launch: 'evm',
  sell: 'evm',
  perpsdesk: 'evm',
  perpsbots: 'evm',
  agentsmine: 'evm',
};
// The pages about the account itself, whatever the wallet: they speak for the main one, and do not show which one is in use.
const ACCOUNT = new Set(['settings', 'chat', 'people', 'emergency', 'admin']);
function render(name, { user, lang = 'en', why = null, got = null, path = null } = {}) {
  const p =
    name === 'home'
      ? P.home(user)
      : name === 'menu'
        ? P.menu(user, lang)
        : name === 'score'
          ? P.score(got, user)
          : name === 'check'
            ? P.check(user, got)
            : name === 'quantum'
              ? P.quantum(user)
              : name === 'cleanupcheck'
                ? P.cleanupcheck(got, user)
                : name === 'lockfind'
                  ? P.lockfind(user)
                  : name === 'lockpage'
                    ? P.lockpage(got)
                    : name === 'trackpage'
                      ? P.trackpage(got)
                      : name === 'market'
                        ? P.market(user)
                        : name === 'markettoken'
                          ? P.markettoken(user, got)
                          : name === 'launches'
                            ? P.launches(user)
                            : name === 'fair'
                              ? P.fair(user, got)
                              : name === 'tbots'
                                ? P.tbots(user)
                                : name === 'agents'
                                  ? P.agents(user)
                                  : name === 'tbotsmine'
                                    ? P.tbotsmine(user)
                                    : name === 'agentsmine'
                                      ? P.agentsmine(user)
                                      : name === 'agentsno'
                                        ? P.agentsno(user, got)
                                        : name === 'sales'
                                          ? P.sales(user)
                                          : name === 'sale'
                                            ? P.sale(got, user)
                                            : name === 'bets'
                                              ? P.bets(user, got)
                                              : name === 'opps'
                                                ? P.opps(user)
                                                : name === 'world'
                                                  ? P.world(user)
                                                  : name === 'otherwallet'
                                                    ? P.otherwallet('evm', { title: 'Fort Wallet', current: '/app' })
                                                    : name === 'claim'
                                                      ? P.claim({ user })
                                                      : P[name]();
  const h = layout({
    ...(why ? P.otherwallet(why, p) : p),
    user,
    lang,
    path,
    english: name === 'terms' || name === 'privacy',
    account: ACCOUNT.has(name),
  });
  return lang === 'en' ? h : h.replace('<!--words-->', () => I18N.scripts(lang, h)); // only the sentences that the scripts of this page write (lib/i18n.js)
}

/** what is true right now, in plain sentences, for the assistant (lib/assist.js). Only what any visitor can see for himself */
function facts() {
  const c = Coin.live();
  const h = Holder.settings();
  const on = has();
  const tier = h
    ? (h.tiers || Holder.TIERS)
        .map((t) => `${t.min.toLocaleString('en-US')} tokens or more: ${t.fee ? `${+(t.fee * 100).toFixed(2)}%` : 'no Fort Wallet fee'}`)
        .join('; ')
    : '';
  return [
    'What this part says is more recent than the pages below: if they differ, this part is right.',
    `Fort Wallet is online since 19 December 2026. It is new. It works in the browser of a computer or of a phone, on ${NET_TOTAL} networks: ${MAIN_NETS.map((n) => n[1]).join(', ')} at once, about 50 others in one click, and any EVM network added by hand.`,
    on.vault
      ? process.env.VAULT_MAINNET_PUBLIC === '1'
        ? 'The Fort Vault (delays, limits, guardians) is open to everyone, on the test network and on real networks. An AI audited it, no independent company has yet.'
        : 'The Fort Vault (delays, limits, guardians) is open to everyone on the test network only, with play money. On real networks it is only open to a few accounts that try it: say it when somebody asks about the vault or its protections.'
      : 'The Fort Vault is not offered for now.',
    c
      ? `Our own token is $${c.symbol}, on ${Coin.NETS[c.chainId] || 'its network'}. Its only official address is ${c.address}. ${
          doorsOn()
            ? `Sending, receiving, buying, swapping and the vault never need it. ${
                someTries()
                  ? `Every account, new or old, has ${tries()} free tries for the whole site, to use on whatever it likes: ${DOORS()
                      .map((x) => x[1])
                      .join(', ')}. With a free try, what normally costs a few dollars costs nothing but the network fee. After them, `
                  : ''
              }${doorHold().toLocaleString('en-US')} of it in the wallets of an account open ${
                someTries()
                  ? 'these sections without a limit'
                  : `the other sections: ${DOORS()
                      .map((x) => x[1])
                      .join(', ')}`
              }. Without it, 30 days of open doors cost between $${passLeast()} and $${passMost()} in digital dollars. What is paid on the site costs half when it is paid in this token, and the full price in USDC, USDG or USDT on the network one likes.`
            : 'It is not needed to use Fort Wallet.'
        }${tier ? ` Swap fee for those who hold it: ${tier}. It counts at once.` : ''}${on.lock && lockFree() ? ` Whoever holds ${lockFree().toLocaleString('en-US')} locks tokens for free.` : ''}`
      : 'Our own token is not out: any token that says it is ours is a fake.',
    on.lock
      ? `The token locker is open: ${lockUsd() ? `$${lockUsd()} for a lock` : 'free'}. Its contract is new and no independent company has reviewed it.`
      : 'The token locker is not open yet.',
    on.sale
      ? `Fort Sale is open, as a beta: a member puts tokens in a contract at one price, and whoever sends the coin of the network to its address, from their own wallet and never from an exchange, receives the tokens in the same transaction. ${lockUsd() ? `Opening a sale costs $${lockUsd()}. ` : ''}${salePart() ? `${salePart() / 100}% of what is sold goes to Fort Wallet, taken from what the seller receives. ` : ''}Fort Wallet does not recommend the tokens sold there.`
      : '',
    on.perps
      ? `Fort Perps is open, as a beta: perpetual contracts of Hyperliquid from one's own wallet, by hand or with an automatic bot. Each order has a stop and the leverage ${levSay()}. One can lose all that one puts in. The automatic bots are free with paper money${perpKey() ? `; with real money, their key costs $${perpKey()} once for an account, half of it in our token` : ''}. Nobody can promise a gain, never say that a bot makes money: our model lost money in two of the last six years, and its worst fall was 33%. Real money is closed in some countries, by law: the page asks where one lives and gives the list. In France, by hand and with a bot, it is closed. Paper money is open to everyone. Fort Wallet does not work for Hyperliquid and is not its partner.`
      : '',
    on.pocket
      ? `Shared pockets are open, as a test version. Any coin or token of the wallet can go in.${on.claim ? ' A pocket can also be left to the first who come: each wallet claims up to a maximum, pays the network fee itself, and 0.25% of what it takes goes to Fort Wallet.' : ''}`
      : 'Shared pockets are not open yet.',
    on.pact ? 'Pacts are open, as a test version.' : 'Pacts are not open yet.',
    on.agent
      ? `Agents are open, as a test version: an AI such as Claude, ChatGPT, Grok or Gemini, or any program that speaks MCP, pays for a member from a pocket of its own, a smart contract with limits that its owner wrote. It never receives the key of the wallet. The page /agents says how each one connects. Our own, Fort Agent, is not an AI: it pays what it was ordered, on a date, at a price, or when a wallet runs low. ${agentUsd() ? `Setting one up costs $${agentUsd()}, once. ` : ''}None of these AIs is a partner of Fort Wallet. An agent can be fooled: say that only small amounts should go in.`
      : 'Agents are not open yet.',
    on.tbot
      ? `Token bots are open, as a test version: programs that buy and sell tokens by the rules of a member, on Solana, Robinhood Chain, Base and Ethereum, free with pretend money. ${botsRealNow() ? `With real money, on Base, Robinhood Chain and Ethereum only, each one works from a pocket of its own with limits that its owner signed${botUsd() ? `; it costs $${botUsd()} once` : ''} and 0.5% of each purchase and each sale. One can lose all of it. ` : 'Real money is not open yet. '}Never say that a bot makes money: nobody can promise it. Their record is on /bots.`
      : '',
    on.post ? 'Payments by tweet are open, as a beta with limited amounts.' : 'Payments by tweet are not open yet.',
    on.track ? 'The wallet tracker is open.' : 'The wallet tracker is not open yet.',
    on.market
      ? 'Fort Trade, the trading pages with live charts, is open as a beta: anyone can look, and a member can buy and sell there. A member who chooses it shows their name and photo on the charts where they bought and sold.'
      : 'Fort Trade is not open.',
    on.news ? 'Crypto news, live, are on /news.' : '',
    on.earn ? 'The sharing of our swap fees with the people who invite others is open.' : '',
    `Browser extension: ${EXT.map(([n, url]) => `${n}: ${url || 'not published yet'}`).join('; ')}.`,
    source() ? `The code that anyone can read: ${source()}` : '',
    group() ? `Our public group on Telegram, the only one: ${group()}` : '',
    'To write to us: fortwalletapp@gmail.com. On X: @fortwalletapp. There is no phone number, and nobody from Fort Wallet writes first to ask for something.',
  ].filter(Boolean);
}
/** where things are: [path, name, what one does there] */
const where = () => [
  ['/', 'Home', 'What Fort Wallet is'],
  ['/signup', 'Open an account', 'An email address or a username, a password, then 12 words to write on paper'],
  ['/login', 'Log in', ''],
  ['/recover', 'Recover an account', 'With the 12 words, when the password is lost'],
  ['/security', 'Security', 'How the keys are kept, what was audited'],
  ['/fees', 'Fees', 'Every price'],
  ...NAV.needs(has()).flatMap((g) => g.list.map(([p, , n, w]) => [p, n.replace('&amp;', '&'), w])),
  ...(lockOn() ? [['/lock', 'Token locker', 'Search the locks of a token, without an account']] : []),
  ...(cleanOn() ? [['/cleanup', 'Clean up', 'How much SOL sleeps behind an address, without an account']] : []),
  ...(trackOn() ? [['/pnl', 'Wallet tracker', 'What a wallet gained, without an account']] : []),
  ...(oppsOn() ? [['/opportunities', 'Opportunities', 'Price gaps and dollar rates for the amount you type, without an account']] : []),
  ...(betOn() ? [['/bet', 'Fort Bet', 'A game with free points on what the blockchain will say, without an account to look']] : []),
  ...(launchOn() ? [['/launch', 'Fort Launch', 'The tokens launched here, without an account']] : []),
  ...(saleOn() ? [['/sale', 'Fort Sale', 'The open sales: an address to which one sends coins, and which sends tokens back']] : []),
  ...(marketOn() ? [['/market', 'Fort Trade', 'Live charts and the trades of the community, without an account']] : []),
];

module.exports = {
  render,
  version: (url) => {
    v(url);
    return assetVer.get(url);
  },
  PAGES: Object.keys(P),
  NEEDS,
  ACCOUNT,
  facts,
  where,
  chests: (f) => {
    chestsLeft = f;
  },
  bots: (f) => {
    botsPast = f;
  },
  botsReal: (f) => {
    botsRealNow = f;
  },
  botsSeen: (f) => {
    botsSeenNow = f;
  },
  sale: (f) => {
    saleNow = f;
  },
};
