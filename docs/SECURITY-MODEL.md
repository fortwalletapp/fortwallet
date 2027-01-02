# What protects the money, and what you have to trust

One rule comes before all the others: **the people who run Fort Wallet must never be able to hold or read your keys.** Not even its owner.

## Who does what

| Step | On your device | On the server |
| --- | --- | --- |
| Open an account | Creates the wallet (12 words, BIP-39). Seals it with your password (Ethereum keystore: scrypt N=131072, AES-128). Makes a separate login key from the password (PBKDF2-SHA256, 600,000 rounds). | Receives the sealed wallet, the public addresses and the login key. Keeps a slow hash of the login key (scrypt). Checks that each address belongs to the person: a signature proves it. |
| Log in | Makes the login key again. | Compares it with the hash. Opens a session: a random number in a cookie that scripts cannot read. |
| Send, swap, sign | Builds the transaction, checks it, runs it once for trial, shows it, signs it. | Gives the balances, prices and fees. Carries the signed transaction to the network, if the wallet of this account signed it. |
| Import another wallet | Reads its private key or its words, and locks it with a key made from the 12 words of the account (HKDF-SHA256, then AES-256-GCM). Opens the box again to be sure, and signs a text to show that the key is there. | Asks for the password again. Checks the signature of each address. Keeps the locked box, whose size and shape say nothing of what is inside, and refuses anything that is not such a box. |
| Change the password | Opens the wallet with the old password and seals it with the new one. | Replaces the sealed wallet and the hash. Closes the other sessions. |
| Password lost | Makes the wallet again from the 12 words and signs a text that works once. | Checks that the signature comes from the address of the account. |

The password, the keys and the 12 words never leave the device. The three keys (Ethereum-type networks, Solana, Bitcoin) come from the same
12 words, on the usual paths: `m/44'/60'/0'/0/0`, `m/44'/501'/0'/0'` and `m/84'/0'/0'/0/0`. So any standard wallet finds the same addresses.

The wallets that someone imports hang on these 12 words, not on the password: a new password changes nothing for them, and an account opened again
with its 12 words finds them again. A box is tied to its account and to its addresses: moved to another account, or put in the place of another
one, it does not open. Outside Fort Wallet, the 12 words of the account do not bring them back: their own key does, and the page says so.

## What stops an attack

- **The database is stolen.** It holds no key and no password. Each wallet is sealed with its owner's password, on purpose with a slow method.
  The imported ones are locked with a key that nobody can guess, but whoever opens the main wallet opens them too: a good password protects all of them.
  Passwords known from past leaks are refused.
- **A password is guessed or stolen.** Tries are limited. With the login code, a new device also needs 6 digits from the owner's phone. The
  secret of these codes is sealed with a key made from the password, so a stolen database gives no codes.
- **A site is fake, or asks for something else than it says.** The wallet explains each request in plain words. Unlimited permissions, orders
  that give tokens away and texts that are really transactions are named for what they are. What cannot be read is refused or marked as dangerous.
- **The price service lies.** The page reads the transaction that the service proposes: who receives, which token, how much at least. If
  something does not match the screen, the trade is blocked.
- **A script is injected in a page.** The pages only accept scripts from the site itself. What people type is never read as code.
- **The owner key is stolen, with a Fort Vault.** Large transfers wait, the daily limit holds, and the owner or a guardian can cancel or freeze.
  An emergency key that stays offline can move everything after seven days. Making a rule stricter is immediate. Making it looser waits.

## Payments by tweet: the one place where the server has a say

People can order a payment by tweet, if they switch it on. The server then says which X account belongs to which wallet, and which tweet ordered
which payment. The contracts (`evm/src/FortXPay.sol`, `evm/src/FortRules.sol`, `solana/xpay/`) limit what this can do:

- each person signs their own limits, per payment and per day;
- each payment has a ceiling, and so does each day for everybody together;
- when someone claims a larger sum that was waiting for them, it waits 24 hours more, and the sender can still take it back;
- the server cannot change these limits, nor replace the contract.

Within these limits, a hacked server could send money to the wrong person. Someone who never switches this on is not concerned.

People can also choose to let their own address follow these limits (`FortRules.sol`, EIP-7702). A flaw in that contract could reach everything
at that address. The page says it before the signature, and one button undoes it.

## Programs that pay or trade for you: the limits are in a contract

Three things can act while you sleep. Each one is off until you switch it on, and none of them ever has the key of your wallet.

| | What it can do | What it can never do | At worst, if its key is stolen |
| --- | --- | --- | --- |
| **An agent** (`evm/src/FortAgent.sol`) | Pay from a pocket of its own, so much at a time and so much in 24 hours, perhaps only to the people of your list | Go over these limits, or touch the rest of your wallet | It takes what it could pay, until you stop it |
| **A token bot with real money** (`evm/src/FortTrader.sol`, `solana/trader/src/lib.rs`) | Buy and sell tokens from a pocket of its own, so much at a time and so much in 24 hours. What it sells comes back to the pocket | Send the money of the pocket to an address. On Solana, trade anywhere else than at pump.fun: the curve and the pool of each token are calculated by the program itself | Through false pools (not on Solana), it takes what it could spend in a day, and sells badly what is there, until you stop it |
| **A bot of Fort Perps** | Open and close positions on your account of Hyperliquid, for 180 days at most | Withdraw: Hyperliquid refuses it to this kind of key | It trades badly with what is on that account, until you take the permission back |

- The key of an **agent** is made in your browser, and locked with a secret that goes to the agent and that we do not keep. Our database holds locked keys only.
- The keys of the **token bots** and of the bots of **Fort Perps** are on our server, because a program has to sign when nobody is there. They are locked with a
  secret that is in a file beside the database, never in it. Someone who took over the whole server would hold them, within the limits above.
- You can stop each of them, and take the money back, with your own wallet and without us.
- A bot can lose. The limits protect from a thief, not from a market. Put in it only what you can lose.

## Private messages

They are sealed on the device of the one who writes, for the devices of both people, and opened there, with two locks: P-256 and ML-KEM-1024. Our server carries
envelopes that it cannot open. It knows who wrote to whom, and when, for thirty days. It also hands out the public keys: a server that lied could give a wrong one.
Do not write there what nobody must ever read.

## What you have to trust

We prefer to say it clearly.

- **The page that your browser loads.** This is true for every wallet on the web: someone who controlled the server could send you a page that
  steals your password. `npm run check:site` compares what the site sends you with this repository, and `npm run check:contracts` does it for the contracts. The browser extension has its own code,
  which the stores publish; only its side panel shows the site.
- **What the server reads for you.** Balances and prices come from public nodes, through the server. Before a large deal, look at the explorer:
  the wallet gives the link.
- **Your password and your paper.** A weak password makes a stolen file easier to open. Your 12 words open everything.
- **Us, when we say that it was checked.** The contracts, the server and the pages were reviewed by an AI (Claude, by Anthropic), and what it found
  was fixed. No independent company has done it yet. Keep amounts small.

You think that something here is wrong? [SECURITY.md](../SECURITY.md) says how to tell us.
