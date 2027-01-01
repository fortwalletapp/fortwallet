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
const { DICT } = require('../lib/i18n'); // the sentences in Spanish, Italian and Chinese: lib/lang/es.json and the others

const LIBRARIES = {
  '/js/bitcoin-lite.js': path.join(PUBLIC, 'js', 'bitcoin-lite.js'), // npm run build:btc
  '/js/solana-lite.js': path.join(PUBLIC, 'js', 'solana-lite.js'), // npm run build:sol
  '/js/walletconnect.js': path.join(PUBLIC, 'js', 'walletconnect.js'), // npm run build:walletconnect
  '/vendor/ethers.umd.min.js': path.join(MODULES, 'ethers', 'dist', 'ethers.umd.min.js'),
  '/vendor/qrcode.js': path.join(MODULES, 'qrcode-generator', 'dist', 'qrcode.js'),
};
const PAGES = ['/', '/signup', '/login', '/recover', '/security', '/faq', '/market', '/perps', '/launch', '/agents', '/bots', '/lock', '/check', '/world'];

async function get(url) {
  const res = await fetch(SITE + url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`the site answers ${res.status}`);
  return res;
}

async function bare(code) {
  const out = await esbuild.transform(code, { minifyWhitespace: true, minifySyntax: true, legalComments: 'none', target: 'esnext' });
  return out.code.replace(/\b0x[0-9a-fA-F]+n\b/g, (x) => x.toLowerCase()); // 0xFFn and 0xffn are the same number
}

/** a file of sentences: nothing but a list, and each one written as in lib/lang. -> what is wrong, or null */
function sentences(lang, code) {
  const m = /^(?:window\.FW_I18N=\{"lang":"(\w\w)","d":(\{.*\})\};|Object\.assign\(window\.FW_I18N\.d,(\{.*\})\);)$/s.exec(code);
  if (!m || (m[1] && m[1] !== lang)) return 'it is not a list of sentences';
  for (const [k, v] of Object.entries(JSON.parse(m[2] || m[3]))) if (DICT[lang][k] !== v) return `it says something else than this repository for: ${k.slice(0, 60)}`;
  return null;
}
const walk = (d) => fs.readdirSync(path.join(PUBLIC, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name.endsWith('.js') ? [`/${d}/${e.name}`] : []));

async function main() {
  const scripts = walk('js');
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

  const known = new Set([...ours, ...Object.keys(LIBRARIES)]);
  const before = trouble.length;
  const read = new Set();
  let pages = 0;
  for (const lang of ['en', ...Object.keys(DICT)]) {
    for (const url of PAGES) {
      const res = await get(`${url}?lang=${lang}`).catch((e) => void (/404/.test(e.message) || trouble.push(`${url}: ${e.message}`))); // 404: this site does not offer it
      if (!res) continue;
      pages += 1;
      const policy = (/script-src ([^;]*)/.exec(res.headers.get('content-security-policy') || '') || [])[1];
      if ((policy || '').trim() !== "'self'") trouble.push(`${url}: this page allows scripts from: ${policy || 'anywhere'}`);
      const html = await res.text();
      if (/<script(?![^>]*\ssrc=)(?![^>]*type="application\/(?:ld\+)?json")[^>]*>/.test(html)) trouble.push(`${url}: a script is written in the page itself`);
      for (const [, src] of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) {
        const name = src.split('?')[0];
        if (known.has(name) || read.has(src)) continue;
        read.add(src);
        const wrong = lang !== 'en' && name.startsWith(`/lang/${lang}`) ? sentences(lang, await (await get(src)).text()) : 'it is not in this repository';
        if (wrong) trouble.push(`${url}: loads ${src}: ${wrong}`);
      }
    }
  }
  if (trouble.length === before) console.log(`${pages} pages read in ${1 + Object.keys(DICT).length} languages: they load these files and the sentences of lib/lang only, and forbid any other script`);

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
