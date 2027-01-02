'use strict';
// What @fortwalletapp answers on X. Fixed sentences, never written by an AI (an AI can be talked into anything, and X wants to approve such
// answers first). Never a link: fake accounts copy bots to spread links, and X charges $0.20 instead of $0.01 for a post with one.
// Only the author of the post is named with an @: they asked us something. X forbids a bot to call anyone else (developer guidelines, read 26 Dec 2026), so
// the person paid is written without the @, and api.js asks X not to call them (they already see the post that names them, and our answer under it).
// Whoever writes "stop" is never answered again (read.js, wish). One answer per post at most. The reference makes each answer different (X refuses copies) and is shown in the app too.
const pick = (list, seed) => list[[...String(seed)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % list.length];
const SAY = {
  paid: [
    (d) => `✅ Done: ${d.amount} from @${d.from} to ${d.to}, on ${d.net}.`,
    (d) => `💸 ${d.amount} just landed: @${d.from} paid ${d.to}, on ${d.net}.`,
    (d) => `🤝 @${d.from} said it, ${d.to} has it: ${d.amount}, on ${d.net}.`,
  ],
  held: [
    (d) =>
      `🎁 ${d.to}, @${d.from} sent you ${d.amount}. Claim it within 30 days: open Fort Wallet and link your X account. The address is in our profile. We never post links. Reply stop to opt out.`,
    (d) =>
      `📬 ${d.to}, you have money: ${d.amount} from @${d.from}. Open Fort Wallet (address in our profile, we never post links), link your X account and claim it within 30 days. Reply stop to opt out.`,
  ],
  wait: [
    (d) =>
      `👀 ${d.to}, @${d.from} wants to send you ${d.amount}. Open Fort Wallet and link your X account, and it can leave. The address is in our profile. We never post links. Reply stop to opt out.`,
  ],
  nolink: [
    (d) => '👋 To pay with a tweet, first link your X account in Fort Wallet. The address is in our profile. Reply stop to opt out.',
    (d) =>
      '👋 Almost! Fort Wallet does not know this X account yet. Link it in the app first: the address is in our profile. Reply stop to opt out.',
  ],
  amount: [() => '🤔 How much? Write for example "send 5 USDC to", then their @. (1000, not 1,000.)'],
  money: [() => '🤔 I cannot send this one by tweet. Try USDC, USDT, ETH, BNB, POL, SOL or BTC.'],
  price: [(d) => `📉 I cannot get the price of ${d.unit} right now. Write how much ${d.unit} you want to send, not how many dollars.`],
  euro: [() => '💶 No euros here yet. Write the amount in dollars or in USDC.'],
  who: [() => '🤔 To whom? Write for example "send 5 USDC to", then their @.'],
  several: [() => '🙋 One person per tweet, please.'],
  self: [() => '🪞 Sending money to yourself is free, but a little pointless. Try someone else!'],
  bot: [() => '🥹 That is kind, but we do not take money by tweet. Try someone else!'],
  drop: [
    (d) =>
      `🧧 @${d.from} dropped ${d.amount} for ${d.n} people, locked in a contract. To take a part: answer this tweet, then open Fort Wallet (address in our profile, we never post links) and link your X account. First come, first served.`,
  ],
  droplucky: [
    (d) =>
      `🧧 @${d.from} dropped ${d.amount} for ${d.n} people, in parts of different sizes. To take one: answer this tweet, then open Fort Wallet (address in our profile, we never post links) and link your X account. First come, first served.`,
  ],
  droppeople: [() => '🧧 An envelope is for 2 to 20 people. Write for example "drop 20 USDC for 10 people".'],
  dropwords: [() => '🧧 I did not get the amount or the number of people. Write for example "drop 20 USDC for 10 people".'],
  dropcoin: [() => '🧧 I cannot put this in an envelope. Try USDC, USDG, ETH, BNB or POL, and not on Ethereum, Solana or Bitcoin.'],
  // the check of a token. What was found, never "safe": a token without a trap can still fall to zero
  checkno: [() => '🔎 Which token? I found no contract address in that tweet or in yours. Answer with the word check and the address.'],
  checkname: [
    (d) =>
      `🔎 I found no token called ${d.name} with a real market on the networks I read. Many tokens share a name: answer with the word check and the contract address.`,
  ],
  checkwhere: [(d) => `🤷 I found no token at ${d.token} on the networks I read. Is it a wallet, or a network I do not know?`],
  checklost: [(d) => `🤷 I could not check ${d.token} right now. No answer is not a good sign: do not buy what nobody can check.`],
  check: [
    (d) =>
      `${{ trap: `🚨 TRAP. ${d.token} on ${d.net}:`, danger: `⛔ Dangerous signs. ${d.token} on ${d.net}:`, warn: `⚠️ Be careful. ${d.token} on ${d.net}:`, ok: `🔎 No trap found right now. ${d.token} on ${d.net}:` }[d.level]} ${d.notes}. ${d.level === 'trap' ? 'Do not buy it.' : d.level === 'ok' ? 'Not a promise: any token can fall to zero.' : 'Not advice.'}`,
  ],
  net: [
    (d) =>
      d.dollar
        ? `🤔 There is no ${d.unit} on ${d.net}: the dollar there is ${d.dollar}. Write ${d.dollar}, or leave the network out and Fort Wallet picks one.`
        : `🤔 Payments by tweet have no ${d.unit} on ${d.net}. Leave the network out and Fort Wallet picks one.`,
  ],
};
const pct = (v) => `${Math.round(v * 100)}%`;
/** what lib/tokencheck.js found, in a few words each: the worst first, as many as fit in a post */
const FOUND = [
  ['sim-stuck', () => 'our test purchase worked, the sale failed'],
  ['honeypot', () => 'listed as a honeypot by GoPlus'],
  ['cannot-sell', () => 'it cannot be transferred'],
  ['cannot-sell-all', () => 'holders cannot sell everything'],
  ['sell-tax', (v) => `${pct(v)} tax when you sell`],
  ['buy-tax', (v) => `${pct(v)} tax when you buy`],
  ['balances', () => 'its owner can change balances'],
  ['hook', () => 'a hidden program can refuse transfers'],
  ['closed', () => 'its code is hidden'],
  ['hidden-owner', () => 'it hides an owner'],
  ['no-market', () => 'no market found'],
  ['emptied', () => 'its market was emptied, nobody can sell'],
  ['thin', (v) => `only $${Number(v).toLocaleString('en-US')} in its largest market`],
  ['young', (v) => `its market is ${v} h old`],
  ['blacklist', () => 'its owner can block sellers'],
  ['pausable', () => 'its owner can stop transfers'],
  ['tax-change', () => 'its owner can raise the tax'],
  ['mintable', () => 'more tokens can be created'],
  ['sim-ok', () => 'our test purchase and sale both worked'],
  ['no-sim', () => 'the sale could not be simulated'],
  ['no-market-news', () => 'its market could not be read'],
];
function found(notes, room = 120) {
  const by = new Map(notes);
  let out = '';
  for (const [k, f] of FOUND) {
    if (!by.has(k)) continue;
    const t = f(by.get(k));
    if (out && out.length + t.length + 2 > room) continue;
    out += `${out ? ', ' : ''}${t}`;
  }
  return out || 'nothing special found';
}
/** The answer to a post, at most 280 characters. */
const answer = (code, d = {}) => {
  const list = SAY[code];
  if (!list) return null;
  const t = `${pick(list, d.ref || '')(d)}${d.ref ? ` Ref ${d.ref}` : ''}`;
  return [...t].length <= 270 ? t : [...t].slice(0, 269).join('');
};
module.exports = { answer, found, SAY };
