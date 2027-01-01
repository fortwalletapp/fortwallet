'use strict';
// Crypto news, live: what the official channels of newsrooms, exchanges and data companies write on Telegram. Only their public pages are read (t.me/s/<channel>): no account, no key.
//   - Crypto only, and nothing that sells: a message that names no coin, no chain and no word of this world is left out; advertising, contests, claims and invitations too.
//   - A message is a text here, never a door: its links are taken out, and a message that holds the address of a token or of a wallet is dropped. A channel can be stolen one day.
//   - What is shown is the beginning of the message, with the name of the channel and a link to the original. After 72 hours it is deleted, and at once when its channel deletes it.
//   - The same story told by several channels is shown once, with their names.
// The words belong to the channels. Nobody at Fort Wallet writes, checks or recommends them: the page says so.
const MIN = 60_000;
const HOUR = 60 * MIN;
const KEEP = 72 * HOUR;
const MOST = 300;
/** channel, name, kind. Each one is named by the official site of its owner, or carries the check mark of Telegram (looked at on 29 December 2026) */
const CHANNELS = [
  ['WatcherGuru', 'Watcher Guru', 'press'],
  ['cointelegraph', 'Cointelegraph', 'press'],
  ['CoinDeskGlobal', 'CoinDesk', 'press'],
  ['the_block_crypto', 'The Block', 'press'],
  ['DecryptNews', 'Decrypt', 'press'],
  ['wublockchainenglish', 'Wu Blockchain', 'press'],
  ['CryptoSlateNews', 'CryptoSlate', 'press'],
  ['cryptobriefing', 'Crypto Briefing', 'press'],
  ['CryptoPotato', 'CryptoPotato', 'press'],
  ['www_Bitcoin_com', 'Bitcoin.com News', 'press'],
  ['coinbureau', 'Coin Bureau', 'press'],
  ['CoinMarketCapAnnouncements', 'CoinMarketCap', 'chatty'],
  ['cryptoquant_official', 'CryptoQuant', 'data'],
  ['whale_alert_io', 'Whale Alert', 'whale'],
  ['binance_announcements', 'Binance', 'exchange'],
];
const COINS = {
  BTC: /\bbitcoin\b|\bBTC\b|\bsatoshi/i,
  ETH: /\bethereum\b|\bether\b|\bETH\b/i,
  SOL: /\b[Ss]olana\b|\bSOLANA\b|\bSOL\b/,
  XRP: /\bXRP\b|\bripple\b|\bXRPL\b/i,
  BNB: /\bBNB\b/,
  USDT: /\bUSDT\b|\btether\b/i,
  USDC: /\bUSDC\b|\bcircle\b(?=.*(stablecoin|USDC|arc))/i,
  HYPE: /\bhyperliquid\b|\$HYPE\b/i,
  DOGE: /\b[Dd]ogecoin\b|\bDOGE\b/,
  TRX: /\btron\b(?! legacy)|\bTRX\b/i,
  ADA: /\b[Cc]ardano\b|\bADA\b/,
  ZEC: /\bzcash\b|\bZEC\b/i,
  SUI: /\bSui\b|\bSUI\b/,
  LINK: /\bchainlink\b/i,
  AVAX: /\bavalanche\b(?=.*(chain|AVAX|network))|\bAVAX\b/i,
  PUMP: /\bpump\.?fun\b|\$PUMP\b/i,
};
/** a word that only this world uses. "cryptography" is not one of them */
const WORLD =
  /\bcrypto(currenc(y|ies)|s)?\b(?!graph)|\bblockchains?\b|\bstable-?coins?\b|\baltcoins?\b|\bmeme-?coins?\b|\bde-?fi\b|\bon-?chain\b|\bweb3\b|\bnfts?\b|\btoken(s|ized|ised|ization|isation|izes)?\b(?!.{0,18}\b(per|limit|window|model|usage|prices? of ai)\b)|\bdigital assets?\b|\bvirtual assets?\b|\bcoinbase\b|\bbinance\b|\bkraken\b|\bbybit\b|\bokx\b|\bkucoin\b|\bbitget\b|\bgemini exchange\b|\buniswap\b|\baave\b|\blido\b|\bmetamask\b|\bledger\b(?= wallet| live| nano)|\bphantom wallet\b|\bmicrostrategy\b|\bmetaplanet\b|\bbitmine\b|\bmt\.? ?gox\b|\bself-custody\b|\bcold wallets?\b|\bhot wallets?\b|\bhash ?rate\b|\bhalving\b|\bstaking\b|\bvalidators?\b|\blayer[- ]?2\b|\brollups?\b(?! -)|\bperps?\b|\bspot etfs?\b|\bpolymarket\b|\bkalshi\b|\bsmart contracts?\b|\brug ?pull/i;
/** what sells, invites, or asks to act. It is left out, whoever writes it */
const SELLS =
  /\b(giveaways?|give away|airdrop(s|ped)?|presale|pre-sale|whitelist|promo(tion|tions|tional)?|sponsored|advertis\w+|partner content|press release|referral|voucher|coupon|bonus(es)?|cash ?back|prize( pool)?|lucky draw|raffle|contest|tournament|trading competition|win (up to|\$|a |an )|wins? \$|earn (up to|\$)|share (up to|\$)|grab|sign ?up|register (now|here|today)|subscribe|join (us|now|our|the)|follow (us|on)|use code|claim (your|now|the|it)|connect your wallet|verify your wallet|mint (now|is live)|click|link in bio|contact (us|sales|api)|book a demo|download (the|our)|dm (us|me)|vip|signals?( group)?|100x|1000x|gems?\b|moonshot|casino|betting|zero (maker |trading )?fees?|limited[- ]time|last call|don'?t miss|early bird|tickets?|webinar|live (now|replay|on|session|stream)|we'?re live|x spaces?|ama\b|podcast|episode|ep\. ?\d|roll-?up -|newsletter|daily \||reply (to|below)|let'?s see it|comment below|what'?s your)\b/i;
const NOISE =
  /^(news \| markets.*|read (more|analysis|the (full )?(report|story|article)).*|learn more.*|details?|get the data.*|full (story|article).*|watch (now|here|the).*|source:?.*|disclaimer.*|via .*|➖+|[-_=·•|→👉👇\s]+|all .* below.*|@\w+)$/i;
const EXCHANGE =
  /\b(will list|lists|will add|delist|will delist|cease support|discontinue support|completes? (the )?integration|network upgrade|hard fork|suspend|resumes?|monitoring tag|security)\b/i;
const DULL =
  /\b(bstocks?|hk stock|collateral|leverage|margin|tick size|loan|earn|launchpool|futures|options|pairs? (adjust|removal)|risk control|api\b)/i;
const ADDRESS =
  /0x[0-9a-fA-F]{40}|(?<![0-9A-Za-z])[1-9A-HJ-NP-Za-km-z]{40,44}(?![0-9A-Za-z])|(?<![0-9A-Za-z])bc1[0-9a-z]{20,}|(?<![0-9A-Za-z])[1-9A-HJ-NP-Za-km-z]{28,}pump(?![0-9A-Za-z])/;
const TAGS = {
  rules:
    /\b(sec(?!\.? filing| recovery)|cftc|senate|senator|congress|house bill|lawmakers?|regulat\w+|law|laws|lawsuit|sues?|sued|court|judge|prosecutors?|indict\w*|sentenc\w+|prison|convict\w*|ban(s|ned)?|licen[cs]e[ds]?|mica|central bank|treasury department|tax(es|ed|ation)?|irs|legislation|president .{2,20} signs)\b/i,
  hacks:
    /\b(hack(s|ed|er|ers|ing)?|exploit(s|ed|er)?|breach(es|ed)?|stolen|steals?|theft|drain(s|ed|er)?|phish\w*|scam(s|mers?)?|rug ?pull|compromised|vulnerabilit\w+|suspicious outflows?|launder\w*|malware|attacker)\b/i,
  whales: /\b(transferred from|whales?|moved? [\d,.]+ ?(btc|eth|sol)|minted at|burned at|treasury buys)\b/i,
  markets:
    /\b(price|prices|etfs?|inflows?|outflows?|rall(y|ies|ied)|surg\w+|jumps?|falls? (under|below|to)|drops? (under|below|to)|all-time high|bull(ish)?|bear(ish)?|market cap|trading volume|liquidat\w+|options|open interest|sell-?off|rebound\w*)\b/i,
  stable: /\b(stable-?coins?|usdt|usdc|tether|usdg|pyusd|usde|digital dollars?)\b/i,
};
const HOT = /^\W*(just in|breaking|urgent|alert)\b\W*/i;
const LEAD = /^\W*(now|latest|update|today|new|big|report|trending)\s*:\s*/i;

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#33': '!', '#39': "'", '#036': '$' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (m, k) =>
    ENT[k] !== undefined ? ENT[k] : /^#x/i.test(k) ? safe(parseInt(k.slice(2), 16)) : /^#/.test(k) ? safe(Number(k.slice(1))) : m
  );
const safe = (n) => (n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : ' ');
/** the public page of a channel -> [{ no, at, text, links }], the oldest first. Nothing of its code is kept, only letters */
function parse(html, channel) {
  const out = [];
  for (const m of String(html)
    .split(/(?=<div class="tgme_widget_message_wrap)/)
    .slice(1)) {
    const post = /data-post="([\w]+)\/(\d+)"/.exec(m);
    const time = /<time datetime="([^"]{10,40})"/.exec(m);
    if (!post || !time || post[1].toLowerCase() !== channel.toLowerCase() || /tgme_widget_message_forwarded_from/.test(m)) continue; // what comes from another channel is not the word of this one
    const t = /<div class="tgme_widget_message_text js-message_text[^>]*>([\s\S]*?)<\/div>/.exec(m);
    const at = Date.parse(time[1]);
    if (!t || !(at > 0)) continue;
    out.push({
      no: Number(post[2]),
      at,
      text: decode(
        t[1]
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<i class="emoji"[^>]*><b>([^<]*)<\/b><\/i>/g, '$1')
          .replace(/<[^>]*>/g, '')
      ).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ''),
      links: (t[1].match(/<a /g) || []).length,
    });
  }
  return out.sort((a, b) => a.no - b.no);
}
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\ufe0f\u20e3]/gu;
const cut = (s, n) => {
  if (s.length <= n) return s;
  const x = s.slice(0, n);
  const i = Math.max(x.lastIndexOf(' '), n - 24);
  return `${x.slice(0, i).replace(/[\s,;:.–-]+$/, '')}…`;
};
/** a message -> { title, body, hot, tags, coins }, or null when it has no place here */
function judge(text, kind = 'press') {
  if (ADDRESS.test(text) || /^.{2,40} pinned [«a]/.test(text)) return null;
  const plain = text.replace(/https?:\/\/\S+|\bwww\.\S+|\b(t\.me|bit\.ly|x\.com|youtu\.be)\/\S+/gi, ' ').replace(EMOJI, ' ');
  if (SELLS.test(plain)) return null;
  const lines = plain
    .split('\n')
    .map((l) =>
      l
        .replace(/\s+/g, ' ')
        .replace(/^[\s•·🔹\-–—>|*]+/u, '')
        .trim()
    )
    .filter((l) => l && !NOISE.test(l))
    .map((l) =>
      l
        .replace(/\s*[-–—|·]?\s*(read more|details|read analysis|learn more here|full story)\s*\.?$/i, '')
        .replace(/(^|\s)[@#](?=\w)/g, '$1')
        .trim()
    )
    .filter(Boolean);
  if (!lines.length) return null;
  let title = lines[0];
  const hot = HOT.test(title);
  title = title.replace(HOT, '').replace(LEAD, '').replace(HOT, '').trim();
  let rest = lines.slice(1);
  if (title.length < 18 && rest.length) {
    title = `${title} ${rest[0]}`.trim();
    rest = rest.slice(1);
  }
  if (title.length < 18) return null;
  title = title[0].toUpperCase() + title.slice(1);
  if (
    kind === 'chatty' &&
    !HOT.test(lines[0]) &&
    !LEAD.test(lines[0]) &&
    !/[$%]\s?\d|\d[\d.,]*\s?[%MBK]|\d{3,}/.test(`${title} ${rest.join(' ').slice(0, 160)}`)
  )
    return null; // this one also makes small talk
  if (kind === 'whale') {
    const usd = /\(([\d,]+) USD\)/.exec(title);
    if (usd && Number(usd[1].replace(/,/g, '')) < (/unknown wallet to unknown/.test(title) ? 2.5e8 : 1e8)) return null;
    title = title
      .replace(
        /\s*\(([\d,]+) USD\)/,
        (m, n) => ` ($${(Number(n.replace(/,/g, '')) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 0 })} million)`
      )
      .replace(/\$(?=[A-Z])/g, '');
    rest = [];
  }
  if (kind === 'exchange') {
    if (!EXCHANGE.test(title) || DULL.test(title)) return null;
    title = title.replace(/\s*[-–]?\s*\(?\d{4}-\d\d-\d\d\)?\s*$/, '');
    rest = [];
  }
  const body = rest.join(' ').replace(/\s+/g, ' ').trim();
  const all = `${title}. ${body}`;
  const coins = Object.keys(COINS)
    .filter((k) => COINS[k].test(all))
    .slice(0, 4);
  const first = `${title}. ${body.slice(0, 200)}`;
  if (!WORLD.test(first) && !Object.keys(COINS).some((k) => COINS[k].test(first))) return null;
  const tags = Object.keys(TAGS).filter((k) => TAGS[k].test(k === 'whales' && kind === 'whale' ? 'transferred from' : first));
  if (kind === 'whale' && !tags.includes('whales')) tags.push('whales');
  return { title: cut(title, 200), body: cut(body === title ? '' : body, 240), hot, tags, coins };
}
const STOP = new Set(
  'the a an of to in on for and or as at by with from after its it is are was were be been has have had will that this than into over under amid says say said new its his her their about against not no more most first last week year day million billion us'.split(
    ' '
  )
);
const PLAIN = new Set('bitcoin btc ethereum ether eth crypto cryptocurrency price market token usd worth trad exchang'.split(' '));
/** the words that make a story, to know when two channels tell the same one. The words that are everywhere weigh little */
const words = (t) =>
  new Set(
    t
      .toLowerCase()
      .replace(/[’']s\b/g, '')
      .replace(/(\d),(?=\d{3})/g, '$1')
      .replace(/[^a-z0-9$%.\s]/g, ' ')
      .split(/\s+/)
      .map((w) => w.replace(/^[.$]+|[.%]+$/g, ''))
      .filter((w) => w.length > 1 && !STOP.has(w))
      .map((w) => (/^\d/.test(w) ? w : w.replace(/(ing|ed|es|s)$/, '').replace(/e$/, '')))
      .filter((w) => w.length > 1)
  );
const weigh = (l) => {
  let n = 0;
  for (const x of l) n += PLAIN.has(x) ? 0.4 : 1;
  return n;
};
const alike = (a, b) => {
  const both = [...a].filter((x) => b.has(x));
  if (both.filter((x) => !PLAIN.has(x)).length < 3) return 0;
  return weigh(both) / (Math.min(weigh(a), weigh(b)) || 1);
};

function makeNews({
  db,
  fetchImpl = fetch,
  now = () => Date.now(),
  channels = CHANNELS,
  base = 'https://t.me/s',
  every = 5000,
  noTimers = false,
  prices = async () => [],
}) {
  db.exec(
    `CREATE TABLE IF NOT EXISTS news ( id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, no INTEGER NOT NULL, at INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, tags TEXT NOT NULL, coins TEXT NOT NULL, hot INTEGER NOT NULL, same INTEGER, hidden INTEGER NOT NULL DEFAULT 0, UNIQUE (channel, no) ); CREATE INDEX IF NOT EXISTS news_at ON news(at); CREATE TABLE IF NOT EXISTS news_off ( channel TEXT PRIMARY KEY ) WITHOUT ROWID;`
  );
  const q = {
    add: db.prepare('INSERT OR IGNORE INTO news (channel, no, at, title, body, tags, coins, hot, same) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    have: db.prepare('SELECT id, no, title FROM news WHERE channel = ? AND no >= ?'),
    change: db.prepare('UPDATE news SET title = ?, body = ?, tags = ?, coins = ?, hot = ? WHERE id = ?'),
    drop: db.prepare('DELETE FROM news WHERE id = ?'),
    free: db.prepare('UPDATE news SET same = NULL WHERE same = ?'),
    old: db.prepare('DELETE FROM news WHERE at < ?'),
    near: db.prepare('SELECT id, channel, title, at FROM news WHERE same IS NULL AND at > ? ORDER BY at DESC LIMIT 400'),
    list: db.prepare('SELECT * FROM news WHERE same IS NULL AND hidden = 0 ORDER BY at DESC, id DESC LIMIT ?'),
    also: db.prepare('SELECT same, channel FROM news WHERE same IS NOT NULL AND hidden = 0'),
    hide: db.prepare('UPDATE news SET hidden = 1 WHERE id = ?1 OR same = ?1'),
    off: db.prepare('SELECT channel FROM news_off'),
    shut: db.prepare('INSERT OR IGNORE INTO news_off (channel) VALUES (?)'),
    open: db.prepare('DELETE FROM news_off WHERE channel = ?'),
    wipe: db.prepare('DELETE FROM news WHERE channel = ?'),
    many: db.prepare('SELECT channel, COUNT(*) n, MAX(at) last FROM news GROUP BY channel'),
  };
  const state = new Map(channels.map(([c]) => [c, { at: 0, ok: null, left: 0, seen: 0 }]));
  const nameOf = new Map(channels.map(([c, n]) => [c, n]));
  let version = 1;
  let turn = 0;
  let looked = 0;
  let cache = null;
  /** reads one channel: new messages come in, those that it changed or deleted follow */
  async function look(channel, kind) {
    const s = state.get(channel);
    s.at = now();
    try {
      const r = await fetchImpl(`${base}/${channel}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(12_000),
        headers: {
          Accept: 'text/html',
          'Accept-Language': 'en',
          'User-Agent': 'Mozilla/5.0 (compatible; FortWalletNews/1.0; +https://www.fortwallet.app/news)',
        },
      });
      if (!r.ok) throw new Error(`http ${r.status}`);
      const html = await r.text();
      if (html.length > 3e6) throw new Error('too long');
      const list = parse(html, channel);
      if (!list.length) throw new Error('nothing to read');
      const from = now() - KEEP;
      const kept = new Map(q.have.all(channel, list[0].no).map((x) => [x.no, x]));
      let news = 0;
      let left = 0;
      const near = q.near.all(list[0].at - 14 * HOUR).map((x) => ({ ...x, w: words(x.title) }));
      for (const m of list) {
        const old = kept.get(m.no);
        kept.delete(m.no);
        if (m.at < from || m.at > now() + 10 * MIN) continue;
        const x = judge(m.text, kind);
        if (!x) {
          left += 1;
          if (old) {
            q.free.run(old.id);
            q.drop.run(old.id);
            news += 1;
          }
          continue;
        }
        const row = [x.title, x.body, x.tags.join(','), x.coins.join(','), x.hot ? 1 : 0];
        if (old) {
          if (old.title !== x.title) {
            q.change.run(...row, old.id);
            news += 1;
          }
          continue;
        }
        const w = words(x.title);
        const twin = near.find((y) => y.channel !== channel && Math.abs(y.at - m.at) < 14 * HOUR && alike(w, y.w) >= 0.55);
        const id = Number(q.add.run(channel, m.no, m.at, ...row, twin ? twin.id : null).lastInsertRowid);
        if (!twin) near.push({ id, channel, title: x.title, at: m.at, w });
        news += 1;
      }
      for (const gone of kept.values())
        if (gone.no <= list[list.length - 1].no) {
          q.free.run(gone.id);
          q.drop.run(gone.id);
          news += 1;
        }
      s.ok = true;
      s.left = left;
      s.seen = list.length;
      if (news) {
        version += 1;
        cache = null;
      }
      return news;
    } catch {
      s.ok = false;
      return 0;
    }
  }
  const off = () => new Set(q.off.all().map((x) => x.channel));
  /** one channel after the other. Fast while somebody reads, slow when nobody does */
  async function tick(force = false) {
    const shut = off();
    const l = channels.filter(([c]) => !shut.has(c));
    if (!l.length) return;
    const calm = now() - looked > 15 * MIN;
    const [c, , kind] = l[turn % l.length];
    turn += 1;
    const s = state.get(c);
    if (!force && calm && s.at && now() - s.at < 12 * MIN) return;
    if (q.old.run(now() - KEEP).changes) {
      version += 1;
      cache = null;
    }
    await look(c, kind);
  }
  async function all() {
    const shut = off();
    const l = channels.filter(([c]) => !shut.has(c));
    for (let i = 0; i < l.length; i += 4) await Promise.all(l.slice(i, i + 4).map(([c, , kind]) => look(c, kind)));
  }
  let ready = null;
  let busy = false;
  const wake = () => {
    looked = now();
    if (!ready) ready = all().catch(() => {});
    return ready;
  };
  if (!noTimers) {
    setTimeout(() => wake(), 4000).unref();
    setInterval(() => {
      if (busy) return;
      busy = true;
      tick()
        .catch(() => {})
        .finally(() => {
          busy = false;
        });
    }, every).unref();
  }
  function view() {
    if (cache) return cache;
    const also = new Map();
    for (const x of q.also.all()) also.set(x.same, [...(also.get(x.same) || []), nameOf.get(x.channel) || x.channel]);
    cache = q.list
      .all(MOST)
      .map((x) => ({
        id: x.id,
        at: x.at,
        channel: x.channel,
        name: nameOf.get(x.channel) || x.channel,
        title: x.title,
        body: x.body,
        tags: x.tags ? x.tags.split(',') : [],
        coins: x.coins ? x.coins.split(',') : [],
        hot: !!x.hot,
        also: [...new Set(also.get(x.id) || [])],
        url: `https://t.me/${x.channel}/${x.no}`,
      }));
    return cache;
  }
  return {
    look,
    tick,
    all,
    wake,
    view,
    version: () => version,
    clear: () => q.old.run(now() - KEEP),
    names: () => {
      const shut = off();
      return channels
        .filter(([c]) => !shut.has(c))
        .map(([c, n]) => ({ channel: c, name: n, url: `https://t.me/${c}`, ok: state.get(c).ok }));
    },
    prices,
    admin: () => {
      const shut = off();
      const many = new Map(q.many.all().map((x) => [x.channel, x]));
      return channels.map(([c, n]) => ({
        channel: c,
        name: n,
        off: shut.has(c),
        ...state.get(c),
        n: (many.get(c) || {}).n || 0,
        last: (many.get(c) || {}).last || null,
      }));
    },
    hide: (id) => {
      q.hide.run(id);
      version += 1;
      cache = null;
    },
    set: (channel, on) => {
      if (!state.has(channel)) return false;
      if (on) q.open.run(channel);
      else {
        q.shut.run(channel);
        q.wipe.run(channel);
      }
      version += 1;
      cache = null;
      return true;
    },
  };
}

function mountNews(app, { db, fail, limiter, place, env = process.env, ...more }) {
  const on = env.NEWS !== '0';
  if (!on) return { on: false };
  const news = makeNews({ db, ...more });
  const mine = limiter(120, MIN);
  let tape = { at: 0, v: [] };
  app.get('/api/news', async (req, res) => {
    const who = place(req);
    if (!mine.check(who)) return fail(res, 429, 'Too many requests. Wait a minute.');
    mine.hit(who);
    res.set('Cache-Control', 'no-store');
    const first = news.wake();
    if (!news.view().length)
      await Promise.race([
        first,
        new Promise((r) => {
          setTimeout(r, 7000).unref();
        }),
      ]);
    const v = news.version();
    if (String(req.query.v || '') === String(v)) return res.json({ v, same: true, tape: tape.v });
    if (Date.now() - tape.at > 60_000) {
      tape = { at: Date.now(), v: tape.v };
      const p = Promise.resolve(news.prices())
        .then((l) => {
          if (l && l.length) tape.v = l;
        })
        .catch(() => {});
      if (!tape.v.length)
        await Promise.race([
          p,
          new Promise((r) => {
            setTimeout(r, 3000).unref();
          }),
        ]);
    }
    const n = Math.min(MOST, Math.max(1, Number(req.query.n) || 150));
    return res.json({ v, items: news.view().slice(0, n), channels: news.names(), tape: tape.v });
  });
  return { on: true, ...news };
}
module.exports = { parse, judge, words, alike, makeNews, mountNews, CHANNELS, KEEP };
