'use strict';
// Guide of the site, shown on the home page: one real picture of each place. It opens from its link. A browser that saw it before
// is shown the steps marked new that it never saw. "Skip" closes it for good; "Take the tour" on the home page opens it again, complete.
(function () {
  const KEY = 'fw-tour-seen'; // the steps this browser saw, by name ("1": the guide before 25 Dec 2026). Something new: add a step, marked new
  const on = new Set(
    ((document.querySelector('[data-on]') || {}).dataset || {}).on ? document.querySelector('[data-on]').dataset.on.split(' ') : []
  ); // what this server offers (views/pages.js)
  // the places of the menu, in its order and with its names (views/nav.js): picture, place, title, text, what it needs, new
  const ALL = [
    [
      'wallet',
      'Wallet',
      'Everything you own, on every network',
      'Nine networks in one balance, Solana and Bitcoin included, and more than 40 others in one click. Your gains and losses are one tap away.',
    ],
    [
      'wallets',
      'Wallet',
      'All your wallets in one place',
      'You have other wallets, in MetaMask, Phantom or elsewhere? Bring them with their key, give each one a name, and go from one to the other at the top of the page.',
      '',
      true,
    ],
    [
      'send',
      'Send / Receive',
      'Fort Check before every send',
      'Typos, look-alike addresses, contracts and a live simulation are checked before you sign. Nothing leaves until you approve.',
    ],
    [
      'tweet',
      'Send / Receive',
      'Send crypto with a tweet',
      'Mention @fortwalletapp, an amount and a person. Then confirm in your wallet, or let clear tweets pay by themselves, within your limits and at your own risk.',
      'post',
      true,
    ],
    [
      'claim',
      'Send / Receive',
      'Paid by a tweet? Claim it here',
      'The money waits for the X account they named. Link yours, and claim it. After 30 days, the sender can take it back.',
      'post',
      true,
    ],
    [
      'ask',
      'Send / Receive',
      'Ask for money with a link',
      'A friend owes you 20 dollars, or you share a bill? Send a link or a QR code. They pay in a few presses, from Fort Wallet or any other wallet, and you see who has paid.',
      '',
      true,
    ],
    [
      'pocket',
      'Send / Receive',
      'Money for several wallets, in one pocket',
      'Test version: put money aside, choose who can take some and how much. They take it in one press, without any network fee. Small amounts only.',
      'pocket',
      true,
    ],
    [
      'gasless',
      'Send / Receive',
      'No coin for the network fee? Pay it in dollars',
      'You have USDC or USDG but no ETH: Fort Wallet pays the network for you, and takes the fee in the same dollars, usually a few cents. Everywhere but BNB Chain and Solana.',
      'post',
      true,
    ],
    [
      'receive',
      'Send / Receive',
      'Receive on the right network',
      'Your EVM, Solana and Bitcoin addresses with QR codes, and a clear reminder of which network goes where.',
    ],
    [
      'buy',
      'Buy / Swap',
      'Buy any token by its address',
      'Paste a contract address: Fort Wallet reads the token, tries to sell it before you buy, and marks traps and unverified tokens in red.',
      'trade',
    ],
    [
      'discover',
      'Discover',
      'See what people trade right now',
      'The tokens in demand on each network, after our safety check. This is information, not advice.',
      'trade',
      true,
    ],
    [
      'swap',
      'Buy / Swap',
      'Swap and bridge in one screen',
      'Best routes across exchanges and bridges, with the price, the fees and the minimum you receive. You can also get the coin for the network fees on arrival.',
      'trade',
    ],
    [
      'apps',
      'Connect apps',
      'Use your wallet on other sites',
      'Scan the QR code of a site such as Uniswap, or paste its link. Fort Check explains every request before you sign. On a computer, there is also a browser extension.',
      'apps',
      true,
    ],
    [
      'protect',
      'Protect',
      'Protect your wallet',
      'Save your 12 words, unlock with Face ID, keep large amounts in a Vault with delays and guardians, and stop everything with one button if something looks wrong.',
    ],
    [
      'code',
      'Protect',
      'A second lock, if you want one',
      '6 digits from your phone, the first time a device logs in: a stolen password is then not enough. It is free, and the choice is yours.',
      '',
      true,
    ],
    [
      'alerts',
      'Alerts',
      'A message when it matters',
      on.has('post')
        ? 'A price is reached, a bridge arrives, a tweet waits for your confirmation: you know it at once, in your browser or on Telegram.'
        : 'A price is reached or a bridge arrives: you know it at once, in your browser or on Telegram.',
      'trade',
      true,
    ],
    [
      'history',
      'More',
      'Everything that moved, in one list',
      'What you received, sent and swapped, with names and the value in dollars that day. One press makes the file for your taxes.',
      '',
      true,
    ],
    [
      'find',
      'More',
      'Where is my money?',
      'Paste a transaction number, or search your address on about 60 networks: Fort Wallet says where the money is, in plain words.',
      '',
      true,
    ],
    [
      'more',
      'More',
      'Not sure where to go?',
      'Everything Fort Wallet can do is on this page, by need, with a search box. The site speaks English, Chinese, Spanish and Italian.',
    ],
  ].filter((x) => !x[4] || on.has(x[4]));
  let STEPS = ALL;
  let seen = null;
  try {
    seen = localStorage.getItem(KEY);
  } catch {
    /* private mode: show it */
  }
  const known = new Set((seen || '').split(','));
  const news = ALL.filter((x) => x[5] && !known.has(x[0]));
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  let box = null;
  let i = 0;
  let back = null;

  const done = () => {
    try {
      localStorage.setItem(KEY, [...new Set([...known, ...ALL.map((x) => x[0])])].filter(Boolean).join(','));
    } catch {
      /* private mode */
    }
  };
  function close() {
    done();
    if (box) {
      box.remove();
      box = null;
      document.removeEventListener('keydown', keys);
      document.body.classList.remove('tour-open');
    }
    if (back && back.focus) back.focus();
  }
  function keys(e) {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') go(i + 1);
    else if (e.key === 'ArrowLeft') go(i - 1);
  }
  function go(n) {
    if (n < 0 || n >= STEPS.length) return;
    i = n;
    const [img, menu, title, text, , fresh] = STEPS[i];
    box.querySelector('.tour-step').textContent = `${menu} \u00b7 ${i + 1} of ${STEPS.length}`;
    box.querySelector('.tour-new').hidden = !fresh;
    const pic = box.querySelector('.tour-img');
    pic.src = `/img/tour/${img}.webp`;
    pic.alt = `Screenshot of the ${menu} page`;
    box.querySelector('.tour-title').textContent = title;
    box.querySelector('.tour-text').textContent = text;
    box.querySelectorAll('.tour-dot').forEach((d, k) => d.setAttribute('aria-current', k === i ? 'step' : 'false'));
    box.querySelector('.tour-prev').disabled = i === 0;
    const last = i === STEPS.length - 1;
    box.querySelector('.tour-next').hidden = last;
    box.querySelector('.tour-end').hidden = !last;
    if (STEPS[i + 1]) {
      const pre = new Image();
      pre.src = `/img/tour/${STEPS[i + 1][0]}.webp`;
    }
  }
  function open(onlyNew) {
    if (box) return;
    STEPS = onlyNew === true ? news : ALL;
    back = document.activeElement;
    box = el('div', 'tour');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'tour-title');
    const card = el('div', 'tour-card');
    const head = el('div', 'tour-head');
    const where = el('span', 'tour-where');
    where.append(el('span', 'tour-step'), el('span', 'stamp tour-new', 'New'));
    head.append(where);
    const skip = el('button', 'tour-skip', 'Skip the tour');
    skip.type = 'button';
    skip.addEventListener('click', close);
    head.append(skip);
    const fig = el('figure', 'tour-fig');
    const pic = el('img', 'tour-img');
    pic.width = 1120;
    pic.height = 700;
    pic.decoding = 'async';
    fig.append(pic);
    const t = el('h2', 'tour-title');
    t.id = 'tour-title';
    const p = el('p', 'tour-text');
    const foot = el('div', 'tour-foot');
    const dots = el('div', 'tour-dots');
    STEPS.forEach((s, k) => {
      const d = el('button', 'tour-dot');
      d.type = 'button';
      d.setAttribute('aria-label', `${s[1]} (step ${k + 1})`);
      d.addEventListener('click', () => go(k));
      dots.append(d);
    });
    const prev = el('button', 'btn btn-neutral btn-sm tour-prev', 'Back');
    prev.type = 'button';
    prev.addEventListener('click', () => go(i - 1));
    const next = el('button', 'btn btn-safe btn-sm tour-next', 'Next');
    next.type = 'button';
    next.addEventListener('click', () => go(i + 1));
    const end = el('div', 'tour-end');
    end.hidden = true;
    const mine = on.has('user');
    const start = el('a', 'btn btn-safe btn-sm', mine ? 'My wallet' : 'Open an account');
    start.href = mine ? '/app' : '/signup';
    start.addEventListener('click', done);
    const shut = el('button', 'btn btn-neutral btn-sm', 'Close');
    shut.type = 'button';
    shut.addEventListener('click', close);
    end.append(shut, start);
    const btns = el('div', 'tour-btns');
    btns.append(prev, next, end);
    foot.append(dots, btns);
    card.append(head, fig, t, p, foot);
    box.append(card);
    box.addEventListener('click', (e) => {
      if (e.target === box) close();
    });
    document.body.append(box);
    document.body.classList.add('tour-open');
    document.addEventListener('keydown', keys);
    go(0);
    next.focus();
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-action=tour]');
    if (t) {
      e.preventDefault();
      open();
    }
  });
  if (seen && news.length) setTimeout(() => open(true), 500); // a new visitor reads the page first: the guide waits behind its link
  window.FWTour = { open, close };
})();
