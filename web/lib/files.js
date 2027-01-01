'use strict';
// The files of the pages, with the least work for everybody.
//   - A page names each file with the print of what it holds (views/pages.js v()): /css/site.css?v=8f2c… Such an address always gives the same thing, so a browser keeps it for a year and never asks again.
//   - Scripts, styles and drawings are made small once, when the first person asks for them, then kept in memory: nothing is compressed again for each visitor, neither here nor by the server in front.
// Everything else (pictures, a browser that understands no compression, a part of a file) goes on to express.static.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const br = promisify(zlib.brotliCompress);
const gz = promisify(zlib.gzip);
const YEAR = 'public, max-age=31536000, immutable';
const HOUR = 'public, max-age=3600';
const DAY = 'public, max-age=86400, stale-while-revalidate=604800';
const KIND = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const printOf = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 12);

/** how long a browser may keep a file. version(path): the print of what it holds now */
function keep(res, file, root, version) {
  const q = res.req && res.req.query && res.req.query.v;
  const url = `/${path.relative(root, file).split(path.sep).join('/')}`;
  if (url.startsWith('/fonts/') && url.endsWith('.woff2')) return YEAR;
  if (typeof q === 'string' && /^[0-9a-f]{12}$/.test(q) && q === version(url)) return YEAR;
  return url.startsWith('/img/') ? DAY : HOUR;
}

/** a text that we made ourselves, small in both ways */ const pack = (text) => {
  const b = Buffer.from(text);
  const v = printOf(b);
  return {
    br: zlib.brotliCompressSync(b, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: b.length },
    }),
    gz: zlib.gzipSync(b, { level: 9 }),
    raw: b,
    tag: `"${v}"`,
    v,
  };
};
/** sends it in the way that this browser reads. next: when it reads none of them and we kept no plain copy */
function give(req, res, next, k, kind, cache) {
  const says = String(req.headers['accept-encoding'] || '');
  const how = /\bbr\b/.test(says) ? 'br' : /\bgzip\b/.test(says) ? 'gzip' : null;
  if (!how && !k.raw) return next();
  const body = how === 'br' ? k.br : how ? k.gz : k.raw;
  res.vary('Accept-Encoding');
  res.set('Cache-Control', cache);
  res.set('ETag', k.tag);
  if (req.fresh) {
    res.status(304).end();
    return undefined;
  }
  res.set({ 'Content-Type': kind, 'Content-Length': String(body.length), ...(how ? { 'Content-Encoding': how } : {}) });
  if (req.method === 'HEAD') res.end();
  else res.end(body);
  return undefined;
}

function small(root, { dev = false, most = 3_000_000 } = {}) {
  const kept = new Map(); /* path -> { br, gz, tag, v, at } once it is ready, or { busy } */
  async function make(url, file) {
    const s = await fs.promises.stat(file);
    if (!s.isFile() || s.size > most || s.size < 400) {
      kept.set(url, { not: true, at: s.mtimeMs });
      return;
    }
    const b = await fs.promises.readFile(file);
    const v = printOf(b);
    const [x, y] = await Promise.all([
      br(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: b.length } }),
      gz(b, { level: 9 }),
    ]);
    kept.set(url, { br: x, gz: y, tag: `"${v}"`, v, at: s.mtimeMs });
  }
  return (req, res, next) => {
    if (
      (req.method !== 'GET' && req.method !== 'HEAD') ||
      req.headers.range ||
      !/^\/(?:css|js|vendor|img)\/[\w./-]+$/.test(req.path) ||
      req.path.includes('..')
    )
      return next();
    const kind = KIND[path.extname(req.path)];
    if (!kind) return next();
    const url = req.path;
    const file = path.join(root, url);
    let k = kept.get(url);
    if (dev && k && !k.busy) {
      try {
        if (fs.statSync(file).mtimeMs !== k.at) k = null;
      } catch {
        k = null;
      }
    }
    if (!k) {
      if (kept.size > 2000) kept.clear();
      kept.set(url, { busy: true });
      make(url, file).catch(() => kept.set(url, { not: true, at: 0 }));
      return next();
    }
    if (k.busy || k.not) return next();
    return give(req, res, next, k, kind, dev ? 'public, max-age=0' : req.query.v === k.v ? YEAR : url.startsWith('/img/') ? DAY : HOUR);
  };
}
module.exports = { small, keep, pack, give, printOf, YEAR, KIND };
