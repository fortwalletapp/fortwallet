'use strict';
// The three quests, on the page "Claim" (lib/quests.js). What one wins is a pass like the one of a chest: js/gifts.js, just above, takes it to the wallet.
(function () {
  const FW = window.FW;
  const { $, api } = FW;
  const box = $('#qs');
  if (!box) return;
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const raw = (t, c, x) => {
    const e = el(t, c, x);
    e.translate = false;
    return e;
  };
  const n0 = (x) => Number(x).toLocaleString('en-US');
  let D = null;
  const LOGO = { git: 'github', tg: 'telegram', x: 'x' };
  /* the real ones, as on the home page: one knows where one goes */ const pic = (k) => {
    const i = el('img');
    i.src = `/img/links/${LOGO[k]}.svg`;
    i.alt = '';
    i.width = 26;
    i.height = 26;
    const w = el('span', 'qs-i');
    w.append(i);
    return w;
  };
  const NAME = { git: 'See where our contracts live', tg: 'Join the group on Telegram', x: 'Link your X account' };
  const link = (text, href) => {
    const a = el('a', 'btn btn-neutral btn-sm', text);
    a.href = href;
    if (/^https/.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    return a;
  };
  const OVER = {
    gone: 'Every gift of this quest was given. Thank you to everybody.',
    place: 'This quest was already done from this internet connection.',
    who: 'This account already did this quest, for another wallet.',
    held: 'Done. Your gift waits for you, higher on this page.',
    done: 'Done',
  };
  function row(x) {
    const li = el('li', `qs-r is-${x.state}`);
    li.dataset.k = x.k;
    const t = el('div', 'qs-t');
    const top = el('p', 'qs-n');
    top.append(el('strong', '', NAME[x.k]), ' ', raw('span', 'qs-g', `${n0(x.gives)} $FORT`));
    t.append(top);
    const err = el('p', 'form-error');
    err.setAttribute('role', 'alert');
    const acts = el('div', 'qs-a');
    const ask = (label, body = () => ({})) => {
      const b = el('button', 'btn btn-safe btn-sm', label);
      b.type = 'button';
      b.addEventListener('click', async () => {
        err.textContent = '';
        b.disabled = true;
        try {
          D = await api('POST', `/api/quests/${x.k}`, body());
          draw();
          document.dispatchEvent(new Event('fw-gift'));
          $('#gf-wait').scrollIntoView({ block: 'start', behavior: 'smooth' });
        } catch (e) {
          err.textContent = e.message;
          b.disabled = false;
        }
      });
      return b;
    };
    if (OVER[x.state]) {
      t.append(el('p', 'small muted', OVER[x.state]));
      li.append(pic(x.k), t);
      return li;
    }
    if (x.k === 'git') {
      const p = el('p', 'small muted');
      p.append(
        el('span', '', 'Our code is public, and so is the list of our contracts. Open it, look for the line'),
        ' ',
        raw('b', '', x.name),
        el('span', '', ', and write the last four characters of its address.')
      );
      const l = el('label', 'sr-only', 'The last four characters');
      const i = el('input', 'mono');
      i.type = 'text';
      i.maxLength = 8;
      i.size = 6;
      i.autocomplete = 'off';
      i.autocapitalize = 'off';
      i.spellcheck = false;
      i.id = 'qs-four';
      i.placeholder = 'a1b2';
      l.htmlFor = i.id;
      acts.append(
        link('Open the page', x.page),
        l,
        i,
        ask('Check', () => ({ answer: i.value }))
      );
      t.append(p);
    }
    if (x.k === 'tg') {
      t.append(
        el(
          'p',
          'small muted',
          'The news of Fort Wallet, and the people who use it. Link your Telegram account first, so that our bot knows that it is you.'
        )
      );
      if (!x.linked) {
        const b = el('button', 'btn btn-neutral btn-sm', 'Link Telegram');
        b.type = 'button';
        b.addEventListener('click', async () => {
          err.textContent = '';
          b.disabled = true;
          try {
            const { url } = await api('POST', '/api/telegram/link', {});
            const a = link('Open Telegram and press Start', url);
            a.classList.replace('btn-neutral', 'btn-safe');
            b.replaceWith(a); /* a second press: telephones stop a window that opens by itself after an answer */
          } catch (e) {
            err.textContent = e.message;
            b.disabled = false;
          }
        });
        acts.append(b);
      }
      acts.append(link('Open the group', x.group), ask('I am in'));
    }
    if (x.k === 'x') {
      const p = el('p', 'small muted');
      if (x.linked) p.append(el('span', '', 'Linked:'), ' ', raw('b', '', `@${x.handle}`));
      else
        p.append(
          el('span', '', 'You can then send money with a tweet, within the limits that you choose. Nothing is ever posted in your name.')
        );
      acts.append(
        ...(x.linked ? [] : [link('Link my account', '/app/x')]),
        ask('Check'),
        link('Follow us, if you like', 'https://x.com/intent/follow?screen_name=fortwalletapp')
      );
      t.append(p);
    }
    t.append(acts, err);
    if (x.state === 'op') for (const b of acts.querySelectorAll('.btn-safe')) b.disabled = true;
    li.append(pic(x.k), t);
    return li;
  }
  function draw() {
    box.hidden = !D || !D.on || !D.list.length || D.list.every((x) => x.state === 'off');
    if (box.hidden) return;
    $('#qs-op').hidden = !D.list.some((x) => x.state === 'op');
    $('#qs-l').replaceChildren(...D.list.filter((x) => x.state !== 'off').map(row));
  }
  async function load() {
    try {
      D = await api('GET', '/api/quests');
      draw();
    } catch {
      /* the rest of the page goes on */
    }
  }
  load();
  /* one comes back from Telegram, from X or from GitHub: what changed there is seen here */ let at = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - at > 4000 && !(document.activeElement && document.activeElement.id === 'qs-four')) {
      at = Date.now();
      load();
    }
  });
})();
