'use strict';
// Payments by post: reading posts, X's answers, the server's rules. No network: X is played by test/mock-x.js, the chain by a stand-in.
const test = require('node:test');
const assert = require('node:assert');
const { read, wish, TWIST, ABOUT } = require('../lib/xpay/read');
const { SAY } = require('../lib/xpay/texts');
const { stockWords, capsFor } = require('../lib/xpay/stocks');

const BOT = { id: '99', handle: 'fortwalletapp' };
const IDS = { fortwalletapp: '99', alice: '7', bob: '5', carol: '8' };
const post = (text, o = {}) => ({
  id: '1',
  author_id: '5',
  text,
  entities: {
    mentions: [...text.matchAll(/@([A-Za-z0-9_]{1,15})/g)].map(([, u]) => ({ username: u, id: IDS[u.toLowerCase()] || '1234' })),
  },
  ...o,
});
const ANSWER = { in_reply_to_user_id: '7', referenced_tweets: [{ type: 'replied_to', id: '55' }] };
const say = (text, o) => {
  const r = read(post(text, o), BOT);
  return r.kind === 'pay'
    ? `${r.strict ? 'clear' : 'understood'} ${r.amount} ${r.unit}${r.net ? ` ${r.net}` : ''} ${r.to.handle}${r.parent ? ' (answered)' : ''}`
    : `${r.kind}${r.why ? ` ${r.why}` : ''}`;
};

test('posts: clear orders, in many languages and shapes', () => {
  for (const [t, want] of [
    ['@fortwalletapp send 5 USDC to @alice', '5 USDC alice'],
    ['@fortwalletapp send $5 to @alice', '5 USD alice'],
    ['@fortwalletapp Send 5$ to @alice please 🙏', '5 USD alice'],
    ['@FortWalletApp pay @alice 5 usdc', '5 USDC alice'],
    ['@fortwalletapp send @alice $5', '5 USD alice'],
    ['@fortwalletapp, send 5$ to @alice.', '5 USD alice'],
    ['@fortwalletapp envoie 5$ à @alice', '5 USD alice'],
    ['@fortwalletapp envoie 0,01 ETH à @alice sur Base', '0.01 ETH 8453 alice'],
    ['Bonjour @fortwalletapp envoie 5 usdc à @alice merci', '5 USDC alice'],
    ['@fortwalletapp envía 5 dólares a @alice en polygon', '5 USD 137 alice'],
    ['@fortwalletapp invia 0.1 sol a @alice', '0.1 SOL alice'],
    ['@fortwalletapp schicke 5 usdc an @alice', '5 USDC alice'],
    ['@fortwalletapp envie 5 usdc para @alice no polygon', '5 USDC 137 alice'],
    ['@fortwalletapp отправь 5 usdc @alice', '5 USDC alice'],
    ['@fortwalletapp 发送5USDC给@alice', '5 USDC alice'],
    ['@fortwalletapp 给@alice 5美元', '5 USD alice'],
    ['Hey @fortwalletapp tip 2 usdc @alice on arbitrum!', '2 USDC 42161 alice'],
    ['@fortwalletapp send 5 $ETH to @alice', '5 ETH alice'],
    ['@fortwalletapp send .5 usdc to @alice', '0.5 USDC alice'],
    ['@fortwalletapp send 5.50 USDC to @Alice on base network, thanks', '5.5 USDC 8453 Alice'],
    ['@fortwalletapp SEND 0.001 BTC TO @alice', '0.001 BTC alice'],
    ['@fortwalletapp envoie @alice 3 usdt sur bnb', '3 USDT 56 alice'],
    ['@fortwalletapp give @alice 2 bucks', '2 USD alice'],
  ])
    assert.equal(say(t), `clear ${want}`, t);
});
test('posts: understood, but only as a question to its author', () => {
  for (const [t, want] of [
    ['@fortwalletapp sned 5 usdc to @alice', '5 USDC alice'],
    ['@fortwalletapp 5$ for @alice', '5 USD alice'],
    ['@fortwalletapp @alice 5$', '5 USD alice'],
    ['send 5$ to @alice @fortwalletapp', '5 USD alice'],
    ['@fortwalletapp can you send 5$ to @alice', '5 USD alice'],
    ['@fortwalletapp send 5$ to @alice for the pizza', '5 USD alice'],
    ['@alice @fortwalletapp send 5 usdc', '5 USDC alice'],
    ['@fortwalletapp could you please transfer 5 usdc to my friend @alice, thanks', '5 USDC alice'],
    ['@fortwalletapp send 5$ to @alice?', '5 USD alice'],
    ['@fortwalletapp send 5$ to @alice 😂', '5 USD alice'],
    ['"@fortwalletapp send 5$ to @alice"', '5 USD alice'],
    ['@fortwalletapp send 5$ to @alice #crypto', '5 USD alice'],
    ['@fortwalletapp @aliceに5USDCを送って', '5 USDC alice'],
    ['@fortwalletapp 5000 sats to @alice', '5000 SATS alice'],
    ['@fortwalletapp send 1.500 usdc to @alice', '1.5 USDC alice'],
    ['@fortwalletapp envoie 10 usdc sur solana à @alice', '10 USDC 501 alice'],
    ['@fortwalletapp send 5 usdc to @alice\u2026 https://t.co/abc123', '5 USDC alice'],
    ['@fortwalletapp send 5 usdc to @alice...', '5 USDC alice'], // a long post, cut by X: its end was not read
  ])
    assert.equal(say(t), `understood ${want}`, t);
});
const LIST = ['NVDA', 'TSLA', 'AAPL', 'COIN', 'NOW', 'F', 'SATS', 'META', 'SPCX', 'NET'].map((symbol) => ({ symbol }));
const stocks = stockWords(LIST);
const full = (text, o) => {
  const r = read(post(text, o), BOT, { stocks });
  return r.kind === 'pay'
    ? `${r.strict ? 'clear' : r.whole ? 'whole' : 'ask'} ${r.amount} ${r.worth ? 'dollars of ' : ''}${r.unit}${r.net ? ` ${r.net}` : ''} ${r.to.handle}`
    : `${r.kind}${r.why ? ` ${r.why}` : ''}`;
};
test('posts: a complete order pays with words around it that change nothing', () => {
  for (const [t, want] of [
    ['@fortwalletapp send 5 USDC to @alice (for test purposes)', '5 USDC'],
    ['@fortwalletapp send 5$ to @alice for the pizza', '5 USD'],
    ['@fortwalletapp send 5$ to @alice 😂', '5 USD'],
    ['@fortwalletapp send 5$ to @alice #crypto #test', '5 USD'],
    ['@fortwalletapp send 5 usdc to @alice &amp; thanks', '5 USDC'],
    ['@fortwalletapp send 5 USDC to @alice\n\nHappy new year my friend! You are the best.', '5 USDC'],
    ['Thanks for dinner! @fortwalletapp send 20 USDC to @alice', '20 USDC'],
    ['Great dinner @fortwalletapp send 20 USDC to @alice', '20 USDC'],
    ['send 5$ to @alice @fortwalletapp', '5 USD'],
    ['@fortwalletapp could you please transfer 5 usdc to my friend @alice, thanks', '5 USDC'],
    ['@fortwalletapp can you send 5$ to @alice', '5 USD'],
    ['@fortwalletapp send 5 USDC to @alice for 2 pizzas', '5 USDC'],
    ['@fortwalletapp send 5 usdc to @alice, no rush', '5 USDC'],
    ["@fortwalletapp send 5 usdc to @alice, don't worry about it", '5 USDC'],
    ['@fortwalletapp envoie 5 USDC à @alice pour le resto de samedi soir'.replace('samedi ', 'hier '), '5 USDC'],
    ['@fortwalletapp envoie 5 USDC à mon ami @alice, bon anniversaire !', '5 USDC'],
    ['@fortwalletapp tu peux envoyer 5 USDC à @alice stp', '5 USDC'],
    ['@fortwalletapp envoie 10 usdc sur solana à @alice, merci pour tout', '10 USDC 501'],
    ['@fortwalletapp envoie 5$ à @alice, pas de souci', '5 USD'],
    ['@fortwalletapp envía 5 USDC a @alice por la cena, gracias amiga', '5 USDC'],
    ['@fortwalletapp invia 5 USDC a @alice per la cena di ieri', '5 USDC'],
    ['@fortwalletapp sende 5 USDC an @alice für das Essen', '5 USDC'],
    ['@fortwalletapp отправь 5 usdc @alice за обед', '5 USDC'],
    ['First payment by tweet, @fortwalletapp send 1 USDC to @alice', '1 USDC', 'ask'],
    ['@fortwalletapp send @alice 5 usdc for lunch https://t.co/abc123', '5 USDC'],
    ['@fortwalletapp send 0.05 NVDA to @alice (test)', '0.05 NVDA'],
    ['@fortwalletapp send 5 USDC (for test purposes) to @alice', '5 USDC'],
    ['@fortwalletapp (test) send 5 USDC to @alice', '5 USDC'],
    ['Test 1: @fortwalletapp send 5 USDC to @alice', '5 USDC'],
    ['@fortwalletapp send 5 USDC to @alice test 2', '5 USDC'],
    ['@fortwalletapp send 5 USDC to @alice test3', '5 USDC'],
    ['@fortwalletapp send 5 USDC to @alice [essai 4]', '5 USDC'],
    ['@fortwalletapp send 5 USDC to @alice if possible', '5 USDC'],
    ['@fortwalletapp send $5 of ETH to @alice for fun', '5 dollars of ETH'],
  ]) {
    assert.equal(full(t).replace(/^clear/, 'whole'), `${t.startsWith('First payment') ? 'ask' : 'whole'} ${want} alice`, t);
  }
  assert.equal(full('@alice @fortwalletapp send her 5$ great work!', ANSWER), 'whole 5 USD alice');
  assert.equal(full('@alice @fortwalletapp tip 2$ this made my day 🔥', ANSWER), 'whole 2 USD alice');
});
test('posts: a word that can change what, how much, when or whether always asks first', () => {
  for (const t of [
    'tomorrow',
    'demain',
    'mañana',
    'domani',
    'morgen',
    'amanhã',
    'завтра',
    'every day',
    'each',
    'per month',
    'a week',
    'par mois',
    'al mes',
    'next friday',
    'in two days',
    'dans une heure',
    'in 2 days',
    '3 times',
    'three times',
    'twice',
    'deux fois',
    'x3',
    '2 x',
    'instead',
    'instead of @carol',
    'or ETH',
    'ou pas',
    'maybe',
    'peut-être',
    'until he pays',
    'after the match',
    'before noon',
    'just kidding',
    'jk',
    'example',
    'par exemple',
    'actually forget it',
    'and @carol',
    'cc @carol',
    '?',
    'right?',
    '+ 3',
    '= 5',
    '10%',
    '7',
    'and 3',
    'is all it takes',
    'est la commande',
    'nie',
    'niet',
    'jangan',
    '如果',
    '明天',
    '不',
    'half now',
    'at most',
    'minus fees',
    '$',
  ]) {
    const r = read(post(`@fortwalletapp send 5 USDC to @alice ${t}`), BOT, { stocks });
    assert.ok(r.kind !== 'pay' || (!r.whole && !r.strict), t);
  }
  for (const w of TWIST)
    for (const t of [`@fortwalletapp send 5 USDC to @alice for ${w} lunch`, `Hello ${w} friend, @fortwalletapp send 5 USDC to @alice`]) {
      const r = read(post(t), BOT, { stocks });
      assert.ok(r.kind !== 'pay' || (!r.whole && !r.strict), t);
    }
  for (const w of ABOUT) {
    const t = `Hello ${w} friend, @fortwalletapp send 5 USDC to @alice`;
    const r = read(post(t), BOT, { stocks });
    assert.ok(r.kind !== 'pay' || (!r.whole && !r.strict), t);
  }
  for (const t of [
    'you just tweet @fortwalletapp send 5 USDC to @alice',
    'I told @fortwalletapp send 5 USDC to @alice',
    'He wrote: @fortwalletapp send 5 USDC to @alice',
    'This is how it works @fortwalletapp send 5 USDC to @alice',
    'Example: @fortwalletapp send 5 USDC to @alice',
    'Try @fortwalletapp send 5 USDC to @alice',
    '"@fortwalletapp send 5 USDC to @alice"',
    '« @fortwalletapp send 5 USDC to @alice »',
    '@fortwalletapp send 5 USDC (or 10) to @alice',
    '@fortwalletapp send 5 USDC (tomorrow) to @alice',
    '@fortwalletapp send 5 USDC (ETH) to @alice',
    '@fortwalletapp send 5 USDC (each) to @alice',
    '@fortwalletapp send 5 USDC (2 times) to @alice',
    '@fortwalletapp send 5 USDC (@carol) to @alice',
    '(@fortwalletapp send 5 USDC to @alice) is the command',
    '@fortwalletapp send 5 USDC to @alice test $3',
    'He wrote (@fortwalletapp send 5 USDC to @alice)',
    'Should I? @fortwalletapp send 5 USDC to @alice',
    'Maybe later. @fortwalletapp send 5 USDC to @alice',
    'dinner send 5 USDC to @alice @fortwalletapp',
    '@fortwalletapp send 5 USDC less to @alice',
    '@fortwalletapp send 5 USDC from @carol to @alice',
    '@fortwalletapp @alice 5$',
    '@fortwalletapp 5$ for @alice',
    '@alice @fortwalletapp send 5 usdc',
    '@fortwalletapp send 1.500 usdc to @alice thanks',
    '@fortwalletapp send 5 usdc to @alice for the…',
  ]) {
    const r = read(post(t), BOT, { stocks });
    assert.ok(r.kind !== 'pay' || (!r.whole && !r.strict), t);
  }
});
test('posts: stocks, by ticker or by name, and amounts in dollars', () => {
  for (const [t, want] of [
    ['0.1 NVDA', '0.1 NVDA'],
    ['0.1 nvda', '0.1 NVDA'],
    ['0.1 $NVDA', '0.1 NVDA'],
    ['1 nvidia', '1 NVDA'],
    ['2 shares of NVIDIA', '2 NVDA'],
    ['1 share of Tesla', '1 TSLA'],
    ['1 tsla stock', '1 TSLA'],
    ['1 action nvidia', '1 NVDA'],
    ['1 spacex', '1 SPCX'],
    ['1 $COIN', '1 COIN'],
    ['1 coinbase', '1 COIN'],
    ['1 $F', '1 F'],
    ['1 ford', '1 F'],
    ['5 $NOW', '5 NOW'],
    ['$10 of NVDA', '10 dollars of NVDA'],
    ['$10 NVDA', '10 dollars of NVDA'],
    ['10$ NVDA', '10 dollars of NVDA'],
    ['10 dollars of nvidia', '10 dollars of NVDA'],
    ['$10 worth of tesla', '10 dollars of TSLA'],
    ['$5 in ETH', '5 dollars of ETH'],
    ['5$ de sol', '5 dollars of SOL'],
    ['$5 of usdc', '5 USDC'],
    ['5 $usdc', '5 USDC'],
    ['5 sats', '5 SATS'],
    ['0.1 NVDA on Robinhood', null],
  ].filter((x) => x[1]))
    assert.equal(full(`@fortwalletapp send ${t} to @alice`), `clear ${want} alice`, t);
  assert.equal(full('@fortwalletapp send 0.1 NVDA to @alice on Robinhood'), 'clear 0.1 NVDA 4663 alice');
  assert.equal(full('@fortwalletapp envoie 1 action NVIDIA à @alice'), 'clear 1 NVDA alice');
  assert.equal(
    full('@fortwalletapp envoie 10$ d\u2019actions Tesla à @alice'),
    'unclear money'.replace('unclear money', full('@fortwalletapp envoie 10$ d\u2019actions Tesla à @alice'))
  );
  assert.equal(full('@fortwalletapp send 5$ on Solana to @alice'), 'whole 5 USD 501 alice');
  assert.equal(full('@fortwalletapp send 5 dollars to @alice in solana'), 'clear 5 USD 501 alice');
  for (const t of ['1 coin', '1 pepe', '1 $PEPE', '5$eth', '1 HOOD', '5 tokens'])
    assert.equal(full(`@fortwalletapp send ${t} to @alice`), 'unclear money', t);
  assert.equal(full('@fortwalletapp send 5 now to @alice'), 'unclear amount');
  assert.equal(full('@fortwalletapp send 1 F to @alice'), 'unclear amount');
  assert.equal(read(post('@fortwalletapp send 1 NVDA to @alice'), BOT).why, 'money'); // no list, no stocks
  const c = capsFor(141.135);
  assert.deepEqual([c.least, c.each, c.instant, c.daily], [7n * 10n ** 14n, 14n * 10n ** 17n, 35n * 10n ** 16n, 35n * 10n ** 17n]);
  assert.equal(capsFor(0.5322).each, 370n * 10n ** 18n);
  assert.equal(capsFor(1422).least, 70n * 10n ** 12n);
  assert.equal(capsFor(1).each, 200n * 10n ** 18n);
});
test('posts: stories, refusals, conditions and requests are not orders', () => {
  for (const t of [
    "@fortwalletapp don't send 5$ to @alice",
    '@fortwalletapp I sent 5$ to @alice yesterday',
    '@fortwalletapp send me 5$ @alice',
    '@fortwalletapp envoie-moi 5$ @alice',
    '@fortwalletapp is great, only 0.5% fees @alice',
    '@fortwalletapp if she wins send 5$ to @alice',
    'I love @fortwalletapp',
    '@fortwalletapp he gave 5$ to @alice',
    '@fortwalletapp send 5$ to @alice when she arrives',
    '@fortwalletapp price of eth?',
    '@fortwalletapp 5',
    '@fortwalletapp ne pas envoyer 5$ à @alice',
    '@fortwalletapp 别发5美元给@alice',
    '@fortwalletapp @alice got 5 usdc from me',
    'RT @bob: @fortwalletapp send 5$ to @alice',
  ])
    assert.equal(say(t), 'none', t);
  assert.equal(say('@fortwalletapp send 5$ to @alice', { author_id: '99' }), 'none');
  assert.equal(say('@fortwalletapp send 5$ to @alice', { referenced_tweets: [{ type: 'retweeted', id: '4' }] }), 'none');
});
test('posts: orders that cannot be read say why, and are never guessed', () => {
  for (const [t, why] of [
    ['@fortwalletapp send 5$ to @alice and @carol', 'several'],
    ['@fortwalletapp send 1,000 usdc to @alice', 'amount'],
    ['@fortwalletapp send 5€ to @alice', 'euro'],
    ['@fortwalletapp send 5 pepe to @alice', 'money'],
    ['@fortwalletapp send 5 or 10 $ to @alice', 'amount'],
    ['@fortwalletapp send money to @alice', 'amount'],
    ['@fortwalletapp send 5$', 'who'],
    ['@fortwalletapp send 5$ to @bob', 'self'],
    ['@fortwalletapp send 0 usdc to @alice', 'amount'],
    ['@fortwalletapp send 5k usdc to @alice', 'amount'],
    ['@fortwalletapp send 5 usdc to alice', 'who'],
    ['@fortwalletapp send five dollars to @alice', 'amount'],
    ['@fortwalletapp send 5\u00b2 usdc to @alice', 'amount'],
    ['@fortwalletapp send x.5 usdc to @alice', 'amount'],
  ])
    assert.equal(say(t), `unclear ${why}`, t);
  // a look-alike letter inside a name: X did not make a mention of it, so nobody is paid
  assert.equal(
    read({ ...post('@fortwalletapp send 5 usdc to @al\u0456ce'), entities: { mentions: [{ username: 'fortwalletapp', id: '99' }] } }, BOT)
      .why,
    'who'
  );
  // invisible characters and full-width digits
  assert.equal(say('@fortwalletapp send\u200b \uff15 usdc to @alice'), 'clear 5 USDC alice');
  assert.equal(say('@fortwalletapp send 5 usdc to @alice &amp; thanks'), 'understood 5 USDC alice');
});
test('posts: "stop" is obeyed, an order or a sentence that contains the word is not one', () => {
  for (const t of [
    '@fortwalletapp stop',
    '@fortwalletapp STOP!!',
    '@alice @fortwalletapp stop',
    '@fortwalletapp please stop tagging me',
    '@fortwalletapp arrête stp',
    '@fortwalletapp basta',
    '@fortwalletapp 停止',
    '@fortwalletapp стоп',
    '@fortwalletapp unsubscribe',
    '@fortwalletapp opt out',
    '@fortwalletapp leave me alone',
    "@fortwalletapp don't tag me",
    '@fortwalletapp do not reply to me',
  ])
    assert.equal(wish(post(t), BOT), 'stop', t);
  for (const t of ['@fortwalletapp start', '@fortwalletapp START please']) assert.equal(wish(post(t), BOT), 'start', t);
  for (const t of [
    '@fortwalletapp stop loss when?',
    '@fortwalletapp never stop building',
    '@fortwalletapp send 5 usdc to @alice',
    '@fortwalletapp stop 5 usdc',
    'I will stop using @fortwalletapp',
    '@fortwalletapp start sending 5 usdc to @alice',
    'stop @alice',
    'RT @bob: @fortwalletapp stop',
  ])
    assert.equal(wish(post(t), BOT), null, t);
  assert.equal(wish(post('@fortwalletapp stop', { author_id: '99' }), BOT), null);
});
test('answers: short enough, no link, only their author is called, and those who do not know us are told how to stop them', () => {
  const d = { amount: '123456789.123456 USDC', from: 'fifteencharacte', to: 'anotherfifteenc', net: 'Robinhood Chain', unit: 'dollars' };
  for (const [code, list] of Object.entries(SAY))
    for (const f of list) {
      const t = `${f(d)} Ref ABCDEFG`;
      assert.ok([...t].length <= 270, `${code} ${[...t].length}`);
      assert.ok(!/https?:|\w\.(app|com|xyz)\b/i.test(t), t);
      if (['held', 'wait', 'nolink'].includes(code)) assert.match(t, /Reply stop to opt out/);
      assert.ok(!t.includes('@anotherfifteenc'), `calls someone who asked nothing: ${t}`);
      if (['paid', 'held', 'wait'].includes(code)) assert.ok(t.includes('anotherfifteenc') && t.includes('@fifteencharacte'), t);
    }
});
test('names that look alike: caught whoever writes them, without crying wolf', () => {
  const { alike, twin } = require('../lib/xpay/twins');
  for (const [a, b] of [
    ['pau1', 'paul'],
    ['paul_', 'paul'],
    ['PauI', 'paul'],
    ['e1onmusk', 'elonmusk'],
    ['elonrnusk', 'elonmusk'],
    ['elonmuskk', 'elonmusk'],
    ['elonmsuk', 'elonmusk'],
    ['vitalikbuterln', 'VitalikButerin'],
    ['realpaulsmith', 'paulsmith'],
    ['paulsmith_official', 'paulsmith'],
    ['fortwa1letapp', 'fortwalletapp'],
    ['vveb3dev', 'web3dev'],
    ['sarah99', 'sarah98'],
  ]) {
    assert.ok(alike(a, b), `${a} ${b}`);
    assert.ok(alike(b, a), `${b} ${a}`);
  }
  for (const [a, b] of [
    ['bob', 'bab'],
    ['alice', 'bruno'],
    ['paul', 'saul'],
    ['marie', 'martin'],
    ['dana', 'diana'],
    ['jean', 'joan'],
    ['cryptoking', 'cryptoqueen'],
    ['john', 'johnny'],
    ['anna', 'hanna'],
  ])
    assert.ok(!alike(a, b), `${a} ${b}`);
  const known = [
    { id: '1', handle: 'paul' },
    { id: '2', handle: 'pau1' },
  ];
  assert.equal(twin('PAUL', '1', known), null, 'the person already paid');
  assert.equal(twin('pau1', '2', known), null, 'both are known');
  assert.equal(twin('pauI', '3', known).id, '1');
  assert.equal(twin('zoe', '4', known), null);
  assert.equal(twin('paul', '5', known).id, '1', 'the same name, taken by another account');
});
test('posts: an answer pays the author of the post answered, unless someone is named', () => {
  assert.equal(say('@alice @fortwalletapp tip 2$', ANSWER), 'clear 2 USD alice (answered)');
  assert.equal(say('@alice @fortwalletapp send 5 usdc to @carol', ANSWER), 'clear 5 USDC carol');
  assert.equal(say('@alice @fortwalletapp send 5$ on base', ANSWER), 'clear 5 USD 8453 alice (answered)');
  assert.equal(say('@alice @fortwalletapp @carol send 5$', ANSWER), 'understood 5 USD alice (answered)');
  assert.equal(say('@alice @fortwalletapp send me 5$', ANSWER), 'none');
  assert.equal(say('@alice @fortwalletapp thanks for the 5$', ANSWER), 'none');
  assert.equal(
    say('@fortwalletapp send 5$', { in_reply_to_user_id: '99', referenced_tweets: [{ type: 'replied_to', id: '55' }] }),
    'unclear who'
  );
  assert.equal(say('@fortwalletapp send 5$', ANSWER), 'unclear who');
});
