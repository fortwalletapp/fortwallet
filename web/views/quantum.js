'use strict';
// "Is the key of your wallet already visible?" (/quantum), for anyone, and the page of a member (/app/quantum): their own wallets, and an address in reserve whose key was never shown.
// What they say comes from lib/quantum.js, drawn by public/js/quantum.js and public/js/quantumapp.js. Written for somebody who is worried and knows nothing of it: what is true today, what is not
// known, what can be done. Never "quantum-proof", never a promise about the networks. The dates are those that the networks announced themselves: read again at each delivery.
module.exports = ({ esc, NAV, on }) => {
  /** one piece of the explanation: open on the page for anyone, folded under its title on the page of a member, who comes back */
  const part = (fold, cls, title, html) =>
    fold
      ? `<details${cls ? ` class="${cls}"` : ''}><summary>${title}</summary>${html}</details>`
      : `<article class="card${cls ? ` ${cls}` : ''}"><h2>${title}</h2>${html}</article>`;
  const SEEN = '1 January 2027'; // the day the list below was last read
  /** network, what it has announced, when, where it says it. Robinhood Chain and Polygon have published no page with a date of their own */
  const ROADS = [
    [
      'Solana',
      'Spare keys for each wallet, from the same 12 words and with the same address',
      'First part by 31 March 2027, second by the end of 2027',
      'https://www.anza.xyz/blog/solanas-post-quantum-path-in-the-ai-era',
    ],
    [
      'Ethereum',
      'Accounts that can change their lock and keep their address',
      'First half of 2027, not fixed yet',
      'https://pq.ethereum.org/updates/',
    ],
    [
      'Base',
      'New signatures, and a way to move an account to them',
      'First quarter of 2027',
      'https://www.base.org/blog/post-quantum-roadmap',
    ],
    [
      'Arbitrum',
      'A new key for your account, with the same address, after a vote',
      'During 2027',
      'https://blog.arbitrum.io/post-quantum-roadmap-2027/',
    ],
    ['Robinhood Chain', 'Built with the technology of Arbitrum. It decides for itself when it takes the same changes', 'No date yet', null],
    [
      'OP Mainnet',
      'The accounts of Ethereum, when they arrive',
      'During 2027',
      'https://optimism.io/blog/accelerating-the-post-quantum-roadmap-for-op-stack-chains',
    ],
    ['Polygon', 'New signatures on its test network. A plan with dates is promised for early 2027', 'No date yet', null],
    [
      'BNB Chain',
      'Smart accounts first, then a new key for the same address',
      'No date for ordinary wallets',
      'https://www.bnbchain.org/en/blog/bnb-chains-next-steps-in-post-quantum-security',
    ],
    [
      'Bitcoin',
      'Proposals, still at the stage of a draft. Do not use an address that starts with bc1z: it does not work yet',
      'No date',
      'https://bip360.org/',
    ],
  ];
  const roads = (fold) =>
    part(
      fold,
      '',
      'Where each network stands',
      `<p class="muted">Only a network can change how its wallets sign. Here is what each one has announced, as we read it on ${SEEN}. These are targets, not promises.</p>
      <ul class="qk-roads">${ROADS.map(([n, what, when, url]) => `<li><strong translate="no">${esc(n)}</strong><span>${esc(what)}</span><em>${esc(when)}</em>${url ? `<a href="${url}" target="_blank" rel="noopener noreferrer">Read it</a>` : '<i></i>'}</li>`).join('')}</ul>
      <p class="small muted">When a network opens its new keys, Fort Wallet will offer the change here. There is nothing to buy and nothing to sign before that. Whoever writes to you about it is a thief.</p>`
    );
  const ours = (fold) =>
    part(
      fold,
      '',
      'What already holds in Fort Wallet, and what does not',
      `<ul class="sc-lines qk-ours">
        <li class="is-ok"><span><strong>Your saved wallet.</strong> It is locked with your password (scrypt and AES). No practical attack is known against them, with or without a quantum computer.</span></li>
        ${on().world ? '<li class="is-ok"><span><strong>Private messages in Fort City.</strong> Two locks: the usual one, and ML-KEM-1024, the standard of NIST made against quantum computers.</span></li>' : ''}
        ${on().vault ? '<li class="is-half"><span><strong>The vault.</strong> Somebody who has your key can take your daily limit, and no more. The rest waits, and you can cancel it with a key that you keep on paper.</span></li>' : ''}
        <li class="is-no"><span><strong>The signature of your wallet.</strong> Each blockchain chooses it, and it is the same in every wallet app. No app can change it alone.</span></li></ul>`
    );
  const blind =
    '<article class="note-box small"><p><strong>What this check cannot see.</strong> A key can be shown without a transaction: by a permission signed for a site, or by a payment without gas. It can also be shown on a network that we do not read. "Not visible" means that we found nothing, on the networks named above.</p><p>Nothing known today goes from a public key to the key that moves the money. In December 2026, OpenAI and Anthropic said that their AI models had found weaknesses in part of the mathematics that protects the internet. They described no immediate threat, and no way to take a coin has been published.</p></article>';

  /** private key -> public key -> address: what goes one way, and what could go back one day */
  const chain = (fold) =>
    part(
      fold,
      'qk-chain',
      'Your wallet has two keys',
      `<ol>
      <li><strong>Private key</strong><span>Moves the money. It stays on your device.</span></li>
      <li class="qk-back is-open"><span>Nothing known today goes back. One day, a quantum computer or a discovery could.</span></li>
      <li><strong>Public key</strong><span>Shows that a signature is yours. It is written on the network the first time you send something.</span></li>
      <li class="qk-back"><span>No practical way back is known, even with a quantum computer.</span></li>
      <li><strong>Address</strong><span>A fingerprint of the public key. You give it to be paid.</span></li></ol>
      <p class="small muted">So an address that has only received shows a fingerprint, and an address that has sent shows its public key. On Solana, and for the Bitcoin addresses that start with bc1p, the address is the public key itself.</p>`
    );
  // the keep of the logo with its gate: open on a key that shines, or shut
  const TOWER =
    '<span class="qk-eye" aria-hidden="true"><svg viewBox="0 0 150 150" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M25 133V25a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v11h13V25a4 4 0 0 1 4-4h18a4 4 0 0 1 4 4v11h13V25a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v108a7 7 0 0 1-7 7H32a7 7 0 0 1-7-7z" fill="currentColor" fill-opacity=".09" stroke-width="3.500"/><path d="M48 140V86a27 27 0 0 1 54 0v54" stroke-width="3.500"/><g class="qk-lid"><path d="M50 138.500V86a25 25 0 0 1 50 0v52.500z" fill="currentColor" fill-opacity=".2" stroke="none"/><path d="M66 64v74M84 64v74M50 104h50" stroke-width="2.600" stroke-opacity=".6"/><path d="M75 96a6.500 6.500 0 0 1 3.600 11.900l2 9.100h-11.200l2-9.100A6.500 6.500 0 0 1 75 96z" fill="currentColor" stroke="none"/></g><g class="qk-open"><circle cx="75" cy="86" r="11" stroke-width="6.500"/><path d="M75 98v31M75 117h9.500M75 128h8" stroke-width="6.500"/><path d="M75 50v-4M50 60l-3-3M100 60l3-3M39 84h-4M111 84h4" stroke-width="3.500"/></g></svg></span>';
  /** for anyone: one address at a time */
  const check = (user) => ({
    title: 'Is your public key already visible? · Fort Wallet',
    current: '/quantum',
    image: 'quantum.png',
    scripts: ['/js/quantum.js'],
    description:
      'Quantum check: paste a public address and see if its public key can already be read on a blockchain. Free, no account, nothing to sign.',
    body: `
<section class="wrap narrow sc-page qk" id="quantum" data-in="${user ? '1' : ''}">
  <p class="eyebrow">Quantum check</p>
  <h1>Is your public key already visible?</h1>
  <p class="lede">Nothing known today can break the key of a wallet. If it happens one day, with a quantum computer or with a discovery in the math, it will start from the public key. Paste an address and see if anybody can already read it.</p>
  <form class="sc-form" id="qk-form" novalidate><div class="sc-row"><label class="sr-only" for="qk-address">Public address of a wallet</label><input id="qk-address" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="400" placeholder="0x…, bc1… or a Solana address"><button class="btn btn-safe" type="submit" id="qk-go">Look</button></div></form>
  <p class="small sc-calm">Ethereum and its family, Solana or Bitcoin. Only the public address, the one you give to be paid. Never your 12 words, never a private key. We do not keep it.${user ? ' <a href="/app/quantum">Look at all my wallets</a>' : ''}</p>
  <p class="form-error" id="qk-error" role="alert"></p>
  <article class="card sc-wait" id="qk-wait" hidden><span class="sc-spin" aria-hidden="true"></span><p role="status">Reading the networks…</p></article>
  <div id="qk-result" hidden>
    <article class="card qk-card" id="qk-card">${TOWER}<div><p class="qk-cap">Its public key is</p><h2 id="qk-title"></h2><p class="mono small sc-who" id="qk-who" translate="no"></p><p id="qk-say"></p><div class="qk-nets" id="qk-nets"></div><p class="small muted" id="qk-nets-say">Each network that we read, and how many transactions left this address there.</p><p class="small muted" id="qk-unread"></p><div class="cta-row"><button type="button" class="btn btn-neutral" id="qk-share">Share it on X</button></div><p class="small muted" id="qk-share-say">Your address is never in the post.</p></div></article>
    <article class="card"><h2>What you can do</h2><ul class="prose-list" id="qk-next"></ul><div class="cta-row" id="qk-cta" hidden><a class="btn btn-safe" href="${user ? '/app/quantum' : '/signup'}">${user ? 'Make a reserve address' : 'Open an account'}</a></div></article>
  </div>
  ${chain()}
  ${roads()}
  ${ours()}
  ${blind}
</section>`,
  });

  /** for a member: all their wallets, and a reserve address */
  const mine = () => ({
    title: 'Quantum check · Fort Wallet',
    area: 'app',
    current: '/app/quantum',
    scripts: ['/vendor/ethers.umd.min.js', '/js/solana-lite.js', '/js/bitcoin-lite.js', '/js/quantum.js', '/js/quantumapp.js'],
    body: `
<section class="app-wrap"><div class="wrap narrow qk" id="qa-root">
  ${NAV.protectTabs(on(), '/app/quantum')}
  <p class="eyebrow">Quantum check</p>
  <h1>Are your public keys already visible?</h1>
  <p class="muted">Nothing known today can break the key of a wallet. If it happens one day, it will start from a public key. Here is which of yours anybody can already read, and how to keep your savings out of sight.</p>
  <p class="form-error" id="qa-error" role="alert"></p>
  <p class="qk-sum" id="qa-sum"></p>
  <ul class="qk-mine" id="qa-list"><li class="muted">Reading the networks…</li></ul>
  <article class="card" id="qa-make"><h2>A reserve address</h2>
    <p class="muted">A new address, made from the 12 words that you already have. As long as it only receives, its public key is on no blockchain. Keep there what you do not touch.</p>
    <form id="qa-form" novalidate><fieldset class="seg"><legend>For</legend><label><input type="radio" name="kind" value="evm" checked><span>Ethereum-type networks</span></label><label><input type="radio" name="kind" value="btc"><span>Bitcoin</span></label></fieldset><label class="field" for="qa-pass"><span>Your Fort Wallet password</span><input id="qa-pass" type="password" autocomplete="current-password"></label><p class="form-error" id="qa-bad" role="alert"></p><button class="btn btn-safe" type="submit" id="qa-go">Make it</button></form>
    <p class="form-ok" id="qa-ok" role="status"></p>
    <div class="note-box" id="qa-fresh" hidden><p class="mono" id="qa-fresh-a" translate="no"></p><button type="button" class="btn btn-sm btn-neutral" id="qa-copy">Copy the address</button></div><span id="qa-word" hidden>Reserve</span>
    <p class="small muted">It is made and locked on this device, and we cannot open it. There is nothing new to write down: it is the second address of the same 12 words, the one that MetaMask or BlueWallet show when you add an account. Solana has no reserve: an address there always shows its key.</p></article>
  <article class="card" id="qa-move" hidden><h2>Move your savings there</h2><p class="muted">From the wallet you are using now. Each button opens Send, already filled in: you check, then you sign.</p><ul class="qk-move" id="qa-assets"></ul><p class="small muted">The day you send something from the reserve, its key becomes visible. Send everything at once then, and make a new one here.</p></article>
  <p class="center"><a class="btn btn-ghost" href="/quantum">Check another address</a></p>
  <div class="faq qk-more">${chain(true)}${roads(true)}${ours(true)}</div>
  ${blind}
</div></section>`,
  });
  return { check, mine };
};
