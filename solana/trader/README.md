# Token bots on Solana

The pocket of a token bot, on Solana. Same idea as `evm/src/FortTrader.sol`; the head of `src/lib.rs` says what differs and why. **Tested and reviewed by an AI (1 and 2 January 2027), not by an independent firm.** A test version: small amounts only.

- The owner: `open`, `change` (the limits), `stop`, `act` (their money signs whatever they ask of another program: SOL and tokens come back to them), `close`. The wallet of the bot: `buy` and `sell`, within the limits. No owner of the program, no pause, no setting, no server. Once deployed it is made final.
- It trades the tokens of pump.fun only, on their own curve, then in the pool that pump.fun opens for them. Both addresses are made from the token and checked in the program.
- 0.5 % of each purchase and of each sale goes to the address written in `TILL`.
- One dependency: `pinocchio` 0.12.0 (no allocator, no Anchor). Its own workspace.
- `bash solana/trader/build.sh` builds it (Rust and Solana's tools, Agave 4.4.2), puts it in `web/lib/xpay/forttrader.so` and writes `build.txt`. The build gives the same bytes in any folder; `build.sh check` compares.
- `web/shared/solana-trader.js` is the only place that knows the bytes of its accounts and instructions, for the server, the page, the installation and the tests.
- `liar/` is for the tests only: an exchange that steals, put in the place of pump.fun on a network in memory. Nothing of it is ever deployed.
- pump.fun can change its programs. If it changes the four instructions that are used here, no trade is possible any more, and `act` still takes everything back.
