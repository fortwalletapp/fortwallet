'use strict';
// Fort City, the 3D town (/world for anyone, /app/world for a member). The page only holds the window, the buttons and the list of the places; the town itself is built by
// public/js/world/. Each building opens the real page of the site in a panel, so that everything that the site does can be done from here (public/js/world/main.js).
const { glyph, mark } = require('./marks');
const { FOLK, ITEMS } = require('../lib/city');
const rules = require('./chatrules');
const H = require('../public/js/huntlib');
const n0 = (x) => x.toLocaleString('en-US');
const fs = require('node:fs');
const path = require('node:path');
/** the version of the pictures of what one rides: browsers keep them for a month */
const SEEN = (() => {
  const h = require('node:crypto').createHash('sha1');
  const d = path.join(__dirname, '..', 'public', 'ride');
  for (const f of fs
    .readdirSync(d)
    .filter((x) => x.startsWith('see-'))
    .sort())
    h.update(fs.readFileSync(path.join(d, f)));
  return h.digest('hex').slice(0, 8);
})();
module.exports = ({ esc, has, on, coin }) => {
  /** key, name, page of a member, page of anyone (null: an account is needed), what one does there */
  const places = () => {
    const h = has();
    const o = on();
    return [
      ['fort', 'Your wallet', '/app', null, 'What you hold, on every network'],
      ['harbour', 'Send and receive', '/app/send', null, 'Send crypto, show your address, ask for money'],
      h.trade && ['swap', 'Swap', '/app/trade', null, 'Exchange a token, or change network'],
      h.market && ['trade', 'Fort Trade', '/app/market', '/market', 'Charts with the faces of those who buy'],
      h.perps && ['perps', 'Fort Perps', '/app/perps', '/perps', 'Win when it rises or when it falls, by hand or with a bot'],
      coin() && [
        'bank',
        `Bank of $${coin().symbol}`,
        h.trade ? `/app/buy?chain=${coin().chainId}&ca=${coin().address}` : '/app/token',
        '/#token',
        'The money of the town',
      ],
      h.launch && ['launch', 'Fort Launch', '/app/launch', '/launch', 'A token nobody can drain'],
      h.sale && ['sale', 'Fort Sale', '/app/sale', '/sale', 'Send ETH, tokens come back'],
      h.bet && ['bet', 'Fort Bet', '/app/bet', '/bet', 'What will the blockchain say?'],
      h.opps && ['opps', 'Opportunities', '/app/opportunities', '/opportunities', 'What is left, once all is paid'],
      h.vault && ['vault', 'Fort Vault', '/app/vault', null, 'Time to stop a thief'],
      h.pocket && ['pocket', 'Shared pockets', '/app/pockets', null, 'Money for several people'],
      h.pact && ['pact', 'Pacts', '/app/pacts', null, 'Money that follows rules'],
      h.post && ['post', 'Pay by tweet', '/app/x', '/tweet', 'Send crypto by its @name'],
      h.lock && ['lock', 'Token locker', '/app/locks', '/lock', 'Lock tokens, and prove it'],
      h.track && ['track', 'Wallet tracker', '/app/tracker', '/pnl', 'The gains of any wallet'],
      o.clean && ['clean', 'Clean up', '/app/cleanup', '/cleanup', 'SOL that sleeps in old accounts'],
      ['people', 'Top wallets', '/app/people', null, 'Follow the best ones'],
      o.earn && ['earn', 'Share our fees', '/app/rewards', null, 'Bring people, get paid'],
      h.apps && ['apps', 'External apps', '/app/connect', null, 'Use your wallet on Uniswap and others'],
      h.news && ['news', 'Crypto news', '/app/news', '/news', 'What the official channels say, live'],
      ['info', 'Questions', '/faq', '/faq', 'Short answers to the most common questions'],
    ].filter(Boolean);
  };
  const MARKS = { fort: 'wallet', harbour: 'sendrecv', bank: 'coin', info: 'help' };
  const m = (k) => mark(MARKS[k] || k);
  const ic = (d) =>
    `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  /** the year that begins, from the 31st of December to the 31st of January (web/.env: WORLD_FEAST=0, an ordinary town; WORLD_FEAST=2027, that year, whatever the date) */ const feast =
    (t = new Date()) =>
      process.env.WORLD_FEAST === '0'
        ? 0
        : /^20\d\d$/.test(process.env.WORLD_FEAST || '')
          ? Number(process.env.WORLD_FEAST)
          : t.getUTCMonth() === 11 && t.getUTCDate() === 31
            ? t.getUTCFullYear() + 1
            : t.getUTCMonth() === 0
              ? t.getUTCFullYear()
              : 0;
  const page = (user) => {
    const l = places();
    const c = coin();
    const year = feast();
    return {
      title: 'Fort City: your wallet as a town, in 3D · Fort Wallet',
      ...(user ? { area: 'app', current: '/app/world' } : { current: '/world' }),
      image: 'world.jpg',
      styles: [
        '/css/world.css',
        ...(has().hunt ? ['/css/chest.css'] : []),
        ...((user && has().agent) || has().tbot ? ['/css/agents.css'] : []),
      ],
      scripts: [
        '/js/betlib.js',
        '/js/guardlib.js',
        '/js/talklib.js',
        '/js/talkcards.js',
        '/js/kem-lite.js',
        '/js/whisperlib.js',
        '/js/world/lib.js',
        '/js/world/kit.js',
        '/js/world/pack.js',
        '/js/world/light.js',
        '/js/world/matter.js',
        '/js/world/land.js',
        '/js/world/green.js',
        '/js/world/town.js',
        '/js/world/life.js',
        '/js/world/words.js',
        '/js/world/year.js',
        '/js/world/brand.js',
        '/js/world/people.js',
        '/js/world/mounts.js',
        '/js/world/pace.js',
        '/js/world/fly.js',
        '/js/world/stage.js',
        '/js/world/sound.js',
        '/js/world/map.js',
        '/js/world/talk.js',
        ...(has().hunt ? ['/js/world/chest.js', '/js/world/open.js', '/js/world/hunt.js'] : []),
        ...((user && has().agent) || has().tbot ? ['/js/agentbrands.js', '/js/agentsay.js', '/js/world/agents.js'] : []),
        '/js/world/main.js',
      ],
      description:
        'A town in 3D, live from the blockchain. The buildings are the sections of the wallet, the balloons are the tokens bought here the most, and money that arrives floats in as a bubble.',
      body: `
<section class="wd is-loading" id="wd" data-in="${user ? '1' : ''}" data-isles="${[user && has().agent ? 'agents' : '', has().tbot ? 'bots' : ''].filter(Boolean).join(' ')}"${year ? ` data-year="${year}"` : ''}${c ? ` data-coin="${c.chainId}:${esc(c.address)}:${esc(c.symbol)}"` : ''} aria-label="Fort City">
  <canvas id="wd-view" tabindex="0" aria-label="The town, in 3D. Drag to look around, press a building to go in. The list of the places says the same without the picture."></canvas>
  <div class="wd-pins" id="wd-pins">${l.map(([k, name, href, open]) => `<button type="button" class="wd-pin" data-k="${k}" data-href="${esc(user ? href : open || '/signup?next=world')}" hidden>${m(k)}<i class="wd-lk"></i><b>${name}</b></button>`).join('')}</div>
  <header class="wd-top"><a class="wd-chip wd-out" href="${user ? '/app' : '/'}">${ic('<path d="M15 6l-6 6 6 6"/>')}<span>${user ? 'Wallet' : 'Fort Wallet'}</span></a>
    ${user ? `<button type="button" class="wd-chip wd-purse" id="wd-purse" aria-pressed="false" aria-label="Hide or show the amounts"><span class="wd-sum" id="wd-sum" translate="no">…</span><span id="wd-change"></span></button>` : '<a class="btn btn-safe btn-sm wd-join" href="/signup?next=world">Open an account</a>'}
    ${c ? `<button type="button" class="wd-chip wd-coin" id="wd-coin" data-k="bank" aria-label="$${esc(c.symbol)}"><img src="/img/logo.svg" alt="" width="20" height="20"><span id="wd-coin-n" translate="no">$${esc(c.symbol)}</span><em class="wd-tr" id="wd-tries" translate="no" hidden></em></button>` : ''}
    <div class="wd-tools">${user ? `<button type="button" class="wd-round" id="wd-bell" data-href="/app/alerts" aria-label="Alerts">${ic('<path d="M6 9a6 6 0 0 1 12 0c0 6 2.500 7 2.500 7h-17S6 15 6 9"/><path d="M10 20a2.200 2.200 0 0 0 4 0"/>')}<span class="bell-n" id="wd-bell-n" hidden></span></button>` : ''}<button type="button" class="wd-round wd-me" id="wd-me" aria-haspopup="dialog" aria-label="Choose who you are here" hidden><img alt="" width="44" height="44"></button><button type="button" class="wd-round" id="wd-set-open" aria-haspopup="dialog" aria-label="Settings of the picture">${ic('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>')}</button></div></header>
  <div class="wd-side"><p class="wd-here" id="wd-here" hidden></p>${
    has().hunt
      ? `<button type="button" class="wd-hunt" id="wd-hunt" aria-haspopup="dialog" hidden><span class="wd-hunt-top"><span class="wd-hunt-c" translate="no"><b id="wd-hunt-n"></b> <i id="wd-hunt-of"></i></span><span id="wd-hunt-s">chests left</span><span class="wd-heat" id="wd-heat" data-n="0" aria-hidden="true" hidden><i></i><i></i><i></i><i></i><i></i></span></span><span class="wd-hunt-by" id="wd-hunt-by" aria-hidden="true">${H.PACK.map(
          ([, a]) => {
            const k = H.lookOf(a);
            return `<span data-k="${k}" title="${n0(a)} $FORT" translate="no"><img src="/img/chest/${k}-s.webp" alt="" width="40" height="32"><b translate="no"></b><small translate="no">${a / 1000}K</small></span>`;
          }
        ).join('')}</span></button>`
      : ''
  }</div>
  <div class="wd-say" id="wd-say" role="status" aria-live="polite"></div>
  <div class="wd-card" id="wd-card" hidden></div>
  <button type="button" class="btn btn-safe wd-near" id="wd-near" hidden></button>
  ${has().hunt ? '<button type="button" class="btn oc-claim wd-near" id="wd-chest-go" hidden></button>' : ''}
  <div class="wd-stick" id="wd-stick" hidden aria-hidden="true"><i></i></div><button type="button" class="wd-round wd-fast" id="wd-fast" hidden aria-label="Faster">${ic('<path d="M5 5l7 7-7 7M12 5l7 7-7 7"/>')}</button><button type="button" class="wd-round wd-lift" id="wd-up" hidden aria-label="Go up">${ic('<path d="M12 19V5M6 11l6-6 6 6"/>')}</button><button type="button" class="wd-round wd-lift" id="wd-down" hidden aria-label="Go down">${ic('<path d="M12 5v14M6 13l6 6 6-6"/>')}</button>
  <div class="wd-dash" id="wd-dash" hidden><span class="wd-hz" id="wd-hz" aria-hidden="true"><i></i><b></b></span><span class="wd-num" id="wd-dh" aria-hidden="true"><b translate="no">0</b><small translate="no">m</small></span><span class="wd-num" id="wd-dv" aria-hidden="true"><b translate="no">0</b><small translate="no">km/h</small></span><button type="button" class="wd-round" id="wd-eye" aria-pressed="false" aria-label="Look from the seat">${ic('<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="3"/>')}</button></div><ul class="wd-keys" id="wd-keys" hidden></ul>
  <nav class="wd-dock" id="wd-dock" aria-label="The town"><button type="button" id="wd-map-open" aria-pressed="false">${glyph('map')}<span>Map</span></button><button type="button" id="wd-ride" aria-pressed="false">${glyph('ride')}<span>Ride</span></button>${user ? `<button type="button" data-k="harbour">${glyph('sendrecv')}<span>Send</span></button>${has().trade ? `<button type="button" data-k="swap">${glyph('swap')}<span>Swap</span></button>` : ''}` : ''}${has().market ? `<button type="button" data-k="trade">${glyph('trade')}<span>Trade</span></button>` : ''}<button type="button" id="wd-talk-open" aria-haspopup="dialog">${glyph('chat')}<span>Chat</span><b class="bell-n" id="wd-mail-n" hidden></b></button>${user ? `<button type="button" id="wd-shop-open" aria-haspopup="dialog">${glyph('gift')}<span>Shop</span></button>` : ''}</nav>
  <button type="button" class="wd-meet" id="wd-meet" hidden></button><div class="wd-dots" id="wd-dots"></div><div class="wd-pop" id="wd-pop" hidden aria-hidden="true"></div>
  <section class="wd-map" id="wd-map" hidden aria-label="Map of the town"><header class="wd-map-top"><span class="wd-map-name"><img src="/img/logo.svg" alt="" width="30" height="30"><span><strong>Fort City</strong><small id="wd-map-fort" translate="no">${c ? `$${esc(c.symbol)}` : 'Fort Wallet'}</small></span></span><button type="button" class="wd-chip" id="wd-list-open" aria-haspopup="dialog">${glyph('menu')}<span>List</span></button><button type="button" class="wd-round" id="wd-map-close" aria-label="Close the map">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header>
    <div class="wd-tabs" role="group" aria-label="What to read"><button type="button" data-side="live" aria-pressed="true"><i></i><span>Live in the town</span></button><button type="button" data-side="talk" aria-pressed="false">${glyph('chat')}<span>Chat</span></button></div>
    <div class="wd-feed" id="wd-feed"><h2><i></i><span>Live in the town</span></h2><p class="small muted">Press a building to go there.</p><ul id="wd-feed-l"></ul></div></section>
  <section class="wd-talk" id="wd-talk" aria-label="Chat of the town" hidden><div class="wd-talk-in" id="wd-talk-in"><header class="wd-talk-h"><h2>${glyph('chat')}<span>Chat of the town</span></h2>${user ? `<button type="button" class="wd-chip wd-mail" id="wd-mail">${glyph('lock')}<span>Private</span><b class="bell-n" hidden></b></button>` : ''}<button type="button" class="wd-round" id="wd-talk-x" aria-label="Close" hidden>${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header>
      <p class="wd-guard">${glyph('shield')}<span><strong>Fort Wallet never writes to anybody, and never asks for a key or 12 words.</strong> <span>The people here are users like you: be careful.</span></span></p>
      <ol class="wd-talk-l" id="wd-talk-l" aria-live="polite"></ol><p class="form-error" id="wd-talk-e" role="alert"></p>
      ${user ? `<form class="wd-talk-f" id="wd-talk-f" novalidate><textarea id="wd-talk-t" rows="1" maxlength="500" placeholder="Say something to the town…" aria-label="Your message" enterkeyhint="send"></textarea><button class="wd-round wd-send" type="submit" aria-label="Send">${ic('<path d="M5 12h14M13 6l6 6-6 6"/>')}</button></form>` : '<a class="btn btn-safe wd-go" href="/signup?next=world">Open an account to talk</a>'}</div></section>
  <aside class="wd-panel" id="wd-panel" hidden aria-labelledby="wd-panel-name"><header><span id="wd-panel-mark"></span><h2 id="wd-panel-name"></h2><a class="wd-round" id="wd-panel-full" aria-label="Open the whole page">${ic('<path d="M14 5h5v5M19 5l-8 8M10 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4"/>')}</a><button type="button" class="wd-round" id="wd-panel-close" aria-label="Close">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header><iframe id="wd-frame" title="The page of this building"></iframe></aside>
  <dialog class="wd-sheet" id="wd-list" aria-labelledby="wd-list-t"><header><h2 id="wd-list-t">Where do you want to go?</h2><button type="button" class="wd-round" data-close aria-label="Close">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header><p class="small muted" id="wd-seen"></p><ul class="wd-places">${l.map(([k, name, , , what]) => `<li><button type="button" data-k="${k}">${m(k)}<i class="wd-lk"></i><span><strong>${name}</strong><small>${what}</small></span></button></li>`).join('')}</ul></dialog>
  ${user ? `<dialog class="wd-sheet" id="wd-shop" aria-labelledby="wd-shop-t"><header><h2 id="wd-shop-t">Shop of the town</h2><button type="button" class="wd-round" data-close aria-label="Close">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header><p class="small muted">A helicopter, and colours for what you ride: the car, the cloth of the horse, the coin. Everyone in the town sees them. They change nothing else, and they cannot be sold again.</p><ul class="wd-goods" id="wd-goods"></ul><p class="form-error" id="wd-shop-e" role="alert"></p></dialog>` : ''}
  ${
    has().hunt
      ? `<dialog class="wd-sheet" id="wd-chests" aria-labelledby="wd-chests-t"><header><h2 id="wd-chests-t">Chests are hidden in the town</h2><button type="button" class="wd-round" data-close aria-label="Close">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header><p class="wd-chests-n" id="wd-chests-n"></p><p class="small muted">Ride through the town and look for them: a small gauge says how warm it is. The first who finds one opens it, one a day for each person. The tokens go to your wallet, and you pay the network fee.</p><p class="small muted" id="wd-need-some" hidden>Some of the biggest ones only open for accounts that have done one operation of $1 or more: a swap, a payment sent or received.</p><p class="small muted" id="wd-need-all" hidden>They open for accounts that have done one operation of $1 or more: a swap, a payment sent or received.</p><ul class="gf-kinds">${H.PACK.map(
          ([, a]) => {
            const k = H.lookOf(a);
            return `<li data-k="${k}"><img src="/img/chest/${k}.webp" alt="" width="150" height="118" loading="lazy"><strong translate="no">${n0(a)}${c ? ` $${esc(c.symbol)}` : ''}</strong><small></small></li>`;
          }
        ).join(
          ''
        )}</ul><button type="button" class="btn btn-safe wd-go" id="wd-chests-go">${user ? 'Look for them' : 'Open an account to look for them'}</button></dialog>`
      : ''
  }
  ${
    user
      ? `<dialog class="wd-sheet" id="wd-name" aria-labelledby="wd-name-t"><header><h2 id="wd-name-t">Choose your name in the town</h2><button type="button" class="wd-round" data-close aria-label="Close">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header><form id="wd-name-f" novalidate><p class="small muted">It is shown next to what you write, and above you when you ride. Not your real name.</p><label class="field" for="wd-name-n"><span>Name (3 to 20 characters)</span><input id="wd-name-n" maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false"></label>${rules()}<label class="check"><input type="checkbox" id="wd-name-ok"><span>I have read this, and I am responsible for what I do with what I read here.</span></label><p class="form-error" id="wd-name-e" role="alert"></p><button class="btn btn-safe wd-go" type="submit">Join the chat</button></form></dialog>
  <dialog class="wd-sheet" id="wd-whisper" aria-labelledby="wd-whisper-t"><header><button type="button" class="wd-round" id="wd-whisper-back" aria-label="All conversations" hidden>${ic('<path d="M15 6l-6 6 6 6"/>')}</button><span class="wd-face" id="wd-whisper-face" hidden></span><h2 id="wd-whisper-t">Private messages</h2><button type="button" class="wd-round" data-close aria-label="Close">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header>
    <p class="wd-guard">${glyph('shield')}<span><strong>Whoever writes to you here is another user, never Fort Wallet.</strong> <span>Never give a key or your 12 words. Never send money first.</span></span></p>
    <div id="wd-wl"><ul class="wd-wl" id="wd-wl-l"></ul><p class="small muted" id="wd-wl-none" hidden>Nobody has written to you yet. When you meet somebody in the town, press the button above them.</p><label class="check"><input type="checkbox" id="wd-wl-shut"><span>Nobody new can write to me</span></label><p class="small muted">Your messages are sealed on your device: only the two of you can open them. Since 1 January 2027 they have a second lock, made against quantum computers. They disappear after 30 days.</p></div>
    <div id="wd-wc" hidden><p class="wd-wc-lock" id="wd-wc-lock" hidden>${glyph('lock')}<span></span></p><ol class="wd-talk-l" id="wd-wc-l" aria-live="polite"></ol><div class="wd-wc-ask" id="wd-wc-ask" hidden><p>This person wants to talk with you. They cannot write again before you answer.</p><div class="cta-row"><button type="button" class="btn btn-safe btn-sm" id="wd-wc-yes">Accept</button><button type="button" class="btn btn-neutral btn-sm" id="wd-wc-no">Refuse</button></div></div><p class="small muted" id="wd-wc-say"></p><p class="form-error" id="wd-wc-e" role="alert"></p><form class="wd-talk-f" id="wd-wc-f" novalidate><textarea id="wd-wc-t" rows="1" maxlength="500" placeholder="Write in private…" aria-label="Your message" enterkeyhint="send"></textarea><button class="wd-round wd-send" type="submit" aria-label="Send">${ic('<path d="M5 12h14M13 6l6 6-6 6"/>')}</button></form><div class="wd-wc-acts"><button type="button" class="btn-link" id="wd-wc-block">Block this person</button><button type="button" class="btn-link" id="wd-wc-report">Report a scam</button></div></div></dialog>`
      : ''
  }
  <dialog class="wd-sheet" id="wd-who" aria-labelledby="wd-steeds-t"><header><h2 id="wd-steeds-t">What do you ride?</h2><button type="button" class="wd-round" data-close aria-label="Close">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header>
    <div class="wd-steeds" id="wd-steeds" role="group" aria-labelledby="wd-steeds-t">${[
      ['horse', 'Arabian horse'],
      ['car', 'Sports car'],
      ['copter', 'Helicopter'],
      ['coin', 'Gold coin'],
    ]
      .map(
        ([k, name]) =>
          `<button type="button" data-steed="${k}" aria-pressed="false"><img src="/ride/see-${k}.webp?${SEEN}" alt="" width="320" height="200" loading="lazy" decoding="async"><strong>${name}</strong>${k === 'copter' ? `<small id="wd-copter-p" translate="no">${n0(ITEMS.find((x) => x.k === 'copter').fort)} $${esc(c ? c.symbol : 'FORT')}</small>` : ''}</button>`
      )
      .join('')}</div>
    <h3 class="wd-h" id="wd-who-t">Who are you here?</h3><p class="small muted">${user ? 'The others see you like this when you ride. You can change at any time.' : 'You can change at any time.'}</p><div class="wd-faces" id="wd-faces" role="group" aria-labelledby="wd-who-t">${FOLK.map((k, i) => `<button type="button" data-who="${k}" aria-pressed="false" aria-label="${i + 1}"><img src="/folk/${k}-f.webp" alt="" width="88" height="88" loading="lazy" decoding="async"></button>`).join('')}</div><button type="button" class="btn btn-safe wd-go" id="wd-go">Ride</button></dialog>
  <dialog class="wd-sheet" id="wd-set" aria-labelledby="wd-set-t"><header><h2 id="wd-set-t">The picture</h2><button type="button" class="wd-round" data-close aria-label="Close">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header>
    <fieldset class="seg" id="wd-hour"><legend>Hour</legend>${[
      ['auto', 'Now'],
      ['day', 'Day'],
      ['dusk', 'Sunset'],
      ['night', 'Night'],
    ]
      .map(([k, t], i) => `<label><input type="radio" name="wd-hour" value="${k}"${i ? '' : ' checked'}><span>${t}</span></label>`)
      .join('')}</fieldset>
    <fieldset class="seg" id="wd-level"><legend>Quality</legend>${[
      ['auto', 'Auto'],
      ['0', 'Light'],
      ['1', 'Good'],
      ['2', 'High'],
      ['3', 'Ultra'],
    ]
      .map(([k, t], i) => `<label><input type="radio" name="wd-level" value="${k}"${i ? '' : ' checked'}><span>${t}</span></label>`)
      .join('')}</fieldset><p class="small muted" id="wd-pixels"></p>
    <label class="check"><input type="checkbox" id="wd-sound"><span>Sound of the town</span></label><label class="check"><input type="checkbox" id="wd-names" checked><span>Names of the buildings</span></label><label class="check"><input type="checkbox" id="wd-words" checked><span>Messages of the chat in the sky</span></label><p class="small muted" id="wd-weather"></p>
    <p class="small muted">Computer: drag to turn, wheel to come closer, right button to move, W A S D to ride. The hour is yours, and the clouds follow the price of ETH.</p><p class="small muted"><span>The people, the horse and the car come from free libraries:</span> <a href="/folk/LICENSE.txt" translate="no">Microsoft Rocketbox</a>, <a href="/ride/LICENSE.txt" translate="no">Grab3D, Eric Chadwick / DGG</a></p></dialog>
  ${year ? `<div class="wd-year" id="wd-year" role="status" hidden><span>Happy New Year</span><b translate="no">${year}</b></div>` : ''}
  <div class="wd-load" id="wd-load"><img src="/img/logo.svg" alt="" width="84" height="84"><p class="wd-load-t">Fort City</p>${year ? `<p class="wd-load-y"><span>Happy New Year</span> <b translate="no">${year}</b></p>` : ''}<p id="wd-load-s" role="status">Opening the gates…</p><div class="wd-bar"><i id="wd-bar"></i></div><div class="wd-none" id="wd-none" hidden><p id="wd-no3d">This browser cannot show a picture in 3D. Everything is also in the usual pages.</p><p id="wd-lost" hidden>The town has stopped: this device was short of memory. It can start again with a lighter picture.</p><button class="btn btn-safe" id="wd-again" type="button" hidden>Start again</button><a class="btn btn-safe" href="${user ? '/app/menu' : '/'}">Open the usual pages</a></div></div>
  <div id="wd-glyphs" hidden>${[...new Set(['trade', 'launch', 'sale', 'bet', 'opps', 'vault', 'pocket', 'pact', 'post', 'lock', 'track', 'clean', 'people', 'earn', 'apps', 'sendrecv', 'swap', 'help', 'coin', 'news', 'perps'])].map((k) => glyph(k).replace('<svg', `<svg data-k="${k}"`)).join('')}</div>
</section>`,
    };
  };
  return { page, places, feast };
};
