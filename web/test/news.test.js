'use strict';
// Crypto news (lib/news.js): what is read, what is kept, what is refused, how long.   node --test test/news.test.js
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { parse, judge, words, alike, makeNews, mountNews, CHANNELS, KEEP } = require('../lib/news');
const { open } = require('../lib/db');
const { makeTelegram } = require('./mock-telegram');
const S = require('../lib/security');
const HOUR = 3_600_000;
const page = (l) =>
  l
    .map(
      (m) =>
        `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="${m.c || 'Chan'}/${m.no}">${m.fwd ? '<div class="tgme_widget_message_forwarded_from">x</div>' : ''}<div class="tgme_widget_message_text js-message_text" dir="auto">${m.t}</div><time datetime="${m.at || '2026-12-29T10:00:00+00:00'}" class="time">10:00</time></div></div>`
    )
    .join('');

test('a page is letters only: no code, no link, no hidden sign, nothing from elsewhere', () => {
  const l = parse(
    `<html><script>bad()</script>${page([
      {
        no: 12,
        t: '<b>JUST IN:</b> <i class="emoji" style="x"><b>🇮🇳</b></i> Bitcoin &amp; Ether<br/><br/>&lt;script&gt;alert(1)&lt;/script&gt; <a href="https://evil.example/x" onclick="y()">Source</a>&#8203;\u202e\u200bA&#x41;&#0;',
      },
      { no: 11, t: 'Second' },
      { no: 13, t: 'From another one', fwd: true },
      { no: 14, t: 'Other channel', c: 'Someone' },
      { no: 15, t: 'No date', at: 'yesterday, probably' },
    ])}`,
    'chan'
  );
  assert.deepEqual(
    l.map((x) => x.no),
    [11, 12]
  );
  assert.equal(l[1].text, 'JUST IN: 🇮🇳 Bitcoin & Ether\n\n<script>alert(1)</script> SourceAA ');
  assert.equal(l[1].at, Date.parse('2026-12-29T10:00:00Z'));
  assert.deepEqual(parse('', 'a'), []);
  assert.deepEqual(parse('<div class="tgme_widget_message_wrap">', 'a'), []);
});
test('crypto only', () => {
  for (const t of [
    'Bitcoin falls under $48,000 after the open',
    'The SEC sues a crypto exchange over its token',
    'Solana validators vote for a smaller deposit',
    'Tether mints 1 billion USDT on Tron tonight',
    'JUST IN: 🇧🇷 Brazil plans a tax on stablecoin payments.',
    'Coinbase confirms $80 million of corporate cash was stolen',
    'Robinhood lists tokenized stocks in Europe today',
  ])
    assert.ok(judge(t), t);
  for (const t of [
    'JUST IN: Banks face an onslaught of AI cyberattacks, a newspaper reports.',
    'Trump says he will not sign the chip bill this week.',
    'Google stops people from breaking widely used cryptography.',
    'US emergency oil reserve falls to a 44 year low this week.',
    'The stock market opens in the red on the last Monday.',
    'The new model reads one million tokens per request, says its maker',
    'Good morning to all of you, have a nice day!',
    'BTC',
    '',
  ])
    assert.equal(judge(t), null, t);
});
test('nothing that sells, invites, or leads somewhere', () => {
  for (const t of [
    'Bitcoin giveaway: ten winners tonight',
    'Trade BTC and share up to 200,000 USDC in vouchers',
    'Ethereum airdrop: claim your tokens before midnight',
    'Join us live: Bitcoin talk at 5 pm with our guests',
    'Zero fees on SOL pairs this week only',
    'Sign up now and earn $50 of Bitcoin',
    'Our VIP group gives crypto signals every day',
    'Sponsored: a new Bitcoin wallet is here',
    'Bitcoin: what is your price for 2027? Comment below',
    'Connect your wallet to see your crypto reward',
    'This new crypto token will do 100x this week',
  ])
    assert.equal(judge(t), null, t);
  for (const a of [
    `0x${'ab'.repeat(20)}`,
    '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
    'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
  ])
    assert.equal(judge(`A new Bitcoin token is out: ${a}`), null, a);
  const x = judge(
    'Bitcoin passes a record https://evil.example/claim and www.evil.example/a t.me/evil says the market\n\nRead more\n@SomeChannel\nSource: them\nIt rose 4% in a day. Follow the story at bit.ly/abc'
  );
  assert.ok(x);
  assert.ok(!/evil|bit\.ly|SomeChannel|Read more|Source|http/.test(JSON.stringify(x)), JSON.stringify(x));
  assert.match(x.body, /^It rose 4% in a day/);
});
test('what is shown: a title, the beginning, what it is about', () => {
  let x = judge(
    '🚨 JUST IN: 🇺🇸 bitcoin ETFs lose $282 million in one day\n\nThe SEC did not answer. ' + 'Many words follow here. '.repeat(40)
  );
  assert.deepEqual([x.hot, x.title, x.coins], [true, 'Bitcoin ETFs lose $282 million in one day', ['BTC']]);
  assert.ok(x.tags.includes('markets') && x.tags.includes('rules'));
  assert.ok(x.body.length <= 241 && x.body.endsWith('…'));
  x = judge('NOW: Ethereum and Solana wallets drained by a phishing site, say researchers');
  assert.equal(x.hot, false);
  assert.deepEqual(x.coins, ['ETH', 'SOL']);
  assert.ok(x.tags.includes('hacks'));
  assert.equal(x.title, 'Ethereum and Solana wallets drained by a phishing site, say researchers');
  assert.equal(judge(`Bitcoin ${'and a very long story '.repeat(30)}`).title.length <= 201, true);
  assert.equal(
    judge('ATTENTION\nA crypto exchange stops its withdrawals for an hour').title,
    'ATTENTION A crypto exchange stops its withdrawals for an hour'
  );
});
test('whales: the large ones only, in plain words. Exchanges: what changes for their clients', () => {
  assert.equal(
    judge('🚨 3,060 $BTC (147,983,337 USD) transferred from Coinbase to unknown wallet\n\nDetails', 'whale').title,
    '3,060 BTC ($148 million) transferred from Coinbase to unknown wallet'
  );
  assert.equal(judge('🚨 100 $BTC (9,100,000 USD) transferred from Coinbase to unknown wallet', 'whale'), null);
  assert.equal(judge('🚨 3,000 $BTC (140,000,000 USD) transferred from unknown wallet to unknown wallet', 'whale'), null);
  assert.equal(
    judge('Binance Will Discontinue Support for the Scroll Network (2026-12-23)', 'exchange').title,
    'Binance Will Discontinue Support for the Scroll Network'
  );
  for (const t of [
    'Binance Earn: enjoy up to 8% on BTC',
    'Update on the Collateral Ratio of BTC Under Cross Margin',
    'Bitcoin is up today',
  ])
    assert.equal(judge(t, 'exchange'), null, t);
  assert.equal(judge('You + me + a 3-hour crypto session = friendship for ever', 'chatty'), null);
  assert.ok(judge('Bitcoin funds lost $6.45B in 2026 and Ethereum funds $1.8B', 'chatty'));
});
test('the same story from two channels is one story', () => {
  const same = (a, b) => alike(words(a), words(b)) >= 0.55;
  assert.ok(
    same(
      'Defunct exchange Mt. Gox moves $1.6 billion in bitcoin, ending six-months of inactivity',
      'Mt. Gox moves 34,358 Bitcoin worth $1.7 billion after six months of silence'
    )
  );
  assert.ok(
    same(
      'Nomura to sell crypto subsidiary Laser Digital to UK firm due to low profitability',
      'Nomura agrees to sell crypto unit Laser Digital to Marex'
    )
  );
  assert.ok(!same('Bitcoin price falls to $48,000', 'Bitcoin price rises to $91,000 in crypto market'));
  assert.ok(!same('SEC sues a Bitcoin fund', 'Bitcoin fund opens in Brazil'));
  assert.equal(alike(words(''), words('Bitcoin')), 0);
});

test('the channels, read one after the other', async (t) => {
  const T = makeTelegram();
  T.server.listen(0, '127.0.0.1');
  await new Promise((r) => {
    T.server.once('listening', r);
  });
  t.after(() => {
    T.server.closeAllConnections();
    T.server.close();
  });
  const db = open(':memory:');
  let clock = Date.now();
  const list = [
    ['one', 'One', 'press'],
    ['two', 'Two', 'press'],
    ['whale', 'Whale', 'whale'],
  ];
  const N = makeNews({ db, base: `http://127.0.0.1:${T.server.address().port}/s`, channels: list, noTimers: true, now: () => clock });
  const titles = () => N.view().map((x) => x.title);
  T.say({ channel: 'one', no: 1, min: 10, text: 'Bitcoin mining becomes legal in a new country, says its president' });
  T.say({ channel: 'one', no: 2, min: 5, text: 'Weather: it will rain tomorrow in most of the country' });
  T.say({ channel: 'two', no: 7, min: 8, text: 'A new country makes Bitcoin mining legal, president says' });
  T.say({ channel: 'whale', no: 3, min: 80 * 60, text: '9,000 $BTC (900,000,000 USD) transferred from Binance to unknown wallet' });
  await t.test('read, filtered, put together', async () => {
    await N.all();
    assert.deepEqual(titles(), ['Bitcoin mining becomes legal in a new country, says its president']);
    const x = N.view()[0];
    assert.deepEqual([x.name, x.also, x.url], ['One', ['Two'], 'https://t.me/one/1']);
    assert.deepEqual(
      N.admin().map((c) => [c.ok, c.n, c.left]),
      [
        [true, 1, 1],
        [true, 1, 0],
        [true, 0, 0],
      ]
    );
  });
  await t.test('changed or deleted by its channel: here too. The other channel keeps the story', async () => {
    const v = N.version();
    T.say({ channel: 'one', no: 1, min: 10, text: 'Correction: Bitcoin mining stays forbidden in that country' });
    await N.look('one');
    assert.ok(N.version() > v);
    assert.ok(titles()[0].includes('stays forbidden'));
    T.gone({ channel: 'one', no: 1 });
    T.say({ channel: 'one', no: 4, min: 1, text: 'Ethereum developers choose the date of their next upgrade' });
    T.say({ channel: 'one', no: 0, min: 60, text: 'hello' });
    await N.look('one');
    assert.deepEqual(titles(), [
      'Ethereum developers choose the date of their next upgrade',
      'A new country makes Bitcoin mining legal, president says',
    ]);
  });
  await t.test('a message that becomes an advertisement goes away', async () => {
    T.say({ channel: 'one', no: 4, min: 1, text: 'Ethereum airdrop: claim your tokens' });
    await N.look('one');
    assert.equal(titles().length, 1);
  });
  await t.test('a channel that is down, or sends something else, changes nothing', async () => {
    T.down.set('two', 500);
    await N.look('two');
    assert.equal(titles().length, 1);
    assert.equal(N.admin()[1].ok, false);
    T.down.clear();
    const X = makeNews({
      db: open(':memory:'),
      channels: list,
      noTimers: true,
      fetchImpl: async () => ({ ok: true, text: async () => 'x'.repeat(4e6) }),
    });
    await X.all();
    assert.equal(X.view().length, 0);
    const Y = makeNews({
      db: open(':memory:'),
      channels: list,
      noTimers: true,
      fetchImpl: async () => {
        throw new Error('no network');
      },
    });
    await Y.all();
    assert.equal(Y.view().length, 0);
  });
  await t.test('hidden by the owner, a channel switched off and on', async () => {
    const id = N.view()[0].id;
    N.hide(id);
    assert.equal(N.view().length, 0);
    await N.look('two');
    assert.equal(N.view().length, 0, 'it does not come back');
    assert.equal(N.set('nobody', true), false);
    N.set('two', false);
    assert.equal(N.names().length, 2);
    const n = T.seen.length;
    await N.all();
    assert.deepEqual(T.seen.slice(n).sort(), ['one', 'whale']);
    N.set('two', true);
    await N.all();
    assert.equal(titles().length, 1);
  });
  await t.test('after 72 hours it is gone', async () => {
    assert.equal(KEEP, 72 * HOUR);
    clock += 71 * HOUR;
    await N.tick(true);
    assert.equal(titles().length, 1);
    clock += 2 * HOUR;
    await N.tick(true);
    assert.equal(titles().length, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM news').get().n, 0);
    clock = Date.now();
  });
  await t.test('nobody reads: the channels are asked less often', async () => {
    const n = T.seen.length;
    clock += (60 * HOUR) / 60;
    await N.all();
    const m = T.seen.length;
    assert.equal(m, n + 3);
    clock += 5 * 60_000;
    for (let i = 0; i < 6; i += 1) await N.tick();
    assert.equal(T.seen.length, m, 'all of them were read less than 12 minutes ago');
    N.wake();
    await N.tick();
    assert.equal(T.seen.length > m, true);
  });
});
test('the pages ask here, never Telegram', async (t) => {
  const T = makeTelegram();
  T.server.listen(0, '127.0.0.1');
  await new Promise((r) => {
    T.server.once('listening', r);
  });
  T.say({ channel: 'one', no: 1, min: 10, text: 'Bitcoin news number one of the day, for the test' });
  const app = express();
  const N = mountNews(app, {
    db: open(':memory:'),
    fail: (res, c, m) => res.status(c).json({ error: m }),
    limiter: S.limiter,
    place: () => 'p',
    env: {},
    base: `http://127.0.0.1:${T.server.address().port}/s`,
    channels: [['one', 'One', 'press']],
    noTimers: true,
    prices: async () => [{ symbol: 'BTC', usd: 91000, change: 1.2 }],
  });
  const srv = app.listen(0);
  await new Promise((r) => {
    srv.once('listening', r);
  });
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
    T.server.closeAllConnections();
    T.server.close();
  });
  const call = async (u) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${u}`);
    return { status: r.status, body: await r.json() };
  };
  const a = (await call('/api/news')).body;
  assert.deepEqual(
    [a.items.length, a.channels, a.tape[0].symbol],
    [1, [{ channel: 'one', name: 'One', url: 'https://t.me/one', ok: true }], 'BTC']
  );
  assert.equal((await call(`/api/news?v=${a.v}`)).body.same, true);
  assert.equal((await call('/api/news?n=0')).body.items.length, 1);
  N.hide(a.items[0].id);
  assert.equal((await call('/api/news')).body.items.length, 0);
  let s = 200;
  for (let i = 0; i < 130 && s === 200; i += 1) s = (await call('/api/news?v=x')).status;
  assert.equal(s, 429);
  assert.equal(mountNews(express(), { env: { NEWS: '0' } }).on, false);
  assert.equal(N.on, true);
});
test('the list of channels: known names, no doubles', () => {
  assert.ok(CHANNELS.length >= 12);
  assert.equal(new Set(CHANNELS.map((c) => c[0].toLowerCase())).size, CHANNELS.length);
  for (const [c, n, k] of CHANNELS) {
    assert.match(c, /^\w{4,40}$/);
    assert.ok(n.length > 1 && ['press', 'chatty', 'data', 'whale', 'exchange'].includes(k));
  }
});
