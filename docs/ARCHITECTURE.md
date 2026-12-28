# How it is built

No framework and no build step: what you read in `web/public/js/` is what the browser runs. The server is Node.js (22.13 or later) with Express, and
an SQLite database in one file.

```
your browser                                 the server (web/)                       outside
------------                                 -----------------                       -------
keys, password, 12 words   <- stay here
builds and signs           -- signed tx -->  carries it to the network        -->    nodes of the networks
shows balances, prices     <-- answers ---   reads, compares, keeps in cache  <--    nodes, LI.FI, CoinGecko, GeckoTerminal...
```

## Where to look first

| You want to check | Read |
| --- | --- |
| How a wallet is created and sealed | `web/public/js/signup.js`, and `deriveAuth` in `web/public/js/common.js` |
| How it is opened, and how long it stays open | `unlock` in `web/public/js/common.js`, `web/public/js/export.js` |
| How the key of an imported wallet is read, locked and opened | `web/public/js/keybox.js`, and `web/lib/wallets.js` for what the server accepts |
| What is checked before a transfer | `web/public/js/send.js` |
| What is checked before a swap, or a purchase | `web/public/js/trade.js`, `web/public/js/dexlib.js` |
| What a connected site can ask | `web/public/js/fortrequest.js`, `web/public/js/connect.js`, `extension/src/` |
| The orders in dollars, without the network's coin | `web/public/js/gaslesslib.js` |
| Solana and Bitcoin: addresses and signatures | `web/shared/solana.js`, `web/shared/bitcoin.js` |
| What the server accepts to carry | `web/lib/rpc.js` |
| Accounts, passwords, limits on tries | `web/lib/security.js`, `web/lib/twofactor.js` |
| Networks that people add themselves | `web/lib/saferpc.js`, `web/lib/networks.js` |
| The payments by tweet | `web/lib/xpay/`, `evm/src/FortXPay.sol`, `evm/src/FortRules.sol`, `solana/xpay/src/lib.rs` |
| The vault | `evm/src/FortWalletVault.sol`, `web/public/js/vault.js` |

## Good to know

- **The scripts here are laid out for reading.** The site serves the same code, written more densely. `npm run check:site` compares the two.
- **Three files are built**: `solana-lite.js` and `bitcoin-lite.js`, from `web/shared/` (`npm run build:sol`, `npm run build:btc`), and
  `walletconnect.js`, from npm (`npm run build:walletconnect`).
- **Several wallets in one account.** An imported wallet is a row of its own in the table of users, tied to its account by `parent_id`. It has its
  history and its permissions, and no login. Each page says which wallet it shows, and repeats it with each of its requests (`X-Fort-Wallet`), so
  that it never mixes two of them, whatever is chosen meanwhile in another tab.
- **Languages.** The English sentence is the key. `web/lib/lang/es.json` gives its translation; a sentence that is not there stays in English. Terms
  and privacy are in English only.
- **Some comments in the contracts say "NOT AUDITED YET".** They are older than the reviews. They have to stay: the code of a contract holds a
  fingerprint of its source, comments included, and it must remain the code that was tested and published.
- **Mentions such as "audit W9"** in the comments point to our own notes, which are not public. The comment says what was changed and why.
