'use strict';
// Is the code that www.fortwallet.app sends to your browser the code of this repository?
//
//   cd web && npm ci && npm run check:site              (another address: npm run check:site -- https://example.com)
//
// Every script of the site is downloaded and compared with the file that is here, without comments and spaces: they must be the same letter
// for letter. The libraries are compared as they are. Then a few pages are read, to make sure that they load nothing else, and that they
// forbid any other script (Content-Security-Policy). It tells what the site sends to you, now: run it again whenever you like.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const SITE = (process.argv[2] || 'https://www.fortwallet.app').replace(/\/+$/, '');
const PUBLIC = path.join(__dirname, '..', 'public');
const MODULES = path.join(__dirname, '..', 'node_modules');
const { FILE: LANGUAGES } = require('../lib/i18n'); // /lang/es.js and the others are made from lib/lang/es.json

const LIBRARIES = {
  '/js/bitcoin-lite.js': path.join(PUBLIC, 'js', 'bitcoin-lite.js'), // npm run build:btc
  '/js/solana-lite.js': path.join(PUBLIC, 'js', 'solana-lite.js'), // npm run build:sol
  '/js/walletconnect.js': path.join(PUBLIC, 'js', 'walletconnect.js'), // npm run build:walletconnect
  '/vendor/ethers.umd.min.js': path.join(MODULES, 'ethers', 'dist', 'ethers.umd.min.js'),
  '/vendor/qrcode.js': path.join(MODULES, 'qrcode-generator', 'dist', 'qrcode.js'),
};
const PAGES = ['/', '/signup', '/login', '/recover', '/security', '/faq'];

async function get(url) {
  const res = await fetch(SITE + url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`the site answers ${res.status}`);
  return res;
}

async function bare(code) {
  const out = await esbuild.transform(code, { minifyWhitespace: true, minifySyntax: true, legalComments: 'none', target: 'esnext' });
  return out.code.replace(/\b0x[0-9a-fA-F]+n\b/g, (x) => x.toLowerCase()); // 0xFFn and 0xffn are the same number
}

async function main() {
  const scripts = fs.readdirSync(path.join(PUBLIC, 'js')).filter((f) => f.endsWith('.js')).map((f) => `/js/${f}`);
  const ours = ['/sw.js', ...scripts.filter((f) => !LIBRARIES[f])];
  const trouble = [];
  let same = 0;

  for (const url of ours) {
    try {
      const live = await (await get(url)).text();
      const here = fs.readFileSync(path.join(PUBLIC, url), 'utf8');
      if ((await bare(live)) === (await bare(here))) same += 1;
      else trouble.push(`${url}: not the code of this repository`);
    } catch (e) {
      trouble.push(`${url}: ${e.message}`);
    }
  }
  console.log(`${same} of ${ours.length} scripts of Fort Wallet: the same code as here`);

  let words = 0;
  for (const [lang, { body }] of Object.entries(LANGUAGES)) {
    try {
      if ((await (await get(`/lang/${lang}.js`)).text()) === body) words += 1;
      else trouble.push(`/lang/${lang}.js: not the texts of this repository`);
    } catch (e) {
      trouble.push(`/lang/${lang}.js: ${e.message}`);
    }
  }
  console.log(`${words} of ${Object.keys(LANGUAGES).length} translations: the same`);

  for (const [url, file] of Object.entries(LIBRARIES)) {
    if (!fs.existsSync(file)) {
      console.log(`${url}: not compared (npm run build:walletconnect builds it, under the licence of its authors)`);
      continue;
    }
    try {
      const live = Buffer.from(await (await get(url)).arrayBuffer());
      if (live.equals(fs.readFileSync(file))) console.log(`${url}: the same file`);
      else trouble.push(`${url}: not the same file`);
    } catch (e) {
      trouble.push(`${url}: ${e.message}`);
    }
  }

  const known = new Set([...ours, ...Object.keys(LIBRARIES), ...Object.keys(LANGUAGES).map((l) => `/lang/${l}.js`)]);
  const before = trouble.length;
  for (const url of PAGES) {
    const res = await get(url);
    const policy = (/script-src ([^;]*)/.exec(res.headers.get('content-security-policy') || '') || [])[1];
    if ((policy || '').trim() !== "'self'") trouble.push(`${url}: this page allows scripts from: ${policy || 'anywhere'}`);
    for (const [, src] of (await res.text()).matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) {
      const name = src.split('?')[0];
      if (!known.has(name)) trouble.push(`${url}: loads ${src}, which is not in this repository`);
    }
  }
  if (trouble.length === before) console.log(`${PAGES.length} pages read: they load these files only, and forbid any other script`);

  if (!trouble.length) {
    console.log(`\n${SITE} runs the code of this repository.`);
    return;
  }
  console.log(`\n${trouble.join('\n')}`);
  console.log('\nIf a new version has just been published, the site or this repository can be a little ahead of the other. If not, please tell us: see SECURITY.md.');
  process.exitCode = 1;
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
