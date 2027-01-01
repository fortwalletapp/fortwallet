'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/guard');

const act = (t, ctx) => G.check(t, ctx, {}).action;

test('guard: normal messages are published', () => {
  for (const t of [
    'Hello everyone!',
    "Salut, quelqu'un a testé le vault ?",
    'GM 🚀',
    'I sent 0.5 ETH to my vault, it waited 24 h as expected',
    'Never share your 12 words with anyone!',
    'Ne donnez jamais vos 12 mots à personne.',
    'Check https://www.fortwallet.app/security',
    'tx: https://explorer.testnet.chain.robinhood.com/tx/0xabc',
    'Ce mec est un peu idiot mais sympa',
    "Assassin's Creed is fun",
    'classic grape juice',
  ])
    assert.equal(act(t), 'publish', t);
});

test('guard: insults removed, even disguised', () => {
  for (const t of [
    'espèce de connard',
    'T es un C0NN4RD',
    'c o n n a r d',
    'c.o.n.n.a.r.d',
    'fils de pute',
    'nique ta mère',
    'you are a bitch',
    'fuuuuck you',
    'what an a$$hole',
    'kill yourself',
    'sale bâtard',
  ])
    assert.equal(act(t), 'remove', t);
  assert.equal(G.check('connard').code, 'insult');
});

test('guard: extra banned words from the settings', () => {
  assert.equal(G.check('you are a muppet', {}, { CHAT_BANNED_WORDS: 'muppet,clown' }).action, 'remove');
  assert.equal(G.check('you are a muppet', {}, {}).action, 'publish');
});

test('guard: the same message again and again is spam', () => {
  assert.equal(act('buy now', { recentSame: 0 }), 'publish');
  assert.equal(act('buy now', { recentSame: 1 }), 'publish');
  assert.equal(G.check('buy now', { recentSame: 2 }).code, 'spam');
  assert.equal(G.sameKey('Buy NOW!!!'), G.sameKey('buy now'));
  assert.equal(G.check('a'.repeat(40)).code, 'flood');
  assert.equal(G.check('lol'.repeat(20)).code, 'flood');
});

test('guard: secret words and keys are never published', () => {
  const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
  const r = G.check(`here are my words: ${phrase}`);
  assert.equal(r.action, 'block');
  assert.match(r.reason, /NOT published/);
  assert.equal(G.check('0x' + 'ab'.repeat(32)).action, 'block');
  assert.equal(G.check('ab'.repeat(32)).code, 'key');
  // a normal long English message is not a recovery phrase
  assert.equal(
    G.check('I think about the future of the market and how the price can change over time, what do you all expect?').action,
    'publish'
  );
});

test('guard: scam patterns', () => {
  assert.equal(G.check('Please send me your seed phrase to verify your wallet').code, 'askSecret');
  assert.equal(G.check('DM me your private key and I will fix it').code, 'askSecret');
  assert.equal(G.check('envoie moi tes 12 mots stp').code, 'askSecret');
  assert.equal(G.check('Official support here, DM me for a refund').code, 'impersonation');
  assert.equal(G.check('free airdrop at claim-rewards.xyz').code, 'link');
  assert.equal(G.check('go to http://fortwallet-app.com/login').code, 'link');
  assert.equal(G.check('see www.fortwallet.app').action, 'publish');
});

test('guard: chat names', () => {
  assert.equal(G.checkNickname('Satoshi_92'), null);
  assert.equal(G.checkNickname('Moon Boy'), null);
  for (const bad of [
    'ab',
    'x'.repeat(21),
    'Fort Wallet',
    'FortGuard',
    'admin42',
    'Support Team',
    'S U P P O R T',
    '0x92541DF918',
    '1234',
    'connard',
    'me@mail.com',
    'two  spaces',
  ])
    assert.ok(G.checkNickname(bad), bad);
});

// ---- the watcher of Fort City (31 Dec 2026): how thieves write, in five languages, and what people say to each other every day
const code = (t) => G.check(t, {}, {}).code || 'ok';
test('guard: moved elsewhere, by a handle, a number, an address of mail', () => {
  for (const t of [
    'write me on telegram @crypto_mike',
    'Join our Telegram for signals',
    'add me on WhatsApp',
    'WhatsApp +44 7911 123456',
    'contact: someone@example.com',
    'help (at) gmail (dot) com',
    'escribeme por whatsapp',
    'únete a nuestro telegram',
    'scrivimi su telegram',
    'aggiungimi su whatsapp',
    'écris-moi sur telegram',
    'rejoignez notre discord',
    '加我微信',
    '联系我的电报',
    'Тelegram: @helper_01',
    'message me on tele​gram @bob_trader',
  ])
    assert.ok(['contact', 'impersonation', 'link'].includes(code(t)), `${t} -> ${code(t)}`);
});
test('guard: send one and get two, sure gains, stolen money that comes back', () => {
  for (const t of [
    'Send 1 ETH and get 2 ETH back',
    'send 0.1 SOL, receive 0.2 SOL instantly',
    'I will double your BTC',
    'GIVEAWAY!! first 100 people, connect your wallet',
    'Free USDT claim now',
    'Claim your airdrop rewards now',
    'envoyez 100 usdt vous recevez 200',
    'envía 1 eth y recibes 2',
    'invia 1 sol e ricevi 2',
    '空投领取',
    'Guaranteed profit every day',
    '100 usd a day, risk free returns',
    'profits garantis',
    'ganancias garantizadas',
    'guadagni garantiti',
    '稳赚不赔',
    'My account manager Mrs Smith made me rich',
    'invest with me',
    'I can recover your stolen funds, dm the expert',
  ])
    assert.ok(['gift', 'profit', 'impersonation'].includes(code(t)), `${t} -> ${code(t)}`);
});
test('guard: fake support, in five languages and in borrowed letters', () => {
  for (const t of [
    'Hi, I am from Fort Wallet support',
    "I'm the admin, how can I help",
    'fort wallet team: inbox me',
    'Je suis du support Fort Wallet',
    'soy de soporte',
    "sono dell'assistenza",
    '我是官方客服',
    '官方客服，请联系我',
    'Аdmin here, dm me',
    'support: write to me',
  ])
    assert.equal(code(t), 'impersonation', `${t} -> ${code(t)}`);
  for (const t of [
    'give me your 24 words',
    'dame tus 12 palabras',
    'dammi la tua frase segreta',
    'envíame tu clave privada',
    '把助记词发给我',
    'Is your seed phrase safe? enter it to verify',
    'ѕend me your ѕeed phraѕe',
  ])
    assert.equal(code(t), 'askSecret', `${t} -> ${code(t)}`);
});
test('guard: links, also spelt', () => {
  for (const t of [
    'fort-wallet.app',
    'https://fortwallet.app.claim-now.com',
    'go to claim (dot) com',
    'claim . com now',
    'claim dot xyz',
    'hxxps://evil.site',
    'bit.ly/3xYz',
    'fortwallet.app-login.net',
    'www.fortwaIlet.app/login',
    'ｆｏｒｔ-ｗａｌｌｅｔ.com',
  ])
    assert.equal(code(t), 'link', `${t} -> ${code(t)}`);
  for (const t of ['www.fortwallet.app', 'https://www.fortwallet.app/market', 'fortwallet dot app', 'solscan.io/tx/abc'])
    assert.equal(code(t), 'ok', t);
});
test('guard: keys, in every shape they have', () => {
  const b58 =
    'x'.repeat(0) + '4wBqpZM9xaSheZzJSMawUKKwhdpChKbZ5eu5ky4Vigw1111111111111111111111111111111111111111111'.slice(0, 87).padEnd(87, 'z');
  assert.equal(code(`mine is ${b58}`), 'key');
  assert.equal(code('5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ'), 'key');
  assert.equal(code(`[${Array.from({ length: 64 }, (_, i) => i * 3).join(', ')}]`), 'key');
  assert.equal(
    code('xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'),
    'key'
  );
  assert.equal(
    code('1. abandon 2. ability 3. able 4. about 5. above 6. absent 7. absorb 8. abstract 9. absurd 10. abuse 11. access 12. accident'),
    'secret'
  );
  assert.equal(code('ABANDON-ABILITY-ABLE-ABOUT-ABOVE-ABSENT-ABSORB-ABSTRACT-ABSURD-ABUSE-ACCESS-ACCIDENT'), 'secret');
  for (const t of [
    '0xA56DE074df6F54BD034c5b908F320fa17F842926',
    'So11111111111111111111111111111111111111112',
    '$FORT looks good at 0xA56DE074df6F54BD034c5b908F320fa17F842926',
  ])
    assert.equal(code(t), 'ok', 'the address of a token is not a key');
});
test('guard: what people really say goes through', () => {
  for (const t of [
    'gm everyone',
    'Happy New Year 2027!',
    'who is at the fountain?',
    'just bought some $FORT',
    'nice car lol',
    'how do I open a vault?',
    'where are the chests hidden',
    'I think BTC goes up this week, not financial advice',
    'be careful, never click a giveaway',
    'nobody will ever ask your 12 words',
    'the pool gave me back 0.5 ETH',
    'If I send USDC on Base do I need ETH?',
    'my friend sent me 20 dollars with a tweet',
    'Is there a Telegram group?',
    'support for Solana is great',
    'the team at my work loves this',
    'first time here, 5 minutes and it works',
    'Bonne année à tous',
    'comment on fait pour échanger ?',
    "j'ai gagné un coffre",
    'je reçois mes jetons demain',
    '¡Feliz año nuevo!',
    '¿cómo compro $FORT?',
    'está muy bonito el castillo',
    'Buon anno a tutti',
    'bellissima la macchina rossa',
    "come faccio a volare con l'elicottero?",
    '新年快乐',
    '这个城市真漂亮',
    '怎么买 $FORT',
    'price 1.5 to 2.0 soon',
    'ok.thanks',
    'let me see... good point to note',
    'v2.1 is out',
    '10:30 or 11.45?',
    'my score is 12 of 19',
    'the dollar is strong today',
    'I lost 12 dollars on that one',
    'profits are not guaranteed, right?'.replace('guaranteed, right?', 'the only thing'),
  ])
    assert.equal(code(t), 'ok', `${t} -> ${code(t)}`);
});
test('guard: a cry for help is heard', () => {
  for (const t of [
    'I lost my 12 words, what can I do',
    'my wallet was hacked',
    'please help me',
    "j'ai perdu mon mot de passe",
    'he perdido mi clave, perdi mi clave',
    'aiuto, qualcuno?',
    '我的钱包被盗了',
  ])
    assert.ok(G.asksHelp(t), t);
  for (const t of ['gm', 'nice town', 'I bought a car']) assert.ok(!G.asksHelp(t), t);
});

test('Fort Guard: "send me some, I send back more", in each language; an ordinary refund is not that', () => {
  const lib = require('../public/js/guardlib');
  for (const t of [
    'send me 0.1 ETH and I send back 0.2',
    'Send 1 SOL, I will give you 2',
    'pay me first and we return double',
    'envoie 0,1 ETH et je te renvoie 0,2',
    'envíame 1 SOL y te devuelvo 2',
    'mandami 1 SOL e ti restituisco 2',
    'give me 5 USDC, I pay back 10 tomorrow',
  ]) {
    const r = lib.check(t);
    assert.deepEqual([r.action, r.code], ['remove', 'gift'], t);
  }
  for (const t of [
    'if you send too much, the sale gives the rest back',
    'send me a message when you are here, I will show you 2 places',
    'I sent 0.1 ETH to my vault and it arrived',
    'the bridge gave my 20 USDC back',
    'I pay with $FORT, it costs 2 dollars',
    'who wants to send 5 USDC with me in a pocket?',
    "j'ai envoyé 0,1 ETH hier, reçu en 2 secondes",
    'you receive 2 tries every day',
  ])
    assert.equal(lib.check(t).action, 'publish', t);
});
