'use strict';
// Token and network logos, served from our own site (the page's rules only allow images from here).
//
//   GET /api/logo/:chainId/:address     address = the token's contract (EVM), mint (Solana) or "native"
//
// Sources, by ADDRESS (never by name), fetched by this server and kept on disk:
//   1. the network's own coin (ETH, BNB, SOL, BTC...) and our fixed list (USDC, USDT): the local icon (web3icons);
//   2. a token VERIFIED by the route service: Trust Wallet's logo, else DexScreener's (paid token profile), else the
//      logo in LI.FI's token list, else the local icon of its symbol;
//   3. an UNVERIFIED token: DexScreener's or LI.FI's logo (the page keeps its red exclamation mark and its UNVERIFIED tag),
//      EXCEPT when its symbol or name copies a known token of that network (a fake "USDC"): plain letters, never a logo;
//      Both end with GeckoTerminal (224 networks), and, for a network named in lib/known.js, its own explorer: this is what
//      gives a picture to tokens pasted by hand on networks the other sources do not cover;
//   4. a FLAGGED token (honeypot, copy of a known token...) or anything unknown: plain letters.
// The browser never contacts these sources: nobody outside learns which tokens a user looks at.

const fs = require('node:fs');
const path = require('node:path');
const { getAddress } = require('ethers');
const Coin = require('./coin');

const MAX_BYTES = 800 * 1024;
const DAY = 86_400_000;
const TW_TTL = 30 * DAY;
const IMG_TTL = 7 * DAY;
const NEG_TTL = DAY;
// Trust Wallet's folder and DexScreener's name for each network we support
const TW_DIR = { 1: 'ethereum', 8453: 'base', 42161: 'arbitrum', 10: 'optimism', 137: 'polygon', 56: 'smartchain', 501: 'solana' };
const GT_CHAIN = require('./gecko-networks.json'); // chain id -> GeckoTerminal's name for it (CoinGecko's public list, 24 Dec 2026)
const KNOWN = require('./known');
const { limiter, net } = require('./security');
const JSON_HOSTS = new Set([
  'api.dexscreener.com',
  'api.geckoterminal.com',
  ...Object.values(KNOWN)
    .filter((k) => k.images)
    .map((k) => new URL(k.images).hostname),
]);
const DS_CHAIN = {
  1: 'ethereum',
  8453: 'base',
  42161: 'arbitrum',
  10: 'optimism',
  137: 'polygon',
  56: 'bsc',
  4663: 'robinhood',
  501: 'solana',
};
for (const n of require('./networks.json')) {
  if (n.tw) TW_DIR[n.id] = n.tw;
  if (n.ds) DS_CHAIN[n.id] = n.ds;
}
// Only these image hosts are ever contacted (the ones LI.FI's and DexScreener's logos point to): a link in a token list
// can never make this server call an internal address.
const IMAGE_HOSTS = new Set([
  'assets.geckoterminal.com',
  'gmgn.ai',
  ...Object.values(KNOWN)
    .filter((k) => k.images)
    .map((k) => new URL(k.images).hostname),
  'cdn.robinhood.com',
  'financialmodelingprep.com',
  'cdn.dexscreener.com',
  'dd.dexscreener.com',
  'raw.githubusercontent.com',
  'static.debank.com',
  'xstocks-metadata.backed.fi',
  'cdn.ondo.finance',
  'ipfs.io',
  'arweave.net',
  'assets.coingecko.com',
  'coin-images.coingecko.com',
  'img-cdn.magiceden.dev',
  'cdn.robinhood.com',
  'backpack.exchange',
  'i.ibb.co',
  'gateway.irys.xyz',
  'cf-ipfs.com',
  'i.postimg.cc',
  'storage.googleapis.com',
  'static.datapi.jup.ag',
  'metadata.coinbase.com',
  'i.imgur.com',
  'reserve.mento.org',
  's2.coinmarketcap.com',
  'cdn.sei.io',
  'assets.plume.org',
  'checkout-cdn.immutable.com',
  'gateway.pinata.cloud',
  'image-cdn.solana.fm',
  'shdw-drive.genesysgo.net',
]);
// tokens everyone knows: a token that is not verified may never be named like one of these. For dollar tokens and wrapped
// coins, even a name that starts or ends with them counts (USDC.e, USDCX, xWETH...), the usual disguises of a fake.
const MAJOR = [
  'USDC',
  'USDT',
  'DAI',
  'ETH',
  'WETH',
  'BTC',
  'WBTC',
  'CBBTC',
  'SOL',
  'WSOL',
  'BNB',
  'WBNB',
  'POL',
  'MATIC',
  'ARB',
  'OP',
  'USDE',
  'PYUSD',
  'FDUSD',
  'EURC',
  'LINK',
  'UNI',
];
const DISGUISE = ['USDC', 'USDT', 'DAI', 'USDE', 'PYUSD', 'FDUSD', 'EURC', 'WETH', 'WBTC', 'CBBTC', 'WSOL', 'WBNB'];
const NATIVE = new Set([
  'native',
  '0x0000000000000000000000000000000000000000',
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
  '11111111111111111111111111111111',
  'so11111111111111111111111111111111111111112',
]);
// a stricter header for images than for pages: an image opened on its own can run nothing
const IMG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

const norm = (s) =>
  String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
function hue(s) {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
// The plain disc: only letters and digits reach the SVG, so nothing in a token's name can be injected.
function monogramSvg(symbol) {
  const t =
    String(symbol || '?')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase() || '?';
  const size = t.length > 2 ? 11 : 14;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><circle cx="16" cy="16" r="16" fill="hsl(${hue(symbol)} 22% 30%)"/>` +
    `<text x="16" y="16" dy=".35em" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-weight="700" font-size="${size}" fill="#E8EAED">${t}</text></svg>`
  );
}
// what kind of picture this is, from its first bytes (never trusting a Content-Type header); SVG is never accepted
function imageType(b) {
  if (b.length < 16) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
// true when an unverified token's symbol or name copies a known token of this network
function impersonates(token, known) {
  const s = norm(token.symbol);
  const n = norm(token.name);
  if (!s && !n) return false;
  if (known.symbols.has(s) || known.symbols.has(n) || known.names.has(n) || known.names.has(s)) return true;
  return DISGUISE.some((k) => s.startsWith(k) || s.endsWith(k) || n === `${k}COIN`);
}

function mountLogos(
  app,
  {
    chains,
    solana,
    bitcoin,
    tokenList,
    lifiIds,
    stocks = null,
    warm = false,
    own = () => null /* the picture of a token launched here: a JPEG, false when it is set aside, null when it is not ours */,
    cacheDir,
    publicDir,
    fetchImpl = fetch,
    budgetPerHour = 600,
  }
) {
  const byId = new Map([...chains, ...(solana ? [solana] : []), ...(bitcoin ? [bitcoin] : [])].map((c) => [c.id, c]));
  const localDir = path.join(publicDir, 'img', 'crypto', 'tokens');
  const local = new Set(
    fs.existsSync(localDir)
      ? fs
          .readdirSync(localDir)
          .filter((f) => f.endsWith('.svg'))
          .map((f) => f.slice(0, -4))
      : []
  );
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
  } catch {
    /* read-only disk: logos are then fetched each time, within the budget */
  }

  // remote fetches are limited: a few at a time, a few hundred an hour
  let used = 0;
  let windowStart = Date.now();
  let inFlight = 0;
  const pending = new Map();
  const canFetch = () => {
    if (Date.now() - windowStart > 3_600_000) {
      windowStart = Date.now();
      used = 0;
    }
    return used < budgetPerHour && inFlight < 4;
  };
  // a list shows many pictures at once: each waits for its turn, a few seconds at most, rather than being refused
  const turn = async () => {
    for (let k = 0; k < 70 && !canFetch() && used < budgetPerHour; k += 1)
      await new Promise((r) => {
        setTimeout(r, 100);
      });
  };
  // the picture and the name of a token that a list of the trading pages already gave (lib/market/feeds.js, the same sources): nothing to look for
  const hints = new Map();
  function hint(id, addr, url, symbol = '', name = '') {
    let u;
    try {
      u = new URL(url);
    } catch {
      return;
    }
    if (u.protocol !== 'https:' || !IMAGE_HOSTS.has(u.hostname)) return;
    if (u.hostname === 'cdn.dexscreener.com') u.search = '?width=128&height=128&quality=90&format=auto';
    if (hints.size > 6000) hints.clear();
    hints.set(`${id}|${named(id, addr)}`, { url: u.href, symbol, name });
  }

  const localFile = (sym) => {
    const k = String(sym || '').toLowerCase();
    return /^[a-z0-9._-]{1,64}$/.test(k) && local.has(k) ? path.join(localDir, `${k}.svg`) : null;
  };
  // the coin of a newer network may have no icon of its own: its network's icon is the right picture
  const netFile = (c) => {
    const f = /^[a-z0-9-]{1,40}$/.test(String(c.icon || '')) ? path.join(publicDir, 'img', 'crypto', 'networks', `${c.icon}.svg`) : null;
    return f && fs.existsSync(f) ? f : null;
  };
  const named = (id, addr) => (id === 501 ? addr : addr.toLowerCase()); // the letters of a Solana address matter: two tokens can differ by one capital
  const cachePath = (id, addr, ext) => path.join(cacheDir, `${id}-${named(id, addr)}.${ext}`);
  const fresh = (p, ttl) => {
    try {
      return Date.now() - fs.statSync(p).mtimeMs < ttl;
    } catch {
      return false;
    }
  };
  const write = (p, b) => {
    try {
      fs.writeFileSync(p, b);
    } catch {
      /* no disk: still served this time */
    }
  };
  // nobody has to be logged in to ask for a logo: one place cannot use up what this server may look for in an hour, and what is not asked any more leaves the disk
  const asks = limiter(Math.ceil(budgetPerHour / 2), 3_600_000);
  const kept = (id, addr) => fresh(cachePath(id, addr, 'png'), TW_TTL) || fresh(cachePath(id, addr, 'img'), IMG_TTL);
  const tidy = () => {
    let names = [];
    try {
      names = fs.readdirSync(cacheDir);
    } catch {
      return;
    }
    for (const f of names) {
      const p = path.join(cacheDir, f);
      if (!fresh(p, /\.none/.test(f) ? 2 * NEG_TTL : 60 * DAY)) {
        try {
          fs.unlinkSync(p);
        } catch {
          /* already gone */
        }
      }
    }
  };
  tidy();
  setInterval(tidy, DAY).unref();

  async function get(url, { json = false } = {}) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (u.protocol !== 'https:' || u.port || u.username || (!json && !IMAGE_HOSTS.has(u.hostname)) || (json && !JSON_HOSTS.has(u.hostname)))
      return null;
    if (!canFetch()) return null;
    used += 1;
    inFlight += 1;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetchImpl(u.href, {
        signal: ctl.signal,
        redirect: 'error',
        headers: { Accept: json ? 'application/json' : 'image/webp,image/png,image/jpeg,image/gif' },
      });
      if (!r.ok) return r.status === 404 ? 404 : null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > (json ? 2 * 1024 * 1024 : MAX_BYTES)) return null;
      if (json) {
        try {
          return JSON.parse(buf.toString('utf8'));
        } catch {
          return null;
        }
      }
      return imageType(buf) ? buf : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      inFlight -= 1;
    }
  }

  // DexScreener's token profile for this address: { image, symbol, name } or null
  async function dexScreener(id, addr) {
    const slug = DS_CHAIN[id];
    if (!slug) return null;
    const pairs = await get(`https://api.dexscreener.com/tokens/v1/${slug}/${addr}`, { json: true });
    if (!Array.isArray(pairs)) return null;
    const same = (a) => (id === 501 ? a === addr : String(a).toLowerCase() === addr.toLowerCase());
    const p = pairs.find((x) => x && x.baseToken && same(x.baseToken.address) && x.info && typeof x.info.imageUrl === 'string');
    if (!p) return null;
    let image = p.info.imageUrl;
    try {
      const u = new URL(image);
      if (u.hostname === 'cdn.dexscreener.com') {
        u.search = '?width=128&height=128&quality=90&format=auto';
        image = u.href;
      }
    } catch {
      return null;
    }
    return { image, symbol: p.baseToken.symbol, name: p.baseToken.name };
  }

  // GeckoTerminal's record for this address: { image, symbol, name }, null when it knows none, undefined when it did not answer
  const gtSeen = new Map();
  async function gecko(id, addr) {
    const slug = Object.hasOwn(GT_CHAIN, id) ? GT_CHAIN[id] : null;
    if (!slug) return null;
    const k = `${id}|${addr}`;
    const hit = gtSeen.get(k);
    if (hit && Date.now() - hit.at < 3_600_000) return hit.v;
    const j = await get(`https://api.geckoterminal.com/api/v2/networks/${slug}/tokens/${id === 501 ? addr : addr.toLowerCase()}`, {
      json: true,
    });
    if (j === null) return undefined; // busy (30 calls a minute): asked again later
    const a = j && j.data && j.data.attributes;
    const v = a
      ? { image: /^https:\/\//.test(a.image_url || '') ? a.image_url : null, symbol: String(a.symbol || ''), name: String(a.name || '') }
      : null;
    if (gtSeen.size > 3000) gtSeen.clear();
    gtSeen.set(k, { at: Date.now(), v });
    return v;
  }
  // the network's own explorer (Blockscout), only for networks named in lib/known.js
  async function explorerLogo(id, addr) {
    const base = (KNOWN[id] || {}).images;
    if (!base) return null;
    const j = await get(`${base}/api/v2/tokens/${addr}`, { json: true });
    return j === null ? undefined : j && typeof j.icon_url === 'string' ? j.icon_url : null;
  }

  // the first picture found among the sources, kept on disk; one download at a time per token
  function remoteLogo(id, addr, sources) {
    const key = `${id}|${named(id, addr)}|${sources.join(',')}`;
    if (pending.has(key)) return pending.get(key);
    const job = (async () => {
      for (const ext of ['png', 'img']) {
        const p = cachePath(id, addr, ext);
        if (fresh(p, ext === 'png' ? TW_TTL : IMG_TTL)) return fs.readFileSync(p);
      }
      const none = cachePath(id, addr, `none2-${sources[0]}`);
      if (fresh(none, NEG_TTL)) return null;
      let failed = false;
      const before = used;
      for (const s of sources) {
        let url = null;
        if (s === 'tw' && TW_DIR[id])
          url = `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/${TW_DIR[id]}/assets/${id === 501 ? addr : getAddress(addr)}/logo.png`;
        if (s === 'ds') {
          const d = await dexScreener(id, addr);
          url = d && d.image;
        }
        if (s === 'gt') {
          const g = await gecko(id, addr);
          if (g === undefined) failed = true;
          url = g && g.image;
        }
        if (s === 'ex') {
          url = await explorerLogo(id, addr);
          if (url === undefined) failed = true;
        }
        if (s.startsWith('http')) url = s;
        if (!url) continue;
        const b = await get(url);
        if (Buffer.isBuffer(b)) {
          write(cachePath(id, addr, 'img'), b);
          return b;
        }
        if (b === null && !canFetch()) failed = true; // out of budget: try again later rather than remember "none"
      }
      if (!failed && used > before) write(none, ''); // no source for this network: nothing was asked, nothing is worth remembering
      return null;
    })().finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  }

  const send = (res, type, body, maxAge) => {
    res.set({ 'Content-Type': type, 'Cache-Control': `public, max-age=${maxAge}` });
    res.send(body);
  };
  const sendSvgFile = (res, file, maxAge) => send(res, 'image/svg+xml', fs.readFileSync(file), maxAge);
  const sendMono = (res, sym, maxAge) => send(res, 'image/svg+xml; charset=utf-8', monogramSvg(sym), maxAge);
  const sendImg = (res, buf, maxAge) => send(res, imageType(buf) || 'application/octet-stream', buf, maxAge);

  // a stock token's logo: the company's own logo by its ticker (Financial Modeling Prep's public images), else Robinhood's
  const stockSources = (st) => [
    ...(/^[A-Z0-9.]{1,12}$/.test(st.symbol) ? [`https://financialmodelingprep.com/image-stock/${encodeURIComponent(st.symbol)}.png`] : []),
    ...(st.logoUrl ? [st.logoUrl] : []),
  ];
  // All stock logos are fetched once in the background (one every 2 seconds, within the hourly budget), so a long list
  // shows real logos rather than letters while only 4 can be fetched at the same time.
  if (warm && stocks && stocks.enabled) {
    const sleep = (ms) =>
      new Promise((r) => {
        const t = setTimeout(r, ms);
        if (t.unref) t.unref();
      });
    const run = async () => {
      try {
        await stocks.registry();
        for (const st of stocks.list()) {
          if (fresh(cachePath(stocks.chainId, st.address, 'img'), IMG_TTL)) continue;
          while (!canFetch()) await sleep(5000);
          await remoteLogo(stocks.chainId, st.address, stockSources(st)).catch(() => null);
          await sleep(2000);
        }
      } catch {
        /* next start */
      }
    };
    const t = setTimeout(run, 15_000);
    if (t.unref) t.unref();
  }

  const hint0 = (req) => String(req.query.s || '').slice(0, 20);
  app.get('/api/logo/:chain/:address', async (req, res) => {
    res.set({ 'Content-Security-Policy': IMG_CSP, 'X-Content-Type-Options': 'nosniff' });
    const id = Number(req.params.chain);
    // a network a user added by hand is not in our list: its tokens still get a picture when GeckoTerminal covers it
    const c =
      byId.get(id) ||
      (Object.hasOwn(GT_CHAIN, id)
        ? { id, symbol: NATIVE.has(String(req.params.address || '').toLowerCase()) ? hint0(req) : '', tokens: [], ...(KNOWN[id] || {}) }
        : null);
    const raw = String(req.params.address || '');
    const hint = String(req.query.s || '');
    if (!c || raw.length > 64) return sendMono(res, hint, 3600);
    const isSol = id === (solana && solana.id);
    // 1. the network's own coin
    if (NATIVE.has(raw.toLowerCase())) {
      const f = localFile(c.symbol) || netFile(c);
      return f ? sendSvgFile(res, f, 86400) : sendMono(res, c.symbol, 86400);
    }
    const valid = isSol ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw) : /^0x[0-9a-fA-F]{40}$/.test(raw);
    if (!valid) return sendMono(res, hint, 3600);
    const same = (a) => (isSol ? a === raw : String(a).toLowerCase() === raw.toLowerCase());
    if (Coin.isOurs(id, raw))
      return res.set('Cache-Control', 'public, max-age=3600').sendFile(path.join(__dirname, '..', 'public', 'img', 'app-192.png')); // the platform's own token
    const born = !isSol && own(id, raw);
    if (born) return sendImg(res, born, 3600);
    if (born === false && !isSol) return sendMono(res, hint, 3600);
    //    our fixed list (USDC, USDT): the local icon
    const fixed = (c.tokens || []).find((t) => same(t.address || t.mint));
    if (fixed) {
      const f = localFile(fixed.symbol);
      return f ? sendSvgFile(res, f, 86400) : sendMono(res, fixed.symbol, 86400);
    }
    const place = net(req.ip);
    if (!kept(id, raw)) {
      if (!asks.check(place)) return sendMono(res, hint, 600);
      asks.hit(place);
    }
    //    Robinhood Stock Tokens: the logo from Robinhood's own registry, only for the official contracts
    let stockNames = null;
    if (stocks && stocks.enabled && id === stocks.chainId) {
      try {
        await stocks.registry();
      } catch {
        /* registry unreachable: treated as any other token */
      }
      const st = stocks.find(id, raw);
      if (st) {
        // the company's own logo by its ticker (Financial Modeling Prep's public images), else Robinhood's picture
        const img = await remoteLogo(id, raw, stockSources(st));
        return img ? sendImg(res, img, 86400) : sendMono(res, st.symbol, 120); // letters for now: try again soon
      }
      stockNames = stocks.list();
    }
    let list = [];
    let listFailed = false;
    if (lifiIds.has(id)) {
      try {
        list = await tokenList(id);
      } catch {
        listFailed = true;
      }
    }
    const listed = list.find((t) => same(t.address)) || null;
    const status = listed ? listed.verificationStatus : 'unlisted';
    if (status === 'flagged') return sendMono(res, listed.symbol, 3600); // 4. never a logo for a token marked risky
    const lifiLogo = listed && typeof listed.logoURI === 'string' ? listed.logoURI : null;
    // 2. verified
    if (status === 'verified') {
      const img = await remoteLogo(id, raw, ['tw', 'ds', ...(lifiLogo ? [lifiLogo] : []), 'gt', 'ex']);
      if (img) return sendImg(res, img, 86400);
      const f = localFile(listed.symbol);
      return f ? sendSvgFile(res, f, 3600) : sendMono(res, listed.symbol, 3600);
    }
    // 3. unverified or not on the list: only if it does not look like a known token of this network
    const known = { symbols: new Set(MAJOR), names: new Set() };
    known.symbols.add(norm(c.symbol));
    for (const t of c.tokens || []) known.symbols.add(norm(t.symbol));
    // on Robinhood Chain, a copy of a Stock Token (its ticker from 3 letters, or its name) never gets a picture
    for (const t of stockNames || []) {
      if (t.symbol.length >= 3) known.symbols.add(norm(t.symbol));
      if (norm(t.name).length >= 4) known.names.add(norm(t.name));
    }
    for (const t of list)
      if (t.verificationStatus === 'verified') {
        known.symbols.add(norm(t.symbol));
        if (norm(t.name).length >= 4) known.names.add(norm(t.name));
      }
    known.symbols.delete('');
    let who = listed || { symbol: hint, name: '' };
    const given = listed ? null : hints.get(`${id}|${named(id, raw)}`) || null;
    if (given && given.symbol) who = given;
    if (!kept(id, raw)) await turn();
    if (!listed && !(given && given.symbol)) {
      const d = (await dexScreener(id, raw).catch(() => null)) || (await gecko(id, raw).catch(() => null));
      if (d) who = { symbol: d.symbol, name: d.name };
    } // unlisted: the name it trades under
    if (Coin.copies(who)) return sendMono(res, who.symbol, 3600);
    // a famous name that the list does not know at this address: a copy, unless the public library of Trust Wallet, where a person reads each picture before it goes in, has this very address
    if (impersonates(who, known)) {
      const own = TW_DIR[id] ? await remoteLogo(id, raw, ['tw']) : null;
      return own ? sendImg(res, own, 86400) : sendMono(res, who.symbol, 3600);
    }
    const img = await remoteLogo(id, raw, [...(given ? [given.url] : []), 'ds', ...(lifiLogo ? [lifiLogo] : []), 'gt', 'ex']);
    if (img) return sendImg(res, img, 21600);
    return sendMono(res, who.symbol, listFailed ? 300 : 900);
  });

  return { monogramSvg, hint };
}

module.exports = { mountLogos, monogramSvg, impersonates, imageType, TW_DIR, DS_CHAIN, IMAGE_HOSTS };
