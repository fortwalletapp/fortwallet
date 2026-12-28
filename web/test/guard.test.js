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
