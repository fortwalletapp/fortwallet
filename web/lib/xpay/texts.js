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
  net: [
    (d) =>
      d.dollar
        ? `🤔 There is no ${d.unit} on ${d.net}: the dollar there is ${d.dollar}. Write ${d.dollar}, or leave the network out and Fort Wallet picks one.`
        : `🤔 Payments by tweet have no ${d.unit} on ${d.net}. Leave the network out and Fort Wallet picks one.`,
  ],
};
/** The answer to a post, at most 280 characters. */
const answer = (code, d = {}) => {
  const list = SAY[code];
  if (!list) return null;
  const t = `${pick(list, d.ref || '')(d)}${d.ref ? ` Ref ${d.ref}` : ''}`;
  return [...t].length <= 270 ? t : [...t].slice(0, 269).join('');
};
module.exports = { answer, SAY };
