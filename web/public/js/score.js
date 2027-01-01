'use strict';
// "How easy is your wallet to hack?" (/score, and the field on the home page). The address goes to our server in the body of a request, never in a link:
// what is shared is the mark alone. The picture is drawn here, on this device.
(function () {
  const { $, api, usd, getChains } = window.FW;
  const form = $('#sc-form');
  if (!form) return;
  const box = $('#sc-address');
  const KEY = 'fw-score';
  const page = $('#score');
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const oops = (t) => {
    $('#sc-error').textContent = t || '';
  };
  const looks = (t) => /(?:^|[^0-9a-zA-Z])0x[0-9a-fA-F]{40}(?![0-9a-zA-Z])/.test(t);
  const secret = (t) => t.split(/\s+/).length >= 11 || /^(0x)?[0-9a-fA-F]{64}$/.test(t);
  /** a secret never leaves this page, not even towards us */
  const refuse = (t) => {
    if (secret(t)) {
      box.value = '';
      oops('Stop: this looks like a secret, not an address. Never paste your key or your words anywhere. Nothing was sent.');
      return true;
    }
    if (!t) {
      oops('Paste a wallet address: 0x and 40 characters.');
      box.focus();
      return true;
    }
    return false;
  };
  if (!page) {
    // the home page: the answer has its own page
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = box.value.trim();
      if (refuse(t)) return;
      if (!looks(t)) {
        oops('Paste a wallet address: 0x and 40 characters.');
        return;
      }
      try {
        sessionStorage.setItem(KEY, t);
      } catch {
        /* the page asks again */
      }
      location.href = '/score';
    });
    return;
  }
  const LEVEL = {
    strong: [
      'No open door found',
      'Nothing we can read lets somebody else take money from this address. Keep it that way: read before you sign.',
    ],
    good: ['Good, with a door or two left open', 'Nothing urgent. A few minutes are enough to close what you no longer use.'],
    fair: ['Several doors are open', 'If one of these contracts is hacked tomorrow, your tokens can leave without you.'],
    weak: ['An easy target', 'Somebody could take money from this wallet without asking you again. Close these doors today.'],
    danger: [
      'Act today',
      'Somebody can take money from this wallet right now. Remove the permissions below, or move your money to a new wallet.',
    ],
  };
  const money = (n) => usd(n);
  const one = (n, a, b) => (n === 1 ? a : b);
  const LINE = {
    bad: (n) => one(n, 'One permission belongs to an address known for thefts.', `${n} permissions belong to addresses known for thefts.`),
    person: (n) =>
      one(
        n,
        'One permission was given to an ordinary wallet, not to an app. Serious apps never ask for that.',
        `${n} permissions were given to ordinary wallets, not to apps. Serious apps never ask for that.`
      ),
    'lent-bad': () => 'This address obeys a program known for thefts. Whatever arrives here can leave at once: use a new wallet.',
    'lent-unknown': () => 'This address obeys a program that we do not know. If you did not choose it, use a new wallet.',
    closed: (n) =>
      one(
        n,
        'One contract with a wide permission hides its code: nobody can check what it does.',
        `${n} contracts with a wide permission hide their code: nobody can check what they do.`
      ),
    'open-money': (n) =>
      one(
        n,
        'One app can take everything you hold of a token, whenever it wants.',
        `${n} permissions let apps take everything you hold of a token, whenever they want.`
      ),
    'open-empty': (n) =>
      one(
        n,
        'One unlimited permission waits for a token you no longer hold. The day you buy it again, it works.',
        `${n} unlimited permissions wait for tokens you no longer hold. The day you buy them again, they work.`
      ),
    'one-key': () => 'One single key opens everything here. Whoever steals it takes it all in a minute.',
  };
  let now = null;
  let chains = new Map();
  let turn = 0;
  function draw(r) {
    now = r;
    $('#sc-result').hidden = false;
    $('#sc-result').dataset.level = r.level;
    $('#sc-num').textContent = String(r.score);
    $('#sc-arc').style.strokeDasharray = `${r.score} 100`;
    const [title, say] = LEVEL[r.level];
    $('#sc-title').textContent = title;
    $('#sc-say').textContent = say;
    $('#sc-who').textContent = r.address;
    const lines = r.lines.map(([k, n, cut]) => {
      const li = el('li');
      li.append(el('span', '', LINE[k](n)), el('strong', 'sc-cut', `−${cut}`));
      return li;
    });
    const good = (t) => {
      const li = el('li', 'sc-good');
      li.append(el('span', '', t));
      return li;
    };
    if (r.contract)
      lines.push(
        good(
          'This address is a contract, for example a wallet with several signatures. Who may use it is written in its code, and we do not judge that.'
        )
      );
    if (r.fresh) lines.push(good('This wallet has never sent anything on these networks: it cannot have opened a door there.'));
    else if (!r.lines.some(([k]) => ['bad', 'person', 'closed', 'open-money', 'open-empty'].includes(k)) && r.listed.length)
      lines.push(good('No unlimited permission is open.'));
    for (const c of r.codes) if (c.name) lines.push(good(`This address uses the smart features of ${c.name}: a program we know.`));
    if (r.dust)
      lines.push(
        good(
          one(
            r.dust,
            'One permission on a token without any market was left out: nothing of value can leave through it.',
            `${r.dust} permissions on tokens without any market were left out: nothing of value can leave through them.`
          )
        )
      );
    $('#sc-lines').replaceChildren(...lines);
    const seen = [];
    if (r.missed.length)
      seen.push(`Not read in full this time: ${r.missed.join(', ')}. The mark can be lower once they answer: try again in a minute.`);
    if (r.unlisted.length) seen.push(`Without the list of permissions: ${r.unlisted.join(', ')}.`);
    $('#sc-seen').textContent = seen.join(' ');
    $('#sc-perms-box').hidden = !r.permissions.length;
    $('#sc-perms-say').textContent =
      r.risk >= 1
        ? `${money(r.risk)} can leave today through these permissions, without asking you.`
        : 'These permissions are open. Nothing of value can leave through them today, but they stay.';
    $('#sc-perms').replaceChildren(
      ...r.permissions.map((p) => {
        const li = el('li');
        const c = chains.get(p.chainId) || { id: p.chainId, name: p.network };
        const d = el('div', 'grow');
        const t = el('strong', '', p.unlimited ? `All the ${p.symbol}` : `Some ${p.symbol}`);
        d.append(t, el('span', 'small muted', p.usd >= 1 ? `${p.network} · ${money(p.usd)} today` : p.network));
        const who = el(
          'span',
          'small muted sc-spender',
          p.name
            ? `Allowed to ${p.name}`
            : p.said
              ? `Allowed to a contract that calls itself ${p.said}`
              : p.danger === 'person'
                ? 'Allowed to an ordinary wallet'
                : 'Allowed to a contract'
        );
        d.append(who);
        const a = el('span', 'mono small muted sc-spender', p.spender);
        a.translate = false;
        d.append(a);
        const [w, k] =
          p.danger === 'bad'
            ? ['known thief', 'danger']
            : p.danger === 'person'
              ? ['suspicious', 'danger']
              : p.danger === 'closed'
                ? ['hidden code', 'danger']
                : p.unlimited
                  ? ['unlimited', 'neutral']
                  : ['limited', 'neutral'];
        li.append(
          window.FW.tokenMark({ chain: c, address: p.token, symbol: p.symbol, extraClass: 'pf-mark' }),
          d,
          el('span', `stamp stamp-${k}`, w)
        );
        return li;
      })
    );
    const rows = [...$('#sc-perms').children];
    const more = $('#sc-more');
    more.hidden = rows.length <= 6;
    rows.slice(6).forEach((x) => {
      x.hidden = true;
    });
    more.textContent = `Show all ${rows.length}`;
    more.onclick = () => {
      rows.forEach((x) => {
        x.hidden = false;
      });
      more.hidden = true;
    };
    $('#sc-result').scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
  }
  const STEPS = ['Reading seven networks…', 'Looking for permissions still open…', 'Checking each one on the blockchain…', 'Almost there…'];
  async function go(text) {
    oops('');
    if (refuse(text)) return;
    const mine = (turn += 1);
    $('#sc-result').hidden = true;
    $('#sc-wait').hidden = false;
    $('#sc-go').disabled = true;
    let i = 0;
    $('#sc-wait-text').textContent = STEPS[0];
    const t = setInterval(() => {
      i = Math.min(i + 1, STEPS.length - 1);
      $('#sc-wait-text').textContent = STEPS[i];
    }, 3500);
    try {
      const r = await api('POST', '/api/score', { address: text });
      if (mine === turn) {
        $('#sc-wait').hidden = true;
        draw(r);
      }
    } catch (e) {
      if (mine === turn) oops(e.message);
    } finally {
      clearInterval(t);
      if (mine === turn) {
        $('#sc-wait').hidden = true;
        $('#sc-go').disabled = false;
      }
    }
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    go(box.value.trim());
  });
  const mineBtn = $('#sc-mine');
  if (mineBtn)
    mineBtn.addEventListener('click', async () => {
      try {
        const m = await api('GET', '/api/me');
        if (!m.address) return oops('This wallet has no address on these networks.');
        box.value = m.address;
        go(m.address);
      } catch (e) {
        oops(e.message);
      }
      return undefined;
    });

  // ---- sharing: the mark, never the address ----
  const COLOR = { strong: '#4FD18B', good: '#8FD18B', fair: '#E7C889', weak: '#F0A06B', danger: '#F0646B' };
  $('#sc-share').addEventListener('click', () => {
    const text =
      now.score >= 70
        ? `My wallet got ${now.score}/100 on the Fort Wallet hack test. And yours? No account, just a public address.`
        : `My wallet got ${now.score}/100 on the Fort Wallet hack test. I have doors to close... And you? No account, just a public address.`;
    const u = new URL('https://x.com/intent/post');
    u.searchParams.set('text', text);
    u.searchParams.set('url', `https://www.fortwallet.app/score?got=${now.score}`);
    window.open(u.href, '_blank', 'noopener,noreferrer');
  });
  $('#sc-image').addEventListener('click', async () => {
    const c = el('canvas');
    c.width = 1200;
    c.height = 675;
    const g = c.getContext('2d');
    const color = COLOR[now.level];
    const font = (w, s, f = 'Manrope') => `${w} ${s}px ${f}, Inter, system-ui, sans-serif`;
    try {
      await Promise.all([document.fonts.load(font(700, 150)), document.fonts.load(font(600, 54))]);
    } catch {
      /* the letters of the device */
    }
    const bg = g.createLinearGradient(0, 0, 1200, 675);
    bg.addColorStop(0, '#0B0D10');
    bg.addColorStop(1, '#171C22');
    g.fillStyle = bg;
    g.fillRect(0, 0, 1200, 675);
    g.lineWidth = 34;
    g.lineCap = 'round';
    g.strokeStyle = '#232830';
    g.beginPath();
    g.arc(310, 350, 190, 0, 2 * Math.PI);
    g.stroke();
    if (now.score) {
      g.strokeStyle = color;
      g.shadowColor = color;
      g.shadowBlur = 38;
      g.beginPath();
      g.arc(310, 350, 190, -Math.PI / 2, -Math.PI / 2 + (2 * Math.PI * now.score) / 100);
      g.stroke();
      g.shadowBlur = 0;
    }
    g.fillStyle = '#E8EAED';
    g.textAlign = 'center';
    g.font = font(700, 150);
    g.fillText(String(now.score), 310, 390);
    g.font = font(500, 30);
    g.fillStyle = '#A3ABB6';
    g.fillText($('#sc-ring span').textContent, 310, 442);
    g.textAlign = 'left';
    const wrap = (t, x, y, w, h) => {
      let line = '';
      let top = y;
      for (const word of t.split(/(?<=[\s，。])/)) {
        if (line && g.measureText(line + word).width > w) {
          g.fillText(line.trim(), x, top);
          line = word;
          top += h;
        } else line += word;
      }
      g.fillText(line.trim(), x, top);
      return top;
    };
    g.font = font(600, 34);
    g.fillStyle = '#B8C7D9';
    wrap(document.querySelector('#score h1').textContent, 590, 190, 540, 44);
    g.font = font(700, 58);
    g.fillStyle = color;
    const y = wrap($('#sc-title').textContent, 590, 320, 540, 70);
    g.font = font(500, 30);
    g.fillStyle = '#E8EAED';
    g.fillText('fortwallet.app/score', 590, Math.max(y + 90, 500));
    const img = new Image();
    img.src = '/img/app-192.png';
    try {
      await img.decode();
      g.drawImage(img, 1080, 48, 72, 72);
    } catch {
      /* without the logo */
    }
    c.toBlob((b) => {
      if (!b) return;
      const a = el('a');
      a.href = URL.createObjectURL(b);
      a.download = `fort-wallet-test-${now.score}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, 'image/png');
  });
  (async () => {
    chains = await getChains()
      .then((c) => new Map(c.chains.map((x) => [x.id, x])))
      .catch(() => new Map());
    let t = null;
    try {
      t = sessionStorage.getItem(KEY);
      sessionStorage.removeItem(KEY);
    } catch {
      /* nothing kept */
    }
    if (t) {
      box.value = t;
      go(t);
    }
  })();
})();
