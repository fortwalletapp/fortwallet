'use strict';
// Lists every sentence the site can show, for lib/lang/*.json. Usage: node tools/i18n-extract.js <folder with acorn, acorn-walk> [missing <lang>]
process.env.TRADE_ENABLED = '1';
process.env.WALLETCONNECT_PROJECT_ID = '0'.repeat(32);
process.env.VAULT_FACTORIES = '{}';
process.env.POCKETS = '{"4663":"0x"}';
process.env.POCKETS_SOLANA = process.env.POCKETS_PAY_TO_SOLANA = '1'.repeat(32);
const X = { X_CLIENT_ID: 'only-for-this', X_CLIENT_SECRET: 'only-for-this' };
const fs = require('node:fs');
const path = require('node:path');
const at = path.resolve(process.argv[2]);
const acorn = require(`${at}/node_modules/acorn`);
const walk = require(`${at}/node_modules/acorn-walk`);
const { translateHtml } = require('../lib/i18n-html');
const V = require('../views/pages');
const root = path.join(__dirname, '..');
const html = new Map();
const js = new Map();
// the token of the home page, in each of its states (lib/coin.js)
const Coin = require('../lib/coin');
process.env.TOKEN_FILE = path.join(require('node:os').tmpdir(), `fw-i18n-${process.pid}.json`);
const LIVE = {
  state: 'live',
  chainId: 4663,
  address: '0x0cB912bef859BAf3dA1ec457eEa9821f8D6c9364',
  name: 'Name',
  symbol: 'SYM',
  decimals: 18,
  supply: '1000000000000000000000',
  at: 1,
  steps: [
    [1, 0.004],
    [2, 0],
  ],
};
const LOCKS = [
  { url: 'https://hoodlock.tech/proof/lock/1', amount: '1', until: Date.now() + 1e10 },
  { url: 'https://hoodlock.tech/proof/lock/2', amount: '1', until: 1 },
  { url: 'https://titanlocker.com/3', amount: '1', until: Coin.FAR },
];
for (const st of [
  { state: 'soon', when: Date.now() },
  { ...LIVE, locks: [] },
  { ...LIVE, locks: LOCKS },
]) {
  Coin.save(st);
  for (const p of ['home', 'faq', 'fees'])
    translateHtml(V.render(p, {}), (k) => {
      html.set(k, p);
      return undefined;
    });
}
Coin.save(null);
const SKIP_PAGES = new Set(['terms', 'privacy']);
for (const on of [false, true, 'solana']) {
  for (const [k, v] of Object.entries(X))
    if (on) process.env[k] = v;
    else delete process.env[k];
  if (on === 'solana') process.env.XPAY_SOLANA = '1'.repeat(32);
  else delete process.env.XPAY_SOLANA;
  for (const p of V.PAGES) {
    if (SKIP_PAGES.has(p)) continue;
    for (const src of ['', 'https://github.com/a/b']) {
      process.env.SOURCE_URL = src;
      for (const user of [null, { id: 1 }])
        for (const why of p === 'otherwallet' ? ['evm', 'main', 'swap'] : [null])
          translateHtml(V.render(p, { user, why }), (k) => {
            if (!html.has(k)) html.set(k, p);
          });
    }
  }
} // with and without the payments by tweet
const plain = (s) =>
  (/\p{L}{2,}/u.test(s) &&
    !/^[a-z0-9_.:#[\]=>()*,"'/ -]+$/.test(s.replace(/ (?=[a-z])/g, '\n').includes('\n') && /[A-Z]|[.,!?:] /.test(s) ? 'A' : s)) ||
  /^[a-z]+( [a-z]+){2,}/.test(s);
const bad = (s) =>
  /^[#.[]|^https?:|^\/|^0x|^M\d|^[a-z-]+$|^[A-Z0-9_]+$|^(btn|small|mono|card|sw-|v-|dc-)|px|=>|^<|\$\(|^function|^[a-zA-Z]+\(|^\w+\/\w+/.test(
    s
  ) && !/ [a-z]+ [a-z]+ /.test(s);
const FILES = [
  'common',
  'alerts',
  'anubis',
  'app',
  'bitcoin-lite',
  'chat',
  'connect',
  'discover',
  'emergency',
  'export',
  'fortrequest',
  'gas',
  'home',
  'login',
  'networks',
  'permissions',
  'pnl',
  'receive',
  'recover',
  'send',
  'settings',
  'signup',
  'solana-lite',
  'tour',
  'trade',
  'vault',
  'xpay-rules',
  'xpay-all',
  'xpay',
  'dexlib',
  'anubislib',
  'moves',
  'history',
  'find',
  'request',
  'pay',
  'logincode',
  'gaslesslib',
  'keybox',
  'walletmenu',
  'wallets',
  'pocket',
  'pockets',
  'pocketsol',
  'pocketlib',
]
  .map((f) => `public/js/${f}.js`)
  .concat([
    'server.js',
    ...[
      'alerts',
      'anubis',
      'networks',
      'chat',
      'dex',
      'security',
      'lifi',
      'holdings',
      'permissions',
      'discover',
      'pnl',
      'referrals',
      'known',
      'btcapi',
      'guard',
      'xpay/index',
      'xpay/all',
      'twofactor',
      'asks',
      'find',
      'gasless',
      'history',
      'wallets',
      'pockets',
    ].map((f) => `lib/${f}.js`),
  ]);
for (const f of FILES) {
  if (!fs.existsSync(path.join(root, f))) continue;
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  const tree = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
  const put = (s) => {
    const k = s.replace(/\s+/g, ' ').trim();
    if (k.length > 1 && /[A-Za-z]{2}/.test(k.replace(/\{\d+\}/g, '')) && !bad(k) && (/ /.test(k) || /^[A-Z][a-z]/.test(k))) {
      if (!js.has(k)) js.set(k, f.replace('public/js/', ''));
    }
  };
  walk.ancestor(tree, {
    Literal(n, a) {
      const p = a.at(-2);
      if (typeof n.value !== 'string' || (p && p.type === 'Property' && p.key === n && !p.computed)) return;
      put(n.value);
    },
    TemplateLiteral(n) {
      let i = 0;
      put(n.quasis.map((x, j) => x.value.cooked + (j < n.quasis.length - 1 ? `{${i++}}` : '')).join(''));
    },
  });
}
const out = { html: Object.fromEntries(html), js: Object.fromEntries(js) };
if (process.argv[3] === 'missing') {
  const d = JSON.parse(fs.readFileSync(path.join(root, 'lib', 'lang', `${process.argv[4]}.json`), 'utf8'));
  for (const k of [...html.keys(), ...js.keys()]) if (!(k in d)) console.log(k);
} else console.log(JSON.stringify(out, null, 0));
