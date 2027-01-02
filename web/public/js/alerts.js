'use strict';
(function () {
  const FW = window.FW;
  const { $, api } = FW;
  let nets = [];
  let cfg = null;
  const want = new URLSearchParams(location.search);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const OTHER = 'other';
  const net = () => nets.find((c) => String(c.id) === $('#al-net').value);
  const coin = (c) => (c.id === 501 ? '11111111111111111111111111111111' : '0x0000000000000000000000000000000000000000');
  let held = null;
  const holdings = () => {
    held =
      held ||
      api('GET', '/api/portfolio?quick=1')
        .then((p) => p.chains)
        .catch(() => []);
    return held;
  };

  async function fillTokens() {
    const c = net();
    if (!c) return;
    const row = (await holdings()).find((x) => x.chainId === c.id);
    if (net() !== c) return;
    const list = [[coin(c), c.symbol]];
    const add = (t, s) => {
      if (t && s && !list.some(([x]) => x.toLowerCase() === t.toLowerCase())) list.push([t, s]);
    };
    for (const a of (row && row.assets) || []) if (a.token && a.balance && a.balance !== '0') add(a.token, a.symbol);
    for (const t of c.tokens || []) add(t.address || t.mint, t.symbol);
    $('#al-token').replaceChildren(
      ...list.map(([t, s]) => {
        const o = el('option', '', s);
        o.value = t;
        o.setAttribute('translate', 'no');
        return o;
      }),
      Object.assign(el('option', '', 'Another token: paste its address'), { value: OTHER })
    );
    const ca = want.get('ca');
    if (ca && String(c.id) === want.get('chain')) {
      const f = list.find(([t]) => t.toLowerCase() === ca.toLowerCase());
      $('#al-token').value = f ? f[0] : OTHER;
      if (!f) $('#al-ca').value = ca;
    }
    $('#al-token').dispatchEvent(new Event('change'));
  }
  function drawKind() {
    const p = $('#al-kind').value === 'price';
    $('#al-unit').textContent = p ? 'Price in dollars' : 'How much';
    $('#alert-form .amt-sign').hidden = !p;
    $('#alert-form .amt-unit').hidden = p;
    if (p && $('#al-value').value === '20') $('#al-value').value = '';
  }

  async function draw() {
    cfg = await api('GET', '/api/alerts');
    const name = (id) => (nets.find((c) => c.id === id) || {}).name || '';
    $('#alerts').replaceChildren(
      ...(cfg.alerts.length
        ? cfg.alerts.map((a) => {
            const li = el('li');
            const d = el('div');
            const s = el('strong', '', a.symbol);
            s.setAttribute('translate', 'no');
            d.append(
              s,
              el('p', '', a.side === 'above' ? `When it goes up to ${FW.price(a.target)}` : `When it goes down to ${FW.price(a.target)}`)
            );
            d.append(
              el(
                'p',
                'small muted',
                a.active ? `Waiting · on ${name(a.chainId)} · it was ${FW.price(a.start)}` : `Reached on ${when(a.firedAt)}`
              )
            );
            const b = el('div', 'note-btns');
            if (!a.active) {
              const g = el('button', 'btn btn-neutral btn-sm', 'Switch on again');
              g.type = 'button';
              g.addEventListener('click', async () => {
                await api('POST', '/api/alerts/again', { id: a.id });
                draw();
              });
              b.append(g);
            }
            const x = el('button', 'btn btn-danger btn-sm', 'Delete');
            x.type = 'button';
            x.addEventListener('click', async () => {
              await api('POST', '/api/alerts/delete', { id: a.id });
              draw();
            });
            b.append(x);
            li.append(d, b);
            return li;
          })
        : [el('li', 'muted', 'No price alert yet.')])
    );
    $('#tg-row').hidden = !cfg.telegram.on;
    $('#tg-state').textContent = cfg.telegram.linked
      ? 'Linked. Your alerts arrive there too.'
      : 'Our bot only sends you messages. It never asks for your password or your 12 words.';
    $('#tg-btn').textContent = cfg.telegram.linked ? 'Unlink' : 'Link Telegram';
  }
  async function notes() {
    const r = await api('GET', '/api/notices');
    $('#notes').replaceChildren(
      ...(r.notices.length
        ? r.notices.map((n) => {
            const li = el('li', n.read ? '' : 'note-new');
            const d = el('div');
            const p = el('p', '', n.text);
            p.setAttribute('translate', 'no');
            d.append(p, el('p', 'small muted', when(n.at)));
            li.append(d);
            if (n.link && n.link !== '/app/alerts') {
              const a = el('a', 'btn btn-neutral btn-sm', 'Open');
              a.href = n.link;
              li.append(a);
            }
            return li;
          })
        : [el('li', 'muted', 'Nothing yet. Your messages will appear here.')])
    );
    // the ten last ones, and those that were never read: the form under them has to be found without a long way down
    const all = [...$('#notes').children];
    const late = all.filter((li, i) => i >= 10 && !(li.classList.contains('note-new') && i < 20));
    if (late.length > 2) {
      late.forEach((li) => {
        li.hidden = true;
      });
      const more = el('button', 'btn btn-neutral btn-sm', 'Older');
      more.type = 'button';
      more.addEventListener('click', () => {
        late.forEach((li) => {
          li.hidden = false;
        });
        row.remove();
      });
      const row = el('li', '');
      row.append(more);
      $('#notes').append(row);
    }
    if (r.unread) {
      await api('POST', '/api/notices/read', {});
      $('#bell-n').hidden = true;
    }
  }

  // ---- notifications of this browser ----
  const key = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const canPush =
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    !document.documentElement.classList.contains('embed');
  const sub = async () => {
    const r = await navigator.serviceWorker.getRegistration('/');
    return r ? r.pushManager.getSubscription() : null;
  };
  async function drawPush() {
    const s = $('#push-state');
    const b = $('#push-btn');
    if (!canPush) {
      b.hidden = true;
      s.textContent = /iPhone|iPad/.test(navigator.userAgent)
        ? 'On iPhone and iPad: press Share, "Add to Home Screen", then open Fort Wallet from there.'
        : 'This browser does not offer notifications here.';
      return;
    }
    if (Notification.permission === 'denied') {
      b.hidden = true;
      s.textContent = 'You blocked notifications for this site. Allow them in your browser settings, then reload the page.';
      return;
    }
    const on = !!(await sub().catch(() => null)) && Notification.permission === 'granted';
    b.hidden = false;
    b.dataset.on = on ? '1' : '';
    b.textContent = on ? 'Switch off' : 'Switch on';
    s.textContent = on ? 'On: messages arrive even when the site is closed.' : 'Off.';
  }
  $('#push-btn').addEventListener('click', async () => {
    const b = $('#push-btn');
    const er = $('#way-error');
    er.textContent = '';
    b.disabled = true;
    try {
      if (b.dataset.on) {
        const s = await sub();
        if (s) {
          await api('POST', '/api/push/off', { endpoint: s.endpoint }).catch(() => {});
          await s.unsubscribe();
        }
      } else if ((await Notification.requestPermission()) === 'granted') {
        await navigator.serviceWorker.register('/sw.js');
        const r = await navigator.serviceWorker.ready;
        const s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(cfg.push) });
        await api('POST', '/api/push', { endpoint: s.endpoint });
      }
    } catch (e) {
      er.textContent = e.status ? e.message : 'Your browser refused to switch notifications on. Try again, or use another browser.';
    }
    b.disabled = false;
    drawPush();
  });
  $('#tg-btn').addEventListener('click', async () => {
    $('#way-error').textContent = '';
    try {
      if (cfg.telegram.linked) {
        await api('POST', '/api/telegram/unlink', {});
        await draw();
        return;
      }
      const { url } = await api('POST', '/api/telegram/link', {});
      const a = el('a', 'btn btn-safe btn-sm', 'Open Telegram and press Start');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      $('#tg-btn').replaceWith(a);
      let n = 0;
      const t = setInterval(async () => {
        n += 1;
        const c = await api('GET', '/api/alerts').catch(() => null);
        if ((c && c.telegram.linked) || n > 60) {
          clearInterval(t);
          if (n <= 60) location.reload();
        }
      }, 3000);
    } catch (e) {
      $('#way-error').textContent = e.message;
    }
  });
  api('GET', '/api/history/tell')
    .then((r) => {
      $('#al-moves').checked = r.on;
    })
    .catch(() => {});
  $('#al-moves').addEventListener('change', async (e) => {
    try {
      await api('POST', '/api/history/tell', { on: e.target.checked });
    } catch (x) {
      e.target.checked = !e.target.checked;
      $('#way-error').textContent = x.message;
    }
  });
  $('#al-test').addEventListener('click', async () => {
    $('#way-error').textContent = '';
    try {
      await api('POST', '/api/alerts/test', {});
      await notes();
    } catch (e) {
      $('#way-error').textContent = e.message;
    }
  });

  $('#al-net').addEventListener('change', fillTokens);
  $('#al-kind').addEventListener('change', drawKind);
  $('#al-token').addEventListener('change', () => {
    $('#al-ca-box').hidden = $('#al-token').value !== OTHER;
  });
  $('#alert-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#al-error').textContent = '';
    $('#al-ok').textContent = '';
    const c = net();
    const other = $('#al-token').value === OTHER;
    const token = other ? $('#al-ca').value.trim() : $('#al-token').value;
    const v = Number(window.FW.readNum($('#al-value').value.replace(/[%$]/g, '')));
    const kind = $('#al-kind').value;
    const b = e.submitter;
    if (b) b.disabled = true;
    try {
      if (!(v > 0)) throw new Error('Enter a price, or a change in %.');
      if (kind === 'down' && v >= 100) throw new Error('A price cannot go down by 100% or more.');
      let symbol = $('#al-token').selectedOptions[0].textContent;
      if (other) {
        const m = await api('GET', `/api/trade/token?chain=${c.id}&address=${encodeURIComponent(token)}`);
        symbol = m.symbol;
      }
      const r = await api('POST', '/api/alerts', {
        chainId: c.id,
        token,
        symbol,
        ...(kind === 'price' ? { target: v } : { pct: kind === 'up' ? v : -v }),
      });
      $('#al-ok').textContent = `Alert created. The price is ${FW.price(r.price)} now, you will hear from us at ${FW.price(r.target)}.`;
      await draw();
    } catch (x) {
      $('#al-error').textContent = x.message;
    }
    if (b) b.disabled = false;
  });

  (async () => {
    const ch = await FW.getChains();
    nets = [...ch.chains, ...(ch.solana ? [ch.solana] : [])].filter((c) => !c.testnet);
    $('#al-net').replaceChildren(
      ...nets.map((c) => {
        const o = el('option', '', c.name);
        o.value = String(c.id);
        return o;
      })
    );
    if (nets.some((c) => String(c.id) === want.get('chain'))) $('#al-net').value = want.get('chain');
    FW.decorateSelect($('#al-net'), (v) => FW.netUrl(nets.find((c) => String(c.id) === v)));
    drawKind();
    await Promise.all([fillTokens(), draw(), notes()]);
    await drawPush();
  })().catch((e) => {
    $('#al-error').textContent = e.message;
  });
})();
