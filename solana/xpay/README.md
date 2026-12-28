# FortXPay on Solana

The Solana side of the payments by tweet. The same rules as `evm/src/FortXPay.sol`: the head of `src/lib.rs` says what differs, and why.

- One library: `pinocchio` 0.12.0.
- `bash build.sh` builds the program (Rust and Solana's tools, Agave 4.4.2) into `web/lib/xpay/fortxpay.so`, and writes `build.txt`. The result is the
  same, byte for byte, in any folder. `bash build.sh check` tells whether that file is the one of this source.
- `web/shared/solana-xpay.js` is the only place that knows the layout of its accounts and instructions, for the server, the page and the tests.
- The tests are in `web/test/xpay_sol_contract.test.js`. They run the real program on the engine of Solana's validators, in memory: `cd web && npm test`.
- Once online, the program is made final: nobody can change it.

It was reviewed by an AI (Claude, by Anthropic), and what it found was fixed. **No independent company has audited it.** The words "NOT AUDITED YET" in the
source are older and stay, so that the source remains the one that was built.
