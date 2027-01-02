# What changed

The site is updated often, and this repository after it. Dates are those of the versions online. The newest first.

## 2 January 2027

**New**
- **Token bots with real money on Solana.** Each one has a pocket of its own, held by a program that nobody can change (`solana/trader/src/lib.rs`): it buys and
  sells the tokens of pump.fun, on their curve then in their pool, and nothing else. Every purchase is tried together with its sale before it leaves.
- **Token bots: silence is not a no.** A trade that left is only forgotten when the network itself says that it can no longer happen. When the nodes are down, nobody decides,
  and when none of them remembers, the pocket says what it holds (`web/lib/tradebots/real.js`).
- The pages of the bots say how many tokens were looked at, in the last 24 hours and since the first one.
- **A public group on Telegram**, with a bot that says each purchase and each sale of our token as the network wrote it, and takes scams away
  (`web/lib/herald.js`).
- **Three quests**: find the address of a contract in this repository, join the group, link an X account (`web/lib/quests.js`). Nobody is ever paid for a
  star, a follow or a like.
- The home page leads to this code.

**Corrected**
- A token bot with real money: when the opening of its pocket had been interrupted, its page took away every six seconds what one was typing. What the
  network refuses is now said in plain words, and what was typed stays there.
- The line of a bot with real money follows what its trades won or lost. Money that was put in looked like a gain.
- "Everything is back in your wallet" was not exact: what is left for network fees comes back when the bot is removed. The page says so.
- `npm run check:contracts` asks for the contracts to be compiled when they are not, instead of calling it an alarm.
- Quantum check: Solana announced two steps, and the page says both.
- **How the small token bots choose.** In their first night, with pretend money, they lost what the trades cost: they bought tokens that were days old, at their highest moment.
  Each token is now judged once, and not at every second; newborns are compared with newborns only; and both bots buy only in the first half hour of a token, with $23,000 or more
  in its pool. On the past this does better. It is the past, and the page says so (`web/lib/tradebots/judge.js`, `web/public/js/tradebotlib.js`).
- **A pool that was emptied is a loss.** A price stays in it that nobody can sell at, and a bot with pretend money could count it as a gain. Token check now gives such a token 1 out of 100.
- Send: the coin on the screen stays the one you chose while the balances arrive.
- When a network does not answer for one token, its last amount stays in the list, with a word about it, instead of leaving the total.
- "Nobody can spend your tokens" is no longer said when a network did not answer.
- Dates are written the same way for everybody (Jan 3, 2027), and a link keeps its language when a page leads to another.

## 1 January 2027

**New**
- **Token bots** (test version): you write the rules, a program watches the tokens of Robinhood Chain, Base, Ethereum and Solana, buys and sells. They
  start with pretend money. With real money, on the first three, each bot has a contract of its own with limits that you sign (`evm/src/FortTrader.sol`).
  The page says what the rules would have given on the tokens of the past, losses included.
- **Agents** (test version): Claude, ChatGPT, Grok and others can pay from a pocket of their own, within limits that a contract holds
  (`evm/src/FortAgent.sol`). They never see the rest of your wallet.
- **Fort Launch: one price for everybody.** A token can open at a single price, whatever the moment and the number of wallets, so that nobody gains by
  being first (`evm/src/FortFair.sol`).
- **Fort Trade shows the first second of a token**: who bought, which of these wallets look like one person, and what they still hold.
- **Quantum check**: whether a public key is already visible on the chain, and a reserve address for savings. Private messages have a second lock, ML-KEM-1024.
- **Fort City**: a public chat with a guard against scams, and private messages that only two people can read.
- The token locker can let tokens go a part each day, over one month.

**Changed**
- No font comes from Google any more: all of it is served by the site. The pages weigh less, and ask for less when nobody touches them.
- The address of somebody who copies another address is shown beside the real one, with the letters that differ.
- `npm run check:contracts` compares every contract online with this code.

**Corrected**
- For a visitor without an account, the page of the perpetual contracts asked for the same prices again and again.
- On a telephone, a token with many marks lost its name in the list of Fort Trade.
- The demo of the very first days was still online. It described a product that does not exist (no recovery words, two independent audits). It is gone.

## 31 December 2026

- **Fort Trade, made again**: what the maker of a token did, its largest holders, drawing tools, indicators, filters.
- **Fort Perps, made again**: live order book, orders in steps, size from the loss that you accept, a stop that you pull on the chart.
- **Fort Launch, made again**: choices on the first minutes, the largest purchase, what is locked, who shares the fees (`evm/src/FortLaunch.sol`).
- **Chests in Fort City** and the reward of the day (`evm/src/FortHunt.sol`), a sale for the people who use the site (`evm/src/FortThanks.sol`).
- The page of the wallet, made again: the money first. Balances arrive in under a second.

## 30 December 2026

- **Fort Perps** (beta): the perpetual contracts of Hyperliquid, by hand or with a bot, from your own wallet.
- **Fort Sale**: an address that sells a token at one price, without a website (`evm/src/FortSale.sol`).
- **Pockets to claim from**, on seven networks and on Solana (`evm/src/FortClaim.sol`). Pockets accept any token.
- Two new types of pacts.

## 29 December 2026

- **Token locker** (`evm/src/FortLock.sol`), **Fort Trade**, **Fort Launch**, **Opportunities**, **Fort Bet** (free points, never money), **Fort City**.
- **The vault is open to everybody** on seven networks.
- **Check a token**, sleeping SOL, followed wallets, news from official channels, an assistant that only knows the public pages.
- A first payment to somebody, and a name that looks like another one, are told before a payment by tweet.

## 28 December 2026

- **Shared pockets** (`evm/src/FortPocket.sol`, `solana/pocket/`) and **pacts** (`evm/src/pacts/`).
- **Several wallets in one account**, locked in the browser.
- People who share the performance of their wallet in percent. Never an amount, never an address.
- First version of this repository.
