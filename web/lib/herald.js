'use strict';
// The crier of our public group on Telegram: each purchase and each sale of our token, as the network wrote them, and each new post of our account on X. It reads and it repeats: it never says
// whether a price is good, and it never invites anybody to buy.
//   - The trades are read in the market of the token itself (a pool of Uniswap v4, on its network), a few seconds after they happen: one light question, no service of data, no key.
//   - It never tells the past. The first time, it begins with what comes next; after a stop of the site, it goes on from where it was, for an hour at most.
//   - Telegram accepts about twenty messages a minute in a group: what happens at the same moment is said in one message.
//   - It also watches what people write there, with the rules of our chats (public/js/guardlib.js): who asks for 12 words, promises to double what one sends or poses as our support is taken
//     away. In a group of this kind, thieves come first. It reads a message once, and keeps nothing of it.
// Settings: TELEGRAM_BOT_TOKEN and TELEGRAM_GROUP (@name of the group, where the bot is an administrator). HERALD=0 makes it silent; HERALD_LEAST: the smallest trade that it says, in dollars.
const { Interface, getAddress } = require('ethers');
const Guard = require('../public/js/guardlib');
const MANAGERS = {
  4663: '0x8366a39CC670B4001A1121B8F6A443A643e40951',
  8453: '0x498581fF718922c3f8e6A244956aF099B2652b2b',
  1: '0x000000000004444c5dc75cB358380D2e3dE08A90',
}; // the one contract where all the pools of Uniswap v4 of a network live (Uniswap's own lists)
const POOLS = new Interface([
  'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)',
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
]);
const INIT = POOLS.getEvent('Initialize').topicHash;
const SWAP = POOLS.getEvent('Swap').topicHash;
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const low = (a) => String(a || '').toLowerCase();
const hex = (n) => `0x${n.toString(16)}`;
const word = (a) => `0x${low(a).slice(2).padStart(64, '0')}`;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
/** "@name" or "-100…", as Telegram wants it. null: no group */ const groupOf = (v) => {
  const s = String(v || '')
    .trim()
    .replace(/^https?:\/\/t\.me\//i, '@');
  return /^@[A-Za-z]\w{4,31}$/.test(s) || /^-\d{6,16}$/.test(s) ? s : null;
};
/** a number of tokens, a number of dollars, a price however small, in a message that people read on a telephone */
const many = (n) =>
  n >= 1e9
    ? `${(n / 1e9).toFixed(2)}B`
    : n >= 1e6
      ? `${(n / 1e6).toFixed(2)}M`
      : n >= 1e4
        ? `${Math.round(n / 1e3)}K`
        : Math.round(n).toLocaleString('en-US');
const usd = (n) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(2)}`);
const price = (n) => (!(n > 0) ? '?' : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(Math.min(18, 2 - Math.floor(Math.log10(n))))}`);
const coins = (n) => (n >= 1 ? n.toFixed(3) : n.toPrecision(2)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

function makeHerald({
  db,
  tg,
  group = groupOf(process.env.TELEGRAM_GROUP),
  call /* (method, params) on the network of the token */,
  ours /* { chainId, address, symbol, decimals } */,
  explorer = () => '',
  coinUsd = async () => null,
  posts = null,
  bots = () => null /* our three token bots, in numbers */,
  site = 'https://www.fortwallet.app',
  least = Number(process.env.HERALD_LEAST ?? 0.5),
  log = () => {},
  now = () => Date.now(),
  noTimers = false,
  pace = 6 * SEC,
  off = process.env.HERALD === '0',
}) {
  db.exec('CREATE TABLE IF NOT EXISTS herald ( k TEXT PRIMARY KEY, v TEXT NOT NULL )');
  const q = {
    get: db.prepare('SELECT v FROM herald WHERE k = ?'),
    put: db.prepare('INSERT INTO herald (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v'),
  };
  const get = (k) => (q.get.get(k) || {}).v || null;
  const put = (k, v) => q.put.run(k, String(v));
  const on = !off && !!group && !!tg;
  let trouble = null;
  const wait = [];
  let sent = [];

  // ---------------- what leaves for the group ----------------
  /** a message, in its turn: eighteen a minute at most */
  const say = (text, more = {}) => {
    wait.push({ text, more });
    if (wait.length > 40) wait.splice(0, wait.length - 40);
  };
  async function flush() {
    sent = sent.filter((t) => now() - t < MIN);
    while (wait.length && sent.length < 18) {
      const m = wait.shift();
      sent.push(now());
      try {
        await tg('sendMessage', {
          chat_id: group,
          text: m.text,
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          ...m.more,
        });
        trouble = null;
      } catch (e) {
        if (e.code === 429) {
          wait.unshift(m);
          sent = Array(18).fill(now());
          return;
        }
        trouble =
          e.code === 403 || e.code === 400
            ? 'The bot cannot write in this group: add it there as an administrator.'
            : 'Telegram does not answer.';
        log('herald', trouble);
      }
    }
  }

  // ---------------- the trades ----------------
  /** the market of our token: the pool of Uniswap v4 where it was born. Looked for once, from the newest blocks to the oldest */
  async function poolOf(t) {
    const key = `pool-${t.chainId}-${low(t.address)}`;
    const had = get(key);
    if (had) return JSON.parse(had);
    const m = MANAGERS[t.chainId];
    if (!m) return null;
    const top = Number(await call('eth_blockNumber', []));
    const SPAN = 900_000;
    for (let b = top, i = 0; b > 0 && i < 40; b -= SPAN, i += 1)
      for (const side of [1, 0]) {
        const topics = side ? [INIT, null, null, word(t.address)] : [INIT, null, word(t.address)];
        const l = await call('eth_getLogs', [{ address: m, topics, fromBlock: hex(Math.max(0, b - SPAN + 1)), toBlock: hex(b) }]);
        if (Array.isArray(l) && l.length) {
          const e = POOLS.parseLog(l[0]);
          const other = side ? e.args.currency0 : e.args.currency1;
          const v = { id: e.args.id, side, coin: /^0x0{40}$/.test(other) };
          put(key, JSON.stringify(v));
          return v;
        }
      }
    return null;
  }
  /** -> the trades since the last look, oldest first: { buy, tokens, coins, usd, who, hash } */
  async function trades() {
    const t = ours();
    if (!t || !call) return [];
    const p = await poolOf(t);
    if (!p || !p.coin) return [];
    const top = Number(await call('eth_blockNumber', []));
    const key = `block-${t.chainId}`;
    const last = Number(get(key) || 0);
    if (!last) {
      put(key, top);
      return [];
    }
    if (top <= last) return [];
    const from = Math.max(last + 1, top - 36_000);
    const l = await call('eth_getLogs', [{ address: MANAGERS[t.chainId], topics: [SWAP, p.id], fromBlock: hex(from), toBlock: hex(top) }]);
    if (!Array.isArray(l)) return [];
    const by = new Map();
    for (const x of l) {
      const a = POOLS.parseLog(x).args;
      const [tok, coin] = p.side ? [a.amount1, a.amount0] : [a.amount0, a.amount1];
      const o = by.get(x.transactionHash) || { tok: 0n, coin: 0n };
      o.tok += tok;
      o.coin += coin;
      by.set(x.transactionHash, o);
    }
    const dollar = by.size ? await coinUsd(t.chainId).catch(() => null) : null;
    const out = [];
    for (const [hash, o] of by) {
      if (o.tok === 0n || o.coin === 0n) continue;
      /* there and back in one transaction: nothing was bought */ const buy = o.tok > 0n;
      const tokens = Math.abs(Number(o.tok)) / 10 ** t.decimals;
      const c = Math.abs(Number(o.coin)) / 1e18;
      const worth = dollar ? c * dollar : null;
      if (worth !== null && worth < least) continue;
      const tx = await call('eth_getTransactionByHash', [hash]).catch(() => null);
      out.push({ buy, tokens, coins: c, usd: worth, who: tx && tx.from ? getAddress(tx.from) : null, hash });
    }
    put(key, top);
    return out;
  }
  const line = (t, x) =>
    `${x.buy ? '🟢' : '🔴'} <b>${x.buy ? 'Bought' : 'Sold'} ${many(x.tokens)} ${esc(t.symbol)}</b> for ${x.usd === null ? `${coins(x.coins)} ETH` : `<b>${usd(x.usd)}</b> (${coins(x.coins)} ETH)`}`;
  const proof = (t, x) => `${x.who ? `${short(x.who)} · ` : ''}<a href="${esc(`${explorer(t.chainId)}/tx/${x.hash}`)}">transaction</a>`;
  let supply = null;
  const cap = async (t, px) => {
    if (!supply) {
      const r = await call('eth_call', [{ to: t.address, data: '0x18160ddd' }, 'latest']).catch(() => null);
      if (r && r !== '0x') supply = Number(BigInt(r)) / 10 ** t.decimals;
    }
    return supply && px ? px * supply : null;
  };
  async function cry(l) {
    const t = ours();
    if (!l.length) return;
    if (l.length > 3) {
      const b = l.filter((x) => x.buy);
      const s = l.filter((x) => !x.buy);
      const sum = (k) => k.reduce((n, x) => n + (x.usd || 0), 0);
      say(
        [
          `<b>${l.length} trades of ${esc(t.symbol)}</b>: ${b.length} bought (${usd(sum(b))}), ${s.length} sold (${usd(sum(s))})`,
          ...l.slice(0, 12).map((x) => `${line(t, x)} · ${proof(t, x)}`),
          ...(l.length > 12 ? [`and ${l.length - 12} more`] : []),
        ].join('\n')
      );
      return;
    }
    for (const x of l) {
      const px = x.usd === null ? null : x.usd / x.tokens;
      const c = await cap(t, px);
      say([line(t, x), ...(px ? [`Price ${price(px)}${c ? ` · market cap ${usd(c)}` : ''}`] : []), proof(t, x)].join('\n'));
    }
  }

  // ---------------- our posts on X ----------------
  async function news() {
    if (!posts) return;
    const since = get('post');
    const l = await posts(since).catch(() => null);
    if (!l || !l.length) {
      if (l && !since) put('post', '0');
      return;
    }
    const sorted = [...l].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    put('post', sorted[sorted.length - 1].id);
    if (!since) return; /* the first time: it begins with the next one */
    for (const p of sorted.slice(-5))
      say(`<b>New post on X</b>\n\n${esc(p.text).slice(0, 1500)}\n\nhttps://x.com/${esc(p.handle)}/status/${p.id}`, {
        link_preview_options: { is_disabled: true },
      });
  }

  // ---------------- what people write in the group ----------------
  const told = new Map();
  /** a command a minute for each one: the group is for people */ const often = (k, ms = 20 * SEC) => {
    const t = now();
    if (t - (told.get(k) || 0) < ms) return true;
    told.set(k, t);
    if (told.size > 500) told.clear();
    return false;
  };
  const admins = { at: 0, l: new Set() };
  const isAdmin = async (id) => {
    if (now() - admins.at > 10 * MIN) {
      const l = await tg('getChatAdministrators', { chat_id: group }).catch(() => null);
      if (l) {
        admins.at = now();
        admins.l = new Set(l.map((m) => String(m.user.id)));
      }
    }
    return admins.l.has(String(id));
  };
  const WORDS = {
    price: async (t) => {
      const r = await last();
      return r
        ? `1 ${esc(t.symbol)} = <b>${price(r.px)}</b>${r.cap ? ` · market cap ${usd(r.cap)}` : ''}\n${site}/market`
        : 'The price does not answer. Try again in a moment.';
    },
    ca: async (t) =>
      `${esc(t.symbol)} is at this address, on Robinhood Chain, and nowhere else:\n<code>${esc(t.address)}</code>\nCheck any token before you buy it: ${site}/check`,
    bots: async () => {
      const b = bots();
      if (!b || !b.list.length) return 'The bots are resting. Try again later.';
      const s = b.sight;
      const n = (x) => Number(x).toLocaleString('en-US');
      const sign = (x) => `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(1)}%`;
      const day = new Date(s.ever.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
      return `<b>Our three token bots</b>, with pretend money, good days and bad ones:\n${b.list.map((x) => `${{ careful: 'Cautious', balanced: 'Balanced', bold: 'Bold' }[x.kind] || esc(x.kind)} <b>${sign(x.pct)}</b>`).join(' · ')}\n${n(s.small + s.large)} tokens looked at in the last 24 hours, ${n(s.ever.n)} since ${day}.\n${site}/bots\nIt is not advice, and nobody promises a gain.`;
    },
    help: async () =>
      `<b>Fort Wallet</b>: ${site}\n/price the price of the token\n/ca its address\n/bots how our three token bots are doing\n\nNobody from Fort Wallet writes to you first. Nobody will ever ask for your 12 words or your password.`,
  };
  const here = (c) => c && (String(c.id) === group || (c.username && `@${c.username}`.toLowerCase() === String(group).toLowerCase()));
  /** the last price that the market wrote */ let px = { at: 0, v: null };
  async function last() {
    if (px.v && now() - px.at < 20 * SEC) return px.v;
    const t = ours();
    const p = await poolOf(t);
    if (!p) return null;
    const top = Number(await call('eth_blockNumber', []));
    for (const span of [36_000, 900_000]) {
      const l = await call('eth_getLogs', [
        { address: MANAGERS[t.chainId], topics: [SWAP, p.id], fromBlock: hex(Math.max(0, top - span)), toBlock: hex(top) },
      ]).catch(() => null);
      if (!Array.isArray(l) || !l.length) continue;
      const a = POOLS.parseLog(l[l.length - 1]).args;
      const r = (Number(a.sqrtPriceX96) / 2 ** 96) ** 2;
      /* of currency1 for one of currency0 */ const d = await coinUsd(t.chainId).catch(() => null);
      if (!d || !(r > 0)) return null;
      const one = (p.side ? 1 / r : r) * 10 ** (t.decimals - 18) * d;
      const v = { px: one, cap: await cap(t, one) };
      px = { at: now(), v };
      return v;
    }
    return null;
  }
  /** places that people of a token show to each other, and that steal nothing by themselves. The rest of the web stays outside, as in our chats */ const FINE =
    /(?:https?:\/\/)?(?:www\.)?(?:(?:x|twitter)\.com|(?:[a-z]+\.)?dexscreener\.com|geckoterminal\.com|hoodlock\.tech|github\.com\/fortwalletapp|t\.me\/GROUP)(?:\/[^\s]*)?(?![\w.-])/gi;
  const fine = new RegExp(
    FINE.source.replace(
      'GROUP',
      String(group || 'x')
        .replace(/^@/, '')
        .replace(/[^\w-]/g, '')
    ),
    'gi'
  );
  const judge = (text) => {
    const g = Guard.check(text.replace(fine, ' '));
    /* "join the Telegram" is what one says here: only who wants to be written to goes away */ return g.code === 'contact' &&
      !/\b(dm|pm|inbox|write|message|contact|text|whats ?app|viber|signal)\b|@\w{4,}|\+?\d[\d ().-]{8,}/i.test(text)
      ? { action: 'publish' }
      : g;
  };
  async function heard(m) {
    if (!on || !here(m.chat) || !m.from || m.is_automatic_forward) return;
    const mask = m.sender_chat || null;
    /* Telegram then says that a robot wrote it. The group itself: an administrator who stays anonymous. Any other one: somebody who writes in the name of a channel, as thieves do */ const boss =
      !!mask && here(mask);
    if (m.from.is_bot && !mask) return;
    const text = String(m.text || m.caption || '');
    const [, c] = /^\/(price|ca|contract|bots|help|start)(?:@\w+)?\b/i.exec(text) || [];
    if (c) {
      const k = { contract: 'ca', start: 'help' }[c.toLowerCase()] || c.toLowerCase();
      if (!often(`w-${k}`)) {
        const t = ours();
        if (t || k === 'help' || k === 'bots') say(await WORDS[k](t));
      }
      return;
    }
    if (!text || boss || (!mask && (await isAdmin(m.from.id)))) return;
    /* an address may hide under a word: Telegram gives it apart */ const under = [...(m.entities || []), ...(m.caption_entities || [])]
      .map((e) => e.url)
      .filter(Boolean);
    const g = judge([text, ...under].join('\n'));
    if (g.action === 'publish') return;
    /* its words leave, and the reason stays a moment: the others learn from it */ await tg('deleteMessage', {
      chat_id: group,
      message_id: m.message_id,
    }).catch(() => {});
    if (!often('guard', 30 * SEC))
      say(
        g.action === 'block'
          ? '<b>A message was taken away.</b> Never write your 12 words or a private key anywhere, not even here. If somebody did: move that money to a new wallet now.'
          : g.code === 'link'
            ? '<b>A link was taken away.</b> Only links to fortwallet.app, block explorers, X, DexScreener and our GitHub stay here: thieves live from the others.'
            : ['insult', 'spam', 'flood'].includes(g.code)
              ? '<b>A message was taken away.</b> Be kind to each other, and say it once.'
              : '<b>A message was taken away</b>: it looked like a scam. Nobody from Fort Wallet writes to you first, and nobody doubles what you send.'
      );
  }

  let busy = false;
  let turn = 0;
  async function tick() {
    if (!on || busy) return;
    busy = true;
    try {
      await cry(await trades());
      if (turn % 30 === 0) await news();
      turn += 1;
    } catch (e) {
      log('herald', e.message);
    } finally {
      await flush().catch(() => {});
      busy = false;
    }
  }
  if (on && !noTimers) setInterval(tick, pace).unref();
  /** is this account of Telegram in the group? null: Telegram did not say */ const inside = async (id) => {
    if (!group || !tg) return null;
    try {
      const m = await tg('getChatMember', { chat_id: group, user_id: Number(id) });
      return ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member === true);
    } catch (e) {
      return e.code === 400 ? false : null;
    }
  };
  return {
    on,
    group,
    link: group && group.startsWith('@') ? `https://t.me/${group.slice(1)}` : null,
    tick,
    trades,
    cry,
    news,
    heard,
    inside,
    flush,
    say,
    last,
    poolOf,
    state: () => ({ on, group, trouble, waiting: wait.length }),
  };
}
module.exports = { makeHerald, groupOf, many, usd, price };
