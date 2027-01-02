# Security

## You found a problem

Please tell us in private, and give us time to fix it before you speak about it. **Do not open a public issue or a pull request.**

1. Best: on GitHub, open the **Security and quality** tab of this repository and press
   **Report a vulnerability**. Only the maintainers can read it.
2. Or write to **fortwalletapp@gmail.com**, with "Security" in the subject.

Tell us what you did, what happened, what you expected, and what someone could do with it. A few lines are enough. If you have a test or a
transaction that shows it, add it.

**Never send recovery words, private keys or passwords**, not even from a test wallet that you still use. We never need them.

We do our best to answer within a week. We will tell you what we understood, whether we can see it too, and when it is fixed. If you
agree, we will thank you by name when the fix is published. We do not pay rewards for now.

## What interests us most

- Anything that lets someone read a key, recovery words or a password, or sign in someone's place.
- Anything that makes the screen show something else than what is signed.
- Anything that lets the server, or someone who has taken it over, do more than [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) says.
- The contracts in `evm/src/` and the programs in `solana/xpay/`, `solana/pocket/` and `solana/trader/`. Those that are online: [docs/CONTRACTS.md](docs/CONTRACTS.md).
- The extension: what a site can obtain from it without your agreement.

## The rules

- Work on your own accounts, or on a copy that you run yourself: the README says how. Local networks are free (`anvil`).
- Do not touch other people's accounts or money, and do not try to read their data.
- Do not flood the site or slow it down, and do not try to fool the team or the users.
- Keep what you found to yourself until it is fixed, or for 90 days.

If you respect these rules, we will not take action against you for your research.

## Someone asks for your 12 words

It is a thief, even with our name and our logo. Nobody from Fort Wallet will ever ask for them. If you have already given them, move your
money at once to a new wallet with new words.
