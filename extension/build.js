'use strict';
// Builds the store packages:  node build.js            -> dist/fortwallet-chrome-<version>.zip and dist/fortwallet-edge-<version>.zip
//                             node build.js --test URL  -> dist/test/ (unpacked, talks to URL: your own copy of the site)
// Chrome and Edge take the same Manifest V3 package; two files are made only so each store gets its own.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const args = process.argv.slice(2);
const testUrl = args[0] === '--test' ? args[1] : null;
const BASE = testUrl || 'https://www.fortwallet.app';
if (!/^https:\/\/[a-z0-9.-]+$|^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) throw new Error(`bad base URL: ${BASE}`);

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) {
    const a = path.join(from, f);
    const b = path.join(to, f);
    if (fs.statSync(a).isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}
function build(out) {
  fs.rmSync(out, { recursive: true, force: true });
  copyDir(SRC, out);
  // the same ethers build as the website (no code is ever loaded from the network: store rule and our own rule)
  fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });
  fs.copyFileSync(
    path.join(ROOT, '..', 'web', 'node_modules', 'ethers', 'dist', 'ethers.umd.min.js'),
    path.join(out, 'vendor', 'ethers.umd.min.js')
  );
  fs.copyFileSync(path.join(ROOT, '..', 'web', 'public', 'js', 'i18n.js'), path.join(out, 'i18n.js')); // the website's own translator
  fs.copyFileSync(path.join(ROOT, '..', 'web', 'public', 'js', 'keybox.js'), path.join(out, 'keybox.js')); // what locks the keys of the imported wallets, and opens them
  // the same drawings as the website's menu (web/views/nav.js): <!--icon:send--> in our pages
  const { icon } = require(path.join(ROOT, '..', 'web', 'views', 'nav.js'));
  for (const f of fs.readdirSync(out).filter((n) => n.endsWith('.html'))) {
    const at = path.join(out, f);
    fs.writeFileSync(
      at,
      fs.readFileSync(at, 'utf8').replace(/<!--icon:(\w+)-->/g, (_, k) => icon(k))
    );
  }
  // network icons (from the website's icon set)
  const nets = ['robinhood', 'ethereum', 'base', 'arbitrum-one', 'optimism', 'polygon', 'binance-smart-chain', 'solana', 'bitcoin'];
  fs.mkdirSync(path.join(out, 'img', 'net'), { recursive: true });
  for (const n of nets)
    fs.copyFileSync(
      path.join(ROOT, '..', 'web', 'public', 'img', 'crypto', 'networks', `${n}.svg`),
      path.join(out, 'img', 'net', `${n}.svg`)
    );
  // logos of the apps listed in the side panel's Browser tab (from the website's icon set)
  fs.mkdirSync(path.join(out, 'img', 'dapp'), { recursive: true });
  for (const n of ['uni', 'aave', 'cake', 'crv', 'ldo', 'comp', 'gmx', 'pendle', 'ens'])
    fs.copyFileSync(
      path.join(ROOT, '..', 'web', 'public', 'img', 'crypto', 'tokens', `${n}.svg`),
      path.join(out, 'img', 'dapp', `${n}.svg`)
    );
  // the server address, in code and in the permissions
  const common = path.join(out, 'common.js');
  let code = fs.readFileSync(common, 'utf8').replace("'__BASE__'", JSON.stringify(BASE));
  if (testUrl) code = code.replace("const FW_WINDOW = 'popup';", "const FW_WINDOW = 'normal';");
  fs.writeFileSync(common, code);
  const m = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  m.host_permissions = [`${BASE}/*`];
  m.content_security_policy.extension_pages = m.content_security_policy.extension_pages.replace('__HOST__', BASE); // the side panel frames only our site
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');
  return m;
}

if (testUrl) {
  build(path.join(DIST, 'test'));
  console.log(
    `dist/test is ready for ${BASE}. Load it in the browser, then start your site with EXTENSION_IDS=<the id that the browser shows>`
  );
} else {
  const m = build(path.join(DIST, 'package'));
  for (const store of ['chrome', 'edge']) {
    const zip = path.join(DIST, `fortwallet-${store}-${m.version}.zip`);
    fs.rmSync(zip, { force: true });
    execFileSync('zip', ['-q', '-r', '-X', zip, '.'], { cwd: path.join(DIST, 'package') });
    console.log(`${path.relative(ROOT, zip)} (${Math.round(fs.statSync(zip).size / 1024)} KB)`);
  }
}
