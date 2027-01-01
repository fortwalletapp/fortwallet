# The contracts for Ethereum-type networks

| Contract | What it does |
| --- | --- |
| `FortWalletVault.sol` | The vault of one person: waiting times, limits, guardians, emergency key |
| `FortWalletVaultFactory.sol` | Creates one vault for each owner. Nobody has rights on it |
| `FortXPay.sol` | The payments by tweet: money that waits for someone, and payments within limits that each person signs |
| `FortRules.sol` | The same limits, inside a person's own address (EIP-7702) |
| `FortPocket.sol` | The shared pockets: money for the wallets of a list, each one up to its maximum |
| `FortClaim.sol` | The pockets to claim from: first come, first served |
| `pacts/` | Contracts that let money go only under the conditions written on the first day, and the one that makes them |
| `FortLock.sol` | The token locker: until a date, or little by little. No owner, no way out |
| `FortLaunch.sol`, `FortFair.sol` | A token launched with a liquidity that nobody can take out. The second one opens at one price for everybody |
| `FortSale.sol` | A direct sale: an address that gives tokens for coins, at one price |
| `FortHunt.sol`, `FortThanks.sol`, `FortPayout.sol` | The chests of Fort City, the sale for the people who use the site, many payments in one transaction |
| `FortAgent.sol` | The pocket of an agent, with the limits that its owner signed |
| `FortTrader.sol` | The pocket of a token bot, with the limits that its owner signed |
| `FeeRegistry.sol` | The fee on swaps made in a vault: 1 % at most, and never on a transfer or an emergency exit |
| `RoundTrip.sol`, `RoundTrip4.sol`, `PoolQuoter.sol` | Never put online: a node runs them inside a question, to try a purchase and its sale, or to read a price |

Their addresses, and a script that compares the code that is online with this one: [docs/CONTRACTS.md](../docs/CONTRACTS.md).

They were reviewed by an AI (Claude, by Anthropic), and what it found was fixed. **No independent company has audited them.** The words "NOT AUDITED
YET" in the comments are older and have to stay: the code of a contract holds a fingerprint of its source, comments included.

## The rules of the vault

- **Your limits, your waiting time.** For each token, the owner chooses the amount above which a transfer waits, and a daily limit for the others. A
  token without limits always waits. The wait lasts from 1 hour (24 hours on networks run by a single sequencer) to 30 days.
- **"That wasn't me."** The owner or a guardian can cancel a transfer that waits.
- **Freeze.** The owner or a guardian can stop the vault at once. A guardian's freeze ends by itself, so that no guardian can lock the money for ever.
- **Stricter at once, looser later.** A lower limit applies immediately. A higher one, a shorter wait, a new trusted address, a new exchange or a new
  bridge wait first, or need a guardian's agreement.
- **No permission left behind.** A swap or a bridge receives the exact amount, and the permission goes back to zero in the same transaction.
- **To another network, only to yourself.** The function has no recipient: the money can only reach the owner's own vault there.
- **Emergency key.** Made by the owner and kept offline: the vault only knows its address. It can move everything to an address of its choice after
  seven days, even when the vault is frozen or when this project no longer exists.
- **Recovery.** Two of three guardians can hand the vault to a new key of the owner, after a wait during which the owner can stop it.
- **No upgrade.** Nobody can change a vault, us included.

## Work on them

You need [Foundry](https://getfoundry.sh).

```
forge install foundry-rs/forge-std --no-git
forge test
```

The compiler and its settings are fixed in `foundry.toml`, so that everyone obtains the same code. More tests, those that replay past reviews, run on our
side before each release. A contract that is online cannot be changed: propose a new version in an issue first.
