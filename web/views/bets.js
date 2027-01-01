'use strict';
// Fort Bet: the questions, the ranking and the results, for anyone (/bet, /bet/<number>), and the same with one's points for a member (/app/bet). What they show comes from lib/bets.js, drawn by
// public/js/bets.js. Points are not money: the page says so, and nothing here may ever let somebody think otherwise.
const amount = require('./amount');
module.exports = ({ NAV, nt, L }) => {
  const RULE =
    'Points are given, never sold, and they are worth no money. Nobody can buy, sell, send or exchange them. This is a game about what the blockchain will say, not advice about any price.';
  const body = (user, one) => `
<section class="${user ? 'app-wrap' : ''}"><div class="wrap bt" id="bt" data-in="${user ? '1' : ''}"${one ? ` data-one="${one.id}"` : ''}>
  <header class="bt-hero"><div><p class="eyebrow">Fort Bet <span class="stamp stamp-neutral">beta</span></p>
    ${one ? `<p><a href="${user ? '/app/bet' : '/bet'}" class="bt-back">All the bets</a></p>` : '<h1>What will the blockchain say?</h1>'}
    ${one ? '' : '<p class="lede">Will Satoshi’s coins move? Bitcoin or gold? Bet points on it. The network itself gives the answer, with its proof.</p>'}</div>
    ${user ? `<aside class="bt-me" id="bt-me" hidden><p class="bt-points"><strong id="bt-points" translate="no">—</strong> <span>points</span></p><button type="button" class="btn btn-safe btn-sm" id="bt-daily" hidden></button><p class="small muted" id="bt-week"></p></aside>` : `<aside class="bt-me"><p>${nt(L.whole(L.START))} <span>points to begin, and more every day.</span></p><div class="cta-row"><a class="btn btn-safe" href="/signup?next=bet">Play for free</a><a class="btn btn-ghost" href="/login?next=bet">Log in</a></div></aside>`}
  </header>
  <p class="note-box small bt-rule">${RULE}</p>
  <p class="form-error" id="bt-error" role="alert"></p>
  ${
    one
      ? `<div class="bt-one" id="bt-one"${user ? ' data-door="bet" data-look' : ''} aria-busy="true"></div>`
      : `
  <div class="bt-cols"${user ? ' data-door="bet" data-look' : ''}><div>
    <div class="bt-tabs" id="bt-tabs" role="tablist" aria-label="Themes"><button type="button" role="tab" data-g="" aria-selected="true">All</button>${user ? '<button type="button" role="tab" data-g="mine" aria-selected="false">My bets</button>' : ''}${L.GROUPS.map(([k, name, icon]) => `<button type="button" role="tab" data-g="${k}" aria-selected="false">${NAV.icon(icon)}<span>${name}</span></button>`).join('')}</div>
    <div class="bt-grid" id="bt-grid" aria-busy="true"></div>
    <p class="muted" id="bt-none" hidden>Nothing here right now. New questions open all day long.</p>
    ${
      user
        ? `<article class="card bt-new" id="bt-new"><h2>Ask your own question</h2><p class="muted">Choose what to look at and for how long. It opens to everybody as soon as it is paid. <span id="bt-cost"></span></p><button type="button" class="btn btn-neutral" id="bt-ask">Ask a question</button>
      <form id="bt-form" novalidate hidden>
        <div class="bt-kinds" id="bt-kinds" role="radiogroup" aria-label="Kind of question"></div>
        <div class="two-fields"><label class="field" for="bt-a" id="bt-abox"><span>Coin</span><select id="bt-a"></select></label><label class="field" for="bt-b" id="bt-bbox" hidden><span>Against</span><select id="bt-b"></select></label><label class="field" for="bt-w" id="bt-wbox" hidden><span>Which one</span><select id="bt-w"></select></label></div><div id="bt-xbox">${amount({ id: 'bt-x', label: 'Price in dollars', labelId: 'bt-xname', sign: '$' })}</div>
        <label class="field" for="bt-token" id="bt-tbox" hidden><span>Address of the token, on Robinhood Chain</span><input id="bt-token" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="60" placeholder="0x…"></label>
        <p class="small muted" id="bt-now"></p>
        <p class="small"><strong>How long</strong></p><div class="lk-chips" id="bt-hours"></div><p class="small muted">People can bet during the first half.</p>
        <p class="small"><strong>How you pay</strong></p><div class="bt-pays" id="bt-pays"></div>
        <div class="bt-preview" id="bt-preview"></div>
        <label class="field" for="password"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
        <p class="form-error" id="bt-e-form" role="alert"></p>
        <div class="cta-row"><button class="btn btn-safe" type="submit" id="bt-pay">Pay and open it</button><button class="btn btn-ghost" type="button" id="bt-close">Cancel</button></div>
        <p class="small muted">You pay for the question, not for a stake: it gives you no points, and it is not paid back.</p>
      </form></article>`
        : ''
    }
    <article class="card bt-how"><h2>How it works</h2><ol class="steps"><li>Choose a side and a number of points. You can bet during the first half of the time.</li><li>At the end, our program reads the answer on the blockchain and shows where. Nobody types it, not even us.</li><li>Those who were right share the points of the others, in proportion of their stakes. A tenth of what they win is destroyed.</li></ol><p class="small muted">Fort Wallet puts ${nt(String(L.SEED))} points on each side of every question, so that there is always somebody opposite. When an answer cannot be read, everybody gets the points back.</p></article>
  </div>
  <aside class="bt-side"><article class="card"><div class="bt-side-top"><h2>Ranking</h2><div class="mk-tabs" id="bt-when" role="tablist" aria-label="Period"><button type="button" role="tab" data-w="week" aria-selected="true">7 days</button><button type="button" role="tab" data-w="ever" aria-selected="false">Always</button></div></div><ol class="bt-ranks" id="bt-ranks"></ol><p class="small muted" id="bt-ranks-none" hidden>Nobody yet. The first place is free.</p>${user ? '<label class="check small"><input type="checkbox" id="bt-show"> <span>Show my public name, my photo and my points in the ranking</span></label><p class="form-error" id="bt-e-show" role="alert"></p>' : ''}</article>
    <article class="card"><h2>Last answers</h2><ul class="bt-last" id="bt-last"></ul></article></aside></div>`
  }
</div></section>`;
  const page = (user, one = null) => ({
    title: one ? `${one.question} · Fort Bet` : 'Fort Bet: what will the blockchain say? · Fort Wallet',
    ...(user ? { area: 'app', current: '/app/bet' } : { current: '/bet' }),
    image: 'bet.png',
    styles: ['/css/market.css', '/css/bets.css'],
    scripts: [...(user ? ['/vendor/ethers.umd.min.js'] : []), '/js/betlib.js', '/js/bets.js'],
    description:
      'Bet free points on what the blockchain will say: prices, Satoshi’s coins, the fees, the next blocks. The network gives the answer, with its proof. Points are worth no money.',
    body: body(user, one),
  });
  return { bets: page, RULE };
};
