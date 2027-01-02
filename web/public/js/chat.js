'use strict';
// Members' chat. Everything shown is text (textContent): nothing a member types can run as code here.
// New messages arrive by asking the server every few seconds while the page is visible.
(function () {
  const { $, api } = window.FW;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const err = (m) => {
    $('#c-error').textContent = m || '';
    if (m) $('#c-ok').textContent = '';
  };
  const ok = (m) => {
    $('#c-ok').textContent = m || '';
    if (m) {
      $('#c-error').textContent = '';
      clearTimeout(ok.t);
      ok.t = setTimeout(() => {
        $('#c-ok').textContent = '';
      }, 6000);
    }
  };
  const time = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  let me = null;
  let since = 0;
  let timer = null;
  let mutedUntil = 0;
  const shown = new Map(); // id -> <li>

  function render(m) {
    const li = el('li', m.removed ? 'c-msg c-removed' : `c-msg${m.mine ? ' c-mine' : ''}`);
    li.dataset.id = String(m.id);
    if (m.removed) {
      li.append(
        el('span', 'c-guard-badge', '🛡️ Fort Guard'),
        el('span', '', ` removed a message from ${m.nick}: ${m.removed}`),
        el('time', 'c-time', time(m.at))
      );
    } else {
      const head = el('div', 'c-head');
      head.append(
        m.bot
          ? Object.assign(el('span', 'c-guard-badge', '🛡️ Fort Guard'), { translate: false })
          : Object.assign(el('a', 'c-nick', m.nick), { href: `/app/people?u=${encodeURIComponent(m.nick)}`, translate: false }),
        el('time', 'c-time', time(m.at))
      );
      if (!m.mine && !m.bot) {
        const r = el('button', 'c-report', 'Report');
        r.type = 'button';
        r.title = 'Report this message to Fort Guard';
        r.addEventListener('click', () => report(m.id, r));
        head.append(r);
      }
      const p = el('p', 'c-body');
      if (m.bot) {
        li.classList.add('c-bot');
        p.textContent = m.body;
      } else {
        p.translate = false;
        p.append(window.FWCards.words(m.body, m.tags));
      }
      li.append(head, p);
      const t = window.FWCards.cards(m.tags, (c) => {
        location.href = `/app${c.to}`;
      });
      if (t) li.append(t);
    }
    return li;
  }

  function apply(list) {
    const box = $('#c-list');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    for (const m of list) {
      const node = render(m);
      const old = shown.get(m.id);
      if (old) old.replaceWith(node);
      else box.append(node);
      shown.set(m.id, node);
    }
    while (box.children.length > 300) {
      const first = box.firstElementChild;
      shown.delete(Number(first.dataset.id));
      first.remove();
    }
    if (atBottom || list.some((m) => m.mine)) box.scrollTop = box.scrollHeight;
    if (!box.children.length) box.append(el('li', 'c-empty muted', 'No messages yet. Say hello 👋'));
    else {
      const e = box.querySelector('.c-empty');
      if (e) e.remove();
    }
  }

  async function poll() {
    try {
      const j = await api('GET', `/api/chat/messages${since ? `?since=${since}` : ''}`);
      apply(j.messages);
      since = j.now;
    } catch (e) {
      if (e.status !== 429) err(`Could not load new messages: ${e.message}`);
    }
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(poll, document.hidden ? 15000 : 2500);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && me) {
      clearTimeout(timer);
      poll();
    }
  });

  function showMuted() {
    const on = mutedUntil > Date.now();
    $('#c-muted').hidden = !on;
    if (on)
      $('#c-muted').textContent =
        `🛡️ Fort Guard muted you until ${new Date(mutedUntil).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} after several removed messages. You can still read the chat.`;
  }

  async function report(id, btn) {
    btn.disabled = true;
    try {
      const r = await api('POST', '/api/chat/report', { id });
      ok(
        r.hidden ? 'Thanks. Several members reported it: it is now hidden.' : 'Thanks. Fort Guard hides a message once 3 members report it.'
      );
    } catch (e) {
      err(e.message);
      btn.disabled = false;
    }
  }

  $('#c-text').addEventListener('input', () => {
    $('#c-count').textContent = `${$('#c-text').value.length} / 500`;
  });
  $('#c-text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $('#c-send').requestSubmit();
    }
  });

  $('#c-send').addEventListener('submit', async (e) => {
    e.preventDefault();
    err('');
    const body = $('#c-text').value.trim();
    const first = window.FWGuard.check(body);
    if (first.action === 'block') {
      err(first.reason);
      $('#c-text').value = '';
      return;
    } // secret words do not even leave this device
    if (!body) {
      $('#c-text').focus();
      err('Message missing: write something first.');
      return;
    }
    if (mutedUntil > Date.now()) {
      showMuted();
      err($('#c-muted').textContent);
      return;
    }
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const r = await api('POST', '/api/chat/messages', { body });
      $('#c-text').value = '';
      $('#c-count').textContent = '0 / 500';
      apply([r.message]);
      if (r.removed) err(`🛡️ Fort Guard removed your message: ${r.removed}`);
      if (r.mutedUntil) {
        mutedUntil = r.mutedUntil;
        showMuted();
      }
    } catch (ex) {
      err(ex.message);
      $('#c-text').focus();
    } finally {
      btn.disabled = false;
    }
  });

  $('#c-name').addEventListener('submit', async (e) => {
    e.preventDefault();
    err('');
    const nick = $('#c-nick').value.trim();
    if (!nick) {
      $('#c-nick').focus();
      err('Chat name missing: choose the name other members will see.');
      return;
    }
    if (!$('#c-rules').checked) {
      err('Read the rules of the chat, and tick the box.');
      $('#c-rules').focus();
      return;
    }
    try {
      const r = await api('POST', '/api/chat/nickname', { nickname: nick, rules: true });
      me = r.nickname;
      enter();
    } catch (ex) {
      err(ex.message);
      $('#c-nick').focus();
    }
  });
  $('#c-rename').addEventListener('click', () => {
    $('#c-room').hidden = true;
    $('#c-name').hidden = false;
    $('#c-cancel').hidden = false;
    $('#c-join').textContent = 'Save the name';
    $('#c-rules').checked = true;
    $('#c-nick').value = me || '';
    $('#c-nick').focus();
  });
  // changing the name can be cancelled: back to the room, nothing changed
  const cancelRename = () => {
    $('#c-name').hidden = true;
    $('#c-room').hidden = false;
    $('#c-cancel').hidden = true;
    $('#c-join').textContent = 'Join the chat';
    err('');
  };
  $('#c-cancel').addEventListener('click', cancelRename);
  $('#c-name').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#c-cancel').hidden) cancelRename();
  });

  function enter() {
    $('#c-name').hidden = true;
    $('#c-room').hidden = false;
    $('#c-me').textContent = me;
    $('#c-cancel').hidden = true;
    $('#c-join').textContent = 'Join the chat';
    showMuted();
    poll();
  }

  (async () => {
    const p = await api('GET', '/api/chat/me');
    mutedUntil = p.mutedUntil;
    $('#c-rules').checked = p.rules;
    if (!p.nickname || !p.rules) {
      $('#c-name').hidden = false;
      $('#c-nick').value = p.nickname || '';
      $('#c-nick').focus();
      return;
    }
    me = p.nickname;
    enter();
  })().catch((e) => err(e.message));
})();
