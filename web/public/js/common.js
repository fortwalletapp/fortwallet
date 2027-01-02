'use strict';
// Shared helpers. The password never leaves the browser: deriveAuth() turns it into a separate
// "login key" with PBKDF2-SHA256 (600,000 rounds). The wallet itself is locked with the password
// using the standard Ethereum keystore (scrypt), which needs the password, not the login key.
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const enc = new TextEncoder();
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

  async function deriveAuth(email, password) {
    const salt = enc.encode('fortwallet-login-v1:' + email.trim().toLowerCase());
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, key, 256);
    return hex(bits);
  }

  // Several wallets in one account (lib/wallets.js): a page says with each of its requests which wallet it shows, so that it never mixes two of them, whatever is
  // chosen meanwhile in another tab. wallet: another one than the page's ('main', or its reference)
  const PAGE = document.documentElement.dataset.wallet;
  const net = (url, { wallet = PAGE, ...opts } = {}) =>
    fetch(url, wallet && String(url).startsWith('/api/') ? { ...opts, headers: { ...opts.headers, 'X-Fort-Wallet': wallet } } : opts).catch(
      () => {
        throw Object.assign(new Error('No connection. Check your internet, then try again.'), { offline: true });
      }
    );
  // a form sent before the page knows the account waits for it, then goes by itself (slow connections)
  let meWait = null;
  document.addEventListener(
    'submit',
    (e) => {
      if (!meWait) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const f = e.target;
      meWait.then(
        () => setTimeout(() => f.requestSubmit(), 50),
        () => {}
      );
    },
    true
  );
  function api(method, path, body, wallet) {
    const p = ask(method, path, body, wallet);
    if (method === 'GET' && path === '/api/me') {
      const w = p.finally(() => {
        if (meWait === w) meWait = null;
      });
      w.catch(() => {});
      meWait = w;
    }
    return p;
  }
  let leaving = false; // one logs out: a question that was still on its way comes back refused, and must not lead to the login page
  async function ask(method, path, body, wallet) {
    const res = await net(path, {
      method,
      wallet,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      /* empty */
    }
    if (res.status === 401 && !leaving && location.pathname.startsWith('/app')) {
      location.href = '/login';
    }
    if (!res.ok) {
      const e = new Error(data.error || `The server refused (error ${res.status}). Try again in a moment.`);
      e.status = res.status;
      if (data.field) e.field = data.field;
      if (data.door) {
        e.door = data.door;
        document.dispatchEvent(new CustomEvent('fw-door', { detail: data.door })); /* js/door.js says what opens it */
      }
      throw e;
    }
    const tried = res.headers.get('X-Fort-Tries');
    if (tried) document.dispatchEvent(new CustomEvent('fw-try', { detail: tried })); /* js/door.js counts them on the page */
    return data;
  }

  // Rough strength estimate: length and variety. Shown as a bar, never blocks a 12+ character password.
  function strength(pw) {
    let pool = 0;
    if (/[a-z]/.test(pw)) pool += 26;
    if (/[A-Z]/.test(pw)) pool += 26;
    if (/[0-9]/.test(pw)) pool += 10;
    if (/[^A-Za-z0-9]/.test(pw)) pool += 30;
    const bits = pw.length * Math.log2(Math.max(pool, 1));
    if (/^(.)\1+$/.test(pw)) return 0;
    return Math.min(1, bits / 90);
  }

  // ---- amounts (integers in the smallest unit, as strings) ----
  function fmtUnits(raw, decimals, maxFrac = 6) {
    if (raw === null || raw === undefined) return '—';
    const v = BigInt(raw);
    const neg = v < 0n;
    const a = neg ? -v : v;
    const base = 10n ** BigInt(decimals);
    const whole = a / base;
    let frac = (a % base).toString().padStart(decimals, '0').slice(0, maxFrac).replace(/0+$/, '');
    const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + w + (frac ? '.' + frac : '');
  }
  // An amount as people type it, everywhere in the world: "1.5", "1,5", "1 234,56", "1,234.56". Returns it with a dot, or null.
  // "1,000" is one thousand for some and one for others: never guessed (it is money), see unclear().
  const unclear = (text) => /^[1-9]\d{0,2},\d{3}$/.test(String(text).normalize('NFKC').trim());
  function readNum(text) {
    let t = String(text).normalize('NFKC').trim();
    if (unclear(t)) return null;
    if (/^\d{1,3}([ \u2019']\d{3})+([.,]\d*)?$/.test(t)) t = t.replace(/[ \u2019']/g, '');
    if (/^\d{1,3}(,\d{3})+\.\d*$|^\d{1,3}(,\d{3}){2,}$/.test(t)) t = t.replace(/,/g, '');
    else if (/^\d{1,3}(\.\d{3})+,\d*$|^\d{1,3}(\.\d{3}){2,}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d*,\d*$/.test(t)) t = t.replace(',', '.');
    return /^\d*\.?\d*$/.test(t) && /\d/.test(t) ? t : null;
  }
  document.addEventListener('change', (e) => {
    const i = e.target;
    if (i && i.inputMode === 'decimal' && /[, \u2019']/.test(i.value)) {
      const n = readNum(i.value);
      if (n !== null) i.value = n;
    }
  }); // shows how it was read
  function parseUnits(text, decimals) {
    const t = readNum(text);
    if (t === null) return null;
    if (!/^\d*\.?\d*$/.test(t) || t === '' || t === '.') return null;
    const [w, f = ''] = t.split('.');
    if (f.length > decimals) return null;
    return BigInt(w || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
  }
  const usd = (n) =>
    n === null || Number.isNaN(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const price = (n) =>
    !(n > 0) ? '—' : n >= 1 ? usd(n) : `$${n.toFixed(Math.min(24, 3 - Math.floor(Math.log10(n)))).replace(/\.?0+$/, '')}`; // the price of one token, however small
  const toNum = (raw, decimals) => (raw === null ? 0 : Number(BigInt(raw)) / 10 ** decimals);

  // ---- identicon: a 5x5 symmetric pattern from the address, so look-alike addresses look different ----
  async function identicon(address, size = 36) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(address))));
    const c = document.createElement('canvas');
    c.width = c.height = size * 2;
    const g = c.getContext('2d');
    const hue = Math.round((h[0] / 255) * 360);
    g.fillStyle = `hsl(${hue},35%,16%)`;
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = `hsl(${(hue + 160) % 360},70%,66%)`;
    const cell = c.width / 5;
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < 3; x++) {
        if (h[1 + y * 3 + x] & 1) {
          g.fillRect(x * cell, y * cell, cell, cell);
          g.fillRect((4 - x) * cell, y * cell, cell, cell);
        }
      }
    return c.toDataURL('image/png');
  }

  // ---- breached-password check (Have I Been Pwned, k-anonymity: only 5 hex chars of a SHA-1 leave) ----
  async function pwnedCount(password) {
    try {
      const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', enc.encode(password))), (b) =>
        b.toString(16).padStart(2, '0')
      )
        .join('')
        .toUpperCase();
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 4000);
      const r = await fetch('https://api.pwnedpasswords.com/range/' + h.slice(0, 5), {
        headers: { 'Add-Padding': 'true' },
        signal: ctrl.signal,
        credentials: 'omit',
      });
      if (!r.ok) return 0;
      const line = (await r.text()).split('\n').find((l) => l.startsWith(h.slice(5)));
      return line ? Number(line.split(':')[1]) || 0 : 0;
    } catch {
      return 0;
    } // offline: do not block
  }
  const PWNED_MSG = 'This password appears in known data breaches. Choose another one.';

  const chunk = (a) =>
    String(a)
      .replace(/(.{4})/g, '$1 ')
      .trim();
  // an invite link (/signup?ref=CODE) is remembered in this tab until the account is opened
  try {
    const r = (new URLSearchParams(location.search).get('ref') || '').toUpperCase();
    if (/^[A-HJKMNP-Z2-9]{8}$/.test(r)) sessionStorage.setItem('fw-ref', r);
  } catch {
    /* private mode */
  }
  let chainsCache = null;
  async function getChains() {
    if (!chainsCache) chainsCache = await api('GET', '/api/chains');
    return chainsCache;
  }

  const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());
  // Same rules as the server (lib/security.js): 3-24 chars, a-z 0-9 . _ -, no staff-looking names.
  const RESERVED =
    /(fort.?wallet|admin|support|security|official|staff|moderator|helpdesk|customer.?service|^root$|^system$|^api$|^help$|^team$|^mod$|^null$|^undefined$|^wallet$)/;
  const validUsername = (u) => {
    const v = u.trim().toLowerCase();
    return /^[a-z0-9][a-z0-9._-]{1,22}[a-z0-9]$/.test(v) && !/[._-]{2}/.test(v) && !RESERVED.test(v);
  };
  const validLogin = (l) => validEmail(l) || validUsername(l);
  // Safety net: an error nobody caught must never look like "nothing happens". It shows in a bar at the bottom
  // with what went wrong and what to do. Pages with their own message bar (Vault) use it instead.
  function toast(msg, good) {
    // good: something went well, so not in the colour of an error
    const own = document.querySelector('#v-error, #c-error');
    if (own) {
      own.textContent = msg;
      return;
    }
    let bar = document.querySelector('#fw-toast');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'fw-toast';
      bar.className = 'v-status';
      bar.setAttribute('role', 'alert');
      bar.append(document.createElement('p'));
      document.body.append(bar);
    }
    bar.firstChild.className = good ? 'form-ok' : 'form-error';
    bar.firstChild.textContent = msg;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => {
      bar.firstChild.textContent = '';
    }, 12000);
  }
  const explainCrash = (m) =>
    `Something went wrong on this page (${String(m || 'unknown error').slice(0, 160)}). Reload the page (Ctrl+F5 or pull down on a phone) and try again. If it happens again, send us a screenshot.`;
  window.addEventListener('error', (e) => {
    if (e && e.message) toast(explainCrash(e.message));
  });
  // a refused API call already carries a message written for the user; anything else is unexpected
  window.addEventListener('unhandledrejection', (e) => {
    const r = e && e.reason;
    toast(r && r.status ? r.message : explainCrash(r && r.message ? r.message : r));
  });
  // A greyed-out button cannot be clicked, so it explains itself: data-why="..." is shown when someone taps it.
  document.addEventListener(
    'click',
    (e) => {
      const b = e.target.closest && e.target.closest('[aria-disabled="true"][data-why]');
      if (b) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toast(b.dataset.why);
      }
    },
    true
  );

  // (i) buttons: <button class="info" data-info="..."> shows the explanation in a bubble right after it.
  function closeInfos(except) {
    document.querySelectorAll('.info[aria-expanded="true"]').forEach((b) => {
      if (b === except) return;
      b.setAttribute('aria-expanded', 'false');
      if (b.nextElementSibling && b.nextElementSibling.classList.contains('info-pop')) b.nextElementSibling.remove();
    });
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.info');
    if (!b) {
      if (!(e.target.closest && e.target.closest('.info-pop'))) closeInfos(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const open = b.getAttribute('aria-expanded') === 'true';
    closeInfos(b);
    if (open) {
      b.setAttribute('aria-expanded', 'false');
      if (b.nextElementSibling && b.nextElementSibling.classList.contains('info-pop')) b.nextElementSibling.remove();
      return;
    }
    const pop = document.createElement('span');
    pop.className = 'info-pop';
    pop.setAttribute('role', 'note');
    pop.textContent = b.dataset.info;
    b.after(pop);
    b.setAttribute('aria-expanded', 'true');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeInfos(null);
  });

  // Copy buttons: <button data-copy="#element-id">. Copies that element's text.
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    const src = document.querySelector(b.dataset.copy);
    if (!src) return;
    const label = b.dataset.label || b.textContent;
    b.dataset.label = label;
    try {
      await navigator.clipboard.writeText(src.textContent.trim());
      b.textContent = 'Copied';
    } catch {
      b.textContent = 'Copy failed';
    }
    setTimeout(() => {
      b.textContent = label;
    }, 1500);
  });

  function bindMeter(input, bar, text) {
    input.addEventListener('input', () => {
      const s = strength(input.value);
      bar.style.width = Math.round(s * 100) + '%';
      bar.style.background = s < 0.45 ? 'var(--nr)' : s < 0.75 ? '#E8B34B' : 'var(--ng)';
      text.textContent =
        input.value.length < 12
          ? 'At least 12 characters.'
          : s < 0.45
            ? 'Weak: make it longer.'
            : s < 0.75
              ? 'Good. Longer is even better.'
              : 'Strong.';
    });
  }

  function setBusy(form, busy) {
    const go = busy && form.querySelector('button[type=submit].btn, button.btn-safe');
    if (go) go.setAttribute('aria-busy', 'true');
    else form.querySelectorAll('[aria-busy]').forEach((el) => el.removeAttribute('aria-busy'));
    form.querySelectorAll('button, input, textarea').forEach((el) => {
      el.disabled = busy;
    });
  }

  // The fields of an amount (views/amount.js). A long number gets smaller instead of being cut, also when the page writes it itself; a press anywhere in the box writes in it.
  const NATIVE = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  function amountLive(i) {
    if (i.dataset.long !== undefined) return i;
    const fit = () => {
      const n = NATIVE.get.call(i).length;
      i.dataset.long = n > 21 ? '3' : n > 14 ? '2' : n > 9 ? '1' : '0';
      if (i.onamount) i.onamount();
    };
    fit();
    Object.defineProperty(i, 'value', {
      configurable: true,
      get() {
        return NATIVE.get.call(i);
      },
      set(v) {
        NATIVE.set.call(i, v);
        fit();
      },
    });
    i.addEventListener('input', fit);
    return i;
  }
  document.querySelectorAll('.amt .amt-in').forEach(amountLive);
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.amt');
    if (!b || e.target.closest('button, select, input, a, label, summary')) return;
    const i = b.querySelector('.amt-in');
    if (i && !i.disabled) i.focus();
  });
  /** What a page knows of an amount. part(n): the text for n % of what one has (or null). worth(text): its value, in words, or ''. Returns a function that draws the value again (a price has arrived) */
  function amounts(id, { part, worth } = {}) {
    const i = amountLive(typeof id === 'string' ? $(id) : id);
    const box = i.closest('.amt');
    const line = box.querySelector('.amt-worth');
    const draw = () => {
      if (line && worth) {
        const t = i.value.trim() ? worth(i.value.trim()) : '';
        if (line.textContent !== t) line.textContent = t || '';
      }
    };
    i.onamount = draw;
    draw();
    if (part)
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-pct]');
        if (!b) return;
        const t = await part(Number(b.dataset.pct));
        if (t === null || t === undefined) return;
        i.value = t;
        i.dispatchEvent(new Event('input', { bubbles: true }));
      });
    return draw;
  }
  /** The coin beside a number: its logo and its symbol. Without an address, the symbol alone */
  function amountUnit(e, symbol, chainId, address) {
    if (!e) return;
    const k = `${symbol}|${chainId}|${address}`;
    if (e.dataset.k === k) return;
    e.dataset.k = k;
    const s = document.createElement('span');
    s.textContent = symbol || '';
    e.replaceChildren(...(symbol ? [...(chainId && address ? [img(tokenUrl(chainId, address, symbol), 26, '')] : []), s] : []));
  }
  /** The same field for an input that a page builds itself. unit: a text or an element; chips: [[value, text]] */
  function amountBox(i, { label = '', sign = '', unit = null, chips = [], small = false } = {}) {
    const mk = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    };
    const box = mk('label', `amt${small ? ' amt-s' : ''}`);
    i.type = 'text';
    i.inputMode = i.inputMode || 'decimal';
    i.autocomplete = 'off';
    i.classList.add('amt-in');
    if (!i.placeholder) i.placeholder = '0';
    const top = mk('span', 'amt-top');
    const name = mk('span', 'amt-label', label);
    top.append(name);
    const main = mk('span', 'amt-main');
    if (sign) {
      const s = mk('span', 'amt-sign', sign);
      s.setAttribute('aria-hidden', 'true');
      s.translate = false;
      main.append(s);
    }
    main.append(i);
    if (unit) {
      const u = mk('span', 'amt-unit');
      u.translate = false;
      u.append(unit);
      main.append(u);
    }
    box.append(top, main);
    const row = mk('span', 'amt-chips');
    for (const [v, t] of chips) {
      const b = mk('button', '', t);
      b.type = 'button';
      b.dataset.v = v;
      b.addEventListener('click', (e) => {
        e.preventDefault();
        i.value = v;
        i.dispatchEvent(new Event('input', { bubbles: true }));
      });
      row.append(b);
    }
    if (chips.length) box.append(row);
    amountLive(i);
    box.name_ = name;
    return box;
  }

  // on a phone the tabs of a section can be wider than the screen: show the current one
  {
    const n = document.querySelector('.subnav [aria-current=page]');
    if (n) n.parentElement.scrollLeft = n.offsetLeft - (n.parentElement.clientWidth - n.offsetWidth) / 2;
  }

  const embedded = () => document.documentElement.classList.contains('embed'); // shown inside the browser extension
  // menu and logout. The menu (small screens) closes again with its button, a tap outside it, Escape or a link in it.
  const closeMenu = () => {
    const m = $('#menu');
    const b = document.querySelector('[data-action="menu"]');
    if (m && m.classList.contains('open')) {
      m.classList.remove('open');
      if (b) b.setAttribute('aria-expanded', 'false');
    }
  };
  document.addEventListener('click', (e) => {
    if (!(e.target.closest && (e.target.closest('#menu') || e.target.closest('[data-action="menu"]')))) closeMenu();
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('#menu a')) closeMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });
  // the groups of the public menu (views/nav.js siteNav): under the pointer, by a press or with the keyboard; one at a time. On a phone the sheet shows them all
  {
    const L = [...document.querySelectorAll('.nv')];
    const fine = matchMedia('(hover:hover) and (min-width:981px)');
    let t = null;
    const set = (x) => {
      clearTimeout(t);
      for (const n of L) {
        const on = n === x;
        n.classList.toggle('is-open', on);
        n.firstElementChild.setAttribute('aria-expanded', String(on));
      }
    };
    for (const n of L) {
      const b = n.firstElementChild;
      b.addEventListener('click', () =>
        set(n.classList.contains('is-open') && !n.matches('.by-hover') ? null : (n.classList.remove('by-hover'), n))
      );
      n.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'mouse' || !fine.matches) return;
        clearTimeout(t);
        t = setTimeout(
          () => {
            if (n.classList.contains('is-open')) return;
            n.classList.add('by-hover');
            set(n);
          },
          L.some((x) => x.classList.contains('is-open')) ? 0 : 90
        );
      });
      n.addEventListener('pointerleave', (e) => {
        if (e.pointerType !== 'mouse' || !fine.matches) return;
        clearTimeout(t);
        t = setTimeout(() => {
          if (!n.contains(document.activeElement) || n.matches('.by-hover')) set(null);
        }, 180);
      });
      n.addEventListener('focusout', (e) => {
        if (e.relatedTarget && !n.contains(e.relatedTarget)) set(null);
      });
    }
    if (L.length) {
      document.addEventListener('click', (e) => {
        if (!(e.target.closest && e.target.closest('.nv'))) set(null);
      });
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const o = L.find((n) => n.classList.contains('is-open'));
        if (o) {
          set(null);
          o.firstElementChild.focus();
        }
      });
    }
  }
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-action]');
    if (!t) return;
    if (t.dataset.action === 'menu') {
      const m = $('#menu');
      const open = m.classList.toggle('open');
      t.setAttribute('aria-expanded', String(open));
    }
    if (t.dataset.action === 'logout') {
      leaving = true;
      await unlock.forget();
      try {
        await api('POST', '/api/logout', {});
      } finally {
        location.href = embedded() ? '/login' : '/';
      }
    }
  });

  // One password, 5 minutes, every page of this tab (buy, sell, swap, bridge, send, vault).
  // What is kept: the recovery phrase, encrypted with a random AES key that the browser cannot export (kept in this
  // site's IndexedDB), the ciphertext in this tab's sessionStorage, with its end time. Never the password, never on
  // our server. Logging out, "Lock now" or the 5 minutes end it; other tabs and other sites cannot read it.
  const unlock = (() => {
    const MS = 5 * 60 * 1000;
    const SKEY = 'fw-unlock';
    const b64 = (u8) => btoa(String.fromCharCode(...u8));
    const unb64 = (s2) => Uint8Array.from(atob(s2), (c) => c.charCodeAt(0));
    const db = () =>
      new Promise((ok, ko) => {
        const r = indexedDB.open('fw-unlock', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('k');
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ko(r.error);
      });
    const idb = async (mode, fn) => {
      const d = await db();
      return new Promise((ok, ko) => {
        const tx = d.transaction('k', mode);
        const r = fn(tx.objectStore('k'));
        tx.oncomplete = () => ok(r && r.result);
        tx.onerror = () => ko(tx.error);
      });
    };
    const read = () => {
      try {
        return JSON.parse(sessionStorage.getItem(SKEY) || 'null');
      } catch {
        return null;
      }
    };
    const left = () => {
      const x = read();
      return x && x.exp > Date.now() ? x.exp - Date.now() : 0;
    };
    async function forget() {
      const x = read();
      try {
        sessionStorage.removeItem(SKEY);
      } catch {
        /* */
      }
      try {
        await idb('readwrite', (st) => st.delete(`key-${x ? x.addr : ''}`));
      } catch {
        /* */
      }
    }
    async function remember(w, address) {
      if (!w.mnemonic || !window.crypto || !crypto.subtle) return;
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(w.mnemonic.phrase)));
      await idb('readwrite', (st) => st.put(key, `key-${String(address).toLowerCase()}`));
      sessionStorage.setItem(SKEY, JSON.stringify({ exp: Date.now() + MS, iv: b64(iv), ct: b64(ct), addr: String(address).toLowerCase() }));
    }
    async function recall(address) {
      const x = read();
      if (!x || x.exp <= Date.now() || x.addr !== String(address).toLowerCase()) {
        if (x) await forget();
        return null;
      }
      try {
        const key = await idb('readonly', (st) => st.get(`key-${x.addr}`));
        if (!key) {
          await forget();
          return null;
        }
        const phrase = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(x.iv) }, key, unb64(x.ct)));
        const w = window.ethers.Wallet.fromPhrase(phrase);
        if (w.address.toLowerCase() !== x.addr) {
          await forget();
          return null;
        }
        return w;
      } catch {
        await forget();
        return null;
      }
    }
    // The wallet for signing: a typed password always wins (and starts a new 5 minutes); otherwise the unlock.
    // address: of the account's own wallet. keep: false = this once only, no 5 minutes
    async function home(password, address, keystore, keep) {
      if (password) {
        let w;
        try {
          w = await window.ethers.Wallet.fromEncryptedJson(keystore, password);
        } catch {
          const e = new Error('Wrong password.');
          e.wrongPassword = true;
          throw e;
        }
        if (keep) await remember(w, address).catch(() => {});
        return w;
      }
      const w = await recall(address);
      if (w) return w;
      const e = new Error('Enter your password to sign.');
      e.noPassword = true;
      throw e;
    }
    // An imported wallet: the account's own wallet is opened first, and its 12 words open the locked key of the other one, here (keybox.js).
    const boxes = new Map();
    const libs = () => ({ ethers: window.ethers, FWSol: window.FWSol, FWBtc: window.FWBtc });
    async function wallet(password, address, { id = PAGE || 'main', keep = true } = {}) {
      if (id === 'main')
        return home(password, address, password ? (await api('GET', '/api/wallet/keystore', undefined, id)).keystore : null, keep);
      let k = null;
      if (password || !boxes.has(id)) {
        k = await api('GET', '/api/wallet/keystore', undefined, id);
        boxes.set(id, { ...k.wallet, main: k.address });
      }
      const b = boxes.get(id);
      const first = await home(password, b.main, k && k.keystore, keep);
      if (!first.mnemonic) throw new Error('This account has no 12 words, so its other wallets cannot be opened.');
      const w = await window.FWBox.unlock(first.mnemonic.computeSeed(), b, libs());
      if (address && w.address && w.address.toLowerCase() !== String(address).toLowerCase())
        throw new Error('This password opened a different wallet. Nothing was sent.');
      return w;
    }
    /** the Solana or Bitcoin key of an opened wallet */
    const sol = (w) => {
      const s = window.FWBox.solOf(w, libs());
      if (!s) throw new Error('This wallet has no Solana key.');
      return s;
    };
    const btc = (w) => {
      const s = window.FWBox.btcOf(w, libs());
      if (!s) throw new Error('This wallet has no Bitcoin key.');
      return s;
    };
    const clock = () => {
      const l = left();
      const m = Math.floor(l / 60000);
      const sec = String(Math.floor((l % 60000) / 1000)).padStart(2, '0');
      return `${m}:${sec}`;
    };
    // ---- Face ID / fingerprint ----
    // The device's own passkey gives a secret that exists only after a face, finger or device code check (WebAuthn "prf").
    // That secret locks a copy of the 12 words, kept in this browser only. Nothing about it is sent to the server.
    const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
    const fkey = (a) => `fw-face-${String(a).toLowerCase()}`;
    const face = {
      read: (a) => {
        try {
          return JSON.parse(localStorage.getItem(fkey(a)) || 'null');
        } catch {
          return null;
        }
      },
      has: (a) => !!face.read(a),
      off: (a) => {
        try {
          localStorage.removeItem(fkey(a));
        } catch {
          /* */
        }
      },
      async supported() {
        if (!window.PublicKeyCredential || !window.crypto || !crypto.subtle || document.documentElement.classList.contains('embed'))
          return false;
        try {
          return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
        } catch {
          return false;
        }
      },
      async key(secret, usage) {
        const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
        return crypto.subtle.deriveKey(
          { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('fort-wallet face unlock v1') },
          base,
          { name: 'AES-GCM', length: 256 },
          false,
          usage
        );
      },
      async secret(id, salt) {
        const c = await navigator.credentials.get({
          publicKey: {
            challenge: rnd(32),
            allowCredentials: [{ type: 'public-key', id, transports: ['internal'] }],
            userVerification: 'required',
            timeout: 60000,
            extensions: { prf: { eval: { first: salt } } },
          },
        });
        const r = c && c.getClientExtensionResults().prf;
        return r && r.results && r.results.first ? r.results.first : null;
      },
      async on(password, address, name) {
        const w = await wallet(password, address);
        if (!w.mnemonic) throw new Error('This wallet has no 12 words to lock.');
        const salt = rnd(32);
        let c;
        try {
          c = await navigator.credentials.create({
            publicKey: {
              challenge: rnd(32),
              rp: { name: 'Fort Wallet' },
              user: { id: rnd(16), name: name || 'Fort Wallet', displayName: name || 'Fort Wallet' },
              pubKeyCredParams: [
                { type: 'public-key', alg: -7 },
                { type: 'public-key', alg: -257 },
              ],
              authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
              timeout: 60000,
              extensions: { prf: { eval: { first: salt } } },
            },
          });
        } catch {
          throw new Error('Cancelled. Nothing was changed.');
        }
        const id = new Uint8Array(c.rawId);
        const x = c.getClientExtensionResults().prf || {};
        let s = x.results && x.results.first;
        if (!s && x.enabled) s = await face.secret(id, salt).catch(() => null);
        if (!s) throw new Error('This device or browser cannot protect your wallet this way yet. Your password keeps working.');
        const iv = rnd(12);
        const ct = new Uint8Array(
          await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await face.key(s, ['encrypt']), new TextEncoder().encode(w.mnemonic.phrase))
        );
        localStorage.setItem(fkey(address), JSON.stringify({ v: 1, id: b64(id), salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
      },
      async open(address) {
        // one look or one touch = the usual 5 minutes
        const x = face.read(address);
        if (!x) throw new Error('Not set up on this device.');
        let s;
        try {
          s = await face.secret(unb64(x.id), unb64(x.salt));
        } catch {
          throw new Error('Not recognised, or cancelled. You can type your password.');
        }
        let w = null;
        try {
          w = window.ethers.Wallet.fromPhrase(
            new TextDecoder().decode(
              await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(x.iv) }, await face.key(s, ['decrypt']), unb64(x.ct))
            )
          );
        } catch {
          /* below */
        }
        if (!w || w.address.toLowerCase() !== String(address).toLowerCase()) {
          face.off(address);
          throw new Error('This device could not open your wallet. Type your password, then set it up again in Security.');
        }
        await remember(w, address);
      },
    };
    let mePromise = null;
    const myAddress = () => {
      mePromise =
        mePromise ||
        api('GET', '/api/me')
          .then((m) => m.main)
          .catch(() => null);
      return mePromise;
    }; // of the account's own wallet: Face ID keeps its 12 words, which open the others
    // Password fields say when they can be left empty, and offer "Lock now".
    function hint(input) {
      if (!input || input.dataset.unlockHint) return;
      input.dataset.unlockHint = '1';
      const note = document.createElement('p');
      note.className = 'small muted unlock-note';
      input.insertAdjacentElement('afterend', note);
      const upd = () => {
        if (left()) {
          input.placeholder = `Unlocked (${clock()} left): you can leave this empty`;
          note.replaceChildren(document.createTextNode(`Signing is unlocked on every page for ${clock()}. `));
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'sw-link';
          b.textContent = 'Lock now';
          b.addEventListener('click', async () => {
            await forget();
            upd();
          });
          note.append(b);
        } else {
          input.placeholder = '';
          note.textContent = 'After you type it once, your password stays valid for 5 minutes on every page.';
        }
        if (fb) fb.hidden = !!left();
      };
      let fb = null;
      myAddress().then((a) => {
        // the button shows only where it was switched on
        if (!a || !face.has(a) || document.documentElement.classList.contains('embed')) return;
        fb = document.createElement('button');
        fb.type = 'button';
        fb.className = 'btn btn-neutral btn-sm face-btn';
        fb.textContent = 'Use Face ID or fingerprint';
        fb.hidden = !!left();
        const err = document.createElement('p');
        err.className = 'small sw-bad';
        err.setAttribute('role', 'alert');
        err.hidden = true;
        fb.addEventListener('click', async () => {
          fb.disabled = true;
          err.hidden = true;
          try {
            await face.open(a);
            upd();
            input.dispatchEvent(new Event('input', { bubbles: true }));
          } catch (e) {
            err.textContent = e.message;
            err.hidden = false;
            if (!face.has(a)) fb.hidden = true;
          }
          fb.disabled = false;
        });
        input.insertAdjacentElement('afterend', err);
        input.insertAdjacentElement('afterend', fb);
      });
      upd();
      setInterval(upd, 1000);
    }
    return { wallet, sol, btc, forget, left, clock, hint, MS, face };
  })();

  // ---- logos ----
  // Networks: our own icon set. Tokens: /api/logo, where the server decides: the real logo only for the network's coin,
  // our fixed list and tokens verified by the route service; plain letters for everything else (a logo is easy to copy,
  // so it must never make an unverified token look genuine).
  const NET_ICON = {
    robinhood: 'robinhood',
    'robinhood-testnet': 'robinhood',
    ethereum: 'ethereum',
    base: 'base',
    arbitrum: 'arbitrum-one',
    optimism: 'optimism',
    polygon: 'polygon',
    bsc: 'binance-smart-chain',
    solana: 'solana',
    bitcoin: 'bitcoin',
  };
  // networks added by the user carry their icon's name (from our own set)
  const iconOf = (c) => (c ? NET_ICON[c.key] || (/^[a-z0-9-]{1,40}$/.test(c.icon || '') ? c.icon : null) : null);
  function netIcon(c, size = 16) {
    const f = iconOf(c);
    if (!f) return null;
    const i = document.createElement('img');
    i.src = `/img/crypto/networks/${f}.svg`;
    i.alt = '';
    i.width = size;
    i.height = size;
    i.decoding = 'async';
    return i;
  }
  const letters = (sym) =>
    String(sym || '?')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase() || '?';
  const hueOf = (s) => {
    let h = 0;
    for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return h;
  };
  // a token's mark: logo (or letters) with the network's icon in the corner
  function tokenMark({ chain, address, symbol, unverified, extraClass = '' }) {
    const m = document.createElement('span');
    m.className = `tk-mark ${extraClass}`.trim();
    m.setAttribute('aria-hidden', 'true');
    if (unverified || !chain) {
      m.classList.add('tk-letters');
      m.style.background = `hsl(${hueOf(symbol)} 22% 30%)`;
      m.append(document.createTextNode(letters(symbol)));
    } else {
      const i = document.createElement('img');
      i.className = 'tk-img';
      i.alt = '';
      i.decoding = 'async';
      i.loading = 'lazy';
      i.src = `/api/logo/${encodeURIComponent(chain.id)}/${encodeURIComponent(address || 'native')}?s=${encodeURIComponent(letters(symbol))}`;
      m.append(i);
    }
    if (chain) {
      const n = netIcon(chain, 15);
      if (n) {
        n.className = 'tk-net';
        m.append(n);
      } else {
        const t = document.createElement('span');
        t.className = 'tk-net tk-net-txt';
        t.textContent = String(chain.short || '').slice(0, 2);
        m.append(t);
      }
    }
    return m;
  }

  // URLs of the pictures, for pieces of the page that only hold a value (a menu, a label)
  const netUrl = (c) => (iconOf(c) ? `/img/crypto/networks/${iconOf(c)}.svg` : null);
  const tokenUrl = (chainId, address, symbol) =>
    `/api/logo/${encodeURIComponent(chainId)}/${encodeURIComponent(address || 'native')}?s=${encodeURIComponent(letters(symbol))}`;
  const img = (src, size, cls) => {
    const i = document.createElement('img');
    i.src = src;
    i.alt = '';
    i.width = size;
    i.height = size;
    i.className = cls;
    i.decoding = 'async';
    return i;
  };
  // "Ethereum" with the Ethereum logo just in front
  function netLabel(c, text, size = 16) {
    const s = document.createElement('span');
    s.className = 'ico-label';
    const u = netUrl(c);
    if (u) s.append(img(u, size, 'ico ico-net'));
    s.append(document.createTextNode(text === undefined ? (c ? c.name : '') : text));
    return s;
  }
  // "0.5 USDC" with the USDC logo just in front (letters only for an unverified token: the server decides)
  function tokenLabel(chainId, address, symbol, text, size = 16) {
    const s = document.createElement('span');
    s.className = 'ico-label';
    s.append(img(tokenUrl(chainId, address, symbol), size, 'ico ico-tok'), document.createTextNode(text === undefined ? symbol : text));
    return s;
  }
  // A native menu cannot show pictures inside its list, so the chosen entry's logo is shown in the field itself.
  function decorateSelect(sel, urlFor, { small = false } = {}) {
    if (!sel || sel.dataset.ico) return;
    sel.dataset.ico = '1';
    const wrap = document.createElement('span');
    wrap.className = `sel-ico${small ? ' sel-ico-sm' : ''}`;
    sel.parentNode.insertBefore(wrap, sel);
    wrap.append(sel);
    const i = img('', small ? 16 : 20, 'sel-ico-img');
    i.hidden = true;
    wrap.prepend(i);
    let last = null;
    const sync = () => {
      const o = sel.options[sel.selectedIndex];
      let u = null;
      try {
        u = o ? urlFor(sel.value, o) : null;
      } catch {
        u = null;
      }
      if (u === last) return;
      last = u;
      if (u) {
        i.src = u;
        i.hidden = false;
        wrap.classList.add('has-ico');
      } else {
        i.hidden = true;
        wrap.classList.remove('has-ico');
      }
    };
    sel.addEventListener('change', sync);
    new MutationObserver(sync).observe(sel, { childList: true, subtree: true });
    setInterval(sync, 400); // a value set by the page itself fires no event
    sync();
  }

  // the change over 24 hours, as a small coloured figure: green above 0 %, red below, grey at 0; nothing when unknown
  function changeEl(pct) {
    const s = document.createElement('span');
    if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) {
      s.className = 'chg chg-none';
      return s;
    }
    const v = Number(pct);
    const r = Math.round(v * 100) / 100;
    s.className = `chg ${r > 0 ? 'chg-up' : r < 0 ? 'chg-down' : 'chg-flat'}`;
    s.textContent = `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(2)}%`;
    s.title = 'Change over the last 24 hours';
    return s;
  }
  // The only way a page talks to a network: through this site. The network is described without ethers' built-in extras: for
  // Polygon they fetch the fees from an outside website, which the page's security policy forbids (bug found on 24 Dec 2026).
  // The fees then come from the network itself (eth_maxPriorityFeePerGas and the last block).
  // Sends a signed transaction, and when the answer is lost sends the SAME one again: it can only happen once. Only if nobody can say
  // whether it left does it stop, with e.unsure: the pages then ask to look at the transactions first, and never sign a second one.
  const UNSURE =
    'The connection was lost while sending. This transaction may have left: look at the transactions on your wallet page before you try again.';
  /** two refusals that nodes say in words that nobody understands. In both, nothing has left */
  const plainly = (m) =>
    /less than block base fee|max fee per gas|fee cap/i.test(m || '')
      ? 'The network fee went up while you were signing. Nothing was sent: try again.'
      : /replacement transaction|underpriced/i.test(m || '')
        ? 'Another transaction of this wallet is still on its way. Nothing was sent: wait a moment, then try again.'
        : m;
  async function broadcast(id, method, params, known, extra) {
    // extra: { xpay } = this transaction is the payment prepared by a tweet
    for (let n = 0; n < 5; n += 1) {
      if (n)
        await new Promise((r) => {
          setTimeout(r, 1500 * n);
        });
      let j = null;
      try {
        const r = await net(`/api/rpc/${id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params, ...(extra || {}) }),
        });
        j = r.status >= 500 ? null : await r.json();
      } catch {
        j = null;
      }
      if (j && !j.error) {
        document.dispatchEvent(new CustomEvent('fw-sent', { detail: { chainId: id } }));
        if (embedded()) window.parent.postMessage({ fw: 'tx', chainId: Number(id) || id }, location.origin);
        return j.result;
      }
      /* Fort City shows it leaving. Only to a page of ours */ const e =
        j && (typeof j.error === 'string' ? { message: j.error } : j.error);
      if (e && e.code !== -32010) {
        if (n && known && /already|known|processed/i.test(e.message || '')) return known;
        throw new Error(plainly(e.message) || 'The network refused this transaction.');
      }
    }
    throw Object.assign(new Error(UNSURE), { unsure: true });
  }
  const provider = (id) => {
    const { ethers } = window;
    const network = new ethers.Network(`chain-${id}`, Number(id));
    const p = new ethers.JsonRpcProvider(`${location.origin}/api/rpc/${id}`, network, {
      staticNetwork: network,
      batchMaxCount: 1,
      cacheTimeout: -1,
    }); // no cache: on a fast network, an answer from a quarter of a second ago is already old
    p.broadcastTransaction = async (raw) => {
      const { hash, nonce } = ethers.Transaction.from(raw);
      await broadcast(id, 'eth_sendRawTransaction', [raw], hash);
      return { hash, nonce, wait: (n, t) => p.waitForTransaction(hash, n, t) };
    };
    // asks for the receipt until it is there: a lost connection or a quiet network does not break the wait
    p.waitForTransaction = async (hash, n, ms = 180_000) => {
      const end = Date.now() + ms;
      for (let i = 0; ; i += 1) {
        const r = await p.getTransactionReceipt(hash).catch(() => null);
        if (r) return r;
        if (Date.now() > end) throw new Error('The network has not confirmed yet. Check again in a minute.');
        await new Promise((y) => {
          setTimeout(y, i < 10 ? 700 : 2500);
        });
      }
    };
    return p;
  };

  /** asks again and again, as long as somebody looks: nothing behind another tab, and four times less often once nobody has touched the page for three minutes. What was skipped comes at the first movement */
  const QUIET = 180_000;
  let touched = Date.now();
  const owing = new Set();
  const pay = () => {
    if (!document.hidden)
      for (const f of [...owing]) {
        owing.delete(f);
        f();
      }
  };
  for (const k of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'])
    addEventListener(
      k,
      () => {
        const long = Date.now() - touched > QUIET;
        touched = Date.now();
        if (long) pay();
      },
      { passive: true, capture: true }
    );
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      touched = Date.now();
      pay();
    }
  });
  const every = (f, ms) => {
    let n = 0;
    return setInterval(() => {
      n += 1;
      if (document.hidden || (Date.now() - touched > QUIET && n % 4)) {
        owing.add(f);
        return;
      }
      owing.delete(f);
      f();
    }, ms);
  };

  // what moves without end rests as long as nobody sees it (.is-away in site.css)
  const MOVES = '.nw-strip,.nw-live,.tb-count,.px-tape,.px-live,.ln-dot,.fo-dot,.gf-day';
  if (window.IntersectionObserver && document.querySelector(MOVES)) {
    const seen = new IntersectionObserver((l) => {
      for (const x of l) x.target.classList.toggle('is-away', !x.isIntersecting);
    });
    for (const x of document.querySelectorAll(MOVES)) seen.observe(x);
  }

  // the language menu: the choice stays on this device and wins over the country (inside the extension, the server writes it down)
  document.addEventListener('change', (e) => {
    const s = e.target.closest && e.target.closest('[data-lang]');
    if (!s) return;
    document.cookie = `fw_lang=${s.value}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
    const u = new URL(location.href);
    if (embedded()) {
      u.searchParams.set('lang', s.value);
      location.replace(u.href);
      return;
    }
    u.searchParams.delete('lang');
    if (u.href === location.href) location.reload();
    else location.replace(u.href);
  });
  // the bell: how many messages are waiting (pages of the account only)
  if (document.querySelector('#bell-n'))
    api('GET', '/api/notices?count=1')
      .then((r) => {
        const b = $('#bell-n');
        if (r.unread && location.pathname !== '/app/alerts') {
          b.textContent = r.unread > 9 ? '9+' : String(r.unread);
          b.hidden = false;
        }
      })
      .catch(() => {});

  // The other ways to pay something (js/counter.js, loaded when it is needed): our own token for half of the price, or dollars and coins of any network. Drawn after `at`. ticket: it is paid already, or 'free': one of the free tries of the account (lib/doors.js)
  function payElse(at, { what, title, ticket, fort = '', done }) {
    const old = at.nextElementSibling;
    if (old && old.classList.contains('ct-open')) old.remove();
    if (!what) return;
    const b = document.createElement(ticket ? 'div' : 'button');
    b.className = ticket ? 'ct-open ct-paid' : 'ct-open';
    const i = document.createElement('img');
    i.src = '/img/logo.svg';
    i.alt = '';
    i.width = i.height = 24;
    const t = document.createElement('span');
    const s = document.createElement('strong');
    const m = document.createElement('small');
    const put = (to, text, name) => {
      const e = document.createElement('span');
      e.textContent = text;
      if (name) e.translate = false;
      to.append(e);
    };
    if (ticket === 'free') {
      put(s, 'Free');
      put(m, 'This is one of your free tries: you only pay the network.');
    } else if (ticket) {
      put(s, 'Already paid');
      put(m, 'This one is paid: you only have to sign it.');
    } else {
      if (fort) {
        put(s, fort, true);
        s.append(' ');
        put(s, 'for half the price');
      } else put(s, 'Pay another way');
      put(m, 'Or dollars and coins, on the network you like.');
    }
    t.append(s, m);
    b.append(i, t);
    at.after(b);
    if (ticket) return;
    b.type = 'button';
    b.addEventListener('click', async () => {
      if (!window.FW.counter)
        await new Promise((ok) => {
          const x = document.createElement('script');
          x.src = '/js/counter.js';
          x.onload = x.onerror = ok;
          document.head.append(x);
        });
      if (window.FW.counter) window.FW.counter({ what, title, done });
    });
  }
  /** what a node says when it refuses, without the lines of zeros that some of them add */
  const brief = (m) =>
    String(m || '')
      .replace(/(0x)?[0-9a-f]{65,}/gi, '')
      .replace(/[\s:,;(]+$/, '')
      .trim()
      .slice(0, 160) || 'Network error';
  /** the gas that a trade may use: what the route service says, or what the network asks when that is more. With too little, it fails on the blockchain and its fee is lost */
  const gasFor = (said, asked) => {
    const a = said ? (BigInt(said) * 12n) / 10n : 0n;
    const b = (BigInt(asked || 0) * 13n) / 10n;
    return a > b ? a : b || undefined;
  };
  window.FW = {
    every,
    payElse,
    gasFor,
    brief,
    amounts,
    amountBox,
    amountUnit,
    net,
    broadcast,
    UNSURE,
    readNum,
    unclear,
    price,
    provider,
    changeEl,
    netUrl,
    tokenUrl,
    netLabel,
    tokenLabel,
    decorateSelect,
    netIcon,
    tokenMark,
    unlock,
    $,
    api,
    deriveAuth,
    strength,
    validEmail,
    validUsername,
    validLogin,
    toast,
    bindMeter,
    setBusy,
    fmtUnits,
    parseUnits,
    usd,
    toNum,
    identicon,
    pwnedCount,
    PWNED_MSG,
    chunk,
    getChains,
  };
})();
