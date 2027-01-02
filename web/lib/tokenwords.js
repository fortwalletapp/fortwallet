'use strict';
// The words of a token's analysis (lib/analysis.js): one post of at most 280 signs for X with its picture (lib/card.js), or two posts when no picture can go with them.
// Short and true: what was seen this minute. Never "safe", never "buy", never a link, and no word of the token itself but its letters: a name can hide an advertisement.
const { after } = require('./analysis');
const ICON = { trap: '🚨', danger: '⛔', warn: '⚠️', ok: '🔎' };
const SAID = { trap: 'trap', danger: 'dangerous signs', warn: 'be careful', ok: 'no trap found' };
const MARK = { bad: '⛔', warn: '⚠️', good: '✅' };
const DAY = 86_400_000;
/** how X counts: 280 at most. Latin letters and simple signs are worth 1, drawings and other alphabets 2 */
const weight = (t) =>
  [...String(t)].reduce((n, c) => {
    const x = c.codePointAt(0);
    return (
      n +
      (x === 0xfe0f || x === 0x200d
        ? 0
        : x <= 4351 || (x >= 8192 && x <= 8205) || (x >= 8208 && x <= 8223) || (x >= 8242 && x <= 8247)
          ? 1
          : 2)
    );
  }, 0);
const cut3 = (n) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)).replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
const big = (n) => {
  const [k, s] = n >= 999.5e9 ? [1e12, 'T'] : n >= 999.5e6 ? [1e9, 'B'] : n >= 999.5e3 ? [1e6, 'M'] : n >= 1000 ? [1e3, 'K'] : [1, ''];
  return `${k === 1 ? Math.round(n) : cut3(n / k)}${s}`;
};
const money = (n) => (n === null || n === undefined || !Number.isFinite(n) ? '?' : n > 0 && n < 1 ? '$1' : `$${big(n)}`);
const count = (n) => Number(n).toLocaleString('en-US');
/** a price keeps its three first figures, however small it is */
const price = (n) =>
  !(n > 0)
    ? '?'
    : n >= 1000
      ? `$${count(Math.round(n))}`
      : n >= 1
        ? `$${n.toFixed(2)}`
        : `$${n.toFixed(Math.min(14, 2 - Math.floor(Math.log10(n)))).replace(/\.?0+$/, '')}`;
const move = (n) =>
  n === null || n === undefined
    ? ''
    : Math.abs(n) < 0.05
      ? '0%'
      : `${n > 0 ? '+' : n < 0 ? '-' : ''}${Math.abs(n) >= 10 ? count(Math.round(Math.abs(n))) : +Math.abs(n).toFixed(1)}%`;
const share = (x) => {
  const p = x * 100;
  return `${p >= 10 ? Math.round(p) : p >= 0.1 ? +p.toFixed(1) : p > 0 ? 'under 0.1' : 0}%`;
};
const age = (ms) => {
  const h = ms / 3_600_000;
  const [n, w] =
    h < 1.5
      ? [1, 'hour']
      : h < 48
        ? [Math.round(h), 'hour']
        : h < 24 * 60
          ? [Math.round(h / 24), 'day']
          : h < 24 * 730
            ? [Math.round(h / 24 / 30.4), 'month']
            : [Math.floor(h / 24 / 365), 'year'];
  return `${n} ${w}${n > 1 ? 's' : ''}`;
};
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const month = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const HATE = /n[i1]gg|f[a4]gg|k[i1]ke|h[i1]tler|naz[i1]|r[a4]pe|cunt|ch[i1]nk|sp[i1]c$|tr[a4]nn|p[e3]do/i;
const named = (a) => {
  const s = String(a.symbol || '').replace(/^\$+/, '');
  return /^[A-Za-z0-9]{1,12}$/.test(s) && !HATE.test(s) ? `$${s}` : a.address ? short(a.address) : 'This token';
};
/** on X, without the dollar sign: X puts under it the price of a token of its choice, which is often another one */ const plain = (a) =>
  named(a).replace(/^\$/, '');

const utc = (s) => `${new Date(s * 1000).toUTCString().slice(5, 22)} UTC`;
const SAY = {
  'sim-stuck': () => 'Our test purchase worked, the sale FAILED',
  honeypot: () => 'Listed as a honeypot: people cannot sell it',
  'cannot-sell': () => 'It cannot be transferred or sold',
  'cannot-sell-all': () => 'Holders cannot sell everything',
  balances: () => 'Its owner can change your balance',
  hook: () => 'A hidden program can refuse transfers',
  'hidden-owner': () => 'Its contract hides an owner',
  closed: () => 'The code of its contract is hidden',
  'sell-tax': (v) => `${share(v)} tax when you sell`,
  'buy-tax': (v) => `${share(v)} tax when you buy`,
  blacklist: (v, a) => (a.chainId === 501 ? 'Its creator can freeze your tokens' : 'Its owner can block sellers'),
  pausable: () => 'Its owner can stop all transfers',
  'tax-change': () => 'Its owner can raise the tax',
  mintable: () => 'More tokens can still be created',
  proxy: () => 'The code of its contract can be replaced',
  'creator-rugs': (v) => `Its creator made tokens that crashed, says ${v}`,
  issuer: () => 'Robinhood, which issues it, can stop it or create more',
  'no-market': () => 'No market found: no buyer',
  emptied: () => 'Its market was emptied: nobody can sell',
  elsewhere: () => 'It trades on exchanges that we do not read',
  thin: (v) => `Selling $1,000 would bring about ${money(after(v, 1000))}`,
  small: (v) => `Selling $1,000 would bring about ${money(after(v, 1000))}`,
  dry: (v) => `Its markets hold only ${share(v)} of its value`,
  young: (v) => `Its market is ${v} hour${v > 1 ? 's' : ''} old`,
  days: (v) => `Its market is ${v} day${v > 1 ? 's' : ''} old`,
  fell: (v) => `Down ${Math.round(-v)}% in 24 hours`,
  rose: (v) => `Already up ${count(Math.round(v))}% in 24 hours`,
  quiet: (v) => `Only ${money(v)} traded in 24 hours`,
  top: (v, a) => `The ${a.people.of} largest wallets hold ${share(v)}`,
  whale: (v) => `One wallet holds ${share(v)}`,
  creator: (v) => `Its creator still holds ${share(v)}`,
  few: (v) => `Only ${count(v)} holders`,
  'lp-free': (v) => `${share(v)} of its liquidity can leave any time`,
  twin: (v, a) => `A much larger ${named(a).replace('$', '')} exists: ${short(v.address)}`,
  'no-sim': () => 'The sale could not be simulated',
  'not-open': (v) => `Not open yet: nobody can buy it before ${utc(v)}`,
  'small-part': (v) => `Until ${utc(v.until)}, one wallet buys ${v.most}% of it at most`,
  'sim-ok': () => 'Our test purchase and sale both worked',
  'no-tax': () => 'No tax when you buy or sell',
  'no-mint': () => 'Nobody can create more tokens',
  'no-freeze': () => 'Nobody can freeze your tokens',
  'born-here': () => 'Launched on Fort Wallet: nobody can take its liquidity out',
  'lp-shut': (v) => `${share(v)} of its liquidity is locked or burned`,
  locked: (v) => `${cut3(v.share)}% of the tokens locked until ${month(v.until * 1000)}`,
  held: (v) => `${share(v)} of the tokens are in a locker`,
  spread: (v, a) => `The ${a.people.of} largest wallets hold ${share(v)}`,
  rank: (v) => `Number ${v} in the world by market cap`,
  old: (v) => `Its market is ${age(v * DAY)} old`,
};
const points = (a) => a.points.map(([k, v, tone]) => [SAY[k] ? SAY[k](v, a) : null, tone, k]).filter(([t]) => t);
/** its age is the one of its oldest market that we see: for a famous coin, a recent one means nothing */
const aged = (a, now) => !!a.born && !(a.trusted && now - a.born < 365 * DAY);
/** the numbers, one line by idea */
function figures(a, now) {
  const w = a.world;
  const m = a.market || {};
  const usd = (m.dry ? 0 : m.usd) || (w && w.usd);
  /* the price of an emptied market says anything */ const l = [];
  const ch = m.change || {};
  const h24 = ch.h24 !== null && ch.h24 !== undefined ? ch.h24 : w ? w.change.h24 : null;
  if (usd) l.push(`Price ${price(usd)}${h24 === null ? '' : ` (${move(h24)} in 24 h)`}`);
  const cap = (w && w.cap) || (m.dry ? 0 : m.cap);
  const liq = m.liq || a.liq;
  const val = [cap ? `Market cap ${money(cap)}` : '', liq ? `Liquidity ${money(liq)}` : ''].filter(Boolean);
  if (val.length) l.push(val.join(', ').replace(', L', ', l'));
  const vol = w && w.vol ? w.vol : m.vol;
  if (vol !== undefined && vol !== null)
    l.push(`Volume 24 h ${money(vol)}${!w && (m.buys || m.sells) ? `: ${count(m.buys)} buys, ${count(m.sells)} sells` : ''}`);
  const p = a.people;
  const who = [p && p.count ? `${count(p.count)} holders` : '', aged(a, now) ? `${age(now - a.born)} old` : ''].filter(Boolean);
  if (who.length) l.push(who.join(', '));
  return l;
}
const FOOT = 'Not advice.';
const LAST = 'What we saw this minute, not advice. Any token can fall to zero.';
const join = (l) => l.filter((x) => x !== null && x !== undefined).join('\n');
/** what we answer on X: { alone: the post that goes with the picture, two: [first, second?] without it }. ref: a few figures that make each answer different */
function posts(a, { ref = '', now = Date.now(), most = 278 } = {}) {
  const end = ref ? ` Ref ${ref}` : '';
  if (a.coin) return coinPosts(a, end);
  const head =
    a.word === 'trap'
      ? `${ICON.trap} TRAP. ${plain(a)} on ${a.network}: do not buy it.`
      : a.stock
        ? `${ICON.ok} ${plain(a)} on ${a.network}: a stock token of Robinhood.`
        : `${ICON[a.word]} ${plain(a)} on ${a.network}: ${a.mark}/100, ${SAID[a.word]}.`;
  const all = points(a).map(([t, tone]) => `${MARK[tone]} ${t}`);
  const nums = a.word === 'trap' ? [] : figures(a, now);
  const mine = a.ours
    ? 'This is our own token: judge by yourself.'
    : a.stock
      ? 'It follows the price of a share, and is not the share.'
      : null;
  const fill = (start, list, foot) => {
    const out = [];
    let i = 0;
    for (; i < list.length; i += 1) {
      if (weight(join([...start, ...out, list[i], foot])) > most) break;
      out.push(list[i]);
    }
    return [join([...start, ...out, foot]), i];
  };
  const top = [head, ...(mine ? [mine] : []), ...(nums.length ? ['', ...nums] : []), ...(all.length ? [''] : [])];
  const [alone] = fill(top, all, `\n${FOOT}${end}`.replace(/^\n/, ''));
  const [first, n] = fill(top, all, `${FOOT}${end}`);
  if (n >= all.length) return { alone, two: [first] };
  const [one, k] = fill(top, all, end.trim() || null);
  const rest = all.slice(k);
  const [two] = fill([`${named(a)}, the rest of the check:`, ''], rest, `${LAST}${end}`);
  return { alone, two: [one, two] };
}
const low3 = (x) => String(x).toLowerCase();
function coinPosts(a, end) {
  const name = /^[A-Za-z0-9 .-]{1,30}$/.test(a.name) ? a.name : a.symbol;
  const t = join([
    `${ICON.ok} $${a.symbol}${low3(name) === low3(a.symbol) ? '' : `, ${name}`}${a.rank ? `: number ${a.rank} in the world` : ''}`,
    '',
    `Price ${price(a.usd)} (${move(a.change.h24)} in 24 h${a.change.d7 !== null ? `, ${move(a.change.d7)} in 7 days` : ''})`,
    `Market cap ${money(a.cap)}, volume 24 h ${money(a.vol)}`,
    a.ath && a.fall !== null
      ? `Record ${price(a.ath)}${a.athAt ? ` in ${month(a.athAt)}` : ''}: ${Math.abs(Math.round(a.fall))}% lower now`
      : null,
    a.out && a.all ? `${big(a.out)} of ${big(a.all)} coins exist` : null,
    '',
    `${a.own === false ? 'We cannot read its contract on its network.' : 'A coin of its own network: no contract to check.'} ${FOOT}${end}`,
  ]);
  return { alone: t, two: [t] };
}

/** the same facts for the picture (lib/card.js, token) */
function picture(a, now = Date.now()) {
  const day = new Date(now).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
  const foot = `${day} UTC. Not advice.`;
  const w = a.coin ? a : a.world;
  const m = a.market || {};
  const usd = m.usd || (w && w.usd) || null;
  const h24 = m.change && m.change.h24 !== null ? m.change.h24 : w ? w.change.h24 : null;
  const p = a.people;
  const chart = (a.chart || []).map((x) => x[1]);
  const stats = [];
  const put = (k, v) => {
    if (v) stats.push([k, v]);
  };
  put('Market cap', ((w && w.cap) || m.cap) && money((w && w.cap) || m.cap));
  if (!a.coin) put('Liquidity', (m.liq || a.liq) && money(m.liq || a.liq));
  put('Volume 24 h', (w && w.vol) || m.vol !== undefined ? money((w && w.vol) || m.vol || 0) : null);
  if (a.coin) {
    put('7 days', move(a.change.d7));
    put('Record', a.ath && price(a.ath));
    put('Since the record', a.fall !== null && move(a.fall));
  } else {
    if (p) {
      put('Holders', p.count && count(p.count));
      if (p.of >= 3) put(`${p.of} largest wallets`, share(p.top));
    }
    if (!p || stats.length < 5) put('Buys / sells 24 h', m.buys || m.sells ? `${big(m.buys)} / ${big(m.sells)}` : null);
  }
  return {
    title: named(a),
    net: a.network || '',
    line: [
      /^[\w .&'-]{2,34}$/.test(a.name || '') && !HATE.test(a.name) && !/\.\w{2}/.test(a.name) ? a.name : '',
      a.network || '',
      aged(a, now) ? `${age(now - a.born)} old` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    price: usd ? price(usd) : '',
    move: h24 === null ? '' : `${move(h24)}`,
    up: (h24 || 0) >= 0,
    chart,
    rise: chart.length ? chart[chart.length - 1] >= chart[0] : true,
    span: a.chart && a.chart.length ? `last ${age((a.chart[a.chart.length - 1][0] - a.chart[0][0]) * 1000 + 3_600_000)}` : '',
    mark: a.coin || a.stock ? null : a.mark,
    word: a.word || 'ok',
    said: SAID[a.word || 'ok'],
    hint: a.ours ? 'our own token' : a.stock ? 'stock token' : '',
    stats,
    points: a.coin ? [] : points(a).map(([t, tone]) => [t, tone]),
    foot,
  };
}
/** the title of a shared link */
const title = (a) =>
  a.stock ? `${named(a)} on ${a.network}, a stock token` : `${named(a)} on ${a.network}: ${a.mark}/100, ${SAID[a.word]}`;
module.exports = { title, posts, picture, weight, money, price, move, share, age, SAY };
