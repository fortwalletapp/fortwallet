'use strict';
// Fort City: people talk to each other. The public room (lib/chat.js), on the left of the map or over the town while one rides, and in the balloons that cross the sky (words.js); and the private
// messages (lib/whispers.js), for two people who met here: a button above somebody who rides nearby, or a press on their face.
//   - What somebody typed is always written as text, never as a page. No address is a link.
//   - Fort Guard (guardlib.js) reads what one is about to send, on this device: secret words do not leave it, not even to be refused. And it reads the private messages when they are opened here.
//   - A private message is sealed here for the devices of the two people (whisperlib.js): the server carries it and cannot read it.
(function () {
  const W = window.FWWorld;
  const FW = window.FW;
  const K = window.FWTalk;
  const G = window.FWGuard;
  const C = window.FWCards;
  const X = window.FWWhisper;
  const BADGES = ['Common', 'Rare', 'Epic', 'Legendary'];
  const PICS = ['common', 'rare', 'epic', 'legend'];
  W.talkOf = (ctx) => {
    const { root, $, el, raw, api, S, IN, say, open, wide, card, keep } = ctx;
    const L = W.life;
    const V = W.T.Vector3;
    const box = $('#wd-talk');
    const list = $('#wd-talk-l');
    let me = { nickname: null, rules: false, mutedUntil: 0, badge: 0 };
    const hour = (t) => {
      const d = new Date(t);
      const same = d.toDateString() === new Date().toDateString();
      return same
        ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
    };
    const pic = (face, badge, bot) => {
      const s = el('span', `wd-face${bot ? ' is-guard' : ''}`);
      s.style.setProperty('--n', bot ? '#8FB8FF' : K.neon(badge || 0));
      const i = el('img');
      i.src = bot || !face ? '/img/logo.svg' : `/folk/${face}-f.webp`;
      i.alt = '';
      i.width = i.height = 38;
      s.append(i);
      return s;
    };
    const medal = (badge) => {
      const i = el('img', 'wd-msg-b');
      i.src = `/img/badges/${PICS[badge || 0]}.webp`;
      i.alt = '';
      i.title = BADGES[badge || 0];
      i.width = 15;
      i.height = 18;
      return i;
    };
    const goTo = (c) => {
      shut();
      const m = ctx.map();
      if (m && m.on) m.close();
      open(`${IN ? '/app' : ''}${c.to}`, `$${String(c.s).replace(/^\$/, '')}`);
    };

    // ---------------- the public room ----------------
    const rows = new Map();
    let since = 0;
    let at = 0;
    let busy = false;
    let again = false;
    let first = true;
    function row(m) {
      if (m.removed) {
        const li = el('li', 'wd-msg is-gone');
        const p = el('p');
        p.append(
          raw('strong', '', 'Fort Guard'),
          ' ',
          el('span', '', 'removed a message from'),
          ' ',
          raw('span', '', m.nick),
          ': ',
          el('span', '', m.removed)
        );
        li.append(p);
        return li;
      }
      const li = el('li', `wd-msg${m.mine ? ' is-mine' : ''}${m.bot ? ' is-bot' : ''}`);
      li.style.setProperty('--n', m.bot ? '#8FB8FF' : K.neon(m.badge || 0));
      const who = m.bot || m.mine ? el('span', 'wd-msg-w') : el('button', 'wd-msg-w');
      if (!m.bot && !m.mine) {
        who.type = 'button';
        who.addEventListener('click', () => person(null, m));
      }
      who.append(pic(m.face, m.badge, m.bot));
      const d = el('div');
      const h = el('p', 'wd-msg-h');
      h.append(raw('strong', '', m.nick));
      if (!m.bot) h.append(medal(m.badge));
      const t = el('time', '', hour(m.at));
      h.append(t);
      const p = el('p', 'wd-msg-t');
      if (m.bot) p.textContent = m.body;
      else {
        p.translate = false;
        p.append(C.words(m.body, m.tags));
      }
      d.append(h, p);
      const cards = C.cards(m.tags, goTo);
      if (cards) d.append(cards);
      li.append(who, d);
      return li;
    }
    function apply(l) {
      const low = list.scrollHeight - list.scrollTop - list.clientHeight < 70;
      for (const m of l) {
        if (m.removed && first) continue;
        const n = row(m);
        const old = rows.get(m.id);
        if (old) old.replaceWith(n);
        else list.append(n);
        rows.set(m.id, n);
        if (m.removed) L.words.hush(m.id);
        else L.words.say(m, !first);
      }
      while (list.children.length > 140) {
        const f = list.firstElementChild;
        for (const [id, n] of rows) if (n === f) rows.delete(id);
        f.remove();
      }
      const none = list.querySelector('.wd-talk-0');
      if (!rows.size && !none) list.append(el('li', 'wd-talk-0', 'Nobody has spoken yet. Say hello to the town.'));
      else if (rows.size && none) none.remove();
      if (low || first || l.some((m) => m.mine)) list.scrollTop = list.scrollHeight;
      if (!first && l.some((m) => !m.mine && !m.removed && !m.bot) && !shown()) root.classList.add('has-words');
      if (l.length) C.fresh();
    }
    async function load() {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const r = await api('GET', `/api/chat/town${since ? `?since=${since}` : ''}`);
        if (r.me) me = { ...me, ...r.me };
        apply(r.messages);
        since = r.now;
        first = false;
      } catch {
        /* asked again at the next beat */
      } finally {
        busy = false;
        if (again) {
          again = false;
          load();
        }
      }
    }
    const err = (t) => {
      $('#wd-talk-e').textContent = t || '';
    };

    // ---------------- where it is shown ----------------
    const isMap = () => {
      const m = ctx.map();
      return !!(m && m.on);
    };
    let side = 'live';
    let drawer = false;
    const shown = () => !box.hidden && (wide() || !isMap() || side === 'talk');
    function place() {
      const map = isMap();
      box.hidden = !(map || drawer);
      root.classList.toggle('is-talk', drawer && !map);
      root.classList.toggle('side-talk', map && side === 'talk');
      $('#wd-talk-x').hidden = map;
      for (const b of document.querySelectorAll('.wd-tabs [data-side]')) b.setAttribute('aria-pressed', String(b.dataset.side === side));
      if (shown()) {
        root.classList.remove('has-words');
        list.scrollTop = list.scrollHeight;
        load();
      }
    }
    const mapped = () => {
      drawer = false;
      place();
    };
    const refit = () => {
      const m = ctx.map();
      if (m && m.on && !wide()) m.fit();
    };
    function open2(focus) {
      if (!isMap()) drawer = true;
      else side = 'talk';
      if (ctx.still) ctx.still();
      card(null);
      place();
      refit();
      if (focus && $('#wd-talk-t')) $('#wd-talk-t').focus({ preventScroll: true });
    }
    function shut() {
      drawer = false;
      if (isMap()) side = 'live';
      if (box.contains(document.activeElement)) document.activeElement.blur();
      place();
      refit();
      if (!isMap()) $('#wd-view').focus({ preventScroll: true });
    }
    for (const b of document.querySelectorAll('.wd-tabs [data-side]'))
      b.addEventListener('click', () => {
        side = b.dataset.side;
        place();
        refit();
      });
    $('#wd-talk-open').addEventListener('click', () => {
      if (drawer) shut();
      else open2(!matchMedia('(pointer: coarse)').matches);
    });
    $('#wd-talk-x').addEventListener('click', shut);
    // a telephone puts its keyboard over the page: what one writes stays above it
    if (window.visualViewport) {
      const vv = window.visualViewport;
      const lift = () => {
        const k = Math.max(0, innerHeight - vv.height - vv.offsetTop);
        root.style.setProperty('--kb', `${k > 60 ? Math.round(k) : 0}px`);
        root.classList.toggle('has-kb', k > 60);
      };
      vv.addEventListener('resize', lift);
      vv.addEventListener('scroll', lift);
    }

    // ---------------- a name, and the rules, once ----------------
    let then = null;
    const ready = () => !!me.nickname && !!me.rules;
    const named = (f) => {
      if (ready()) {
        f();
        return;
      }
      then = f;
      $('#wd-name-n').value = me.nickname || '';
      $('#wd-name-e').textContent = '';
      if (ctx.still) ctx.still();
      $('#wd-name').showModal();
      $('#wd-name-n').focus();
    };
    if (IN)
      $('#wd-name-f').addEventListener('submit', async (e) => {
        e.preventDefault();
        const x = $('#wd-name-e');
        x.textContent = '';
        const nickname = $('#wd-name-n').value.trim();
        const bad = G.checkNickname(nickname);
        if (bad) {
          x.textContent = bad;
          return;
        }
        if (!$('#wd-name-ok').checked) {
          x.textContent = 'Read the rules of the chat, and tick the box.';
          return;
        }
        try {
          me = { ...me, ...(await api('POST', '/api/chat/nickname', { nickname, rules: true })) };
          $('#wd-name').close();
          const f = then;
          then = null;
          if (f) f();
        } catch (y) {
          x.textContent = y.message;
        }
      });
    const muted = () =>
      me.mutedUntil > Date.now()
        ? `Fort Guard muted you until ${new Date(me.mutedUntil).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} after several removed messages. You can still read the chat.`
        : '';

    // ---------------- what one writes ----------------
    async function send(text) {
      err('');
      const m = muted();
      if (m) {
        err(m);
        return false;
      }
      const v = G.check(text);
      if (v.action !== 'publish') {
        err(v.action === 'block' ? v.reason : `Fort Guard did not send this: ${v.reason}`);
        return v.action === 'block' ? null : false;
      }
      try {
        const r = await api('POST', '/api/chat/messages', { body: text });
        if (r.mutedUntil) me.mutedUntil = r.mutedUntil;
        apply([r.message]);
        if (r.removed) {
          err(`Fort Guard removed your message: ${r.removed}`);
          return false;
        }
        if (W.sound) W.sound('pop');
        return true;
      } catch (e) {
        err(e.message);
        return false;
      }
    }
    const grow = (t) => {
      t.style.height = 'auto';
      t.style.height = `${Math.min(118, t.scrollHeight)}px`;
    };
    const writes = (f, t, go) => {
      t.addEventListener('input', () => grow(t));
      t.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          f.requestSubmit();
        } else if (e.key === 'Escape') {
          t.blur();
          if (t.id === 'wd-talk-t' && drawer) shut();
        }
      });
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = t.value.trim();
        if (!text) {
          t.focus();
          return;
        }
        const b = f.querySelector('button');
        b.disabled = true;
        try {
          const ok = await go(text);
          if (ok !== false) {
            t.value = '';
            grow(t);
          }
        } finally {
          b.disabled = false;
          if (!matchMedia('(pointer: coarse)').matches) t.focus({ preventScroll: true });
        }
      });
    };
    if (IN) {
      writes(
        $('#wd-talk-f'),
        $('#wd-talk-t'),
        (text) =>
          new Promise((ok) => {
            if (ready()) {
              send(text).then(ok);
              return;
            }
            named(() =>
              send(text).then((r) => {
                if (r !== false) {
                  $('#wd-talk-t').value = '';
                  grow($('#wd-talk-t'));
                }
              })
            );
            ok(false);
          })
      );
      const chips = el('div', 'wd-chips');
      const year = Number(root.dataset.year);
      for (const t of [
        ...(year ? [`Happy New Year ${year} 🎆`] : []),
        'gm 👋',
        ...(root.dataset.coin ? [`$${root.dataset.coin.split(':')[2]} 👀`] : []),
      ]) {
        const b = raw('button', '', t);
        b.type = 'button';
        b.addEventListener('click', () =>
          named(() => {
            chips.hidden = true;
            send(t);
          })
        );
        chips.append(b);
      }
      $('#wd-talk-f').before(chips);
    }

    // ---------------- somebody ----------------
    /** the card of a person: who rides ({ id }), or who wrote a message */
    function person(id, m = null) {
      const o = id ? S.crowd.get(id) : null;
      if (id && !o) return;
      const p = o ? { nick: o.name, face: o.face, badge: o.badge } : m;
      const acts = [];
      const go = o ? { rider: id } : { message: m.id };
      if (IN)
        acts.push([
          'Write in private',
          () => {
            card(null);
            whisper(go);
          },
          true,
        ]);
      else acts.push(['Open an account to talk', '/signup?next=world', true]);
      const near = o || (m && m.rider && S.crowd.get(m.rider));
      if (near)
        acts.push([
          S.mode === 'ride' ? 'Ride to them' : 'See them',
          () => {
            card(null);
            const q = near.g.position;
            const map = ctx.map();
            if (map && map.on) map.close();
            if (S.mode === 'ride') S.travel({ x: q.x, z: q.z, a: near.g.rotation.y });
            else S.fly({ at: new V(q.x, 3, q.z), el: 0.3, r: 24 }, 2.4);
          },
        ]);
      if (IN && m)
        acts.push([
          'Report',
          async () => {
            card(null);
            try {
              const r = await api('POST', '/api/chat/report', { id: m.id });
              say(
                el(
                  'span',
                  '',
                  r.hidden
                    ? 'Thanks. Several members reported it: it is now hidden.'
                    : 'Thanks. Fort Guard hides a message once 3 members report it.'
                )
              );
            } catch (e) {
              say(el('span', '', e.message));
            }
          },
        ]);
      const map = ctx.map();
      if ((map && map.on) || drawer) root.classList.add('has-person');
      card({
        cls: 'is-person',
        tone: K.neon(p.badge || 0),
        img: p.face ? `/folk/${p.face}-f.webp` : '/img/logo.svg',
        title: p.nick || 'Rider',
        sub: [
          el('span', '', 'Fort Wallet user'),
          ' · ',
          el('span', '', ['Common badge', 'Rare badge', 'Epic badge', 'Legendary badge'][p.badge || 0]),
        ],
        acts,
        shut: () => root.classList.remove('has-person'),
      });
    }
    // the one who rides nearest: a button above their head
    const meet = $('#wd-meet');
    let less = 0;
    let half = 92;
    const bubble = () => {
      const n = 'http://www.w3.org/2000/svg';
      const s = document.createElementNS(n, 'svg');
      s.setAttribute('viewBox', '0 0 24 24');
      s.setAttribute('class', 'wd-meet-i');
      s.setAttribute('aria-hidden', 'true');
      const p = document.createElementNS(n, 'path');
      p.setAttribute(
        'd',
        'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.6 4.1c-.6.6-1.4.1-1.4-.6V15A2.5 2.5 0 0 1 4 12.5z'
      );
      s.append(p);
      return s;
    };
    let met = null;
    const over = new V(0, 0, 0);
    if (IN)
      meet.addEventListener('click', () => {
        if (met) whisper({ rider: met });
      });
    function frame(map) {
      if (!IN) return;
      if (map || S.mode !== 'ride' || root.classList.contains('has-panel') || drawer) {
        if (!meet.hidden) {
          meet.hidden = true;
          met = null;
        }
        return;
      }
      const R = S.ridePlace;
      const spot = (o) => {
        const w = S.where(over.copy(o.g.position).setY(o.g.position.y + (o.tag ? o.tag.position.y : 2.6) + 1.75));
        return !w || w[0] < 14 || w[0] > innerWidth - 14 || w[1] < 58 || w[1] > innerHeight - 90 ? null : w;
      };
      if (W.frame % 6 === 0) {
        let best = null;
        let d0 = 17;
        for (const [id, o] of S.crowd) {
          if (o.gone) continue;
          const d = Math.hypot(o.g.position.x - R.x, o.g.position.z - R.z) - (id === met ? 2 : 0);
          if (d < d0 && spot(o)) {
            d0 = d;
            best = id;
          }
        }
        if (best !== met) {
          met = best;
          if (met) {
            const o = S.crowd.get(met);
            meet.style.setProperty('--n', K.neon(o.badge || 0));
            const t = el('span', 'wd-meet-t');
            t.append(...(o.name ? [el('span', '', 'Write to'), raw('b', '', o.name)] : [el('span', '', 'Write in private')]));
            meet.replaceChildren(pic(o.face, o.badge), t, bubble());
            meet.setAttribute('aria-label', o.name ? `Write to ${o.name}` : 'Write in private');
            meet.classList.remove('is-small');
            clearTimeout(less);
            /* it has been read: then only the face and the sign of a message, so that it hides nothing of the town */ less = setTimeout(
              () => meet.classList.add('is-small'),
              5200
            );
          }
        }
      }
      const o = met && S.crowd.get(met);
      const w = o && !o.gone ? spot(o) : null;
      if (meet.hidden !== !w) meet.hidden = !w;
      if (w && W.frame % 12 === 0) half = meet.offsetWidth / 2;
      if (w)
        meet.style.transform = `translate(${Math.min(innerWidth - half - 8, Math.max(half + 8, w[0])).toFixed(1)}px,${w[1].toFixed(1)}px) translate(-50%,-100%)`;
    }

    // ---------------- private messages ----------------
    let dev = null;
    let boot = null;
    let mail = 0;
    let now = null;
    /* the conversation that is open */ let beat = 0;
    const sheetEl = $('#wd-whisper');
    const opened = new Map(); /* what was opened already: id -> { t } */
    const start = () => {
      boot =
        boot ||
        (async () => {
          const r = await api('GET', '/api/whispers');
          if (!X || !X.can())
            throw new Error('This browser cannot seal private messages. A private window cannot keep the key: use an ordinary one.');
          const k = await X.mine(r.you);
          const { id } = await api('POST', '/api/whispers/key', { pub: k.pub, ...(k.kem ? { kem: k.kem } : {}) });
          dev = { ...k, id };
          return r;
        })().catch((e) => {
          boot = null;
          throw e;
        });
      return boot;
    };
    function post(n) {
      const more = n > mail;
      mail = n;
      for (const b of [$('#wd-mail-n'), $('#wd-mail b')])
        if (b) {
          b.hidden = !n;
          b.textContent = n > 9 ? '9+' : String(n);
        }
      if (more && IN && !(sheetEl.open && now))
        api('GET', '/api/whispers')
          .then((r) => {
            const t = r.list.find((x) => x.unread > 0);
            if (!t) return;
            note(t);
            if (sheetEl.open) inbox(r);
          })
          .catch(() => {});
    }
    /** somebody has just written: a word at the top of the town, that opens it */
    let bye = 0;
    function note(t) {
      let b = $('#wd-note');
      if (!b) {
        b = el('button', 'wd-note');
        b.id = 'wd-note';
        b.type = 'button';
        root.append(b);
      }
      b.style.setProperty('--n', K.neon(t.badge || 0));
      b.replaceChildren(
        pic(t.face, t.badge),
        raw('strong', '', t.nick || 'Rider'),
        el('span', '', t.state === 'ask' ? 'wants to talk with you' : 'wrote to you')
      );
      b.onclick = () => {
        b.classList.remove('is-on');
        talkWith(t.id);
      };
      void b.offsetWidth;
      b.classList.add('is-on');
      clearTimeout(bye);
      bye = setTimeout(() => b.classList.remove('is-on'), 9000);
      if (W.sound) W.sound('gift');
    }
    const view = (one) => {
      $('#wd-wl').hidden = one;
      $('#wd-wc').hidden = !one;
      $('#wd-whisper-back').hidden = !one;
      $('#wd-whisper-face').hidden = !one;
      if (!one) {
        $('#wd-whisper-t').textContent = 'Private messages';
        $('#wd-whisper-t').translate = true;
      }
    };
    function inbox(r) {
      $('#wd-wl-shut').checked = r.shut;
      $('#wd-wl-none').hidden = r.list.length > 0;
      $('#wd-wl-l').replaceChildren(
        ...r.list.map((t) => {
          const li = el('li');
          const b = el('button', 'wd-wl-1');
          b.type = 'button';
          const d = el('span', 'wd-wl-d');
          d.append(
            raw('strong', '', t.nick || 'Rider'),
            el(
              'small',
              '',
              t.state === 'ask'
                ? 'Wants to talk with you'
                : t.state === 'asked'
                  ? 'Has not answered yet'
                  : t.rider
                    ? 'Rides in the town now'
                    : hour(t.last)
            )
          );
          b.append(pic(t.face, t.badge), d);
          if (t.unread) b.append(raw('b', 'bell-n', String(t.unread)));
          b.addEventListener('click', () => talkWith(t.id));
          li.append(b);
          return li;
        })
      );
    }
    async function box2() {
      now = null;
      clearTimeout(beat);
      view(false);
      if (ctx.still) ctx.still();
      if (!sheetEl.open) sheetEl.showModal();
      try {
        await start();
        inbox(await api('GET', '/api/whispers'));
      } catch (e) {
        $('#wd-wl-none').hidden = false;
        $('#wd-wl-none').textContent = e.message;
      }
    }
    /** opens the envelopes, and lets Fort Guard read them first */
    async function unseal(x) {
      if (opened.has(x.id)) return opened.get(x.id);
      let v;
      try {
        const r = await X.open(x.seal, { thread: now.id, ...dev });
        v = r ? { t: r.t } : { lost: true };
      } catch {
        v = { lost: true };
      }
      if (v.t && !x.mine) {
        const g = G.check(v.t);
        if (g.action !== 'publish') v.why = g.reason;
      }
      opened.set(x.id, v);
      return v;
    }
    function line(x, v) {
      const li = el('li', `wd-msg${x.mine ? ' is-mine' : ''}`);
      const d = el('div');
      const p = el('p', 'wd-msg-t');
      if (v.lost) {
        p.className = 'wd-msg-t is-lost';
        p.textContent = 'Sealed for another device of yours.';
      } else if (v.why && !v.see) {
        li.classList.add('is-hid');
        p.append(raw('strong', '', 'Fort Guard'), ' ', el('span', '', 'hid this message:'), ' ', el('span', '', v.why));
        const b = el('button', 'btn-link', 'Show it');
        b.type = 'button';
        b.addEventListener('click', () => {
          v.see = true;
          li.replaceWith(line(x, v));
        });
        p.append(' ', b);
      } else {
        p.translate = false;
        p.append(C.words(v.t, []));
      }
      const h = el('p', 'wd-msg-h');
      h.append(el('time', '', hour(x.at)));
      d.append(p, h);
      const plain = v.t && !v.lost && K.refs(v.t).some((r) => K.kind(r) !== 'sym');
      if (plain && !x.mine && !(v.why && !v.see))
        d.append(
          el(
            'p',
            'wd-msg-c',
            'This is an address. Fort Guard cannot know whose it is: check it with this person in another way before you send anything.'
          )
        );
      li.append(d);
      return li;
    }
    async function read(fresh = false) {
      if (!now) return;
      const t = now;
      const r = await api('GET', `/api/whispers/${t.id}${fresh || !t.top ? '' : `?after=${t.top}`}`);
      if (now !== t) return;
      Object.assign(t, { keys: r.keys, state: r.state, left: r.left, nick: r.nick, badge: r.badge, face: r.face });
      const l = $('#wd-wc-l');
      if (fresh) l.replaceChildren();
      const low = l.scrollHeight - l.scrollTop - l.clientHeight < 70;
      for (const x of r.list) {
        if (x.id <= (t.top || 0)) continue;
        const v = await unseal(x);
        if (now !== t) return;
        t.top = x.id;
        if (v.t) t.said.push(`${x.mine ? me.nickname || 'me' : t.nick || 'them'}: ${v.t}`);
        l.append(line(x, v));
      }
      if (low || fresh) l.scrollTop = l.scrollHeight;
      {
        const k = $('#wd-wc-lock');
        const two = !!dev.kem && r.keys.theirs.some((d) => d.kem);
        k.hidden = !r.keys.theirs.length;
        k.classList.toggle('is-two', two);
        k.lastElementChild.textContent = two
          ? 'Two locks. The second one is made against quantum computers.'
          : 'One lock for now: this person has not come back since the second one exists.';
      }
      $('#wd-wc-ask').hidden = r.state !== 'ask' || !l.children.length;
      $('#wd-wc-f').hidden = r.state === 'ask';
      $('#wd-wc-say').textContent = !r.keys.theirs.length
        ? 'This person has not come back to Fort City since private messages exist: they cannot receive one yet.'
        : r.state === 'asked'
          ? r.left > 0
            ? 'They see your name first, and choose whether to answer.'
            : 'Wait for an answer before you write again.'
          : '';
      $('#wd-wc-t').disabled = !r.keys.theirs.length || (r.state === 'asked' && r.left <= 0);
    }
    const follow = () => {
      clearTimeout(beat);
      if (!now || !sheetEl.open) return;
      beat = setTimeout(
        () => {
          read()
            .catch(() => {})
            .finally(follow);
        },
        document.hidden ? 12_000 : 2600
      );
    };
    async function talkWith(id, t = {}) {
      if (ctx.still) ctx.still();
      now = { id, top: 0, said: [], ...t };
      view(true);
      $('#wd-wc-l').replaceChildren();
      $('#wd-wc-e').textContent = '';
      $('#wd-wc-say').textContent = 'Opening…';
      if (!sheetEl.open) sheetEl.showModal();
      try {
        await start();
        await read(true);
        const n = now;
        if (!n) return;
        $('#wd-whisper-t').textContent = n.nick || 'Rider';
        $('#wd-whisper-t').translate = false;
        $('#wd-whisper-face').replaceChildren(...pic(n.face, n.badge).childNodes);
        $('#wd-whisper-face').style.setProperty('--n', K.neon(n.badge || 0));
        if (!matchMedia('(pointer: coarse)').matches && !$('#wd-wc-f').hidden) $('#wd-wc-t').focus();
        follow();
      } catch (e) {
        $('#wd-wc-say').textContent = '';
        $('#wd-wc-e').textContent = e.message;
      }
    }
    const whisper = (go) =>
      named(async () => {
        try {
          await start();
          const t = await api('POST', '/api/whispers/open', go);
          talkWith(t.id, t);
        } catch (e) {
          say(el('span', '', e.message));
        }
      });
    async function sealAndSend(text) {
      const x = $('#wd-wc-e');
      x.textContent = '';
      const t = now;
      if (!t) return false;
      const v = G.check(text);
      if (v.action !== 'publish') {
        x.textContent = v.action === 'block' ? v.reason : `Fort Guard did not send this: ${v.reason}`;
        return v.action === 'block' ? null : false;
      }
      try {
        const keys = new Map(
          [
            ...(t.keys ? [...t.keys.theirs.map((d) => ({ ...d, theirs: true })), ...t.keys.mine] : []),
            { id: dev.id, pub: dev.pub, kem: dev.kem },
          ].map((d) => [d.id, d])
        );
        if (!t.keys || !t.keys.theirs.length) return false;
        const seal = await X.seal(text, { thread: t.id, from: dev.id, keys: [...keys.values()] });
        const r = await api('POST', `/api/whispers/${t.id}`, { seal });
        opened.set(r.id, { t: text });
        await read();
        return true;
      } catch (e) {
        x.textContent = e.message;
        return false;
      }
    }
    if (IN) {
      writes($('#wd-wc-f'), $('#wd-wc-t'), sealAndSend);
      $('#wd-mail').addEventListener('click', box2);
      $('#wd-whisper-back').addEventListener('click', box2);
      sheetEl.addEventListener('close', () => {
        now = null;
        clearTimeout(beat);
      });
      $('#wd-wl-shut').addEventListener('change', async (e) => {
        try {
          const r = await api('POST', '/api/whispers/door', { shut: e.target.checked });
          e.target.checked = r.shut;
        } catch {
          e.target.checked = !e.target.checked;
        }
      });
      $('#wd-wc-yes').addEventListener('click', async () => {
        if (!now) return;
        try {
          await api('POST', `/api/whispers/${now.id}/accept`, {});
          await read();
          $('#wd-wc-t').focus();
        } catch (e) {
          $('#wd-wc-e').textContent = e.message;
        }
      });
      const block = async () => {
        if (!now) return;
        const n = now.nick || 'Rider';
        try {
          await api('POST', `/api/whispers/${now.id}/block`, {});
          await box2();
          say(raw('strong', '', n), ' ', el('span', '', 'cannot write to you any more.'));
        } catch (e) {
          $('#wd-wc-e').textContent = e.message;
        }
      };
      $('#wd-wc-no').addEventListener('click', block);
      $('#wd-wc-block').addEventListener('click', block);
      let sure = 0;
      $('#wd-wc-report').addEventListener('click', async (e) => {
        if (!now) return;
        const b = e.currentTarget;
        if (performance.now() - sure > 8000) {
          sure = performance.now();
          $('#wd-wc-say').textContent =
            'The last messages of this conversation will be sent to Fort Wallet, so that somebody reads them. Press again to send them.';
          return;
        }
        sure = 0;
        b.disabled = true;
        try {
          await api('POST', `/api/whispers/${now.id}/report`, { words: now.said.slice(-6).join('\n') || '(empty)' });
          await box2();
          say(el('span', '', 'Thank you. This person cannot write to you any more, and Fort Wallet reads what you sent.'));
        } catch (x) {
          $('#wd-wc-e').textContent = x.message;
        } finally {
          b.disabled = false;
        }
      });
    }
    return {
      begin: () => {
        load();
        setInterval(() => {
          if (shown() && !document.hidden) load();
        }, 3000);
        if (IN)
          setTimeout(() => {
            start()
              .then((r) => {
                const t = new URLSearchParams(location.search).get('talk');
                if (t && r.list.some((x) => x.id === t)) talkWith(t);
              })
              .catch(() => {
                /* said when one opens them */
              });
          }, 5000);
      },
      heardOf: (r) => {
        if (r.talk && r.talk > at) {
          const was = at;
          at = r.talk;
          if (was || !since) load();
          else if (r.talk > since - 60_000) load();
        }
        if (IN && Number.isInteger(r.mail)) post(r.mail);
      },
      frame,
      person,
      mapped,
      open: open2,
      shut,
      shown: () => drawer,
      badge: () => me.badge || 0,
    };
  };
})();
