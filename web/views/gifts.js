'use strict';
// "Claim" (/app/claim): the community sale, the chest of the day, the badge, the chests found in Fort City, and what was received. js/thanks.js and js/gifts.js fill it; the rules are those of
// lib/thanks.js, lib/season.js and lib/hunt.js.
const H = require('../public/js/huntlib');
module.exports = ({ nt, has }) => {
  const PIC = (k, w = 150, h = 118) => `<img src="/img/chest/${k}.webp" alt="" width="${w}" height="${h}" loading="lazy">`;
  const n = (x) => x.toLocaleString('en-US');
  const MIN = 10;
  const page = () => {
    const on = has();
    return {
      title: `${on.hunt ? 'Claim' : 'Your badge'} · Fort Wallet`,
      area: 'app',
      current: '/app/claim',
      styles: ['/css/chest.css'],
      scripts: [
        '/vendor/ethers.umd.min.js',
        '/js/solana-lite.js',
        '/js/world/open.js',
        '/js/gifts.js',
        ...(on.hunt ? ['/js/quests.js'] : []),
        ...(on.thanks ? ['/js/thankslib.js', '/js/thanks.js'] : []),
      ],
      body: `
<section class="app-wrap"><div class="wrap narrow gf-wrap" id="gf">
  <h1>${on.hunt ? 'Claim' : 'Your badge'}</h1>
  <p class="muted">${on.hunt ? 'The chest of the day, the chests that you find in Fort City, and your badge.' : 'How active you are in Fort Wallet, and what makes it grow.'}</p>
  <p class="form-error" id="gf-error" role="alert"></p>

  <article class="card gf-wait" id="gf-wait" hidden>
    <h2>Yours, not in your wallet yet</h2>
    <div id="gf-waits"></div>
    <form class="gf-take" id="gf-form" novalidate hidden>
      <label class="field" for="gf-pass"><span>Password</span><input id="gf-pass" type="password" autocomplete="current-password"></label>
      <p class="form-error" id="gf-err" role="alert"></p>
      <button class="btn btn-safe btn-block" type="submit" id="gf-go">Take it to my wallet</button>
      <p class="small muted" id="gf-fee"></p>
    </form>
  </article>
  <p class="form-ok" id="gf-ok" role="status" hidden></p>
${
  on.thanks
    ? `
  <article class="card th" id="th" hidden>
    <div class="th-top">
      <div class="th-say"><h2>Community sale</h2>
        <p class="gf-n" id="th-most" translate="no">…</p>
        <p class="muted">For each person who uses Fort Wallet, at one fixed price. It is written in the contract and never changes.</p>
        <dl class="th-facts"><div><dt>At a market cap of</dt><dd id="th-cap" translate="no">…</dd></div><div><dt>Market cap now</dt><dd id="th-market" translate="no">…</dd></div><div><dt>A whole share</dt><dd id="th-share" translate="no">…</dd></div></dl></div>
      <img class="th-pic" src="/img/coins.webp" alt="" width="860" height="676">
    </div>
    <div class="gf-bar th-bar" id="th-bar" role="img"><i></i></div>
    <p class="th-count small"><span id="th-left"></span><span class="muted" id="th-people"></span></p>
    <p class="form-ok" id="th-ok" role="status" hidden></p>
    <p class="th-note" id="th-say" hidden></p>
    <div class="gf-ways" id="th-ways" hidden><a class="btn btn-neutral btn-sm" href="/app/receive">Receive</a>${on.trade ? '<a class="btn btn-neutral btn-sm" href="/app/trade">Swap or bridge</a>' : ''}</div>
    <form class="th-form" id="th-form" novalidate hidden>
      <p class="small muted" id="th-mine" hidden></p>
      <div class="th-row"><label class="field" for="th-n"><span>How many</span><input id="th-n" type="text" inputmode="numeric" autocomplete="off" maxlength="14"></label><div class="th-q" id="th-chips"></div></div>
      <p class="th-pay"><span>You pay</span> <strong id="th-cost" translate="no">…</strong> <span class="muted" id="th-usd" translate="no"></span></p>
      <div class="th-poor" id="th-poor" hidden><p id="th-poor-t"></p><div class="gf-ways"><a class="btn btn-neutral btn-sm" href="/app/receive">Receive</a>${on.trade ? '<a class="btn btn-neutral btn-sm" href="/app/trade">Swap or bridge</a>' : ''}</div></div>
      <label class="field" for="th-pass"><span>Password</span><input id="th-pass" type="password" autocomplete="current-password"></label>
      <p class="form-error" id="th-err" role="alert"></p>
      <button class="btn oc-claim btn-block" type="submit" id="th-go">Buy</button>
      <p class="small muted">Your wallet pays the network fee. The price already includes 0.5% for Fort Wallet. It is not an investment: the price of the token moves and can fall to zero.</p>
    </form>
    <div id="th-past" hidden><h3>What you bought</h3><ul class="txs" id="th-list"></ul></div>
  </article>
`
    : ''
}
${
  on.hunt
    ? `  <article class="card qs" id="qs" hidden>
    <h2>Three quests</h2>
    <p class="muted">Each one counts once for each person. The tokens wait in a contract: when none is left, the quest is over.</p>
    <p class="th-note" id="qs-op" hidden>First, one operation of $1 or more: swap, send or receive, with any token. It is seen here about a minute later.</p>
    <ol class="qs-l" id="qs-l"></ol>
  </article>
`
    : ''
}  <article class="card gf-day" id="gf-day" hidden>
    <button type="button" class="gf-pic" id="gf-pic" aria-label="Open the chest of the day"><img src="/img/chest/rare.webp" alt="" width="860" height="676"></button>
    <div class="gf-say">
      <p class="gf-n" id="gf-n" translate="no">…</p>
      <h2 id="gf-title">The chest of the day</h2>
      <p class="muted" id="gf-text"></p>
      <button type="button" class="btn oc-claim btn-block" id="gf-open" hidden>Open my chest</button>
      <div class="gf-ways" id="gf-ways" hidden>${on.trade ? '<a class="btn btn-neutral btn-sm" href="/app/trade">Swap or bridge</a>' : ''}<a class="btn btn-neutral btn-sm" href="/app/send">Send</a><a class="btn btn-neutral btn-sm" href="/app/receive">Receive</a></div>
      <p class="small muted gf-left" id="gf-left"></p>
    </div>
  </article>

  <article class="card" id="gf-bcard">
    <div class="gf-badge">${on.hunt ? '<h2>Your badge</h2>' : ''}
      <img class="gf-medal" id="gf-medal" src="/img/badges/common.webp" alt="" width="296" height="296">
      <div><p class="gf-lvname" id="gf-lvname">…</p><p class="muted" id="gf-points"></p>
        <div class="gf-bar" id="gf-bar" role="img"><i></i></div><p class="small muted" id="gf-next"></p></div>
      <ul class="gf-lv" id="gf-lv">${H.LEVELS.map((l) => `<li data-k="${l.k}"><img src="/img/badges/${l.k}.webp" alt="" width="148" height="148"><strong>${H.NAMES[l.k]}</strong><small>${l.at ? `${nt(n(l.at))} points` : 'From the start'}</small></li>`).join('')}</ul>
      <div class="gf-about"><h3>Today</h3><ul class="gf-today" id="gf-today"></ul>
        <p class="small muted">Each swap, bridge, payment sent or received of $1 or more gives 10 points, for three operations a day at most. Do the three of them and you get 10 more.</p>
        <p class="muted">The higher your badge, the more chances you have to receive a reward from the team. Which one, and when, stays a surprise: it is not a promise.</p></div>
    </div>
  </article>

${
  on.world
    ? `  <article class="card" id="gf-city" hidden>
    <h2>Chests hidden in Fort City</h2>
    <p class="gf-cityn" id="gf-cityn"></p><p class="muted" id="gf-citytext"></p><p class="muted" id="gf-need-some" hidden>Some of the biggest ones only open for accounts that have done one operation of $1 or more: a swap, a payment sent or received.</p><p class="muted" id="gf-need-all" hidden>They open for accounts that have done one operation of $1 or more: a swap, a payment sent or received.</p>
    <ul class="gf-kinds" id="gf-kinds">${[...H.PACK]
      .map(([, a]) => {
        const k = H.lookOf(a);
        return `<li data-k="${k}">${PIC(k)}<strong translate="no">${n(a)}</strong><small data-left></small></li>`;
      })
      .join('')}</ul>
    <div class="cta-row"><a class="btn btn-safe" href="/app/world">Look for them in Fort City</a></div>
  </article>
`
    : ''
}
  <article class="card" id="gf-past" hidden>
    <h2>What you received</h2>
    <ul class="txs" id="gf-list"></ul>
  </article>

  <details class="card gf-rules" id="gf-rules"><summary>The rules, in full</summary><ul>
${
  on.thanks
    ? `    <li>The community sale: the tokens wait in a contract on Robinhood Chain. The price, in ETH, and the most that one person can buy were written when it opened. The tokens reach your wallet in the same transaction as your payment.</li>
    <li>One account is one person, whatever its wallets, and two people a day at most can buy from one internet connection. An account has to do one operation of $1 or more first.</li>
    <li>The team can stop the sale, and take back what nobody bought. What you bought is yours.</li>
`
    : ''
}${
        on.hunt
          ? `    <li>The chest of the day opens after your first operation of $${MIN} or more: a swap, a bridge, a payment sent or received, with any token that has a known price. We read it on the network itself, about a minute after it is confirmed. A day starts at midnight, UTC.</li>
    <li>One chest of the day and one chest of Fort City a day, for each person and each internet connection. One operation opens one chest only.</li>
`
          : ''
      }    <li>Does not count: money moved between your own wallets, or between two accounts that share an internet connection; what you take out of a contract yourself; and perpetual contracts. Nobody is rewarded here for trading with leverage.</li>
${
  on.hunt
    ? `    <li>The tokens wait in a contract on Robinhood Chain, filled by the team. Once a chest is open, what is in it can only go to your wallet. You have two days to take it: after that, it is hidden again.</li>
    <li>The quests: each one counts once for a person, an X account, a Telegram account and an internet connection, for accounts that have done one operation of $1 or more. To know it, we keep a mark of these three, made with a secret: nobody can read from it whose it is. You have two weeks to take what you won, then you can ask for it again.</li>
    <li>You pay the network fee. 0.5% of the tokens go to Fort Wallet, counted by the contract.</li>
    <li>It is a gift, not an investment. The price of the token moves and can fall to zero. The team can change the amounts, or pause and stop these rewards: what you have already opened stays yours until its date.</li>
`
    : ''
}    <li>Your points only go up. They are not money, they cannot be sold, and your badge is visible to the others beside your name and above you in Fort City.</li>
  </ul></details>
</div></section>`,
    };
  };
  return { page };
};
