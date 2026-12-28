# The browser extension

For Microsoft Edge and Google Chrome (Manifest V3).

- **Sign in** with a Fort Wallet account. The extension receives the same sealed wallet as the site, and opens it with your password on your device. Once open,
  the key stays in memory only, for 5 minutes.
- **The small window**: total, addresses to copy, connected sites, lock. The whole wallet opens in the side panel, which shows the site.
- **Several wallets**: those imported in the account are here too. The small window chooses the one in use. A site keeps the wallet it was connected
  with, until another one is given to it; each request says which wallet it is for.
- **On other sites**: a standard provider (EIP-1193, announced with EIP-6963). It never takes the place of another wallet. `eth_sign` is refused, because
  nobody can read what it signs.
- **Fort Check** in the window that asks for your agreement: the address of the site, a trial run, unlimited permissions, orders that give tokens away,
  messages that cannot be read, the wrong network. Dangerous requests need one more tick.

## Build it

```
cd web && npm ci && cd ../extension
node build.js
```

You obtain `dist/fortwallet-chrome-<version>.zip` and `dist/fortwallet-edge-<version>.zip`, with the same content. To try it: open `edge://extensions` or
`chrome://extensions`, switch on the developer mode, and load the folder `dist/package`. It talks to https://www.fortwallet.app, which only answers the
extensions of the stores. To sign in with your own build, use your own copy of the site:

1. `node build.js --test http://localhost:8080`, then load the folder `dist/test`. The browser shows its id, 32 letters.
2. `cd ../web && EXTENSION_IDS=<that id> npm start`

The version here can be newer than the one in the stores, which read each version before they publish it.

| File | What it does |
| --- | --- |
| `src/background.js` | Receives the requests of the sites, asks the person, signs |
| `src/inpage.js`, `src/content.js` | The provider that a site sees, and the bridge to it |
| `src/approve.js` | The window that explains a request |
| `src/popup.js`, `src/panel.js` | The small window and the side panel |
| `src/common.js` | Opening the wallet, calls to the site |
