<img src="web/public/img/app-192.png" alt="" width="80">

# Fort Wallet

A crypto wallet for ordinary people, where only you hold the keys. A website and a browser extension.

- The wallet: **https://www.fortwallet.app**
- The extension: [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/fort-wallet/fiekojmpjdeaopllobmbjjfojehjkjmd)

> With this repository, these are the only official places. A copy of this code at another address is not Fort Wallet.
> Nobody from Fort Wallet will ever ask for your 12 words or your password, here or anywhere else.

The code is public so that anyone can read how the wallet works, check it, and propose changes.

## Check it yourself

You do not have to take our word for it. This compares every script that the live site sends to your browser with the ones in this
repository, and tells you if one differs (you need [Node.js](https://nodejs.org) 22.13 or later):

```
cd web
npm ci
npm run check:site
```

## What it does

- **One account** for Ethereum-type networks, Solana and Bitcoin. Nine networks are ready from the start, 50 more are one click away, and any
  other EVM network can be added by hand.
- **Several wallets in one account.** Import the ones you have elsewhere, with their private key or their recovery words, and go from one to the
  other in one press.
- **Fort Check** reads every transaction before you sign it: typing mistakes, look-alike addresses, unlimited permissions, trap tokens, a live
  simulation.
- **Buy, sell, swap and bridge.** The route comes from an outside service. The page reads the transaction itself and compares it with what
  you see on the screen.
- **Fort Vault**, a contract that makes large transfers wait, with daily limits, guardians, and an emergency key that you keep offline.
- **Payments by tweet** (beta), within limits written in a contract.
- **Small tools**: a login code, requests for money by link or QR code, dollars sent without the network's coin, a history with a file for your
  taxes, "Where is my money?".
- In English, Chinese, Spanish and Italian.

## How your keys are protected

- Your wallet is created in your browser, and locked there with your password, before anything is saved.
- The server keeps a sealed file that it cannot open, your public addresses, and a login key that is not your password.
- A wallet that you import is locked in your browser too, with a key made from your 12 words. The server only gets the locked box.
- Transactions are built, checked and signed on your device. The server only carries them to the network.
- Your 12 words work in any standard wallet. If Fort Wallet disappeared tomorrow, your money would not.

What we defend against, and what you still have to trust, is in [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md).

## Where things are

| Folder | What it is |
| --- | --- |
| `web/public/js/` | What runs in your browser: keys, checks, signatures. **If you only read one folder, read this one.** |
| `web/server.js`, `web/lib/` | The server: accounts, reading the networks, prices, history |
| `web/views/` | The pages |
| `web/shared/` | Solana and Bitcoin, used by the browser and by the server |
| `extension/` | The extension for Edge and Chrome |
| `evm/` | The contracts for Ethereum-type networks: the vault, the payments by tweet, the rules |
| `solana/xpay/` | The Solana program of the payments by tweet |
| `solana/pocket/` | The Solana program of the shared pockets |

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Run it on your computer

```
cd web
npm ci
npm run vendor     # puts two libraries where the pages look for them
npm start          # http://localhost:8080
```

Your copy talks to the real networks: use an empty wallet. Its accounts stay in `web/data/`, on your computer. The settings are explained in
`web/.env.example`; none is needed to start.

## Tests

The site, the server and the Solana program:

```
cd web && npm test
```

The contracts (you need [Foundry](https://getfoundry.sh)):

```
cd evm
forge install foundry-rs/forge-std --no-git
forge test
```

## What is not here, and why

- **The operator's own page, and the scripts that install the site.** They describe our server, not your wallet. The operator's page shows counters,
  accounts and reports. It never holds a key and cannot move anybody's money.
- **Our audit notes, and the tests that replay what past audits found.** We run them before every release.
- **WalletConnect's library**, which is not open source. `npm run build:walletconnect` builds the same file as the one on the site.

If you find that something is missing for you to check what matters, open an issue: we would rather publish it than leave a doubt.

## Audits

The contracts, the server and the pages were reviewed by an AI (Claude, by Anthropic), and what it found was fixed. **No independent company has
audited Fort Wallet yet.** Keep amounts small.

## Take part

Ideas, corrections, translations and code are welcome: [CONTRIBUTING.md](CONTRIBUTING.md).

**You found a security problem? Do not open an issue.** Read [SECURITY.md](SECURITY.md): it reaches us in private.

## Licence

- The site, the extension and the tools: [AGPL-3.0](LICENSE), with [one additional permission](LICENSE-EXCEPTION.md). You can read, use and change
  the code. If you put a changed version online, you must publish its code too.
- The contracts, in `evm/` and `solana/`: MIT.
- The name and the logo: [TRADEMARKS.md](TRADEMARKS.md). The work of others: [THIRD-PARTY.md](THIRD-PARTY.md).

This software comes without any warranty. Nothing here is financial advice.
