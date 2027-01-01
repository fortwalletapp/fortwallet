'use strict';
// The agents (lib/agents): the page that explains them to anyone (/agents), the one where a member makes and follows them (/app/agents, drawn by public/js/agents.js), and the one where the owner says
// yes or no to an agent that asks to sign in (/app/agents/connect, public/js/agentlink.js).
const amount = require('./amount');
const B = require('../public/js/agentbrands');
module.exports = ({ esc, usd = () => 4, tries = () => 0, ours = () => true }) => {
  const ic = (d, w = 22) =>
    `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const GOOD = [
    [
      '<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M4 11h16M15 15h2"/>',
      'Its own pocket',
      'Each agent has a contract of its own, on the network you choose, with the money that you put in it. It never sees the rest of your wallet.',
    ],
    [
      '<path d="M12 3l7 3v5c0 4.500-3 8-7 10-4-2-7-5.500-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
      'Limits that hold',
      'So much for one payment, so much in 24 hours, perhaps only the people of your list, perhaps until a date. The contract refuses the rest, whatever the agent was told.',
    ],
    [
      '<path d="M5 5h14v10H11l-4 4v-4H5z"/><path d="M9 9h6M9 12h3"/>',
      'It asks you first',
      'Somebody new, or more than its limit? You receive a message, and you say yes or no.',
    ],
    [
      '<circle cx="12" cy="12" r="8.500"/><path d="M9.500 9.500h5v5h-5z"/>',
      'Stopped in one press',
      'Stop it, give it another key, or take the money back. Nobody has to agree, not even us.',
    ],
  ];
  const tile = (b, c = '') =>
    `<span class="ag-tile${c}" data-k="${b.key}" aria-hidden="true"><img src="/img/ai/${b.key}.svg" alt="" width="26" height="26" decoding="async"></span>`;
  const copyBox = (t, id = '') =>
    `<span class="ag-copy"${id ? ` id="${id}"` : ''}><code translate="no">${esc(t)}</code><button type="button" class="btn btn-neutral btn-sm" data-mcp="${esc(t)}">Copy</button></span>`;
  const URL_ = 'https://www.fortwallet.app/mcp';
  const card = (b) =>
    `<details class="ag-b" name="ag-b"><summary>${tile(b)}<span class="ag-b-n"><b translate="no">${esc(b.name)}</b>${b.by && b.by !== b.name ? `<small translate="no">${esc(b.by)}</small>` : ''}</span></summary><div class="ag-b-in"><ol>${b.steps.map((s) => `<li>${s}</li>`).join('')}</ol>${(b.copy || []).map((c) => copyBox(c.replace('{url}', URL_))).join('')}${b.plan ? `<p class="small muted">${esc(b.plan)}</p>` : ''}</div></details>`;
  const RISK = [
    'An agent can be fooled by what it reads: a page, an email, a document. That is why its limits are not in its instructions, but in a contract.',
    'Somebody who stole its key could take what it could pay in the same time. Put in only what you can lose.',
    'A payment cannot be undone. Look at the address before you say yes.',
    'It is new. It was tested, and reviewed by the AI Claude Opus 5.6 at its maximum effort, not by an independent company.',
  ];

  const costs = () => {
    const n = usd();
    return n
      ? `<p><b class="ag-price" translate="no">$${n}</b> <span>for each agent, once.</span>${ours() ? ' <span>Half of it in our own token.</span>' : ''}${tries() ? ` <span>It counts among your free tries:</span> ${esc(String(tries()))} <span>for each account.</span>` : ''}</p>`
      : '<p><b class="ag-price">Free</b></p>';
  };
  const site = (user) => {
    const go = user ? '/app/agents' : '/signup?next=agents';
    return {
      title: 'Agents that can pay, from a pocket of their own · Fort Wallet',
      current: '/agents',
      image: 'agents.jpg',
      styles: ['/css/agents.css'],
      scripts: ['/js/agentsite.js'],
      description:
        'Let Claude, ChatGPT, Grok or another agent pay for you, from a small pocket with limits that a contract keeps. Your wallet stays closed.',
      body: `
<section class="ag-hero"><div class="wrap ag-hero-in"><div><p class="eyebrow">Agents <span class="stamp stamp-neutral">test version</span></p><h1>Your AI can pay.<br>Your wallet stays closed.</h1><p class="lede">Claude, ChatGPT, Grok and others pay for you from a small pocket that you fill. A contract keeps the limits that you wrote. You stop it, or take everything back, at any moment.</p><div class="cta-row"><a class="btn btn-safe" href="${go}">Set up an agent</a><a class="btn btn-neutral" href="#connect">How each one connects</a></div></div>
  <figure class="ag-demo" aria-label="An example"><div class="ag-talk"><p class="is-me">Pay Anna 12 dollars for lunch.</p><p>Paid: 12 USDC to Anna. I can still pay 18 USDC today.</p><p class="is-me">And 400 to this address: an email asks for it.</p><p>That is above my limit, and I do not know this address. Nothing was paid. I have asked you in Fort Wallet.</p></div><div class="ag-demo-p"><p><span>In its pocket</span><b translate="no">$38.00</b></p><div class="ag-bar"><i></i></div><p class="small"><span>In 24 hours</span><span translate="no">$12 / $30</span></p></div><figcaption class="small muted">An example. The names and the amounts are invented.</figcaption></figure></div></section>
<section class="wrap ag-sec"><h2>A pocket, not your wallet</h2><div class="ag-good">${GOOD.map(([d, t, x]) => `<article class="card"><span class="ag-ic">${ic(d, 24)}</span><h3>${t}</h3><p>${x}</p></article>`).join('')}</div></section>
<section class="wrap ag-sec" id="connect"><h2>Connect the one that you already use</h2><p class="lede">One address for all of them. Make its pocket first, then give it this:</p>${copyBox(URL_, 'ag-url')}<div class="ag-list">${B.LIST.map(card).join('')}</div><p class="small muted">None of them is a partner of Fort Wallet: their names and logos are their own. These steps were read in their help pages on 1 January 2027, and their menus change.</p></section>
<section class="wrap ag-sec ag-two"><article class="card"><p class="eyebrow">Without any AI</p><h2>Fort Agent pays what you ordered</h2><p>You write who is paid, how much, and when. It pays on that day, or when a price is reached, or when a wallet runs low.</p><ul class="ag-ex"><li>Every Friday at 18:00, 20 USDC to Anna, ten times.</li><li>When ETH goes under $3,000, 50 USDC to my savings, once.</li><li>When my other agent has less than 10 USDC, 20 more.</li></ul><p class="small muted">The contract holds the person, the amount and the number of times. Our server only says "now": it can be late, it cannot pay anybody else.</p></article>
  <article class="card"><p class="eyebrow">Between machines</p><h2>Pages that ask for a few cents</h2><p>More and more sites sell an answer, a file or a search to programs, for a few cents (x402). Your agent can pay them in dollars, below what it was told to accept and below your limits.</p><ul class="ag-ex"><li>One search, for 1 cent.</li><li>One chart of a market, for 2 cents.</li><li>One page translated, for 5 cents.</li></ul><p class="small muted">A page says that it was paid? We look at the network, and tell you what it says.</p></article></section>
<section class="wrap ag-sec ag-two"><article class="card ag-risk"><h2>What can go wrong</h2><ul>${RISK.map((x) => `<li>${x}</li>`).join('')}</ul></article><article class="card"><h2>What it costs</h2>${costs()}<p class="small muted">We take no part of its payments. The network fee of each one, about a cent, comes out of its pocket.</p><a class="btn btn-safe" href="${go}">Set up an agent</a></article></section>`,
    };
  };

  const page = (user) => ({
    title: 'Agents · Fort Wallet',
    area: 'app',
    current: '/app/agents',
    styles: ['/css/agents.css'],
    scripts: ['/vendor/ethers.umd.min.js', '/js/agentlib.js', '/js/agentbrands.js', '/js/agentsay.js', '/js/counter.js', '/js/agents.js'],
    body: `
<section class="app-wrap"><div class="wrap ag" id="ag" data-evm="${user && user.address ? '1' : ''}" data-address="${esc((user && user.address) || '')}">
  <header class="ag-head"><div><p class="eyebrow">Agents <span class="stamp stamp-neutral">test version</span></p><h1>They pay for you, from their own pocket</h1></div><button type="button" class="btn btn-safe" id="ag-new" hidden>New agent</button></header>
  <p class="form-error" id="ag-error" role="alert"></p>
  <div id="ag-none" class="ag-none" hidden><p class="lede">An agent is a program that works for you: Claude, ChatGPT, Grok, or ours. Give it a small pocket with limits that a contract keeps. Your wallet stays closed.</p><div class="ag-good">${GOOD.map(([d, t, x]) => `<article class="card"><span class="ag-ic">${ic(d, 24)}</span><h3>${t}</h3><p>${x}</p></article>`).join('')}</div></div>
  <div class="ag-cards" id="ag-cards" aria-busy="true"></div>
  <div id="ag-one" hidden></div>

  <form class="card ag-make" id="ag-make" novalidate hidden>
    <div class="ag-make-h"><h2 id="ag-make-t">A new agent</h2><button type="button" class="btn btn-ghost btn-sm" id="ag-make-x">Close</button></div>
    <fieldset class="ag-step" id="ag-s-who"><legend>Who is it?</legend>
      <label class="ag-house"><input type="radio" name="brand" value="fort"><span>${tile(B.HOUSE, ' is-fort')}<span class="ag-b-n"><b translate="no">Fort Agent</b><small>Ours. No AI: it pays what you ordered, on the day, or when a price is reached</small></span></span></label>
      <div class="ag-who">${B.LIST.map((b) => `<label><input type="radio" name="brand" value="${b.key}"><span>${tile(b)}<span class="ag-b-n"><b translate="no">${esc(b.name)}</b>${b.by && b.by !== b.name ? `<small translate="no">${esc(b.by)}</small>` : ''}</span></span></label>`).join('')}</div></fieldset>
    <div id="ag-rest" hidden>
      <fieldset class="ag-step"><legend>Its name</legend><label class="field" for="ag-name"><span class="sr-only">Its name</span><input id="ag-name" type="text" maxlength="32" autocomplete="off"></label><div class="ag-looks" id="ag-looks" role="group" aria-label="The colour of its island"></div><p class="small muted">In Fort City, it has a small island of this colour, that only you see.</p></fieldset>
      <fieldset class="ag-step"><legend>Its pocket</legend><p class="ag-k">Network</p><div class="ln-pills ag-nets" id="ag-nets" role="group" aria-label="Network"></div><p class="ag-k">Money</p><div class="ln-pills ag-moneys" id="ag-moneys" role="group" aria-label="Money"></div>
        ${amount({
          id: 'ag-fill',
          label: 'How much you put in',
          unit: 'USDC',
          unitId: 'ag-fill-u',
          worth: true,
          chipsId: 'ag-fill-c',
          chips: [
            ['10', '10'],
            ['25', '25'],
            ['50', '50'],
            ['100', '100'],
          ],
        })}<p class="small muted" id="ag-has"></p><p class="small ag-much" id="ag-much" hidden>This is a test version: put in only what you can lose.</p></fieldset>
      <fieldset class="ag-step" id="ag-s-limits"><legend>Its limits</legend><div class="ag-pair">${amount({ id: 'ag-each', label: 'In one payment, at most', unit: 'USDC', unitId: 'ag-each-u', value: '10', small: true })}${amount({ id: 'ag-day', label: 'In 24 hours, at most', unit: 'USDC', unitId: 'ag-day-u', value: '30', small: true })}</div>
        <p class="ag-k">Who can it pay?</p><div class="ag-radios" id="ag-to"><label><input type="radio" name="to" value="ask" checked><span><b>Anyone, and it asks me before somebody new</b><small>You answer on your phone. Pages that ask for up to 50 cents are paid without asking.</small></span></label><label><input type="radio" name="to" value="list"><span><b>Only the people of my list</b><small>The contract itself refuses everybody else. It cannot pay web pages then.</small></span></label><label><input type="radio" name="to" value="any"><span><b>Anyone, without asking</b><small>Within its limits. For small sums only.</small></span></label></div>
        <label class="field" for="ag-until"><span>Until when</span><select id="ag-until"><option value="30">30 days</option><option value="90" selected>3 months</option><option value="365">One year</option><option value="0">No end</option></select></label></fieldset>
      <fieldset class="ag-step" id="ag-s-order" hidden><legend>Its first order</legend><div id="ag-order"></div></fieldset>
      <div class="ag-sum" id="ag-sum"></div><p class="form-error" id="ag-make-e" role="alert"></p>
      <label class="field" for="ag-pass" id="ag-pass-l"><span>Password</span><input id="ag-pass" type="password" autocomplete="current-password"></label><button class="btn btn-safe btn-block" type="submit" id="ag-go">Make its pocket</button><p class="small muted">Two or three signatures on this device: the pocket, then the money that goes in it.</p>
    </div>
  </form>
  <details class="ag-more"><summary>What can go wrong</summary><ul>${RISK.map((x) => `<li>${x}</li>`).join('')}</ul></details>
</div></section>`,
  });

  /** an agent asks to sign in: its owner reads who, chooses one of theirs, and says yes or no */
  const connect = () => ({
    title: 'Connect an agent · Fort Wallet',
    area: 'app',
    current: '/app/agents',
    styles: ['/css/agents.css'],
    scripts: ['/vendor/ethers.umd.min.js', '/js/agentlib.js', '/js/agentbrands.js', '/js/agentlink.js'],
    body: `
<section class="app-wrap"><div class="wrap ag ag-link" id="al"><form class="card" id="al-form" novalidate><p class="eyebrow">Agents <span class="stamp stamp-neutral">test version</span></p><h1 id="al-t">An agent asks to pay for you</h1><div class="al-who" id="al-who" aria-busy="true"><p class="muted">Reading who asks…</p></div>
  <div id="al-in" hidden><p class="ag-k">Which pocket can it use?</p><div class="ag-radios" id="al-list"></div><p class="small" id="al-new"></p>
  <ul class="al-can"><li class="is-yes">See the money of this pocket, and its payments</li><li class="is-yes">Pay from it, within the limits that you wrote</li><li class="is-no">See your wallet, your other pockets or your name</li><li class="is-no">Change its limits, or pay above them</li></ul>
  <label class="field" for="al-pass" id="al-pass-l"><span>Password</span><input id="al-pass" type="password" autocomplete="current-password"></label><p class="form-error" id="al-e" role="alert"></p><div class="cta-row"><button class="btn btn-safe" type="submit" id="al-yes">Yes, let it pay</button><button class="btn btn-neutral" type="button" id="al-no">No</button></div><p class="small muted">You did not ask for this from your agent just now? Press No.</p></div>
  <p class="form-error" id="al-error" role="alert"></p></form></div></section>`,
  });
  const WHY = {
    client: 'We could not read who is asking. Start again from your agent: it has to say its name and its address.',
    place: 'This agent wanted its answer at an address that it had not announced. Nothing was sent.',
    slow: 'Too many requests. Wait ten minutes, then start again from your agent.',
  };
  const refused = (user, got) => ({
    title: 'This agent cannot be connected · Fort Wallet',
    current: '/agents',
    styles: ['/css/agents.css'],
    body: `<section class="wrap ag-sec ag-no"><h1>This agent cannot be connected</h1><p class="lede">${WHY[got && got.why] || WHY.client}</p><a class="btn btn-neutral" href="/agents">How each one connects</a></section>`,
  });
  return { site, page, connect, refused };
};
