'use strict';
// Languages of the site: English, Chinese, Spanish, Italian. The visitor's own choice wins (cookie fw_lang); otherwise the country
// they connect from decides, looked up in a table kept here (nothing about the visitor is sent anywhere, nothing is stored).
// Texts are written in English in the code; lib/lang/<code>.json gives their translation, keyed by the English sentence.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const net = require('node:net');
const LANGS = [
  ['en', 'English'],
  ['zh', '中文'],
  ['es', 'Español'],
  ['it', 'Italiano'],
];
const CODES = ['en', 'zh', 'es', 'it'];
const HTML_LANG = { en: 'en', zh: 'zh-Hans', es: 'es', it: 'it' };
const DICT = {};
for (const c of CODES.slice(1)) {
  try {
    DICT[c] = JSON.parse(fs.readFileSync(path.join(__dirname, 'lang', `${c}.json`), 'utf8'));
  } catch {
    DICT[c] = {};
  }
}
let G = null;
function geo() {
  if (G) return G;
  try {
    const b = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'geo-lang.bin.gz')));
    G = { b, n4: b.readUInt32BE(0), n6: b.readUInt32BE(4) };
  } catch {
    G = { b: null, n4: 0, n6: 0 };
  }
  return G;
}
const search = (n, start, end, lang, x) => {
  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (x < start(m)) hi = m - 1;
    else if (x > end(m)) lo = m + 1;
    else return CODES[lang(m)];
  }
  return 'en';
};
function v6top(ip) {
  // the first 64 bits
  const [a, b] = ip.split('::');
  const h = a ? a.split(':') : [];
  const t = b ? b.split(':') : [];
  const all = b === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length - (ip.includes('.') ? 1 : 0))).fill('0'), ...t];
  return all.slice(0, 4).reduce((n, x) => (n << 16n) | BigInt(parseInt(x || '0', 16) || 0), 0n);
}
function langOfIp(raw) {
  const ip = String(raw || '')
    .replace(/^::ffff:(?=\d+\.)/i, '')
    .replace(/%.*$/, '');
  const kind = net.isIP(ip);
  const { b, n4, n6 } = geo();
  if (!kind || !b) return 'en';
  if (kind === 4)
    return search(
      n4,
      (i) => b.readUInt32BE(8 + i * 9),
      (i) => b.readUInt32BE(12 + i * 9),
      (i) => b[16 + i * 9],
      ip.split('.').reduce((n, x) => n * 256 + Number(x), 0)
    );
  const o = 8 + n4 * 9;
  return search(
    n6,
    (i) => b.readBigUInt64BE(o + i * 17),
    (i) => b.readBigUInt64BE(o + i * 17 + 8),
    (i) => b[o + i * 17 + 16],
    v6top(ip)
  );
}
const chosen = (req) => {
  const m = /(?:^|;\s*)fw_lang=([a-z]{2})(?:;|$)/.exec(req.headers.cookie || '');
  return m && CODES.includes(m[1]) ? m[1] : null;
};
const asked = (req) => (req.query && CODES.includes(req.query.lang) ? req.query.lang : null); // a link such as /?lang=es
const langOf = (req) => asked(req) || chosen(req) || langOfIp(req.ip);
const t = (lang, en, vars = {}) =>
  ((DICT[lang] || {})[en] || en).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));
/** a whole sentence with its numbers already in it ("Bought BTC for $300, stop at 5%."): the sentence of the dictionary that has the same words, as public/js/i18n.js does in the browser */
const PATS = {};
function pats(lang) {
  if (!PATS[lang])
    PATS[lang] = Object.entries(DICT[lang] || {})
      .filter(([k]) => /\{\d\}/.test(k))
      .map(([k, v]) => {
        const names = [];
        const re = k
          .split(/(\{\d\})/)
          .map((p) => {
            const m = /^\{(\d)\}$/.exec(p);
            if (!m) return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            names.push(m[1]);
            return '([\\s\\S]*?)';
          })
          .join('');
        return {
          re: new RegExp(`^${re}$`),
          names,
          v,
          c: k.split(/\{\d\}/).reduce((a, b) => (b.length > a.length ? b : a)),
          n: k.replace(/\{\d\}/g, '').length,
        };
      })
      .sort((a, b) => b.n - a.n);
  return PATS[lang];
}
function said(lang, s, deep = 0) {
  const x = String(s).trim();
  if (!DICT[lang] || !/[A-Za-z]{2}/.test(x) || x.length > 900) return s;
  if (DICT[lang][x]) return DICT[lang][x];
  if (deep < 4)
    for (const p of pats(lang)) {
      if (!x.includes(p.c)) continue;
      const m = p.re.exec(x);
      if (!m) continue;
      const g = {};
      p.names.forEach((n, i) => {
        g[n] = m[i + 1];
      });
      return p.v.replace(/\{(\d)\}/g, (z, n) => said(lang, g[n] || '', deep + 1)).trim();
    }
  return s;
}
// ---- pages: the English page, translated once and kept ----
const { translateHtml } = require('./i18n-html');
const Files = require('./files');
const crypto = require('node:crypto');
const pages = new Map();
/** a sentence that carries a number, such as the title of a shared link: "0.07 SOL was sleeping…" is in the dictionary as "{0} SOL was sleeping…" */
const counted = (d, k) => {
  const n = /\d+(\.\d+)?/.exec(k);
  const v = n && d[k.replace(n[0], '{0}')];
  return v ? v.replace('{0}', n[0]) : undefined;
};
function page(html, lang) {
  if (!DICT[lang]) return html;
  const key = `${lang}${crypto.createHash('sha1').update(html).digest('base64')}`;
  let out = pages.get(key);
  if (!out) {
    out = translateHtml(html, (k) => DICT[lang][k] ?? counted(DICT[lang], k));
    if (pages.size > 300) pages.clear();
    pages.set(key, out);
  }
  return out;
}
// ---- the sentences the scripts of the pages can write, as a file of its own ----
// Most sentences are in the pages themselves, which arrive translated: a browser only needs those that the scripts of its page write, and those that our server answers. So there is one file for all the pages (what
// everybody's scripts and the server say, kept for a year), and a small one with what the scripts of this page add. Who writes which sentence is read in the code itself, once, when somebody first asks.
const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['public/js/walletconnect.js', 'public/js/world/lib.js', 'public/js/charts-lib.js']);
const ALWAYS = ['common', 'i18n', 'embed', 'assist', 'seedwords', 'keybox', 'walletmenu', 'huntlib', 'gifthint', 'door', 'counter'];
const SEED = 10;
let M = null;
function map() {
  if (M) return M;
  const list = (d, out = []) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== 'lang') list(p, out);
      } else if (p.endsWith('.js') && !SKIP.has(p)) out.push(p);
    }
    return out;
  };
  const keys = [...new Set(Object.values(DICT).flatMap(Object.keys))].filter((k) => !/<\/?\d/.test(k));
  const first = new Map();
  const who = new Map(keys.map((k) => [k, new Set()]));
  const base = new Set();
  // a sentence is looked for by the longest run of it that no code can have written in another way: no quote, no accent, no number that comes from elsewhere. Too short a run proves nothing: the sentence goes to everybody
  for (const k of keys) {
    const c = k
      .split(/\{\w+\}|[^A-Za-z0-9 ,.:;()]/)
      .sort((a, b) => b.length - a.length)[0]
      .trim();
    if (c.length < SEED) {
      base.add(k);
      continue;
    }
    const h = c.slice(0, SEED);
    if (!first.has(h)) first.set(h, []);
    first.get(h).push([k, c]);
  }
  const text = new Map();
  for (const f of [...list('public/js'), ...list('lib'), ...list('shared'), ...list('views'), 'server.js']) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
    text.set(f, s);
    for (let i = 0; i + SEED <= s.length; i += 1) {
      const l = first.get(s.slice(i, i + SEED));
      if (l) for (const [k, c] of l) if (s.startsWith(c, i)) who.get(k).add(f);
    }
  }
  const ours = (f) => /^(lib|shared|server)/.test(f);
  const both = new Set(ALWAYS.map((n) => `public/js/${n}.js`));
  for (const [f, s] of text) if (ours(f)) for (const m of s.matchAll(/public\/js\/([\w/-]+)/g)) both.add(`public/js/${m[1]}.js`); // what the server says with a file of the pages
  for (const [k, w] of who) if (!w.size || [...w].some((f) => ours(f) || both.has(f))) base.add(k);
  /* nobody writes it as it is: made of pieces, so everybody gets it */ const by = new Map();
  for (const [k, w] of who)
    if (!base.has(k))
      for (const f of w)
        if (f.startsWith('public/')) {
          const n = f.slice(10, -3);
          if (!by.has(n)) by.set(n, []);
          by.get(n).push(k);
        }
  const calls = new Map();
  for (const [f, s] of text)
    if (f.startsWith('public/')) calls.set(f.slice(10, -3), [...new Set([...s.matchAll(/\/js\/([\w/-]+)\.js/g)].map((m) => m[1]))]);
  M = { base, by, calls, who };
  return M;
}
const files = new Map();
const LANG = /^(zh|es|it)$/;
const body = (lang, keys) =>
  JSON.stringify(Object.fromEntries(keys.filter((k) => DICT[lang][k] !== undefined).map((k) => [k, DICT[lang][k]]))).replace(
    /</g,
    '\\u003c'
  );
/** set: '' for the file of everybody, or the names of some scripts ("send+world~map") */
function file(lang, set) {
  const id = `${lang}/${set}`;
  if (files.has(id)) return files.get(id);
  const { base, by } = map();
  let f;
  if (!set) f = Files.pack(`window.FW_I18N={"lang":"${lang}","d":${body(lang, [...base])}};`);
  else {
    const names = set.split('+').map((n) => n.replaceAll('~', '/'));
    if (names.length > 60 || names.some((n) => !by.has(n))) return null;
    f = Files.pack(`Object.assign(window.FW_I18N.d,${body(lang, [...new Set(names.flatMap((n) => by.get(n)))])});`);
  }
  if (files.size > 400) files.clear();
  files.set(id, f);
  return f;
}
/** the lines of a page that bring its sentences, for the scripts that it names */
function scripts(lang, html) {
  if (!LANG.test(lang)) return '';
  const { by, calls } = map();
  const all = new Set();
  const add = (n) => {
    if (all.has(n)) return;
    all.add(n);
    for (const x of calls.get(n) || []) add(x);
  };
  for (const m of html.matchAll(/\/js\/([\w/-]+)\.js/g)) add(m[1]);
  const set = [...all]
    .filter((n) => by.has(n))
    .sort()
    .map((n) => n.replaceAll('/', '~'))
    .join('+');
  return `<script src="/lang/${lang}.js?v=${file(lang, '').v}"></script>${set ? `<script src="/lang/${lang}/${set}.js?v=${file(lang, set).v}"></script>` : ''}`;
}
function mount(app) {
  const go = (set) => (req, res, next) => {
    const lang = String(req.params.lang || '').replace(/\.js$/, '');
    const s = set ? String(req.params.set || '').replace(/\.js$/, '') : '';
    if (!LANG.test(lang) || (set && !/^[\w+~-]{1,1500}$/.test(s))) return next();
    const f = file(lang, s);
    return f ? Files.give(req, res, next, f, Files.KIND['.js'], req.query.v === f.v ? Files.YEAR : 'no-cache') : next();
  };
  app.get('/lang/:lang', go(false));
  app.get('/lang/:lang/:set', go(true));
}
module.exports = { said, page, mount, scripts, map, LANGS, CODES, HTML_LANG, DICT, langOfIp, langOf, chosen, t };
