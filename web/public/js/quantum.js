'use strict';
// "Is your public key already visible?" (/quantum), for anyone. The address goes to our server in the body of a request, never in a link, and what is shared says nothing of it.
// The same words serve the page of a member (quantumapp.js): window.FWQuantum.
(function () {
  const { $, api } = window.FW;
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const one = (n, a, b) => (n === 1 ? a : b);
  const CALM = 'Nothing is urgent. Do not move your money in a hurry, and never because somebody writes to you about it.';
  /** r: the answer of the server -> { look: the colour, title, say, also, next: what to do } */
  function words(r) {
    const evm = r.kind === 'evm';
    const btc = r.kind === 'btc';
    if (r.state === 'shown')
      return {
        look: 'seen',
        title: 'Already visible',
        say: r.first
          ? 'This is the first address of Bitcoin. Its public key is written in the very first block, on 3 January 2009.'
          : btc
            ? one(
                r.signed,
                'Coins have left this address once. Its public key is in that signature, for anybody, and for ever.',
                `Coins have left this address ${r.signed} times. Its public key is in each of these signatures, for anybody, and for ever.`
              )
            : r.quiet
              ? 'This wallet has signed a payment without gas, or an order. Whoever carried it has its public key.'
              : 'This address has already signed. Its public key is in that signature, for anybody, for ever, and it is the same on every network of this family.',
        next: [
          CALM,
          btc
            ? 'For savings, use an address that has never spent, of the kind that starts with bc1q. The day you spend from it, send everything at once.'
            : 'For savings, use an address that has never sent anything. It can receive as often as you like.',
          btc
            ? 'Bitcoin has no date yet for new keys, only drafts. The day there is one, we will say it here.'
            : 'When these networks open their new keys, change yours: that is the real answer. We will say it here.',
        ],
      };
    if (r.state === 'hidden')
      return {
        look: 'calm',
        title: 'Not visible',
        also:
          r.type === 'p2pkh'
            ? 'One exception, which we cannot see: if it mined coins in 2009 or 2010, its key can be visible all the same.'
            : '',
        say: btc
          ? 'Nothing has ever left this address. Only a fingerprint of its key is on the blockchain.'
          : 'This address has never sent anything on the networks that we read. Only a fingerprint of its key is written there.',
        next: [
          'Keep it so: receive as much as you like, and send nothing.',
          'The day you send something, its key becomes visible. Send everything at once then, to another new address.',
          ...(btc ? [] : ['Signing a permission or a message for a site can show it too. Keep this address away from apps.']),
        ],
      };
    if (r.state === 'unsure')
      return {
        look: 'half',
        title: 'Nothing found yet',
        say: 'The networks that answered have seen nothing leave this address. Some did not answer: try again in a minute before you rely on it.',
        next: ['Press the button again in a minute.', CALM],
      };
    if (r.state === 'early')
      return {
        look: 'stop',
        title: 'Do not use this address yet',
        say: 'Addresses that start with bc1z are a project for Bitcoin, and the network does not know them yet. Whatever is sent there can be taken by anybody.',
        next: ['Send nothing to it, whoever gave it to you.', 'For Bitcoin, use an address that starts with bc1q.'],
      };
    if (r.state === 'contract')
      return {
        look: 'none',
        title: 'This address has no key',
        say: 'It is a contract, for example a wallet with several signatures. What counts is the keys of the people who command it: check their addresses.',
        next: ['Paste the address of each person who signs for it.', CALM],
      };
    if (r.state === 'program')
      return {
        look: 'none',
        title: 'This address has no key',
        say: 'It belongs to a program of Solana. Nobody signs with it.',
        next: ['Paste the address of the wallet itself, the one you give to be paid.'],
      };
    if (btc)
      return {
        look: 'seen',
        title: 'Visible since its first day',
        say: 'An address that starts with bc1p contains its own public key. It was made like that.',
        next: [
          CALM,
          'For savings, use an address that starts with bc1q and that has never spent.',
          'Bitcoin has no date yet for new keys, only drafts. The day there is one, we will say it here.',
        ],
      };
    return {
      look: 'seen',
      title: 'Visible since its first day',
      say: 'On Solana, an address is the public key itself. This is true for every wallet there, in every app.',
      next: [
        CALM,
        'Solana prepares a second key for each wallet, with the same address. The day it opens, we will offer it here.',
        'Until then, no app can do better for a wallet on Solana.',
      ],
    };
  }
  /** the networks that answered, each with what left the address there */
  const chips = (r) =>
    (r.nets || []).map((n) => {
      const s = el('span', `qk-net${n.n || n.lent ? ' is-on' : ''}`);
      const b = el('b', '', n.name);
      b.translate = false;
      s.append(b, ' ', el('i', '', (n.n || (n.lent ? 1 : 0)).toLocaleString('en-US')));
      return s;
    });
  const late = (r) => (r.unread && r.unread.length ? `Did not answer this time: ${r.unread.join(', ')}.` : '');
  window.FWQuantum = { words, chips, late, el };

  const form = $('#qk-form');
  if (!form) return;
  const box = $('#qk-address');
  let now = null;
  let turn = 0;
  const oops = (t) => {
    $('#qk-error').textContent = t || '';
  };
  /** words, a key, a key file: a secret never leaves this page, not even towards us */
  const secret = (t) =>
    t.split(/\s+/).length >= 11 ||
    /^(0x)?([0-9a-fA-F]{64}|[0-9a-fA-F]{128})$/.test(t) ||
    (!/^bc1/i.test(t) && /^[1-9A-HJ-NP-Za-km-z]{51,120}$/.test(t)) ||
    /^\[\s*\d{1,3}(\s*,\s*\d{1,3}){20,}/.test(t);
  function draw(r) {
    now = r;
    const w = words(r);
    const card = $('#qk-card');
    card.dataset.look = w.look;
    $('.qk-cap').hidden = ['none', 'stop'].includes(w.look) || r.state === 'unsure';
    $('#qk-title').textContent = w.title;
    $('#qk-say').replaceChildren(el('span', '', w.say), ...(w.also ? [' ', el('span', '', w.also)] : []));
    $('#qk-who').textContent = r.address;
    $('#qk-nets').replaceChildren(...chips(r));
    $('#qk-nets-say').hidden = !(r.nets || []).length;
    $('#qk-unread').textContent = late(r);
    $('#qk-share').closest('div').hidden = $('#qk-share-say').hidden = !['shown', 'hidden', 'always'].includes(r.state);
    $('#qk-next').replaceChildren(...w.next.map((t) => el('li', '', t)));
    $('#qk-cta').hidden = !(r.kind !== 'sol' && ['shown', 'always'].includes(r.state));
    $('#qk-result').hidden = false;
    $('#qk-result').scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
  }
  async function go(text) {
    oops('');
    if (secret(text)) {
      box.value = '';
      oops('Stop: this looks like a secret, not an address. Never paste your key or your words anywhere. Nothing was sent.');
      return;
    }
    if (!text) {
      oops('Paste the public address of a wallet.');
      box.focus();
      return;
    }
    const mine = (turn += 1);
    $('#qk-result').hidden = true;
    $('#qk-wait').hidden = false;
    $('#qk-go').disabled = true;
    try {
      const r = await api('POST', '/api/quantum', { address: text });
      if (mine === turn) {
        $('#qk-wait').hidden = true;
        /* before the page goes down: else what follows moves up, under the bar of the top */ draw(r);
      }
    } catch (e) {
      if (mine === turn) oops(e.message);
    } finally {
      if (mine === turn) {
        $('#qk-wait').hidden = true;
        $('#qk-go').disabled = false;
      }
    }
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    go(box.value.trim());
  });
  $('#qk-share').addEventListener('click', () => {
    const u = new URL('https://x.com/intent/post');
    u.searchParams.set(
      'text',
      now.state === 'hidden'
        ? 'Nobody can read the public key of my wallet yet. That is where an attack by a quantum computer would start. And yours? Free check, no account.'
        : 'The public key of my wallet is already visible. Nothing known today can use it, but that is where an attack by a quantum computer would start. And yours? Free check, no account.'
    );
    u.searchParams.set('url', 'https://www.fortwallet.app/quantum');
    window.open(u.href, '_blank', 'noopener,noreferrer');
  });
  let t = null;
  try {
    t = sessionStorage.getItem('fw-quantum');
    sessionStorage.removeItem('fw-quantum');
  } catch {
    /* nothing kept */
  }
  if (t) {
    box.value = t;
    go(t);
  } // typed on the home page
})();
