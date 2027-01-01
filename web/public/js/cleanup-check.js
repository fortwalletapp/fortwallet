'use strict';
// "How much SOL sleeps in your wallet?" (/cleanup), for anyone. The address goes to our server in the body of a request, never in a link: what is shared is the amount
// alone. The picture is drawn here, on this device.
(function () {
  const { $, api, usd, fmtUnits } = window.FW;
  const form = $('#cc-form');
  if (!form) return;
  const box = $('#cc-address');
  let now = null;
  let turn = 0;
  const el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x !== undefined) e.textContent = x;
    return e;
  };
  const oops = (t) => {
    $('#cc-error').textContent = t || '';
  };
  const one = (n, a, b) => (n === 1 ? a : b);
  /** words, a key, a key file: a secret never leaves this page, not even towards us */
  const secret = (t) =>
    t.split(/\s+/).length >= 11 ||
    /^(0x)?([0-9a-fA-F]{64}|[0-9a-fA-F]{128})$/.test(t) ||
    /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(t) ||
    /^\[\s*\d{1,3}(\s*,\s*\d{1,3}){20,}/.test(t);
  const sol = (raw) => {
    const v = BigInt(raw);
    return fmtUnits(v, 9, v >= 10_000_000n ? 4 : 6);
  };
  const short = (raw) => {
    const v = Number(raw) / 1e9;
    return String(v >= 1 ? Math.floor(v * 100) / 100 : Math.floor(v * 10_000) / 10_000);
  };
  const money = (raw, p) => {
    if (!p) return '';
    const v = (Number(raw) / 1e9) * p;
    return v > 0 && v < 0.01 ? 'less than $0.01' : `about ${usd(v)}`;
  };
  function draw(r) {
    now = r;
    const back = BigInt(r.back);
    $('#cc-result').hidden = false;
    $('#cc-num').textContent = sol(r.back);
    $('#cc-usd').textContent = back > 0n ? money(r.back, r.usd) : 'Nothing sleeps here today.';
    $('#cc-who').textContent = r.address;
    $('#cc-next').hidden = !(back > 0n);
    $('#cc-share').hidden = $('#cc-image').hidden = back < 100_000n;
    const parts = [
      ['extra', BigInt(r.extra.sol)],
      ['empty', BigInt(r.empty.sol)],
    ];
    const all = parts.reduce((n, [, v]) => n + Number(v), 0);
    $('#cc-bar').replaceChildren(
      ...parts
        .filter(([, v]) => v > 0n)
        .map(([k, v]) => {
          const s = el('span', `cu-${k}`);
          s.style.flexGrow = String(Math.max(0.02, Number(v) / all));
          return s;
        })
    );
    const line = (t, v, cls) => {
      const li = el('li', cls);
      li.append(el('span', '', t), el('strong', 'mono', v));
      return li;
    };
    const l = [];
    if (r.extra.n)
      l.push(
        line(
          one(
            r.extra.n,
            'One account holds a deposit in excess. It comes back without closing anything, and its tokens do not move.',
            `${r.extra.n} accounts hold a deposit in excess. It comes back without closing anything, and their tokens do not move.`
          ),
          `${sol(r.extra.sol)} SOL`,
          'cu-extra'
        )
      );
    if (r.empty.n)
      l.push(
        line(
          one(
            r.empty.n,
            'One account is empty: it gives its whole deposit back when it closes.',
            `${r.empty.n} accounts are empty: they give their whole deposit back when they close.`
          ),
          `${sol(r.empty.sol)} SOL`,
          'cu-empty'
        )
      );
    if (r.wsol.n)
      l.push(
        line("Wrapped SOL, which is already this wallet's money, in the form that exchanges use.", `${sol(r.wsol.sol)} SOL`, 'cu-plain')
      );
    if (r.held.n)
      l.push(
        line(
          one(
            r.held.n,
            'One account still holds a token. If its owner sells or burns it, this much more comes back.',
            `${r.held.n} accounts still hold tokens. If their owner sells or burns them all, this much more comes back.`
          ),
          `+ ${sol(r.held.sol)} SOL`,
          'cu-plain'
        )
      );
    if (!l.length)
      l.push(
        el(
          'li',
          'muted',
          r.accounts ? 'Every account of this wallet is already as light as it can be.' : 'This address has no token account on Solana.'
        )
      );
    $('#cc-lines').replaceChildren(...l);
    $('#cc-result').scrollIntoView({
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
      oops('Paste a Solana address: 32 to 44 letters and numbers.');
      box.focus();
      return;
    }
    const mine = (turn += 1);
    $('#cc-result').hidden = true;
    $('#cc-wait').hidden = false;
    $('#cc-go').disabled = true;
    try {
      const r = await api('POST', '/api/cleanup', { address: text });
      if (mine === turn) {
        $('#cc-wait').hidden = true;
        /* before the page goes down: else what follows moves up, under the bar of the top */ draw(r);
      }
    } catch (e) {
      if (mine === turn) oops(e.message);
    } finally {
      if (mine === turn) {
        $('#cc-wait').hidden = true;
        $('#cc-go').disabled = false;
      }
    }
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    go(box.value.trim());
  });
  const own = $('#cc-mine');
  if (own)
    own.addEventListener('click', async () => {
      try {
        const m = await api('GET', '/api/me');
        if (!m.solAddress) return oops('This wallet has no address on Solana.');
        box.value = m.solAddress;
        go(m.solAddress);
      } catch (e) {
        oops(e.message);
      }
      return undefined;
    });

  // ---- sharing: the amount, never the address ----
  $('#cc-share').addEventListener('click', () => {
    const n = short(now.back);
    const u = new URL('https://x.com/intent/post');
    u.searchParams.set(
      'text',
      `${n} SOL is sleeping in my old Solana token accounts. It is mine, and I did not know. How much sleeps in yours? No account needed, just a public address.`
    );
    u.searchParams.set('url', `https://www.fortwallet.app/cleanup?got=${n}`);
    window.open(u.href, '_blank', 'noopener,noreferrer');
  });
  $('#cc-image').addEventListener('click', async () => {
    const c = el('canvas');
    c.width = 1200;
    c.height = 675;
    const g = c.getContext('2d');
    const lime = '#BFE86B';
    const font = (w, s) => `${w} ${s}px Manrope, Inter, system-ui, sans-serif`;
    try {
      await Promise.all([document.fonts.load(font(700, 150)), document.fonts.load(font(600, 40))]);
    } catch {
      /* the letters of the device */
    }
    const bg = g.createLinearGradient(0, 0, 1200, 675);
    bg.addColorStop(0, '#0B0D10');
    bg.addColorStop(1, '#171C22');
    g.fillStyle = bg;
    g.fillRect(0, 0, 1200, 675);
    const x = 90;
    const n = sol(now.back);
    g.font = font(600, 38);
    g.fillStyle = '#B8C7D9';
    g.fillText($('#cc-cap').textContent, x, 190);
    let s = 170;
    do {
      s -= 6;
      g.font = font(700, s);
    } while (s > 60 && g.measureText(`${n} SOL`).width > 1020);
    g.fillStyle = lime;
    g.shadowColor = lime;
    g.shadowBlur = 42;
    g.fillText(`${n} SOL`, x, 350);
    g.shadowBlur = 0;
    g.font = font(500, 40);
    g.fillStyle = '#E8EAED';
    g.fillText($('#cc-usd').textContent, x, 425);
    g.strokeStyle = lime;
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x, 480);
    g.lineTo(x + 150, 480);
    g.stroke();
    g.font = font(600, 36);
    g.fillStyle = '#E8EAED';
    g.fillText('fortwallet.app/cleanup', x, 565);
    const i = new Image();
    i.src = '/img/app-192.png';
    try {
      await i.decode();
      g.drawImage(i, 1040, 60, 84, 84);
    } catch {
      /* without the logo */
    }
    c.toBlob((b) => {
      if (!b) return;
      const a = el('a');
      a.href = URL.createObjectURL(b);
      a.download = 'fort-wallet-sleeping-sol.png';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, 'image/png');
  });
})();
