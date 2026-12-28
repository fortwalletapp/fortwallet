# Taking part

Thank you for your help. You do not need to be an expert: a sentence that is hard to understand, a button that confuses you or a wrong
translation are as useful to us as code.

**A security problem? Stop here** and read [SECURITY.md](SECURITY.md). Never write your recovery words, a private key or a password in an issue, a
comment or a file, not even to show a problem.

## An idea or a problem

Open an issue. Say what you wanted to do, what happened, and on which device. For anything large, please open an issue before you write
the code: it would be a pity to work on something that we cannot accept.

## A change

1. Make a copy of the repository (Fork), then a branch.
2. Change one thing at a time. Small changes are read quickly, large ones wait.
3. Add a test that fails without your change, and run the others: `cd web && npm test`, and `forge test` in `evm/` if you touched a contract.
4. Lay out the files you changed: `npx prettier@3 --write web/public/js/your-file.js`
5. Open a pull request and say why. The template helps you.

### What we look at

- **Can it be read?** Plain words, short functions, a comment that says why. Code that hides what it does is refused.
- **Is it safe?** Everything that touches keys, signatures, amounts or addresses is read line by line, by more than one reader.
- **Does it break nothing?** Existing names, addresses and data keep working.
- **Is it simple for the person who uses it?** The texts of the wallet are in simple English. Every new sentence needs its translation in
  `web/lib/lang/` (Chinese, Spanish, Italian): if you do not speak these languages, say so and we will add them.

### What we do not accept

- Anything that sends a key, recovery words or a password out of the browser, even encrypted in a new way, without a long discussion first.
- Code loaded from another site, trackers, advertising.
- A new library, when a few lines do the work. If one is really needed: say why, who maintains it, and pin its version.
- Changes to the published contracts. A contract that is online cannot be changed: propose a new version in an issue.
- Generated code that you did not read and understand.

### From your change to the site

A change that is accepted is not online at once. We run it with tests that are not public, among them those that replay past audits, and we
publish it with the next version. Until then, `npm run check:site` may say that the site and the repository differ.

The scripts of our own copy are written more densely than here. We lay them out before each publication, with a proof that nothing else
changes. So your change may come back here in one commit with others. We keep your name on it.

## Your rights and ours

You keep the rights to what you wrote. By opening a pull request, you confirm that you wrote it or have the right to share it, and:

- you publish it under the licence of the folder it is in (AGPL-3.0 with the additional permission, or MIT for the contracts);
- you also allow the Fort Wallet project to distribute it under other terms. We need this to publish the wallet in app stores, whose rules
  do not always fit the AGPL.

## Between us

Be kind, and speak about the work, not about the person. No insults, no harassment, no promotion of a token, no investment advice. We remove
what breaks this rule, and we ask those who insist to leave. If someone makes you uncomfortable, write to fortwalletapp@gmail.com.
