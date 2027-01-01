'use strict';
// The wallet in use, at the top of every page of the account, and the others one press away (lib/wallets.js). A page keeps the wallet it was opened with:
// choosing another one opens the page again with it, and the other tabs only say so.
(function () {
  const FW = window.FW;
  const { $, api } = FW;
  const PAGE = document.documentElement.dataset.wallet;
  const pill = $('#w-pill');
  if (!PAGE || !pill) return;
  const menu = $('#w-menu');
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const nameOf = (w) => w.name || (w.id === 'main' ? 'Main' : `Imported wallet ${w.no}`);
  const first = (w) => w.address || w.solAddress || w.btcAddress || '';
  const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
  /** a name someone typed is shown as it is; the others are translated */
  const label = (w, tag = 'strong', cls = '') => {
    const e = el(tag, cls, nameOf(w));
    if (w.name) e.translate = false;
    return e;
  };
  const where = (w) =>
    w.kind === 'evm' ? 'Ethereum-type networks' : w.kind === 'sol' ? 'Solana' : w.kind === 'btc' ? 'Bitcoin' : 'Every network';
  const fits = { evm: (w) => !!w.address, main: (w) => w.id === 'main', swap: (w) => !!(w.address || w.solAddress) };
  const picture = (w, size) => {
    const i = el('img', 'ident');
    i.alt = '';
    i.width = i.height = size;
    FW.identicon(first(w), size).then((u) => {
      i.src = u;
    });
    return i;
  };
  let tabs = null;
  try {
    tabs = new BroadcastChannel('fw-wallet');
  } catch {
    /* old browser */
  }

  const list = api('GET', '/api/wallets');
  const now = list.then((r) => r.wallets.find((w) => w.id === PAGE) || r.wallets[0]);
  /** another wallet from now on, on this device. to: the page to open (this one, unless said otherwise) */
  async function use(id, to) {
    await api('POST', '/api/wallets/use', { id });
    if (tabs) tabs.postMessage(id);
    if (to) {
      location.href = to;
      return;
    }
    const u = new URL(location.href);
    if (u.searchParams.has('w')) {
      u.searchParams.delete('w');
      location.replace(u.href);
    } else location.reload();
  }
  const close = () => {
    menu.hidden = true;
    pill.setAttribute('aria-expanded', 'false');
  };
  function line(w, on) {
    const b = el('button', `w-line${on ? ' on' : ''}`);
    b.type = 'button';
    const t = el('span', 'w-who');
    t.append(label(w), el('span', 'mono', short(first(w))), el('span', 'small muted', where(w)));
    b.append(picture(w, 32), t);
    if (on) {
      b.setAttribute('aria-current', 'true');
      b.append(el('span', 'stamp stamp-safe', 'In use'));
    }
    b.addEventListener('click', async () => {
      if (on) {
        close();
        return;
      }
      b.disabled = true;
      try {
        await use(w.id);
      } catch (x) {
        FW.toast(x.message);
        b.disabled = false;
      }
    });
    return b;
  }
  function draw(r) {
    const w = r.wallets.find((x) => x.id === PAGE) || r.wallets[0];
    const n = $('#w-name');
    n.textContent = nameOf(w);
    n.translate = !w.name;
    $('#w-addr').textContent = short(first(w));
    FW.identicon(first(w), 28).then((u) => {
      $('#w-ident').src = u;
    });
    pill.hidden = false;
    if (w.reserve) {
      const p = el('p', 'w-keep', 'Your reserve address. Whatever you sign with it makes its key visible.');
      $('#w-bar').append(p);
    }
    $('#w-bar').dataset.ready = w.id;
    const more = (href, text) => {
      const a = el('a', 'w-more', text);
      a.href = href;
      return a;
    };
    menu.replaceChildren(
      ...r.wallets.map((x) => line(x, x.id === w.id)),
      more('/app/wallets#import', '+ Import a wallet'),
      ...(r.wallets.length > 1 ? [more('/app/wallets', 'Names, keys, removal')] : [])
    );
    const other = $('#nw-list');
    if (other) {
      const l = r.wallets.filter((x) => fits[other.dataset.need](x));
      other.replaceChildren(
        ...l.map((x) => {
          const li = el('li');
          const b = line(x, false);
          b.append(el('span', 'btn btn-safe btn-sm', 'Use this one'));
          li.append(b);
          return li;
        })
      );
    }
    // inside the browser extension: its own header follows the wallet chosen here
    if (document.documentElement.classList.contains('embed')) window.parent.postMessage({ fw: 'wallet', id: r.chosen }, '*');
  }
  pill.addEventListener('click', () => {
    const open = menu.hidden;
    menu.hidden = !open;
    pill.setAttribute('aria-expanded', String(open));
    if (open) {
      const f = menu.querySelector('button, a');
      if (f) f.focus({ preventScroll: true });
    }
  });
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !(e.target.closest && e.target.closest('.w-box'))) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) {
      close();
      pill.focus();
    }
  });
  if (tabs)
    tabs.onmessage = (e) =>
      list
        .then((r) => {
          // another wallet was chosen in another tab: this page goes on with its own, and says it
          const w = r.wallets.find((x) => x.id === e.data);
          const box = $('#w-other');
          if (e.data === PAGE) {
            box.hidden = true;
            return;
          }
          const b = el('button', 'sw-link', w ? 'Show it here too' : 'Open this page again');
          b.type = 'button';
          b.addEventListener('click', () => location.reload());
          box.replaceChildren(
            el(
              'span',
              '',
              w ? 'You chose another wallet in another tab. This page still shows this one.' : 'Your wallets changed in another tab.'
            ),
            document.createTextNode(' '),
            b
          );
          box.hidden = false;
        })
        .catch(() => {});
  list.then(draw).catch(() => {});
  window.FWWallets = {
    list,
    now,
    use,
    nameOf,
    label,
    first,
    short,
    where,
    picture,
    el,
    told: () => {
      if (tabs) tabs.postMessage('');
    },
  };
})();
