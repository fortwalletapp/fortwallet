'use strict';
// People who follow each other: the ranking, profiles, the photo and the choice of sharing (lib/people.js). The first part also draws the ranking of the
// wallet page. Everything someone typed is written as text, never as a page.
(function () {
  const FW = window.FW;
  const { $, api, setBusy } = FW;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const HUES = ['#7FA8E8', '#4FD18B', '#E8B34B', '#F2786A', '#B79BE8', '#5FC9D6'];
  const hue = (s) => HUES[[...String(s || '?')].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7) % HUES.length];
  /** a round face: the photo, or the first letter of the name */
  function face(name, photo, box = el('span', 'pp-face')) {
    const letter = () => {
      box.replaceChildren(el('span', '', ([...String(name || '?')][0] || '?').toUpperCase()));
      box.style.color = hue(name);
    };
    box.translate = false;
    box.setAttribute('aria-hidden', 'true');
    if (photo) {
      const i = el('img');
      i.alt = '';
      i.width = 256;
      i.height = 256;
      i.addEventListener('error', letter, { once: true });
      i.src = `/api/people/photo/${photo}`;
      box.replaceChildren(i);
    } else letter();
    return box;
  }
  const pct = (n) =>
    n === null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
  const tone = (n) => (n > 0 ? 'chg-up' : n < 0 ? 'chg-down' : '');
  const url = (name) => `/app/people?u=${encodeURIComponent(name)}`;
  /** the badge of somebody (lib/season.js): how active they are */ const badge = (n) => {
    const H = window.FWHunt;
    const L = H && H.LEVELS[n];
    if (!L) return '';
    const i = el('img', 'bdg');
    i.src = `/img/badges/${L.k}.webp`;
    i.width = i.height = 44;
    i.alt = H.NAMES[L.k];
    i.title = H.NAMES[L.k];
    return i;
  };
  const nameEl = (x) => {
    const a = el('a', 'pp-name');
    const n = el('span', '', x.name);
    n.translate = false;
    a.append(n);
    if (Number.isInteger(x.badge)) a.append(badge(x.badge));
    a.href = url(x.name);
    return a;
  };
  function row(x, i, act) {
    const li = el('li');
    if (i !== null) li.append(el('span', 'pp-no', String(i + 1)));
    li.append(face(x.name, x.photo));
    const who = el('div', 'pp-who');
    who.append(nameEl(x));
    if (x.mine) who.append(el('span', 'small muted', 'You'));
    const mid = el('div', 'pp-mid');
    mid.append(who, el('strong', `pp-rate ${tone(x.pct)}`, pct(x.pct)));
    li.append(mid);
    if (act && !x.mine) li.append(act(x));
    else if (act) li.append(el('span', 'pp-gap'));
    return li;
  }
  FW.people = { face, row, pct, badge };

  const home = $('#top5');
  if (home) {
    // the wallet page
    api('GET', '/api/people/top')
      .then((t) => {
        $('#top5-list').replaceChildren(...t.list.map((x, i) => row(x, i, null)));
        $('#top5-none').hidden = t.list.length > 0;
        home.hidden = false;
      })
      .catch(() => {});
  }
  if (!$('#people')) return;

  let data = null;
  const say = (m) => {
    $('#pp-error').textContent = m || '';
  };
  const day = (t) => new Date(t).toLocaleDateString(undefined, { dateStyle: 'long' });
  const seen = new URLSearchParams(location.search).get('u');
  const lasts = (d) =>
    d >= 6.9
      ? 'Over the last 7 days'
      : d >= 1
        ? `Over the last ${Math.floor(d)} days (shared recently)`
        : 'Shared recently: the first numbers come within a day';
  function followBtn(x, after) {
    const b = el('button', `btn btn-sm ${x.following ? 'btn-ghost' : 'btn-neutral'}`, x.following ? 'Following' : 'Follow');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(!!x.following));
    b.addEventListener('click', async () => {
      say('');
      b.disabled = true;
      try {
        await api('POST', '/api/people/follow', { name: x.name, on: !x.following });
        await after();
      } catch (e) {
        say(e.message);
        b.disabled = false;
      }
    });
    return b;
  }

  // ---- the page of someone ----
  function drawCurve(points) {
    const box = $('#pp-curve');
    box.hidden = points.length < 3;
    if (box.hidden) return;
    const W = 600;
    const H = 160;
    const ys = points.map((p) => p.pct).concat(0);
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const t0 = points[0].at;
    const t1 = points.at(-1).at;
    const x = (t) => 4 + ((W - 8) * (t - t0)) / (t1 - t0 || 1);
    const y = (v) => 10 + (H - 20) * (1 - (v - lo) / (hi - lo || 1));
    const NS = 'http://www.w3.org/2000/svg';
    const mk = (tag, o) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(o)) e.setAttribute(k, v);
      return e;
    };
    const svg = mk('svg', {
      viewBox: `0 0 ${W} ${H}`,
      role: 'img',
      'aria-label': `Performance over the last days: ${pct(points.at(-1).pct)}`,
    });
    svg.append(
      mk('line', { x1: 4, x2: W - 4, y1: y(0), y2: y(0), class: 'pp-zero' }),
      mk('polyline', {
        points: points.map((p) => `${x(p.at).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' '),
        class: `pp-line ${tone(points.at(-1).pct)}`,
      })
    );
    const ends = el('div', 'pp-ends small muted');
    const short = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    ends.append(el('span', '', short(t0)), el('span', '', short(t1)));
    box.replaceChildren(svg, ends);
  }
  /** what somebody chose to show of what they buy and sell (lib/market/crowd.js) */
  async function trades(name) {
    const r = await api('GET', `/api/market/u/${encodeURIComponent(name)}`);
    const px = (n) => FW.price(n);
    const ago = (t) => {
      const m = (Date.now() - t) / 60_000;
      return m < 60 ? `${Math.max(0, Math.floor(m))}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
    };
    $('#pp-one-tradebox').hidden = !r.list.length;
    $('#pp-one-trades').replaceChildren(
      ...r.list.slice(0, 30).map((t) => {
        const li = el('li');
        const i = el('img');
        i.alt = '';
        i.loading = 'lazy';
        i.src = FW.tokenUrl(t.c, t.a, t.s);
        const mid = el('div', 'pp-t-mid');
        const p = el('p');
        const a = el('a', '', t.s);
        a.translate = false;
        a.href = `/app/market/${t.net}/${t.a}?t=${t.id}`;
        p.append(el('span', t.buy ? 'chg-up' : 'chg-down', t.buy ? 'Bought' : 'Sold'), ' ', a);
        if (t.usd) p.append(' ', Object.assign(el('span', 'muted', FW.usd(t.usd)), { translate: false }));
        const q = el('p', 'small muted');
        q.translate = false;
        q.textContent = `${ago(t.at)}${t.px ? ` · ${px(t.px)}` : ''}`;
        mid.append(p, q);
        li.append(i, mid);
        if (t.px > 0 && t.now > 0) {
          const d = (t.now / t.px - 1) * 100;
          const s = el('strong', tone(d), pct(d));
          s.translate = false;
          s.title = 'Price since this trade';
          li.append(s);
        }
        return li;
      })
    );
  }
  async function person() {
    const x = await api('GET', `/api/people/u/${encodeURIComponent(seen)}`);
    $('#pp-one').hidden = false;
    $('#pp-title').textContent = 'Profile';
    for (const s of ['#pp-topcard', '#pp-mine', '#pp-me']) $(s).hidden = true;
    face(x.name, x.photo, $('#pp-one-face'));
    $('#pp-one-name').textContent = x.name;
    $('#pp-one-pct').textContent = x.shares ? pct(x.pct) : '';
    $('#pp-one-pct').className = `pp-pct ${tone(x.pct)}`;
    $('#pp-one-days').textContent = !x.shares
      ? 'This person does not share a wallet.'
      : x.pct !== null && !x.fresh
        ? 'The networks have not answered for a while: this number is old.'
        : lasts(x.days);
    drawCurve(x.curve);
    const f = $('#pp-one-follow');
    f.hidden = x.mine || (!x.shares && !x.following);
    f.textContent = x.following ? 'Stop following' : 'Follow';
    f.className = `btn ${x.following ? 'btn-ghost' : 'btn-safe'}`;
    f.onclick = async () => {
      say('');
      f.disabled = true;
      try {
        await api('POST', '/api/people/follow', { name: x.name, on: !x.following });
        await person();
      } catch (e) {
        say(e.message);
      }
      f.disabled = false;
    };
    $('#pp-one-tellbox').hidden = !x.following || !x.buys;
    $('#pp-one-tell').checked = x.tell;
    $('#pp-one-tell').onchange = async (e) => {
      try {
        await api('POST', '/api/people/follow', { name: x.name, tell: e.target.checked });
      } catch (er) {
        e.target.checked = !e.target.checked;
        say(er.message);
      }
    };
    if (x.open) trades(x.name).catch(() => {});
    else $('#pp-one-tradebox').hidden = true;
    const r = $('#pp-one-report');
    r.hidden = x.mine || !x.shares;
    r.onclick = async () => {
      if (r.dataset.sure !== '1') {
        r.dataset.sure = '1';
        r.textContent = 'Report: the photo or the name is not acceptable';
        return;
      }
      r.disabled = true;
      try {
        await api('POST', '/api/people/report', { name: x.name });
        r.textContent = 'Reported. Thank you.';
      } catch (e) {
        say(e.message);
        r.disabled = false;
      }
    };
  }

  // ---- the ranking, the people one follows, one's own profile ----
  function draw() {
    const t = data.top;
    const none = !t.people
      ? 'Nobody shares a wallet yet. Be the first: it is at the bottom of this page.'
      : t.first
        ? `The first ranking comes on ${day(t.first)}: a wallet has to be shared for 5 days.`
        : 'Nobody is in the ranking right now.';
    $('#pp-top').replaceChildren(
      ...(t.list.length ? t.list.map((x, i) => row(x, i, (y) => followBtn(y, load))) : [el('li', 'muted', none)])
    );
    $('#pp-following').replaceChildren(
      ...(data.following.length
        ? data.following.map((x) => {
            const li = row(x, null, (y) => followBtn(y, load));
            li.querySelector('.pp-who').append(
              el(
                'span',
                'small muted',
                !x.shares ? 'No longer shares a wallet' : x.buys && x.tell ? '7 days · you hear of purchases' : '7 days'
              )
            );
            return li;
          })
        : [el('li', 'muted', 'You follow nobody yet.')])
    );
    const m = data.me;
    face(m.name, m.photo, $('#pp-face'));
    $('#pp-name').textContent = m.name || '';
    $('#pp-name').parentNode.hidden = !m.name;
    $('#pp-nameform').hidden = !!m.name;
    $('#pp-nophoto').hidden = !m.photo;
    $('#pp-pick').textContent = m.photo ? 'Change the photo' : 'Choose a photo';
    $('#pp-state').textContent = m.closed
      ? 'This profile was closed by Fort Wallet.'
      : m.hidden
        ? 'Your photo was reported by several people. Only you see it now. Choose another one.'
        : !m.share
          ? 'Your photo is seen by the others only while you share a wallet.'
          : m.followers === 1
            ? '1 person follows you.'
            : `${m.followers} people follow you.`;
    const sel = $('#pp-wallet');
    const now = m.share ? m.share.wallet : sel.value || 'main';
    sel.replaceChildren(
      ...m.wallets.map((w) => {
        const o = el('option', '', w.name || (w.id === 'main' ? 'Main' : `Imported wallet ${w.no}`));
        if (w.name) o.translate = false;
        o.value = w.id;
        return o;
      })
    );
    if (m.wallets.some((w) => w.id === now)) sel.value = now;
    $('#pp-share-now').textContent = !m.share
      ? 'Nothing is shared. Nobody sees your performance and nobody can follow you.'
      : m.share.pct === null
        ? 'You share a wallet. Its first numbers come within two hours.'
        : m.share.days >= 2
          ? `You share a wallet. Its performance: ${pct(m.share.pct)} over ${Math.floor(m.share.days)} days.`
          : `You share a wallet. Its performance so far: ${pct(m.share.pct)}.`;
    $('#pp-buys').checked = !!(m.share && m.share.buys);
    if ($('#pp-open')) {
      $('#pp-open').checked = !!(m.share && m.share.open);
      $('#pp-amounts').checked = !!(m.share && m.share.amounts);
      $('#pp-amountsbox').hidden = !$('#pp-open').checked;
    }
    $('#pp-share-stop').hidden = !m.share;
    $('#pp-share-go').textContent = m.share ? 'Save my choice' : 'Share this wallet';
    $('#pp-agree').checked = false;
  }
  async function load() {
    data = await api('GET', '/api/people');
    draw();
  }

  $('#pp-nameform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const er = $('#pp-nick-error');
    er.textContent = '';
    setBusy(e.target, true);
    try {
      await api('POST', '/api/chat/nickname', { nickname: $('#pp-nick').value.trim() });
      await load();
    } catch (x) {
      er.textContent = x.message;
    }
    setBusy(e.target, false);
  });
  $('#pp-share').addEventListener('submit', async (e) => {
    e.preventDefault();
    const er = $('#pp-share-error');
    er.textContent = '';
    $('#pp-share-ok').textContent = '';
    if (!data.me.name) {
      er.textContent = 'Choose your public name first.';
      $('#pp-nick').focus();
      return;
    }
    if (!$('#pp-agree').checked) {
      er.textContent = 'Read the text, then tick the box.';
      return;
    }
    const other = data.me.share && data.me.share.wallet !== $('#pp-wallet').value;
    if (other && e.target.dataset.sure !== $('#pp-wallet').value) {
      e.target.dataset.sure = $('#pp-wallet').value;
      er.textContent = 'With another wallet, your performance starts again from zero. Press once more to confirm.';
      return;
    }
    setBusy(e.target, true);
    try {
      await api('POST', '/api/people/share', {
        on: true,
        wallet: $('#pp-wallet').value,
        buys: $('#pp-buys').checked,
        agree: data.version,
        ...($('#pp-open') && $('#pp-open').checked ? { open: true, amounts: $('#pp-amounts').checked, agreeOpen: data.openVersion } : {}),
      });
      await load();
      $('#pp-share-ok').textContent = 'Saved. You can stop at any moment.';
    } catch (x) {
      er.textContent = x.message;
    }
    setBusy(e.target, false);
  });
  if ($('#pp-open'))
    $('#pp-open').addEventListener('change', (e) => {
      $('#pp-amountsbox').hidden = !e.target.checked;
    });
  $('#pp-share-stop').addEventListener('click', async () => {
    $('#pp-share-error').textContent = '';
    $('#pp-share-ok').textContent = '';
    try {
      await api('POST', '/api/people/share', { on: false });
      await load();
      $('#pp-share-ok').textContent = 'Nothing is shared any more. Your performance was deleted.';
    } catch (x) {
      $('#pp-share-error').textContent = x.message;
    }
  });
  let wait = null;
  $('#pp-q').addEventListener('input', () => {
    clearTimeout(wait);
    wait = setTimeout(async () => {
      const t = $('#pp-q').value.trim();
      if (t.length < 2) {
        $('#pp-found').replaceChildren();
        return;
      }
      try {
        const r = await api('GET', `/api/people/find?q=${encodeURIComponent(t)}`);
        if ($('#pp-q').value.trim() !== t) return;
        $('#pp-found').replaceChildren(
          ...(r.list.length
            ? r.list.map((x) => row(x, null, (y) => followBtn(y, load)))
            : [el('li', 'muted', 'Nobody who shares a wallet has this name.')])
        );
      } catch (e) {
        say(e.message);
      }
    }, 300);
  });

  // ---- the photo: placed in a circle on the device, then made small. The original never leaves it ----
  const SIDE = 256;
  const cv = $('#pp-canvas');
  const N = cv.width;
  const box = $('#pp-crop');
  let img = null;
  let zoom = 1;
  let cx = 0;
  let cy = 0; // the point of the photo in the middle of the circle
  const perr = (m) => {
    $('#pp-photo-error').textContent = m || '';
  };
  const scale = () => (N / Math.min(img.width, img.height)) * zoom;
  function paint(ctx = cv.getContext('2d'), size = N, veil = true) {
    const half = N / scale() / 2;
    cx = Math.min(img.width - half, Math.max(half, cx));
    cy = Math.min(img.height - half, Math.max(half, cy));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#14181D';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, cx - half, cy - half, half * 2, half * 2, 0, 0, size, size);
    if (veil) {
      ctx.fillStyle = 'rgba(11,13,16,.72)';
      ctx.beginPath();
      ctx.rect(0, 0, size, size);
      ctx.arc(size / 2, size / 2, size / 2 - 3, 0, Math.PI * 2, true);
      ctx.fill();
      ctx.strokeStyle = '#E8EAED';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2 - 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  /** the photo as pixels, upright, at most 1600 pixels wide: a phone of today makes ones of 48 million, that a page cannot move smoothly */
  async function open(file) {
    let src = null;
    try {
      src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* an older browser, or a format it only knows as a picture */
    }
    if (!src)
      src = await new Promise((ok, no) => {
        if (file.size > 40e6) {
          no(new Error('big'));
          return;
        }
        const r = new FileReader();
        r.onerror = no;
        r.onload = () => {
          const i = new Image();
          i.onload = () => ok(i);
          i.onerror = no;
          i.src = r.result;
        };
        r.readAsDataURL(file);
      });
    const w = src.naturalWidth || src.width;
    const h = src.naturalHeight || src.height;
    if (!(w >= 64 && h >= 64)) throw new Error('small');
    const k = Math.min(1, 1600 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    if (src.close) src.close();
    return c;
  }
  $('#pp-pick').addEventListener('click', () => {
    perr('');
    $('#pp-file').click();
  });
  $('#pp-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    perr('');
    try {
      img = await open(f);
    } catch (x) {
      perr(
        x.message === 'small'
          ? 'This photo is too small. Choose one of at least 64 pixels.'
          : 'This photo could not be read here. Choose a JPEG or PNG file.'
      );
      return;
    }
    zoom = 1;
    cx = img.width / 2;
    cy = img.height > img.width ? img.height * 0.42 : img.height / 2;
    $('#pp-zoom').value = 0;
    $('#pp-crop-error').textContent = '';
    paint();
    box.showModal();
    cv.focus(); // on a tall photo, a face is above the middle
  });
  const setZoom = (z) => {
    zoom = Math.min(5, Math.max(1, z));
    $('#pp-zoom').value = String(Math.round((Math.log(zoom) / Math.log(5)) * 100));
    paint();
  };
  $('#pp-zoom').addEventListener('input', (e) => {
    zoom = 5 ** (Number(e.target.value) / 100);
    paint();
  });
  const fingers = new Map();
  let apart = 0;
  const dist = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    apart = fingers.size === 2 ? dist() : 0;
  });
  cv.addEventListener('pointermove', (e) => {
    const p = fingers.get(e.pointerId);
    if (!p || !img) return;
    const k = N / cv.getBoundingClientRect().width / scale() / fingers.size;
    cx -= (e.clientX - p.x) * k;
    cy -= (e.clientY - p.y) * k;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) {
      const d = dist();
      if (apart > 0) setZoom((zoom * d) / apart);
      apart = d;
    }
    paint();
  });
  for (const n of ['pointerup', 'pointercancel'])
    cv.addEventListener(n, (e) => {
      fingers.delete(e.pointerId);
      apart = 0;
    });
  cv.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      setZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08));
    },
    { passive: false }
  );
  cv.addEventListener('keydown', (e) => {
    const s = N / 28 / scale();
    const m = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key];
    if (m) {
      e.preventDefault();
      cx += m[0];
      cy += m[1];
      paint();
    } else if (e.key === '+' || e.key === '-') setZoom(zoom * (e.key === '+' ? 1.1 : 1 / 1.1));
  });
  $('#pp-cancel').addEventListener('click', () => box.close());
  box.addEventListener('close', () => {
    img = null;
    fingers.clear();
  });
  $('#pp-use').addEventListener('click', async () => {
    const er = $('#pp-crop-error');
    er.textContent = '';
    const b = $('#pp-use');
    b.disabled = true;
    try {
      // in two steps: a photo made four times smaller at once looks rough
      const mid = document.createElement('canvas');
      mid.width = mid.height = SIDE * 2;
      paint(mid.getContext('2d'), SIDE * 2, false);
      const out = document.createElement('canvas');
      out.width = out.height = SIDE;
      const x = out.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(mid, 0, 0, SIDE, SIDE);
      let jpeg = '';
      for (const q of [0.86, 0.78, 0.68, 0.55, 0.4]) {
        jpeg = out.toDataURL('image/jpeg', q).split(',')[1] || '';
        if (jpeg.length < 30_000) break;
      } // about 20 kB at most
      await api('POST', '/api/people/photo', { jpeg });
      box.close();
      await load();
    } catch (e) {
      er.textContent = e.message;
    }
    b.disabled = false;
  });
  $('#pp-nophoto').addEventListener('click', async () => {
    perr('');
    try {
      await api('POST', '/api/people/photo', { jpeg: null });
      await load();
    } catch (e) {
      perr(e.message);
    }
  });

  (seen ? person() : load()).catch((e) => say(e.message));
})();
