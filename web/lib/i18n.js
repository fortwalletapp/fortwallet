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
// ---- pages: the English page, translated once and kept ----
const { translateHtml } = require('./i18n-html');
const crypto = require('node:crypto');
const pages = new Map();
function page(html, lang) {
  if (!DICT[lang]) return html;
  const key = `${lang}${crypto.createHash('sha1').update(html).digest('base64')}`;
  let out = pages.get(key);
  if (!out) {
    out = translateHtml(html, (k) => DICT[lang][k]);
    if (pages.size > 300) pages.clear();
    pages.set(key, out);
  }
  return out;
}
// ---- the sentences the scripts of the pages can write, as a file of its own ----
const FILE = {};
for (const c of Object.keys(DICT)) {
  const d = {};
  for (const [k, v] of Object.entries(DICT[c])) if (!/<\/?\d/.test(k)) d[k] = v;
  const body = `window.FW_I18N=${JSON.stringify({ lang: c, d }).replace(/</g, '\\u003c')};`;
  FILE[c] = { body, v: crypto.createHash('sha1').update(body).digest('hex').slice(0, 10) };
}
function mount(app) {
  app.get('/lang/:file', (req, res, next) => {
    const f = FILE[String(req.params.file).replace(/\.js$/, '')];
    if (!f) return next();
    res.type('application/javascript').set('Cache-Control', req.query.v === f.v ? 'public, max-age=31536000, immutable' : 'no-cache');
    return res.send(f.body);
  });
}
module.exports = { page, mount, FILE, LANGS, CODES, HTML_LANG, DICT, langOfIp, langOf, chosen, t };
