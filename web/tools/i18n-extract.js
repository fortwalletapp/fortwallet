'use strict';
// Lists every sentence the site can show, for lib/lang/*.json. Usage: node tools/i18n-extract.js <folder with acorn, acorn-walk> [missing <lang>]
process.env.SALES = '{"4663":"0xFebE0a7F9c201Afb01D105E2b0f24a27fBF1Fecb"}';
process.env.TRADE_ENABLED = '1';
process.env.ANTHROPIC_API_KEY = '0'.repeat(40);
process.env.BETS = '1';
process.env.WALLETCONNECT_PROJECT_ID = process.env.ALCHEMY_KEY = '0'.repeat(32);
process.env.VAULT_FACTORIES = '{}';
process.env.POCKETS =
  process.env.PACTS =
  process.env.LOCKS =
  process.env.LAUNCH =
  process.env.LAUNCH_FAIR =
  process.env.HUNT =
  process.env.THANKS =
  process.env.REWARDS =
  process.env.AGENTS =
    '{"4663":"0x43f2eaa6E5De14353981759676188eAB1F658A24"}';
process.env.POCKETS_SOLANA = process.env.POCKETS_PAY_TO_SOLANA = '1'.repeat(32);
const X = { TELEGRAM_GROUP: '@only_for_this', X_CLIENT_ID: 'only-for-this', X_CLIENT_SECRET: 'only-for-this' };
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
  symbol: 'FORT' /* as on the site: a sentence that names it is looked for with that name */,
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
  for (const p of ['home', 'faq', 'fees', 'lockfind', 'locks', 'locknew', 'pockets', 'pacts', 'rewards'])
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
  process.env.HUNT_OFF = on ? '' : '1';
  V.chests(() => (on ? { n: 37, of: 40 } : null));
  V.bots(() => (on ? { tokens: 30705, looks: 50194, from: 1795739666458, large: { n: 50, from: 1778972400000 } } : null));
  V.botsReal(() => (on === 'solana' ? [501, 8453, 4663, 1] : on ? [8453, 4663, 1] : null));
  V.botsSeen(() => (on ? { small: 4200, large: 50, ever: { n: 34000, from: 1795739666458 } } : null));
  V.sale(() =>
    on
      ? {
          chain_id: 4663,
          token: LIVE.address,
          symbol: 'SYM',
          decimals: 18,
          each: `50000${'0'.repeat(18)}`,
          amount: `6000000${'0'.repeat(18)}`,
          left: `5000000${'0'.repeat(18)}`,
        }
      : null
  );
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
for (const [p, got] of [
  ['score', 85],
  ['cleanupcheck', '0.0071'],
])
  translateHtml(V.render(p, { got }), (k) => {
    const g = k.replace(String(got), '{0}');
    if (g !== k && !html.has(g)) html.set(g, p);
    return undefined;
  }); // the titles of shared links
const plain = (s) =>
  (/\p{L}{2,}/u.test(s) &&
    !/^[a-z0-9_.:#[\]=>()*,"'/ -]+$/.test(s.replace(/ (?=[a-z])/g, '\n').includes('\n') && /[A-Z]|[.,!?:] /.test(s) ? 'A' : s)) ||
  /^[a-z]+( [a-z]+){2,}/.test(s);
const bad = (s) =>
  /^[#.[]|^https?:|^\/|^0x|^M\d|^[a-z-]+$|^[A-Z0-9_]+$|^(btn|small|mono|card|sw-|v-|dc-)|px|=>|^<|\$\(|^function|^[a-zA-Z]+\(|^\w+\/\w+/.test(
    s
  ) && !/ [a-z]+ [a-z]+ /.test(s);
const FILES = [
  'quantum',
  'quantumapp',
  'agentlib',
  'tradepocket',
  'tradebotui',
  'tradebots',
  'tradebotreal',
  'tradebotsite',
  'agentbrands',
  'agents',
  'agentsay',
  'agentlink',
  'agentsite',
  'world/agents',
  'huntlib',
  'thankslib',
  'thanks',
  'chartpro',
  'gifts',
  'quests',
  'gifthint',
  'world/hunt',
  'world/open',
  'perplib',
  'botlib',
  'perpui',
  'perpbook',
  'perps',
  'perpmoney',
  'perpbots',
  'door',
  'counter',
  'world/main',
  'world/map',
  'world/talk',
  'world/year',
  'guardlib',
  'talkcards',
  'whisperlib',
  'salelib',
  'sales',
  'sell',
  'opps',
  'betlib',
  'bets',
  'launchlib',
  'launch',
  'launches',
  'bornhere',
  'fairlib',
  'fair',
  'mascot',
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
  'coinpick',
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
  'claimlib',
  'claims',
  'claim',
  'people',
  'pactlib',
  'pacts',
  'pact',
  'rewards',
  'score',
  'check',
  'xpay-drops',
  'cleanup',
  'cleanup-check',
  'locklib',
  'locks',
  'lock',
  'lockfind',
  'tracker',
  'news',
  'assist',
  'marketlib',
  'market',
  'token',
]
  .map((f) => `public/js/${f}.js`)
  .concat([
    'server.js',
    ...[
      'agents/index',
      'agents/oauth',
      'agents/orders',
      'hunt',
      'thanks',
      'perps/index',
      'perps/engine',
      'perps/hl',
      'perps/land',
      'counter',
      'doors',
      'city',
      'world',
      'market/index',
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
      'whispers',
      'mentions',
      'xpay/index',
      'xpay/all',
      'twofactor',
      'asks',
      'find',
      'gasless',
      'history',
      'cleanup',
      'locks',
      'launch',
      'sales',
      'live',
      'bets',
      'betfacts',
      'track',
      'wallets',
      'pockets',
      'pocketsol',
      'claims',
      'anycoin',
      'people',
      'pacts',
      'rewards',
      'xpay/drops',
      'score',
      'tokencheck',
      'assistwords',
    ].map((f) => `lib/${f}.js`),
  ]);
for (const f of FILES) {
  if (!fs.existsSync(path.join(root, f))) continue;
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  const tree = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
  const put = (s) => {
    const k = s.replace(/\s+/g, ' ').trim();
    if (/gl_FragColor|gl_Position|^(SELECT|INSERT|UPDATE|DELETE|CREATE) [A-Z*\w(]|^(event|function) \w+\(/.test(k)) return;
    /* the language of the graphics card, of the database and of the contracts */ if (
      k.length > 1 &&
      /[A-Za-z]{2}/.test(k.replace(/\{\d+\}/g, '')) &&
      !bad(k) &&
      (/ /.test(k) || /^[A-Z][a-z]/.test(k))
    ) {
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
  for (const k of [...html.keys(), ...js.keys()]) if (k && !(k in d)) console.log(k);
} else console.log(JSON.stringify(out, null, 0));
