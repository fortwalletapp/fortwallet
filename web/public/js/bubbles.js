'use strict';
// The first wallets of a token as bubbles (lib/market/bundle.js): as large as what each one bought in the first seconds, tied together when they look like one person, empty when nothing is left in
// them. Drawn on the page of the token, and in the picture that one shares. Nothing is read here, and the same wallets always give the same drawing.
(function () {
  const TIES = ['#F26D6D', '#F2C66B', '#8FB7FF', '#C79BFF'];
  const PLAIN = '#8C98A6';
  const part = (x) => {
    const n = x * 100;
    return n === 0 ? '0%' : n < 0.1 ? '<0.1%' : n < 10 ? `${Number(n.toFixed(1))}%` : `${Math.round(n)}%`;
  };
  function lay(F, w, h) {
    const P = F.people.slice(0, 30);
    const most = Math.max(...P.map((p) => p.n), 1e-6);
    const S = Math.min(w, h);
    const tied = (p) => p.g !== undefined && p.g !== null && p.g < TIES.length;
    const groups = [...new Set(P.filter(tied).map((p) => p.g))].sort((a, b) => a - b);
    const big = S * (P.length < 6 ? 0.2 : P.length < 14 ? 0.15 : 0.115);
    const hubs = new Map(
      groups.map((g, i) => [
        g,
        { x: w * ((i + 1) / (groups.length + 1)), y: h * (groups.length > 1 ? (i % 2 ? 0.62 : 0.4) : 0.5), r: Math.max(4, S * 0.022) },
      ])
    );
    const N = P.map((p, i) => {
      const hub = tied(p) ? hubs.get(p.g) : null;
      const a = i * 2.39996;
      const c = hub || { x: w / 2, y: h / 2 };
      const d = S * (hub ? 0.2 : 0.42);
      return { p, hub, r: Math.max(S * 0.018, big * Math.sqrt(p.n / most)), x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d };
    });
    for (let k = 0; k < 260; k += 1) {
      for (const n of N) {
        const c = n.hub || { x: w / 2, y: h / 2 };
        const dx = c.x - n.x;
        const dy = c.y - n.y;
        const d = Math.hypot(dx, dy) || 1;
        const far = n.hub ? n.hub.r + n.r + S * 0.09 : S * 0.38;
        const f = (d - far) * (n.hub ? 0.06 : d > far ? 0.03 : 0.012);
        n.x += (dx / d) * f;
        n.y += (dy / d) * f;
      }
      for (let i = 0; i < N.length; i += 1)
        for (let j = i + 1; j < N.length; j += 1) {
          const a = N[i];
          const b = N[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.hypot(dx, dy) || 0.01;
          const o = a.r + b.r + S * 0.016 - d;
          if (o > 0) {
            const m = (o / 2) * 0.8;
            a.x -= (dx / d) * m;
            a.y -= (dy / d) * m;
            b.x += (dx / d) * m;
            b.y += (dy / d) * m;
          }
        }
      for (const n of N) {
        for (const c of hubs.values()) {
          const dx = n.x - c.x;
          const dy = n.y - c.y;
          const d = Math.hypot(dx, dy) || 0.01;
          const o = n.r + c.r + S * (n.hub ? 0.03 : 0.3) - d;
          /* a stranger stays out of the circle of the others */ if (o > 0) {
            n.x += (dx / d) * o;
            n.y += (dy / d) * o;
          }
        }
        n.x = Math.max(n.r + 2, Math.min(w - n.r - 2, n.x));
        n.y = Math.max(n.r + 2, Math.min(h - n.r - 2, n.y));
      }
    }
    return { N, hubs };
  }
  const rgba = (c, a) => `rgba(${parseInt(c.slice(1, 3), 16)},${parseInt(c.slice(3, 5), 16)},${parseInt(c.slice(5, 7), 16)},${a})`;
  function draw(g, X, Y, w, h, F, font = 'system-ui') {
    const { N, hubs } = lay(F, w, h);
    const S = Math.min(w, h);
    g.save();
    g.translate(X, Y);
    g.lineCap = 'round';
    for (const n of N)
      if (n.hub) {
        g.strokeStyle = rgba(TIES[n.p.g], 0.6);
        g.lineWidth = Math.max(1, S * 0.005);
        g.beginPath();
        g.moveTo(n.hub.x, n.hub.y);
        g.lineTo(n.x, n.y);
        g.stroke();
      }
    for (const n of N) {
      const c = n.hub ? TIES[n.p.g] : PLAIN;
      const gone = n.p.holds === 0;
      g.beginPath();
      g.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      g.fillStyle = '#10151A';
      g.fill();
      if (!gone) {
        const s = g.createRadialGradient(n.x - n.r * 0.35, n.y - n.r * 0.4, n.r * 0.1, n.x, n.y, n.r);
        s.addColorStop(0, rgba(c, 1));
        s.addColorStop(1, rgba(c, 0.62));
        g.fillStyle = s;
      } else g.fillStyle = rgba(c, 0.14);
      g.fill();
      g.strokeStyle = rgba(c, gone ? 0.95 : 0.5);
      g.lineWidth = Math.max(1, S * 0.005);
      if (gone) g.setLineDash([S * 0.016, S * 0.014]);
      g.stroke();
      g.setLineDash([]);
      const t = part(n.p.n);
      const z = Math.min(n.r * 0.62, S * 0.06);
      if (z >= 9) {
        g.font = `700 ${z}px ${font}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = gone ? rgba(c, 1) : '#0B0E11';
        g.fillText(t, n.x, n.y + z * 0.04);
      }
    }
    for (const [k, c] of hubs) {
      g.beginPath();
      g.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      g.fillStyle = '#F4F6F8';
      g.fill();
      g.strokeStyle = TIES[k];
      g.lineWidth = Math.max(1.5, S * 0.009);
      g.stroke();
    }
    g.restore();
  }
  /** on the page: as wide as its place, sharp on every screen */
  function put(box, F, h = 230) {
    const c = document.createElement('canvas');
    c.className = 'tt-bubbles';
    c.setAttribute('aria-hidden', 'true');
    box.append(c);
    const go = () => {
      const w = c.clientWidth || box.clientWidth;
      if (!w) return;
      const d = Math.min(3, window.devicePixelRatio || 1);
      c.width = Math.round(w * d);
      c.height = Math.round(h * d);
      const g = c.getContext('2d');
      g.scale(d, d);
      draw(g, 0, 0, w, h, F, "'Inter',system-ui");
    };
    go();
    if (window.ResizeObserver) {
      let was = c.clientWidth;
      new ResizeObserver(() => {
        if (c.clientWidth !== was) {
          was = c.clientWidth;
          go();
        }
      }).observe(c);
    }
    return c;
  }

  // ---- the picture that one shares: in English, like the posts ----
  const HEAD = {
    bundle: ['It looks like a bundle.', '#FF7B7B'],
    some: ['Some of its first wallets look like one person.', '#F2C66B'],
    fast: ['A lot was bought at once.', '#F2C66B'],
    clear: ['No bundle found.', '#4FD39B'],
  };
  const lines = (F) => {
    const l = [];
    const who = (o) => (o.n === 1 ? 'one wallet' : `${o.n} wallets`);
    if (F.linked.n) l.push([part(F.linked.share), `bought by ${who(F.linked)} that look like one person`]);
    if (F.born.n) l.push([part(F.born.share), 'bought in the very block where it was born']);
    if (!l.length)
      l.push([String(F.n), `wallets bought in its first ${F.span} seconds`], [part(Math.min(1, F.share)), 'of the tokens, all together']);
    if (F.holds !== null) l.push([part(F.holds), 'is what its first buyers still hold']);
    return l.slice(0, 3);
  };
  const said = (sym, F) => {
    const m = F.linked.n && F.linked.share >= F.born.share ? F.linked : F.born;
    const held = m.holds !== null && m.n ? ` Today they hold ${part(m.holds)}.` : '';
    if (F.level === 'clear') return `${sym}: no bundle found in its first ${F.span} seconds.`;
    if (F.level === 'fast') return `${sym}: ${part(Math.min(1, F.share))} of the tokens were bought in its first ${F.span} seconds.`;
    return m === F.linked
      ? `${sym}: ${m.n} wallets that look like one person bought ${part(m.share)} in its first seconds.${held}`
      : `${sym}: ${m.n} ${m.n === 1 ? 'wallet' : 'wallets'} bought ${part(m.share)} in the very block where it was born.${held}`;
  };
  function wrap(g, t, x, y, w, lh) {
    let l = '';
    for (const k of t.split(' ')) {
      const n = l ? `${l} ${k}` : k;
      if (g.measureText(n).width > w && l) {
        g.fillText(l, x, y);
        y += lh;
        l = k;
      } else l = n;
    }
    g.fillText(l, x, y);
    return y;
  }
  async function picture(F, { symbol, url }) {
    const W = 1600;
    const H = 900;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    const head = getComputedStyle(document.documentElement).getPropertyValue('--head') || 'system-ui';
    const sans = "'Inter',system-ui";
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#151B21');
    bg.addColorStop(1, '#090B0E');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    const [t, ink] = HEAD[F.level] || HEAD.clear;
    const glow = g.createRadialGradient(1180, 430, 40, 1180, 430, 620);
    glow.addColorStop(0, rgba(ink, 0.16));
    glow.addColorStop(1, rgba(ink, 0));
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.fillStyle = '#F4F6F8';
    let z = 96;
    do {
      g.font = `700 ${z}px ${head}`;
      z -= 4;
    } while (g.measureText(`$${symbol}`).width > 640 && z > 40);
    g.fillText(`$${symbol}`, 72, 168);
    g.fillStyle = '#93A0AD';
    g.font = `500 30px ${sans}`;
    g.fillText('Who bought it in its first seconds', 74, 218);
    g.fillStyle = ink;
    g.font = `700 50px ${head}`;
    let y = wrap(g, t, 72, 312, 640, 58);
    y += 92;
    for (const [n, w] of lines(F)) {
      g.fillStyle = '#F4F6F8';
      g.font = `700 68px ${head}`;
      g.fillText(n, 72, y);
      g.fillStyle = '#B9C3CD';
      g.font = `500 28px ${sans}`;
      const x = 72 + Math.max(g.measureText('0').width, 210);
      wrap(g, w, x, y - 22, 470, 36);
      y += 112;
    }
    draw(g, 800, 70, 740, 700, F, sans);
    g.fillStyle = '#93A0AD';
    g.font = `500 23px ${sans}`;
    g.textAlign = 'center';
    g.fillText('One bubble, one wallet. Empty: nothing is left in it.', 1170, 806);
    g.textAlign = 'left';
    g.strokeStyle = 'rgba(255,255,255,.10)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(72, 834);
    g.lineTo(W - 72, 834);
    g.stroke();
    g.fillStyle = '#DCE3EA';
    g.font = `600 28px ${head}`;
    g.fillText('Fort Trade', 120, 876);
    g.fillStyle = '#93A0AD';
    g.font = `500 23px ${sans}`;
    g.textAlign = 'right';
    g.fillText(`fortwallet.app/market   ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, W - 72, 875);
    g.textAlign = 'left';
    await new Promise((ok) => {
      const m = new Image();
      m.onload = () => {
        g.drawImage(m, 72, 848, 36, 36);
        ok();
      };
      m.onerror = ok;
      m.src = '/img/logo.svg';
    });
    return window.FWPro.shot(c, {
      name: `$${symbol}`,
      file: `${
        String(symbol)
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '') || 'token'
      }-first-seconds`,
      text: said(symbol, F),
      url,
    });
  }
  window.FWBubbles = { put, draw, lay, picture, said, lines };
})();
