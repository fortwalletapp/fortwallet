'use strict';
// The picture that goes with a shared link (1200 x 630, PNG), drawn here without any other program: a background made in advance and the letters of our font as
// grey masks (card.gz), then the words of the day. For the page of a lock (lib/locks.js) and the gains of a wallet (lib/track.js): the social networks do not run scripts, they only take a picture.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
let K = null;
const kit = () => {
  if (!K) {
    const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'card.gz'))));
    K = { ...j, back: Buffer.from(j.back, 'base64'), font: { ...j.font, data: Buffer.from(j.font.data, 'base64') } };
  }
  return K;
};
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const part = (type, data) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, 'latin1');
  data.copy(b, 8);
  b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
};
/** RGB, row after row -> a PNG. Each row is written as its difference from the one above: a smooth background becomes very small */
function png(px, w, h) {
  const row = w * 3;
  const raw = Buffer.alloc((row + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const o = y * (row + 1);
    raw[o] = y ? 2 : 0;
    for (let x = 0; x < row; x += 1) raw[o + 1 + x] = y ? px[y * row + x] - px[(y - 1) * row + x] : px[x];
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    part('IHDR', head),
    part('IDAT', zlib.deflateSync(raw, { level: 7 })),
    part('IEND', Buffer.alloc(0)),
  ]);
}

/** the same evening as the other one (135 degrees, #0b0d11, #12151a at 55 %, #171b25), without its ring: only the logo is taken from it */
let empty = null;
function plain() {
  if (empty) return empty;
  const { w, h, back } = kit();
  const px = Buffer.alloc(w * h * 3);
  const A = [11, 13, 17];
  const B = [18, 21, 26];
  const C = [23, 27, 37];
  const len = (w + h) * Math.SQRT1_2;
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      const t = ((x - w / 2 + y - h / 2) * Math.SQRT1_2) / len + 0.5;
      const [a, b, k] = t < 0.55 ? [A, B, t / 0.55] : [B, C, (t - 0.55) / 0.45];
      const o = (y * w + x) * 3;
      for (let i = 0; i < 3; i += 1) px[o + i] = Math.round(a[i] + (b[i] - a[i]) * k);
    }
  for (let y = 0; y < 58; y += 1) back.copy(px, ((536 + y) * w + 70) * 3, ((506 + y) * w + 566) * 3, ((506 + y) * w + 624) * 3);
  empty = px;
  return px;
}
function canvas(ground = null) {
  const { w, h, back, font: f } = kit();
  const px = Buffer.from(ground || back);
  const TIGHT = -0.028; // letters close to one another, as in our titles
  const put = (x, y, c, a) => {
    if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
    const o = (y * w + x) * 3;
    const k = a > 1 ? 1 : a;
    for (let i = 0; i < 3; i += 1) px[o + i] = Math.round(px[o + i] + (c[i] - px[o + i]) * k);
  };
  /** can every letter of this text be drawn? */
  const has = (t) => [...t].every((c) => f.glyphs[c]);
  const width = (t, size) => [...t].reduce((n, c) => n + (f.glyphs[c][2] / f.size + TIGHT) * size, 0);
  /** a text whose first letter stands on (x, y). Each point is the mean of the points of the mask that it covers */
  function text(t, x, y, size, color) {
    const k = f.size / size;
    let at = x;
    for (const c of t) {
      const [gx, gw, adv] = f.glyphs[c];
      const left = Math.floor(at - f.pad / k);
      const right = Math.ceil(at + (gw - f.pad) / k);
      const top = Math.floor(y - f.base / k);
      const low = Math.ceil(y + (f.h - f.base) / k);
      for (let py = top; py < low; py += 1)
        for (let qx = left; qx < right; qx += 1) {
          const sx = (qx - at) * k + f.pad;
          const sy = (py - y) * k + f.base;
          let sum = 0;
          let n = 0;
          for (let v = Math.floor(sy); v < sy + k; v += 1)
            for (let u = Math.floor(sx); u < sx + k; u += 1) {
              n += 1;
              if (u >= 0 && v >= 0 && u < gw && v < f.h) sum += f.data[v * f.w + gx + u];
            }
          if (sum) put(qx, py, color, sum / n / 255);
        }
      at += (adv / f.size + TIGHT) * size;
    }
    return at;
  }
  /** the largest size, among these, with which a text fits */
  const fit = (t, most, sizes) => sizes.find((s) => width(t, s) <= most) || sizes[sizes.length - 1];
  /** a ring filled up to `share`, from the top, with its light around */
  function ring(cx, cy, r, thick, share, color) {
    const s = Math.min(1, Math.max(0, share));
    if (s < 0.004) return;
    const end = s * 2 * Math.PI;
    const reach = r + thick / 2 + 30;
    const cap = [0, end].map((a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)]);
    for (let y = Math.floor(cy - reach); y <= cy + reach; y += 1)
      for (let x = Math.floor(cx - reach); x <= cx + reach; x += 1) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        let a = Math.atan2(dx, -dy);
        if (a < 0) a += 2 * Math.PI;
        const d =
          s >= 1 || a <= end ? Math.abs(Math.hypot(dx, dy) - r) : Math.min(...cap.map(([u, v]) => Math.hypot(x + 0.5 - u, y + 0.5 - v)));
        const e = d - thick / 2;
        put(x, y, color, e < -0.5 ? 1 : e < 0.5 ? 0.5 - e + 0.3 * (0.5 + e) : 0.3 * Math.exp(-((e / 13) ** 2)));
      }
  }
  /** a column with round corners */
  function bar(x, y, bw, bh, color) {
    const r = Math.min(6, bw / 2, bh / 2);
    for (let j = 0; j < bh; j += 1)
      for (let i = 0; i < bw; i += 1) {
        const dx = Math.max(r - i - 0.5, i + 0.5 - (bw - r), 0);
        const dy = Math.max(r - j - 0.5, j + 0.5 - (bh - r), 0);
        put(Math.round(x) + i, Math.round(y) + j, color, Math.min(1, Math.max(0, r + 0.5 - Math.hypot(dx, dy))));
      }
  }
  const dot = (cx, cy, r, color) => {
    for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y += 1)
      for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x += 1)
        put(x, y, color, Math.min(1, Math.max(0, r + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy))));
  };
  /** a curve in its frame, with its light fading below. l: the values, from the oldest */
  function area(x0, y0, w0, h0, l, color) {
    const lo = Math.min(...l);
    const span = Math.max(...l) - lo || 1;
    const at = (i) => y0 + h0 - 4 - ((l[i] - lo) / span) * (h0 - 10);
    const line = (x) => {
      const t = ((x - x0) / w0) * (l.length - 1);
      const i = Math.min(l.length - 2, Math.max(0, Math.floor(t)));
      return at(i) + (at(i + 1) - at(i)) * (t - i);
    };
    for (let x = x0; x < x0 + w0; x += 1) {
      const a = line(x);
      const b = line(x + 1);
      const top = Math.min(a, b);
      const low = Math.max(a, b);
      for (let y = Math.floor(top); y < y0 + h0; y += 1) {
        const d = y + 0.5 - low;
        if (d > 0) put(x, y, color, 0.26 * (1 - (y - top) / (y0 + h0 - top)) ** 1.5);
      }
      const slope = Math.hypot(1, b - a);
      for (let y = Math.floor(top - 3); y <= low + 3; y += 1) {
        const m = (a + b) / 2;
        const d = Math.abs(y + 0.5 - m) / slope;
        const near = y + 0.5 >= top - 1.8 && y + 0.5 <= low + 1.8;
        if (near) put(x, y, color, Math.min(1, Math.max(0, 2.1 - d)));
      }
    }
    dot(x0 + w0, at(l.length - 1), 6, color);
  }
  return { text, width, fit, ring, has, bar, dot, area, png: () => png(px, w, h) };
}
const ORANGE = [255, 167, 101];
const INK = [238, 240, 243];
const SOFT = [180, 191, 212];
/** the picture of a lock. lines: { amount, symbol, share, when, link }, done: the share of the time that has passed */
function lock({ amount, symbol, share, when, link, done }) {
  const c = canvas();
  const name = symbol && c.has(symbol) ? symbol : 'tokens';
  const title = `${amount} ${name}`;
  const X = 566;
  const MOST = 580;
  c.ring(266, 308, 176, 25, Math.max(0.012, done), ORANGE);
  let y;
  const big = [78, 70, 62, 56, 50];
  if (c.width(title, 50) <= MOST) {
    const s = c.fit(title, MOST, big);
    c.text(title, X, 214, s, INK);
    y = 214;
  } else {
    c.text(amount, X, 168, c.fit(amount, MOST, big), INK);
    c.text(name, X, 246, c.fit(name, MOST, [66, 56, 46, 36, 28]), INK);
    y = 246;
  }
  c.text(when, X, y + 72, c.fit(when, MOST, [42, 38, 34, 30]), ORANGE);
  if (share) c.text(share, X, y + 126, c.fit(share, MOST, [33, 30, 27, 24]), SOFT);
  c.text(link, X + 74, 545, c.fit(link, MOST - 74, [28, 25, 22]), INK);
  return c.png();
}
const UP = [99, 230, 165];
const DOWN = [255, 128, 128];
/** the picture of a wallet's gains. x: lib/track.js, picture() */
function pnl(x) {
  const c = canvas(plain());
  const main = x.up ? UP : DOWN;
  const right = (t, at, y, s, color) => c.text(t, at - c.width(t, s), y, s, color);
  const wide = x.best.length ? 640 : 1060;
  c.text(x.when, 70, 104, 31, SOFT);
  c.text(x.sum, 70, 222, c.fit(x.sum, wide, [116, 104, 92, 80, 70, 60, 50]), main);
  c.text(`${x.rate} on what it bought`, 70, 286, c.fit(`${x.rate} on what it bought`, wide, [40, 36, 32, 28]), INK);
  c.text(x.count, 70, 334, 29, SOFT);
  right(x.who, 1130, 104, 31, SOFT);
  if (x.best.length) {
    c.text('Best buys', 800, 176, 29, SOFT);
    x.best.forEach((b, i) => {
      const y = 226 + i * 52;
      const name = c.has(b.symbol) ? b.symbol : 'A token';
      right(b.rate, 1130, y, 34, UP);
      let s = name;
      while (s.length > 2 && c.width(s, 34) > 190) s = `${s.replace(/…$/, '').slice(0, -1)}…`;
      c.text(s, 800, y, 34, INK);
    });
  }
  const l = x.bars.slice(0, 60);
  if (l.length) {
    const top = 378;
    const H = 132;
    const up = Math.max(0, ...l.map((v) => Math.sqrt(Math.max(0, v))));
    const low = Math.max(0, ...l.map((v) => Math.sqrt(Math.max(0, -v))));
    const all = up + low || 1;
    const zero = top + H * (up / all);
    const step = Math.min(64, 1060 / l.length);
    const bw = Math.max(3, Math.round(step * 0.72));
    l.forEach((v, i) => {
      const bh = Math.max(3, Math.round(H * (Math.sqrt(Math.abs(v)) / all)));
      c.bar(70 + i * step, v >= 0 ? zero - bh : zero, bw, bh, v >= 0 ? UP : DOWN);
    });
  }
  c.text(x.link, 146, 575, 29, INK);
  return c.png();
}
const TONE = {
  trap: [255, 92, 92],
  danger: [255, 128, 128],
  warn: [255, 190, 105],
  ok: [127, 200, 255],
  good: [99, 230, 165],
  bad: [255, 128, 128],
};
/** the picture of a token's analysis. x: lib/tokenwords.js, picture() */
function token(x) {
  const c = canvas(plain());
  const tone = TONE[x.word] || SOFT;
  const right = (t, at, y, s, color) => c.text(t, at - c.width(t, s), y, s, color);
  const cut = (t, most, s) => {
    let o = t;
    while (o.length > 2 && c.width(o, s) > most) o = `${o.replace(/…$/, '').slice(0, -1)}…`;
    return o;
  };
  const okText = (t, other) => (t && c.has(t) ? t : other);
  const title = okText(x.title, 'Token');
  const s = c.fit(title, 560, [84, 74, 64, 54, 44]);
  c.text(cut(title, 560, s), 64, 116, s, INK);
  c.text(cut(okText(x.line, x.net), 620, 28), 66, 160, 28, SOFT);
  if (x.price) {
    c.text(x.price, 64, 244, c.fit(x.price, 380, [58, 50, 42, 36]), INK);
    const w = c.width(x.price, c.fit(x.price, 380, [58, 50, 42, 36]));
    if (x.move) c.text(x.move, 64 + w + 22, 244, 34, x.up ? UP : DOWN);
  }
  if (x.chart.length > 7) {
    c.area(64, 274, 640, 128, x.chart, x.rise ? UP : DOWN);
    right(x.span, 704, 268, 18, SOFT);
  } else c.text('No chart yet', 64, 340, 26, SOFT);
  if (x.mark !== null) {
    c.ring(1034, 144, 82, 17, 1, [43, 51, 63]);
    c.ring(1034, 144, 82, 17, x.mark / 100, tone);
    const m = String(x.mark);
    c.text(m, 1034 - c.width(m, 62) / 2, 160, 62, INK);
    c.text('out of 100', 1034 - c.width('out of 100', 19) / 2, 186, 19, SOFT);
    right(x.said, 920, 130, c.fit(x.said, 260, [34, 30, 26]), tone);
    if (x.hint) right(x.hint, 920, 164, 22, SOFT);
  }
  x.stats.slice(0, 5).forEach(([k, v], i) => {
    const y = 292 + i * 30;
    c.text(k, 756, y, 23, SOFT);
    right(v, 1136, y, 25, INK);
  });
  x.points.slice(0, 6).forEach(([t, k], i) => {
    const px = i % 2 ? 618 : 64;
    const y = 450 + Math.floor(i / 2) * 35;
    c.dot(px + 8, y - 8, 7, TONE[k]);
    c.text(cut(t, 500, 25), px + 28, y, 25, INK);
  });
  c.text('fortwallet.app/check', 146, 583, 25, INK);
  right(x.foot, 1136, 583, 21, SOFT);
  return c.png();
}
/** the picture of the whole market. x: lib/xpay/talk.js, picture(). Each dot is one of the largest coins: green when it rose today */
function market(x) {
  const c = canvas(plain());
  const right = (t, at, y, s, color) => c.text(t, at - c.width(t, s), y, s, color);
  c.text('Crypto market', 64, 104, 58, INK);
  c.text('Bitcoin', 66, 168, 28, SOFT);
  const s = c.fit(x.price, 380, [58, 50, 42]);
  c.text(x.price, 64, 232, s, INK);
  c.text(x.move, 64 + c.width(x.price, s) + 22, 232, 32, x.up ? UP : DOWN);
  if (x.chart.length > 7) {
    c.area(64, 266, 640, 136, x.chart, x.rise ? UP : DOWN);
    right('last 7 days', 704, 258, 18, SOFT);
  }
  if (x.fear !== null) {
    const tone = x.fear < 46 ? DOWN : x.fear < 55 ? TONE.warn : UP;
    c.ring(1034, 144, 82, 17, 1, [43, 51, 63]);
    c.ring(1034, 144, 82, 17, Math.max(0.01, x.fear / 100), tone);
    const m = String(x.fear);
    c.text(m, 1034 - c.width(m, 62) / 2, 160, 62, INK);
    c.text('out of 100', 1034 - c.width('out of 100', 19) / 2, 186, 19, SOFT);
    right('Fear and Greed', 920, 130, 24, SOFT);
    right(x.mood, 920, 166, c.fit(x.mood, 250, [32, 28, 24]), tone);
  }
  x.stats.slice(0, 5).forEach(([k, v], i) => {
    const y = 292 + i * 32;
    c.text(k, 756, y, 23, SOFT);
    right(v, 1136, y, 25, INK);
  });
  if (x.of > 49) {
    c.text(`${x.rose} of the ${x.of} largest coins rose today`, 64, 452, 25, INK);
    const l = [...x.moves].sort((a, b) => b - a);
    l.forEach((v, i) => {
      c.dot(74 + (i % 50) * 21.6, 480 + Math.floor(i / 50) * 24, 7, v > 0 ? UP : DOWN);
    });
  }
  c.text('fortwallet.app/market', 146, 583, 25, INK);
  right(x.foot, 1136, 583, 21, SOFT);
  return c.png();
}
const SALE = [242, 155, 224];
/** the picture of a sale. x: lib/sales.js, card(): what one sends, what comes back, and how much of it is gone */
function sale(x) {
  const c = canvas(plain());
  const name = x.symbol && c.has(x.symbol) ? x.symbol : 'tokens';
  const title = `${x.gives} ${name}`;
  const MOST = 1060;
  const s = c.fit(title, MOST, [104, 92, 80, 70, 60, 50, 42]);
  c.text('Fort Sale', 70, 104, 34, SOFT);
  c.text(title, 70, 232, s, INK);
  c.text(x.asks, 70, 316, c.fit(x.asks, MOST, [66, 58, 50, 42]), SALE);
  c.text(x.when, 70, 390, 32, INK);
  if (x.most) c.text(x.most, 70, 436, c.fit(x.most, MOST, [28, 25, 22]), SOFT);
  const W = 1060;
  c.bar(70, 474, W, 14, [43, 51, 63]);
  if (x.done > 0) c.bar(70, 474, Math.max(14, Math.round(W * x.done)), 14, SALE);
  c.text(x.link, 146, 575, 29, INK);
  const p = `${Math.round(x.done * 100)}% sold`;
  c.text(p, 1130 - c.width(p, 26), 575, 26, SOFT);
  return c.png();
}
module.exports = { lock, sale, pnl, token, market, canvas, plain, png };
