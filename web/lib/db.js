'use strict';
// User database (SQLite, built into Node). What it stores, and what it never stores:
//   stored:  email, a slow hash of the client-derived login key, the wallet's PUBLIC address,
//            the wallet's ENCRYPTED keystore (encrypted in the browser with the user's password),
//            the keys of imported wallets, ENCRYPTED in the browser too (lib/wallets.js),
//            sessions (as hashes) and a short security log.
//   never:   the password, the private key, the recovery phrase.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      email            TEXT NOT NULL UNIQUE COLLATE NOCASE,
      auth_salt        TEXT NOT NULL,
      auth_hash        TEXT NOT NULL,
      address          TEXT NOT NULL,
      keystore         TEXT NOT NULL,
      backup_confirmed INTEGER NOT NULL DEFAULT 0,
      created_at       INTEGER NOT NULL,
      updated_at       INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash  TEXT PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at  INTEGER NOT NULL,
      expires_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS security_log (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event    TEXT NOT NULL,
      at       INTEGER NOT NULL,
      ip       TEXT
    );
    CREATE INDEX IF NOT EXISTS log_user ON security_log(user_id, at);
    CREATE TABLE IF NOT EXISTS transactions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chain_id   INTEGER NOT NULL,
      hash       TEXT NOT NULL,
      recipient  TEXT,
      token      TEXT,
      amount     TEXT,
      kind       TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      UNIQUE (chain_id, hash)
    );
    CREATE INDEX IF NOT EXISTS tx_user ON transactions(user_id, created_at);
    CREATE TABLE IF NOT EXISTS contacts (
      user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      address  TEXT NOT NULL,
      label    TEXT NOT NULL,
      PRIMARY KEY (user_id, address)
    );
    -- tokens a user bought (any network), so the wallet always checks them even if no token list has them
    CREATE TABLE IF NOT EXISTS watched_tokens (
      user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chain_id INTEGER NOT NULL,
      token    TEXT NOT NULL,
      symbol   TEXT NOT NULL,
      decimals INTEGER NOT NULL,
      PRIMARY KEY (user_id, chain_id, token)
    );
    -- networks a user added: from our checked list (custom NULL) or by hand (custom = JSON: name, symbol, rpc, explorer)
    CREATE TABLE IF NOT EXISTS user_networks (
      user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chain_id  INTEGER NOT NULL,
      custom    TEXT,
      added_at  INTEGER NOT NULL,
      PRIMARY KEY (user_id, chain_id)
    );
    -- exchanges (Uniswap-style routers) on a network added by hand: found by us at a well-known address, or typed by the user
    CREATE TABLE IF NOT EXISTS user_exchanges (
      user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chain_id  INTEGER NOT NULL,
      router    TEXT NOT NULL,
      data      TEXT NOT NULL,
      added_at  INTEGER NOT NULL,
      PRIMARY KEY (user_id, chain_id, router)
    );
    -- the moment a user read a risk warning and took the responsibility (version = version of the text shown)
    CREATE TABLE IF NOT EXISTS risk_acceptances (
      id        INTEGER PRIMARY KEY,
      user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind      TEXT NOT NULL,
      version   INTEGER NOT NULL,
      at        INTEGER NOT NULL
    );
    -- invites: who invited whom, and when the friend counted (vault created and a first swap of $20 or more)
    CREATE TABLE IF NOT EXISTS referrals (
      friend_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      referrer_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at    INTEGER NOT NULL,
      same_place   INTEGER NOT NULL DEFAULT 0,
      vault_at     INTEGER,
      swap_at      INTEGER,
      counted_at   INTEGER
    );
    CREATE INDEX IF NOT EXISTS referrals_by ON referrals(referrer_id);
    -- chat: a public name per member (never the email or the address), messages, reports, moderation
    CREATE TABLE IF NOT EXISTS chat_profiles (
      user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      nickname     TEXT NOT NULL UNIQUE COLLATE NOCASE,
      changed_at   INTEGER NOT NULL,
      strikes      INTEGER NOT NULL DEFAULT 0,
      strike_at    INTEGER NOT NULL DEFAULT 0,
      muted_until  INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
      nickname    TEXT NOT NULL,
      body        TEXT,
      same_key    TEXT,
      created_at  INTEGER NOT NULL,
      removed     TEXT,
      changed_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_changed ON chat_messages(changed_at);
    CREATE INDEX IF NOT EXISTS chat_user ON chat_messages(user_id, created_at);
    -- prices the site saw (about every 10 minutes per asset), to show the change over 24 hours where the price
    -- source gives none (Robinhood Stock Tokens, tokens priced by the route service). Kept 8 days.
    CREATE TABLE IF NOT EXISTS price_history (
      asset  TEXT NOT NULL,
      at     INTEGER NOT NULL,
      usd    REAL NOT NULL,
      PRIMARY KEY (asset, at)
    );
    -- trades made in Fort Wallet, with their value in dollars at that moment (lib/pnl.js)
    CREATE TABLE IF NOT EXISTS trades (
      id        INTEGER PRIMARY KEY,
      user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      hash      TEXT NOT NULL,
      in_chain  INTEGER NOT NULL, in_token  TEXT NOT NULL, in_symbol  TEXT NOT NULL, in_decimals  INTEGER NOT NULL, in_amount  TEXT NOT NULL, in_usd  REAL,
      out_chain INTEGER NOT NULL, out_token TEXT NOT NULL, out_symbol TEXT NOT NULL, out_decimals INTEGER NOT NULL, out_amount TEXT NOT NULL, out_usd REAL,
      exact     INTEGER NOT NULL DEFAULT 0,
      at        INTEGER NOT NULL,
      UNIQUE (user_id, hash)
    );
    -- price alerts, the messages they produce, and where to send them (lib/alerts.js)
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chain_id INTEGER NOT NULL, token TEXT NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL, target REAL NOT NULL, start REAL, pct REAL,
      active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, fired_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS alerts_active ON alerts(active, chain_id);
    CREATE TABLE IF NOT EXISTS notices (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code TEXT NOT NULL, data TEXT NOT NULL, link TEXT, at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS notices_user ON notices(user_id, at);
    CREATE TABLE IF NOT EXISTS push_subs ( endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL );
    CREATE TABLE IF NOT EXISTS telegram_links ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, chat_id TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'en', at INTEGER NOT NULL );
    CREATE TABLE IF NOT EXISTS crossings (
      hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, from_chain INTEGER NOT NULL, to_chain INTEGER NOT NULL, symbol TEXT NOT NULL, at INTEGER NOT NULL, checked_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS app_secrets ( name TEXT PRIMARY KEY, value TEXT NOT NULL );
    -- payments by post (lib/xpay): which X account belongs to whom (its number, which never changes, and its name of the day)
    CREATE TABLE IF NOT EXISTS x_links (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, x_id TEXT NOT NULL UNIQUE, handle TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'confirm', linked_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS x_moves ( x_id TEXT NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL );
    CREATE INDEX IF NOT EXISTS x_moves_by ON x_moves(x_id, at);
    -- each post that mentions us is read once; its text is never kept
    CREATE TABLE IF NOT EXISTS x_posts ( post_id TEXT PRIMARY KEY, author TEXT NOT NULL, at INTEGER NOT NULL, result TEXT NOT NULL );
    -- amount, unit, net: what the post says. chain_id, token, raw...: what was really sent. state: ask, wait, sent, paid, held, done, back, no, old
    CREATE TABLE IF NOT EXISTS x_pays (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, post_id TEXT NOT NULL UNIQUE,
      from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, from_x TEXT NOT NULL, from_handle TEXT NOT NULL,
      to_x TEXT NOT NULL, to_handle TEXT NOT NULL, to_user INTEGER REFERENCES users(id) ON DELETE SET NULL,
      amount TEXT NOT NULL, unit TEXT NOT NULL, net INTEGER,
      chain_id INTEGER, token TEXT, symbol TEXT, decimals INTEGER, raw TEXT, kind TEXT, auto INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL, why TEXT, hash TEXT, signed TEXT, nonce INTEGER, deposit INTEGER, answer TEXT, at INTEGER NOT NULL, changed_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS x_pays_from ON x_pays(from_user, at);
    CREATE INDEX IF NOT EXISTS x_pays_to ON x_pays(to_x, at);
    CREATE INDEX IF NOT EXISTS x_pays_state ON x_pays(state, changed_at);
    -- money waiting in the contract for an X account: a copy of what the blockchain says
    CREATE TABLE IF NOT EXISTS x_deposits (
      chain_id INTEGER NOT NULL, id INTEGER NOT NULL, sender TEXT NOT NULL, x_id TEXT NOT NULL, token TEXT NOT NULL, raw TEXT NOT NULL, since INTEGER NOT NULL,
      state INTEGER NOT NULL, ready_at INTEGER NOT NULL DEFAULT 0, claim_to TEXT, hash TEXT, hash_at INTEGER NOT NULL DEFAULT 0, told TEXT NOT NULL DEFAULT '', PRIMARY KEY (chain_id, id)
    );
    CREATE INDEX IF NOT EXISTS x_deposits_for ON x_deposits(x_id, state);
    CREATE INDEX IF NOT EXISTS x_deposits_by ON x_deposits(sender, state);
    -- the same money on Solana: there, each deposit is an account of its own. This gives it a number, the id used above (chain_id 501)
    CREATE TABLE IF NOT EXISTS x_solana ( id INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT NOT NULL, since INTEGER NOT NULL, post TEXT, UNIQUE (address, since) );
    -- where a person lets their posts pay without asking (the limits themselves are in the contract)
    CREATE TABLE IF NOT EXISTS x_autos ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, chain_id, token) );
    -- people who let every coin and stock pay at once: the same limits in dollars everywhere. The contracts bound each coin, the server bounds the sum.
    -- way: 'pocket' (permissions, and the network's coin set aside in the contract) or 'own' (rules inside their own address)
    CREATE TABLE IF NOT EXISTS x_all ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, each_usd REAL NOT NULL, day_usd REAL NOT NULL, until INTEGER NOT NULL, way TEXT NOT NULL, at INTEGER NOT NULL );
    -- the lists of limits that people signed for their own address. The blockchain only keeps their root: without the list, nothing can be paid with it
    CREATE TABLE IF NOT EXISTS x_books ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, root TEXT NOT NULL, book TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, chain_id, root) );
    CREATE TABLE IF NOT EXISTS x_spent ( day TEXT PRIMARY KEY, usd REAL NOT NULL DEFAULT 0, txs INTEGER NOT NULL DEFAULT 0, reads INTEGER NOT NULL DEFAULT 0, answers INTEGER NOT NULL DEFAULT 0 );
    CREATE TABLE IF NOT EXISTS x_state ( name TEXT PRIMARY KEY, value TEXT NOT NULL );
    -- people who wrote "stop" to our account on X, or switched its answers off: it never answers them, or a post that names them, again
    CREATE TABLE IF NOT EXISTS x_quiet ( x_id TEXT PRIMARY KEY, at INTEGER NOT NULL );
    -- a mark of every statement the server signed (nobody can read who or what from it): one used on the blockchain without a mark here means a stolen key
    CREATE TABLE IF NOT EXISTS x_signed ( mark TEXT PRIMARY KEY, at INTEGER NOT NULL );
    -- the login code (lib/twofactor.js), for those who want it. state: 'on', or 'no' for "not now". box: the secret, encrypted with a key made from the login key
    CREATE TABLE IF NOT EXISTS login_codes ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, state TEXT NOT NULL, box TEXT, last_step INTEGER NOT NULL DEFAULT 0, since INTEGER NOT NULL );
    -- devices that are not asked for a code again (a mark of their cookie, never the cookie)
    CREATE TABLE IF NOT EXISTS devices ( token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, seen_at INTEGER NOT NULL, ua TEXT );
    CREATE INDEX IF NOT EXISTS devices_user ON devices(user_id);
    -- money that came in or went out of people's addresses, read on the networks (lib/moves.js). pos: what tells two movements of one transaction apart.
    -- known: 0 for tokens nobody listed and dust sent by strangers; ok: 0 while a Bitcoin payment waits for its first confirmation; usd: its value at that moment
    CREATE TABLE IF NOT EXISTS moves (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, pos TEXT NOT NULL, at INTEGER NOT NULL,
      dir TEXT NOT NULL, token TEXT NOT NULL, symbol TEXT NOT NULL, decimals INTEGER NOT NULL, raw TEXT NOT NULL, who TEXT, usd REAL, known INTEGER NOT NULL DEFAULT 1, ok INTEGER NOT NULL DEFAULT 1, UNIQUE (user_id, chain_id, hash, pos)
    );
    CREATE INDEX IF NOT EXISTS moves_user ON moves(user_id, at);
    CREATE TABLE IF NOT EXISTS move_fees ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, raw TEXT NOT NULL, usd REAL, at INTEGER NOT NULL, PRIMARY KEY (user_id, chain_id, hash) );
    -- where the reading of each network stands; holes: moments a network did not answer
    CREATE TABLE IF NOT EXISTS follow_nets ( chain_id INTEGER PRIMARY KEY, block INTEGER NOT NULL, at INTEGER NOT NULL, holes TEXT, start INTEGER );
    CREATE TABLE IF NOT EXISTS follow_coins ( chain_id INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, raw TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, block INTEGER NOT NULL, PRIMARY KEY (chain_id, user_id) );
    CREATE TABLE IF NOT EXISTS follow_wallets ( user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, mark TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, chain_id) );
    -- addresses that move more than a person can (an exchange, a program): left aside until then. back: 1 once their reading has started again. gaps: [from, to, network or 0], what could not be read for this person
    CREATE TABLE IF NOT EXISTS follow_busy ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, until INTEGER NOT NULL, times INTEGER NOT NULL, back INTEGER NOT NULL, gaps TEXT NOT NULL );
    CREATE TABLE IF NOT EXISTS follow_tokens ( chain_id INTEGER NOT NULL, token TEXT NOT NULL, PRIMARY KEY (chain_id, token) );
    -- the price of a coin on a day that is over, for the history
    CREATE TABLE IF NOT EXISTS day_prices ( asset TEXT NOT NULL, day TEXT NOT NULL, usd REAL NOT NULL, PRIMARY KEY (asset, day) );
    -- people who do not want a message when money arrives
    CREATE TABLE IF NOT EXISTS quiet_moves ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE );
    -- payments whose network fee was paid in dollars (lib/gasless.js): what was asked and what it cost, in dollars
    CREATE TABLE IF NOT EXISTS gasless ( id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, chain_id INTEGER NOT NULL, hash TEXT NOT NULL UNIQUE, token TEXT NOT NULL, raw TEXT NOT NULL, fee REAL NOT NULL, cost REAL NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL );
    CREATE INDEX IF NOT EXISTS gasless_user ON gasless(user_id, at);
    -- shared pockets (lib/pockets.js): what the contract does not hold. Who opened it, the words typed, who was told. The rules and the money are on the network.
    -- state: 'sent' (on its way), 'open'. labels: the names its owner gave to the wallets, for them alone. told: the people on the list have heard of it
    -- pay_...: the price of opening it, as its owner was told. paid: the factory wrote, in the same transaction, that this price was paid (1). Else the pocket stays unknown to the others here
    CREATE TABLE IF NOT EXISTS pockets ( id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, address TEXT, owner TEXT NOT NULL, token TEXT, back_from INTEGER, fee_most TEXT, name TEXT NOT NULL, note TEXT, labels TEXT, state TEXT NOT NULL, told INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, pay_token TEXT, pay_raw TEXT, pay_to TEXT, paid INTEGER NOT NULL DEFAULT 0, UNIQUE (chain_id, hash) );
    CREATE INDEX IF NOT EXISTS pockets_user ON pockets(user_id, at);
    CREATE TABLE IF NOT EXISTS pocket_wallets ( pocket_id TEXT NOT NULL REFERENCES pockets(id) ON DELETE CASCADE, wallet TEXT NOT NULL, most TEXT NOT NULL, PRIMARY KEY (pocket_id, wallet) );
    CREATE INDEX IF NOT EXISTS pocket_wallets_wallet ON pocket_wallets(wallet);
    -- requests carried to the network for a wallet of the list: the fee that the pocket paid back, and what it really cost, in dollars
    CREATE TABLE IF NOT EXISTS pocket_takes ( id INTEGER PRIMARY KEY AUTOINCREMENT, pocket_id TEXT NOT NULL REFERENCES pockets(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, wallet TEXT NOT NULL, hash TEXT NOT NULL, raw TEXT NOT NULL, fee_usd REAL NOT NULL, cost REAL NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL );
    CREATE INDEX IF NOT EXISTS pocket_takes_hash ON pocket_takes(hash);
    -- the risk of the test version, read, ticked and signed by the main wallet of an account. Without it, nothing is opened nor taken here
    CREATE TABLE IF NOT EXISTS pocket_terms ( user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, version INTEGER NOT NULL, lang TEXT NOT NULL, wallet TEXT NOT NULL, text TEXT NOT NULL, signature TEXT NOT NULL, at INTEGER NOT NULL );
    CREATE TABLE IF NOT EXISTS pocket_reports ( pocket_id TEXT NOT NULL REFERENCES pockets(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY (pocket_id, user_id) );
    CREATE TABLE IF NOT EXISTS pocket_hides ( pocket_id TEXT NOT NULL REFERENCES pockets(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (pocket_id, user_id) );
    -- requests for money (lib/asks.js): whoever has the link sees the name typed, the message, the amount and the address to pay
    CREATE TABLE IF NOT EXISTS asks ( id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, unit TEXT NOT NULL, amount TEXT NOT NULL, name TEXT NOT NULL, note TEXT, people INTEGER NOT NULL DEFAULT 1, handle TEXT, state TEXT NOT NULL, at INTEGER NOT NULL, until INTEGER NOT NULL );
    CREATE INDEX IF NOT EXISTS asks_user ON asks(user_id, at);
    -- state: 'seen' (told by the payer, not checked yet), 'paid' (read on the network), 'hand' (the person who asked says so). told: 1 when the payer named this request; 0 when it was only recognised by its amount
    CREATE TABLE IF NOT EXISTS ask_pays ( ask_id TEXT NOT NULL REFERENCES asks(id) ON DELETE CASCADE, chain_id INTEGER NOT NULL, hash TEXT NOT NULL, payer TEXT, name TEXT, amount TEXT, symbol TEXT, state TEXT NOT NULL, told INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (ask_id, hash) );
    -- payments the person who asked said were not for this request
    CREATE TABLE IF NOT EXISTS ask_nots ( ask_id TEXT NOT NULL REFERENCES asks(id) ON DELETE CASCADE, hash TEXT NOT NULL, PRIMARY KEY (ask_id, hash) );
    CREATE TABLE IF NOT EXISTS ask_reports ( ask_id TEXT NOT NULL REFERENCES asks(id) ON DELETE CASCADE, place TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (ask_id, place) );
    CREATE TABLE IF NOT EXISTS chat_reports (
      message_id  INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      at          INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id)
    );
  `);
  // Additive migrations for databases created by an earlier version (never drops data).
  const cols = new Set(
    db
      .prepare('PRAGMA table_info(sessions)')
      .all()
      .map((c) => c.name)
  );
  for (const [name, type] of [
    ['ua', 'TEXT'],
    ['ip', 'TEXT'],
    ['last_seen', 'INTEGER'],
    ['device', 'TEXT'],
  ]) {
    if (!cols.has(name)) db.exec(`ALTER TABLE sessions ADD COLUMN ${name} ${type}`);
  }
  const ucols = new Set(
    db
      .prepare('PRAGMA table_info(users)')
      .all()
      .map((c) => c.name)
  );
  if (!ucols.has('sol_address')) db.exec('ALTER TABLE users ADD COLUMN sol_address TEXT');
  if (!ucols.has('btc_address')) db.exec('ALTER TABLE users ADD COLUMN btc_address TEXT');
  if (!ucols.has('ref_code')) db.exec('ALTER TABLE users ADD COLUMN ref_code TEXT');
  // "free for good" is kept on the account itself, so a friend who deletes their account never takes it back
  if (!ucols.has('free_swaps_at')) db.exec('ALTER TABLE users ADD COLUMN free_swaps_at INTEGER');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_ref ON users(ref_code)');
  // dollar value of a swap, taken from the route this server vetted (never from the browser)
  const tcols = new Set(
    db
      .prepare('PRAGMA table_info(transactions)')
      .all()
      .map((c) => c.name)
  );
  if (!tcols.has('usd')) db.exec('ALTER TABLE transactions ADD COLUMN usd REAL');
  // our own fee in that swap, in dollars, and whether the blockchain confirmed it (1, 0, or not known yet): lib/rewards.js
  if (!tcols.has('fee_usd')) db.exec('ALTER TABLE transactions ADD COLUMN fee_usd REAL');
  if (!tcols.has('ok')) db.exec('ALTER TABLE transactions ADD COLUMN ok INTEGER');
  // dollars of a payment that a post ordered by itself, for the limit of a day
  if (
    !db
      .prepare('PRAGMA table_info(x_pays)')
      .all()
      .some((c) => c.name === 'usd')
  )
    db.exec('ALTER TABLE x_pays ADD COLUMN usd REAL');
  // when a pocket on Solana was opened, by the network's clock: another one, opened later at the same address, is not this one
  if (
    !db
      .prepare('PRAGMA table_info(pockets)')
      .all()
      .some((c) => c.name === 'born')
  )
    db.exec('ALTER TABLE pockets ADD COLUMN born INTEGER');
  {
    const have = new Set(
      db
        .prepare('PRAGMA table_info(pockets)')
        .all()
        .map((c) => c.name)
    );
    for (const [name, type] of [
      ['symbol', 'TEXT'],
      ['decimals', 'INTEGER'],
      ['tp', 'INTEGER'],
    ])
      if (!have.has(name)) db.exec(`ALTER TABLE pockets ADD COLUMN ${name} ${type}`);
  } // any token can go in a pocket (30 Dec 2026): its symbol, its decimals, 22 for the newer token program of Solana
  db.exec('CREATE INDEX IF NOT EXISTS users_sol ON users(sol_address)');
  // several wallets in one account (lib/wallets.js): a wallet that someone imports is a row of its own, tied to its account. It has no login and no password.
  // keystore then holds its key, locked in the browser with a key made from the account's 12 words. wallet_ref: how pages name it. wallet_no: 1, 2, 3 in its default name
  for (const [name, type] of [
    ['parent_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE'],
    ['wallet_ref', 'TEXT'],
    ['wallet_no', 'INTEGER'],
    ['wallet_kind', 'TEXT'],
    ['label', 'TEXT'],
    ['reserve', 'INTEGER'],
  ])
    if (!ucols.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_wallet ON users(parent_id, wallet_ref) WHERE parent_id IS NOT NULL');
  // the wallet chosen on this device; none: the account's own
  if (!cols.has('wallet_id')) db.exec('ALTER TABLE sessions ADD COLUMN wallet_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
  return db;
}

module.exports = { open };
