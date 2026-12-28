'use strict';
// Fort Guard: the chat's moderator. Pure functions (no database), so every rule is unit-tested.
//
// Outcomes for a message:
//   { action: 'publish' }                         - fine
//   { action: 'remove', reason }                  - published as a removal notice ("Fort Guard removed a message from X: reason")
//   { action: 'block', reason }                   - never published, only the sender sees why (e.g. they pasted their 12 words)
//
// The lists are deliberately short and aimed at clear abuse; CHAT_BANNED_WORDS (comma-separated) adds more.
const { wordlists } = require('ethers');

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '€': 'e', '!': 'i' };

/** Lower case, no accents, leetspeak undone, runs of 3+ identical letters cut to 2. */
function normalize(text) {
  let t = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  t = t.replace(/[0134578@$€!]/g, (c) => LEET[c] || c);
  t = t.replace(/(.)\1{2,}/g, '$1$1');
  return t;
}
const words = (t) => t.split(/[^a-z]+/).filter(Boolean);
const squash = (t) => t.replace(/[^a-z]/g, '');
const single = (t) => t.replace(/(.)\1+/g, '$1');

// Insults and slurs (French and English). Short ones must match a whole word; long ones are also found when the
// letters are spaced or dotted ("c.o.n.n.a.r.d"). Mild words (idiot, nul...) are allowed: this is about abuse.
const INSULT_WORDS = [
  'connard',
  'connards',
  'connasse',
  'connasses',
  'salope',
  'salopes',
  'salaud',
  'salauds',
  'encule',
  'encules',
  'enculee',
  'batard',
  'batards',
  'fdp',
  'ntm',
  'pute',
  'putes',
  'pd',
  'pede',
  'pedes',
  'tapette',
  'gouine',
  'bougnoule',
  'youpin',
  'negre',
  'negresse',
  'bicot',
  'chintok',
  'fuck',
  'fucker',
  'fuckers',
  'motherfucker',
  'motherfuckers',
  'bitch',
  'bitches',
  'cunt',
  'cunts',
  'asshole',
  'assholes',
  'dickhead',
  'retard',
  'retards',
  'faggot',
  'faggots',
  'fag',
  'nigger',
  'niggers',
  'nigga',
  'niggas',
  'whore',
  'whores',
  'slut',
  'sluts',
];
const INSULT_PHRASES = ['nique ta mere', 'ta mere la pute', 'fils de pute', 'ta gueule', 'va te faire', 'kill yourself', 'go die', 'kys'];
const SQUASHABLE = INSULT_WORDS.filter((w) => w.length >= 6);

function extraWords(env) {
  return String((env || process.env).CHAT_BANNED_WORDS || '')
    .split(',')
    .map((w) => normalize(w.trim()))
    .filter(Boolean);
}

function hasInsult(text, env) {
  const n = normalize(text);
  const ws = new Set([...words(n), ...words(single(n))]);
  const list = [...INSULT_WORDS, ...extraWords(env)];
  if (list.some((w) => ws.has(w))) return true;
  const spaced = ` ${words(n).join(' ')} `;
  if (INSULT_PHRASES.some((p) => spaced.includes(` ${p} `))) return true;
  const sq = squash(n);
  const sq1 = single(sq);
  return SQUASHABLE.some((w) => sq.includes(w) || sq1.includes(single(w)));
}

// Scams. A wallet chat is where people get robbed: secret words, "support" asking for keys, fake links.
const EN = wordlists.en;
function bip39Count(text) {
  let n = 0;
  for (const w of String(text)
    .toLowerCase()
    .split(/[^a-z]+/))
    if (w.length >= 3 && EN.getWordIndex(w) >= 0) n++;
  return n;
}
// 12 or more recovery-phrase words in a row (one stray word allowed), wherever they sit in the message.
function looksLikeSecretWords(text) {
  const all = String(text)
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  let run = 0;
  let gap = 0;
  let best = 0;
  for (const w of all) {
    if (w.length >= 3 && EN.getWordIndex(w) >= 0) {
      run++;
      best = Math.max(best, run);
    } else if (gap === 0 && run > 0) {
      gap = 1;
    } else {
      run = 0;
      gap = 0;
    }
  }
  return best >= 12;
}
const PRIVATE_KEY = /\b(0x)?[0-9a-f]{64}\b/i;
const ASK_SECRET = [
  /(seed|secret|recovery|mnemonic)\s*(phrase|words?)/,
  /private\s*key/,
  /\b(12|24|twelve|twenty\s*four)\s*words?\b/,
  /phrase\s*(secrete|de\s*recuperation)/,
  /cle\s*privee/,
  /\b(12|24|douze)\s*mots\b/,
];
const ASK_VERB =
  /\b(send|share|give|dm|pm|post|type|enter|verify|validate|sync|envoie|envoyez|donne|donnez|partage|partagez|ecris|tape|tapez|verifier|valider|mp)\b/;
const IMPERSONATE =
  /\b(admin|support|moderator|moderateur|official|team|equipe)\b.{0,40}\b(dm|pm|mp|message me|contact me|ecris moi|contactez)\b|\b(dm|pm|mp)\b.{0,30}\b(support|help|aide|airdrop|giveaway|recover|refund|rembourse)/;

const LINK =
  /\b((https?:\/\/|www\.)[^\s]+|[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org|io|xyz|app|co|me|link|site|online|finance|exchange|top|info|biz|ru|cn|tk|gg|ly|to|cc|vip|pro|live|club|fun|shop)(\/[^\s]*)?)\b/i;
const ALLOWED_HOSTS = [
  'fortwallet.app',
  'www.fortwallet.app',
  'robinhood.com',
  'chain.robinhood.com',
  'explorer.testnet.chain.robinhood.com',
  'robinhoodchain.blockscout.com',
  'etherscan.io',
  'basescan.org',
  'arbiscan.io',
  'solscan.io',
];
function badLink(text) {
  const re = new RegExp(LINK.source, 'gi');
  let m;
  while ((m = re.exec(String(text)))) {
    const host = m[0]
      .replace(/^https?:\/\//i, '')
      .split(/[/?#]/)[0]
      .toLowerCase();
    if (!ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  }
  return false;
}

const REASONS = {
  key: 'This looks like a private key: anyone who sees it can take your money, so your message was NOT published. For a transaction, share its block explorer link instead.',
  secret:
    'Never post your 12 words or a private key: anyone who sees them can take your money. Your message was NOT published. If you posted them anywhere else, move your funds to a new wallet now.',
  askSecret: 'asking for secret words or private keys. Nobody from Fort Wallet will ever ask for them.',
  impersonation: 'pretending to be support or offering help in private messages, a common scam.',
  link: 'links to outside websites are not allowed (scam protection). Links to fortwallet.app and block explorers are fine.',
  insult: 'insults and hateful words are not allowed.',
  spam: 'the same message was posted again and again.',
  flood: 'too many characters repeated.',
};

/**
 * @param {string} text           the message
 * @param {object} ctx            { recentSame: number of identical messages by this sender in the last 10 min (before this one) }
 */
function check(text, ctx = {}, env) {
  const t = String(text || '');
  if (looksLikeSecretWords(t)) return { action: 'block', code: 'secret', reason: REASONS.secret };
  if (PRIVATE_KEY.test(t)) return { action: 'block', code: 'key', reason: REASONS.key };
  const n = normalize(t);
  // scam patterns on plain text (no leetspeak undoing: "12 words" must stay "12 words")
  const plain = t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const warning = /\b(never|dont|don't|do not|jamais|ne .{0,20}pas|n'.{0,20}pas)\b/.test(plain); // "never share your 12 words" is good advice
  if (!warning && ASK_SECRET.some((r) => r.test(plain)) && (ASK_VERB.test(plain) || /\?/.test(t)))
    return { action: 'remove', code: 'askSecret', reason: REASONS.askSecret };
  if (!warning && IMPERSONATE.test(plain)) return { action: 'remove', code: 'impersonation', reason: REASONS.impersonation };
  if (badLink(t)) return { action: 'remove', code: 'link', reason: REASONS.link };
  if (hasInsult(t, env)) return { action: 'remove', code: 'insult', reason: REASONS.insult };
  if ((ctx.recentSame || 0) >= 2) return { action: 'remove', code: 'spam', reason: REASONS.spam };
  if (/(.)\1{29,}/s.test(t) || /(\S{2,8})\1{14,}/.test(t)) return { action: 'remove', code: 'flood', reason: REASONS.flood };
  return { action: 'publish' };
}

/** Key used to spot the same message posted again (case, accents, spaces and punctuation ignored). */
const sameKey = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 300);

// Nicknames: what other members see. Never an email, an address, a staff-looking or an abusive name.
const NICK = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,18}[A-Za-z0-9]$/;
const RESERVED_NICK = /(fort ?wallet|fort ?guard|admin|support|moderat|official|staff|team|robinhood|security|helpdesk)/;
function checkNickname(nick, env) {
  const v = String(nick || '').trim();
  if (!NICK.test(v))
    return 'Choose 3 to 20 characters: letters, numbers, spaces, dots, dashes or underscores (start and end with a letter or a number).';
  if (!/[a-z]/i.test(v)) return 'Your chat name needs at least one letter.';
  if (/ {2,}/.test(v)) return 'Use single spaces only.';
  if (/^0x[0-9a-f]{6,}/i.test(v)) return 'A chat name cannot look like a wallet address.';
  const n = normalize(v);
  if (RESERVED_NICK.test(n) || RESERVED_NICK.test(squash(n))) return 'This name could pass for the Fort Wallet team. Choose another one.';
  if (hasInsult(v, env)) return 'This name is not allowed. Choose another one.';
  return null;
}

module.exports = { check, checkNickname, normalize, sameKey, hasInsult, looksLikeSecretWords, badLink, REASONS };
