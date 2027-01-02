# The contracts that are online

Every contract of Fort Wallet, where it lives, what it can hold, and who has any power over it.

They were reviewed by an AI (Claude, by Anthropic), and what it found was fixed. **No independent company has audited them.** Use small amounts.

## Compare them with this code, yourself

Foundry compiles the sources on your computer. Then a small script asks each network for the code that lives at each address, and compares it
with yours, byte for byte:

```
cd evm
forge install foundry-rs/forge-std --no-git
forge build
cd ../web
npm ci
npm run check:contracts
```

It ends with "Every contract online is the one of this repository", or it names the one that differs. The only bytes left aside are the values
that a contract receives once, when it is put online, such as the address that receives our fee: the script prints these addresses. The list that
it reads is [`evm/deployed.json`](../evm/deployed.json).

## Ethereum-type networks

The same address on every network where the contract is online. ETH: Ethereum, BASE: Base, ARB: Arbitrum, OP: OP Mainnet, POL: Polygon, BNB: BNB Chain,
RH: Robinhood Chain.

| Contract | Address | Networks | What it does, and what it can hold | Who has power over it |
| --- | --- | --- | --- | --- |
| [FortWalletVaultFactory](../evm/src/FortWalletVaultFactory.sol) | `0xEd8593e762247F811A6cA9edE5f06a6c0b7D8678` | ETH BASE ARB OP POL BNB RH | Makes one vault for each owner. Holds nothing. Each vault holds the money of its owner | Nobody. A vault obeys its owner, its guardians and its emergency key |
| [FortXPay](../evm/src/FortXPay.sol) | `0x43f2eaa6E5De14353981759676188eAB1F658A24` | ETH BASE ARB OP POL BNB RH | Payments by tweet: money that waits for an X account, and the pockets of coins for these payments | Our server says which X account belongs to which wallet, and which tweet ordered what, within limits written in the contract. Its owner can pause it, choose the tokens and their limits, and replace that key after 48 hours. Never move money |
| [FortRules](../evm/src/FortRules.sol) | `0x29A3d6ebEdf1eb51A30dA26d532a8c54c4FA7B2c` | ETH BASE ARB OP POL BNB RH | The same limits, inside the address of someone who signed for it (EIP-7702) | Nobody. It follows the pause, the key and the limits of FortXPay |
| [FortPockets](../evm/src/FortPocket.sol) | `0xE2B8651D6eE27100c14118173af5eAE0BC237040` | BNB RH | Makes one contract for each shared pocket. Holds nothing | Nobody |
| [FortClaims](../evm/src/FortClaim.sol) | `0xb4733819846789A2eB1b32a0c32fe2a45B14fCCB` | ETH BASE ARB OP POL BNB RH | Makes one contract for each pocket to claim from. 0.25 % of each claim goes to Fort Wallet | Nobody |
| [FortPacts](../evm/src/pacts/FortPacts.sol) | `0xFed2FC65468EB6908C72fC4fA2A1F6065751e0f6` | BNB RH | Makes one contract for each pact, from six models. 0.5 % of what a seller or the person of a pot is paid goes to Fort Wallet | Nobody |
| [FortLock](../evm/src/FortLock.sol) | `0x35d4700999508f6d705283FF277CE52780555181` | ETH BASE ARB OP POL BNB RH | Keeps tokens until a date, or lets them go little by little. Holds every locked token | Nobody: no owner, no pause, no way out before the date |
| [FortSales](../evm/src/FortSale.sol) | `0xFebE0a7F9c201Afb01D105E2b0f24a27fBF1Fecb` | ETH BASE ARB OP POL BNB RH | Makes one address for each direct sale. 0.5 % of each payment goes to Fort Wallet | Nobody. A seller can close their own sale |
| [FortLaunch](../evm/src/FortLaunch.sol) | `0x7068AA139206bbbC3ac625EC0820026e6A35F101` | RH | Launches a token whose liquidity can never be taken out. Each exchange pays 1 %: 70 % of these coins for the people that the creator named, 30 % for Fort Wallet | Nobody |
| [FortFair](../evm/src/FortFair.sol) | `0x760921970525fb2328c785563A95a492C2E9637F` | RH | The same, for a token that opens at one price for everybody. Holds the coins of the people who take part, who can take them back until the last minutes | Nobody |
| [FortHunt](../evm/src/FortHunt.sol) | `0x7092C7cdcaAfF02512f9269181B000025fc454F2` | RH | The chests of Fort City and the reward of the day. Holds the tokens that somebody put there to be given | Who filled a treasure names the key that says who found what, within a limit for each day, and takes back what nobody found from the date written on the first day |
| [FortThanks](../evm/src/FortThanks.sol) | `0x87dF3804C35d4D30251aC8B03d7111890710d5E6` | RH | Sells tokens to the users of the site at one price, so much for each person | Who put the tokens there, for the tokens that are not sold |
| [FortPayout](../evm/src/FortPayout.sol) | `0x9012791B66B6B8bc7DaDa661CC1d8e41711494c3` | RH | Pays many people in one transaction. Holds nothing | Nobody |
| [FortAgents](../evm/src/FortAgent.sol) | `0xf8B6aE50142A3e621a038C5fe2c642B9A32Fd2C0` | BASE ARB OP POL BNB RH | Makes the pocket of an agent: a program pays from it, within the limits that its owner signed. Test version | Nobody. Each pocket obeys its owner |
| [FortTraders](../evm/src/FortTrader.sol) | `0xD9aF96A0fC29EFB95535a74Be9e8646e0a2cCDFb` on Base, `0x34B37110A53DF424c0E3E39Aa7480c2616c68616` on Robinhood Chain, `0x3E399e437360e8b1BfC8Ee415FE0245DA7686Dee` on Ethereum | BASE RH ETH | Makes the pocket of a token bot: a program buys and sells from it, within the limits that its owner signed. 0.5 % of each trade goes to Fort Wallet. Test version | Nobody. Each pocket obeys its owner |

**An address is calculated from the code.** Except for the vault, these contracts were put online by the
[same small program](https://github.com/Arachnid/deterministic-deployment-proxy) on every network (`0x4e59b44847b379578588920cA78FbF26c0B4956C`): the
address comes from the code itself. That is why the address of a contract is known before it is online, and why another code cannot live there.

## Solana

| Program | Address | What it does | Who has power over it |
| --- | --- | --- | --- |
| [Shared pockets](../solana/pocket) | `7Ubar91URom6oMTLg8rn6dF1q9c6bFUj5dAXuWEqT3o7` | The shared pockets and the pockets to claim from | Nobody: the program is final |
| [Token bots](../solana/trader) | shown on the page before you sign | One pocket for each bot, with its limits. It can trade at pump.fun, and nowhere else | Nobody: the program is final |
| [Payments by tweet](../solana/xpay) | shown on the page before you sign | The same rules as FortXPay | Nobody can change the program: it is final. The key of our server and the pause are the same as for FortXPay, within the same limits |

`bash build.sh check` in each folder tells whether the program that we publish is the one of its source.

## Our token

FORT is an ordinary token on Robinhood Chain, `0xA56DE074df6F54BD034c5b908F320fa17F842926`. It was launched on Pons, not with a contract of this repository.
Nothing in the wallet needs it: holding some makes a few
things cheaper or free. It is not a share of anything, and nobody here promises that its price goes up. What our wallet bought at the launch, 28,748,271 FORT, is
locked until 31 December 2027: [the proof](https://hoodlock.tech/proof/lock/876).
