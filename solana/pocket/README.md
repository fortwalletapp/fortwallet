# Shared pockets on Solana

The Solana side of the shared pockets. Same rules as `evm/src/FortPocket.sol`; the head of `src/lib.rs` says what differs and why. **Tested and reviewed by an AI (28 December 2026), not by an independent firm.** A test version: small amounts only.

- Four instructions: `open` (the list and its maximums, fixed for good), `take` (a wallet of the list, up to its maximum), `sweep` and `close` (the owner takes back what is left, from the date they chose). No owner of the program, no pause, no setting, no server. Once deployed it is made final.
- One dependency: `pinocchio` 0.12.0 (no allocator, no Anchor). Its own workspace.
- `bash solana/pocket/build.sh` builds it (Rust and Solana's tools, Agave 4.4.2), puts it in `web/lib/xpay/fortpocket.so` and writes `build.txt`. The build gives the same bytes in any folder; `build.sh check` compares.
- `web/shared/solana-pocket.js` is the only place that knows the bytes of its accounts and instructions, for the server, the page, the installation and the tests.
- The price of opening a pocket is an ordinary transfer of the same transaction: the program does not know it, the server checks it.
