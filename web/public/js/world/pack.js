'use strict';
// The 3D world: the shapes and the pictures, as they come through the network. A file of shapes says first what it holds (JSON), then come the numbers, packed by tools/world/pack.py: nothing is lost, and half as much is
// carried. Two ideas do it:
//   - Numbers go by columns (all the heights, then all the depths...). Each one is written as its difference with the one before, its small byte apart from its big one: long runs of almost nothing,
//     that the compression of the network loves.
//   - Triangles go by neighbours. Most of them continue an edge of one of the last ones, and their third point is most of the time simply the next one: one byte says it all.
(function () {
  const W = (window.FWWorld = window.FWWorld || {});
  /** 0, 1, 2, 3, 4... were 0, -1, 1, -2, 2... */ const back = (x) => (x >>> 1) ^ -(x & 1);
  /** out.length numbers, in columns of so many, of one or two bytes */
  const columns = (b, at, out, wide, two) => {
    const n = out.length / wide;
    let k = at;
    for (let c = 0; c < wide; c += 1) {
      let v = 0;
      for (let r = 0, i = c; r < n; r += 1, i += wide) {
        v = (v + back(two ? b[k + r] | (b[k + r + n] << 8) : b[k + r])) | 0;
        out[i] = v;
      }
      k += two ? n * 2 : n;
    }
    return out;
  };
  /** out.length / 3 triangles. next: the first point that nobody has used yet */
  const triangles = (b, at, out, next) => {
    const n = out.length / 3;
    let d = at + n;
    const ea = new Uint32Array(16);
    const eb = new Uint32Array(16);
    const old = new Uint32Array(16);
    let e = 0;
    let q = 0;
    let last = 0;
    const edge = (x, y) => {
      ea[e] = x;
      eb[e] = y;
      e = (e + 1) & 15;
    };
    const seen = (x) => {
      old[q] = x;
      q = (q + 1) & 15;
      return x;
    };
    /** 0: the next one; 1 to 14: one of the last fourteen; 15: so far from the last one that was written */ const point = (k) => {
      if (!k) {
        next += 1;
        return seen(next - 1);
      }
      if (k < 15) return old[(q - k) & 15];
      let x = 0;
      let s = 0;
      let c;
      do {
        c = b[d];
        d += 1;
        x |= (c & 127) << s;
        s += 7;
      } while (c > 127);
      last += back(x);
      return seen(last);
    };
    for (let t = 0, i = 0; t < n; t += 1, i += 3) {
      const c = b[at + t];
      const h = c >> 4;
      let x;
      let y;
      let z;
      if (h < 15) {
        const j = (e - 1 - h) & 15;
        x = ea[j];
        y = eb[j];
        z = point(c & 15);
      } else {
        x = point(c & 15);
        const o = b[d];
        d += 1;
        y = point(o >> 4);
        z = point(o & 15);
        edge(y, x);
      }
      edge(z, y);
      edge(x, z);
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
    }
    return out;
  };
  /** what a file holds: everything that it says of itself, get(name, the kind of table that one wants), many(name): how many numbers */
  W.unpack = (buffer) => {
    const n = new DataView(buffer).getUint32(0, true);
    const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, n)));
    const from = 4 + n;
    const b = new Uint8Array(buffer, from);
    const kept = new Map();
    /** how: 0 as they are, 1 columns, 2 triangles, 3 columns of numbers between two values */ const open = (k, C) => {
      const [how, at, count, a, z, step] = h.as[k];
      if (how === 1) return columns(b, at, new C(count), a, z === 2);
      if (how === 2) return triangles(b, at, new C(count), a);
      if (how === 3) {
        const v = columns(b, at, new Uint16Array(count), a, true);
        const out = new C(count);
        for (let i = 0; i < count; i += 1) out[i] = z[i % a] + v[i] * step[i % a];
        return out;
      }
      return new C(buffer, from + at, count);
    };
    return {
      ...h,
      has: (k) => !!h.as[k],
      many: (k) => (h.as[k] ? h.as[k][2] : 0),
      get: (k, C) => {
        if (!kept.has(k)) kept.set(k, open(k, C));
        return kept.get(k);
      },
    };
  };
  /** a picture made ready away from the page, so that nothing stops while it comes: its colours as they are in the file */ W.photo =
    async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(url);
      const b = await r.blob();
      try {
        return await createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      } catch {
        const i = new Image();
        i.src = url;
        await i.decode();
        return i;
      }
    };
  /** a piece of a picture that holds several */ W.piece = async (all, x, y, w, h) => {
    try {
      return await createImageBitmap(all, x, y, w, h, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    } catch {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(all, -x, -y);
      return c;
    }
  };
  W.shapes = async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(url);
    return W.unpack(await r.arrayBuffer());
  };
})();
