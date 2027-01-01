var FWKem = (() => {
  var wt = Object.defineProperty;
  var Kt = Object.getOwnPropertyDescriptor;
  var Ct = Object.getOwnPropertyNames;
  var Vt = Object.prototype.hasOwnProperty;
  var Ft = (e, o) => {
      for (var n in o) wt(e, n, { get: o[n], enumerable: !0 });
    },
    Nt = (e, o, n, t) => {
      if ((o && typeof o == 'object') || typeof o == 'function')
        for (let r of Ct(o)) !Vt.call(e, r) && r !== n && wt(e, r, { get: () => o[r], enumerable: !(t = Kt(o, r)) || t.enumerable });
      return e;
    };
  var Gt = (e) => Nt(wt({}, '__esModule', { value: !0 }), e);
  var he = {};
  Ft(he, { SIZE: () => ae, close: () => ue, make: () => le, open: () => pe });
  function gt(e) {
    return (
      e instanceof Uint8Array ||
      (ArrayBuffer.isView(e) && e.constructor.name === 'Uint8Array' && 'BYTES_PER_ELEMENT' in e && e.BYTES_PER_ELEMENT === 1)
    );
  }
  var Mt = (e) => (e ? `"${e}" ` : '');
  function kt(e, o = '') {
    if (typeof e != 'number') throw new TypeError(Mt(o) + 'expected number, got ' + typeof e);
    if (!Number.isSafeInteger(e) || e < 0) throw new RangeError(Mt(o) + 'expected integer >= 0, got ' + e);
    return e;
  }
  function ot(e, o, n = '') {
    if (gt(e) && (o === void 0 || e.length === o)) return e;
    o !== void 0 && kt(o, 'length');
    let t = gt(e),
      r = o !== void 0 ? ` of length ${o}` : '',
      a = t ? `length=${e.length}` : `type=${typeof e}`,
      x = Mt(n) + 'expected Uint8Array' + r + ', got ' + a;
    throw t ? new RangeError(x) : new TypeError(x);
  }
  function Tt(e = 32) {
    kt(e, 'bytesLength');
    let o = typeof globalThis == 'object' ? globalThis.crypto : null;
    if (typeof o?.getRandomValues != 'function') throw new Error('crypto.getRandomValues must be defined');
    if (e > 65536) throw new RangeError(`"bytesLength" expected <= 65536, got ${e}`);
    return o.getRandomValues(new Uint8Array(e));
  }
  var lt = (() => {
      let e = new Int32Array(48);
      for (let o = 0, n = 1; o < 24; o++)
        for (let t = 0; t < 7; t++)
          ((n = ((n << 1) ^ ((n >> 7) * 113)) & 255), n & 2 && (t === 0 ? (e[o] ^= 1) : (e[o + 24] ^= 1 << ((1 << (t - 1)) - 1))));
      return e;
    })(),
    b = (e, o) => (e << o) | (e >>> (32 - o));
  function v(e, o, n = 24) {
    let t, r, a, x, i, w, y, d, m, M, O, _, L, T, B, H, z, S, P, k, E, h, u, p, c, l;
    ((r = e[0] ^ e[10] ^ e[20] ^ e[30] ^ e[40]),
      (a = e[1] ^ e[11] ^ e[21] ^ e[31] ^ e[41]),
      (x = e[2] ^ e[12] ^ e[22] ^ e[32] ^ e[42]),
      (i = e[3] ^ e[13] ^ e[23] ^ e[33] ^ e[43]),
      (w = e[4] ^ e[14] ^ e[24] ^ e[34] ^ e[44]),
      (y = e[5] ^ e[15] ^ e[25] ^ e[35] ^ e[45]),
      (d = e[6] ^ e[16] ^ e[26] ^ e[36] ^ e[46]),
      (m = e[7] ^ e[17] ^ e[27] ^ e[37] ^ e[47]),
      (M = e[8] ^ e[18] ^ e[28] ^ e[38] ^ e[48]),
      (O = e[9] ^ e[19] ^ e[29] ^ e[39] ^ e[49]));
    let I = 24 - n;
    for (let j = I & -2; j < 24; j++) {
      if (j < I) o.set(e);
      else {
        let s = e,
          f = o;
        ((_ = b(i, 1) ^ M),
          (L = x ^ O),
          (T = b(y, 1) ^ r),
          (B = w ^ a),
          (H = b(m, 1) ^ x),
          (z = d ^ i),
          (S = b(O, 1) ^ w),
          (P = M ^ y),
          (k = b(a, 1) ^ d),
          (E = r ^ m),
          (h = s[0] ^ _),
          (u = b(s[12] ^ T, 22)),
          (p = b(s[25] ^ z, 22)),
          (c = b(s[37] ^ P, 11)),
          (l = b(s[48] ^ k, 7)),
          (t = h ^ (u & p) ^ lt[j]),
          (f[0] = t),
          (r = t),
          (t = u ^ (~p & c)),
          (f[2] = t),
          (x = t),
          (t = ~p ^ (c | l)),
          (f[4] = t),
          (w = t),
          (t = c ^ (l & h)),
          (f[6] = t),
          (d = t),
          (t = l ^ (h | u)),
          (f[8] = t),
          (M = t),
          (h = b(s[6] ^ S, 14)),
          (u = b(s[18] ^ k, 10)),
          (p = b(s[21] ^ L, 2)),
          (c = b(s[33] ^ B, 23)),
          (l = b(s[45] ^ z, 31)),
          (t = h ^ (u & p)),
          (f[10] = t),
          (r ^= t),
          (t = u ^ (p | c)),
          (f[12] = t),
          (x ^= t),
          (t = p ^ (~c | l)),
          (f[14] = t),
          (w ^= t),
          (t = c ^ (l & h)),
          (f[16] = t),
          (d ^= t),
          (t = l ^ (h | u)),
          (f[18] = t),
          (M ^= t),
          (h = b(s[3] ^ B, 1)),
          (u = b(s[14] ^ H, 3)),
          (p = b(s[27] ^ P, 13)),
          (c = b(s[38] ^ k, 4)),
          (l = b(s[40] ^ _, 9)),
          (t = h ^ (u & p)),
          (f[20] = t),
          (r ^= t),
          (t = u ^ (p | c)),
          (f[22] = t),
          (x ^= t),
          (t = p ^ (c & l)),
          (f[24] = t),
          (w ^= t),
          (t = c ^ (l | ~h)),
          (f[26] = t),
          (d ^= t),
          (t = l ^ (h | u)),
          (f[28] = t),
          (M ^= t),
          (h = b(s[9] ^ E, 14)),
          (u = b(s[10] ^ _, 18)),
          (p = b(s[22] ^ T, 5)),
          (c = b(s[35] ^ z, 8)),
          (l = b(s[46] ^ S, 28)),
          (t = h ^ (u | p)),
          (f[30] = t),
          (r ^= t),
          (t = u ^ (p & ~c)),
          (f[32] = t),
          (x ^= t),
          (t = p ^ (c & l)),
          (f[34] = t),
          (w ^= t),
          (t = c ^ (l | h)),
          (f[36] = t),
          (d ^= t),
          (t = l ^ (h & u)),
          (f[38] = t),
          (M ^= t),
          (h = b(s[4] ^ H, 31)),
          (u = b(s[17] ^ P, 28)),
          (p = b(s[29] ^ E, 20)),
          (c = b(s[31] ^ L, 21)),
          (l = b(s[42] ^ T, 1)),
          (t = h ^ (u & p)),
          (f[40] = t),
          (r ^= t),
          (t = u ^ (p | ~c)),
          (f[42] = t),
          (x ^= t),
          (t = p ^ (c | l)),
          (f[44] = t),
          (w ^= t),
          (t = c ^ (l & h)),
          (f[46] = t),
          (d ^= t),
          (t = l ^ (h | u)),
          (f[48] = t),
          (M ^= t),
          (h = s[1] ^ L),
          (u = b(s[13] ^ B, 22)),
          (p = b(s[24] ^ H, 21)),
          (c = b(s[36] ^ S, 10)),
          (l = b(s[49] ^ E, 7)),
          (t = h ^ (u & p) ^ lt[j + 24]),
          (f[1] = t),
          (a = t),
          (t = u ^ (~p & c)),
          (f[3] = t),
          (i = t),
          (t = ~p ^ (c | l)),
          (f[5] = t),
          (y = t),
          (t = c ^ (l & h)),
          (f[7] = t),
          (m = t),
          (t = l ^ (h | u)),
          (f[9] = t),
          (O = t),
          (h = b(s[7] ^ P, 14)),
          (u = b(s[19] ^ E, 10)),
          (p = b(s[20] ^ _, 1)),
          (c = b(s[32] ^ T, 22)),
          (l = b(s[44] ^ H, 30)),
          (t = h ^ (u & p)),
          (f[11] = t),
          (a ^= t),
          (t = u ^ (p | c)),
          (f[13] = t),
          (i ^= t),
          (t = p ^ (~c | l)),
          (f[15] = t),
          (y ^= t),
          (t = c ^ (l & h)),
          (f[17] = t),
          (m ^= t),
          (t = l ^ (h | u)),
          (f[19] = t),
          (O ^= t),
          (h = s[2] ^ T),
          (u = b(s[15] ^ z, 3)),
          (p = b(s[26] ^ S, 12)),
          (c = b(s[39] ^ E, 4)),
          (l = b(s[41] ^ L, 9)),
          (t = h ^ (u & p)),
          (f[21] = t),
          (a ^= t),
          (t = u ^ (p | c)),
          (f[23] = t),
          (i ^= t),
          (t = p ^ (c & l)),
          (f[25] = t),
          (y ^= t),
          (t = c ^ (l | ~h)),
          (f[27] = t),
          (m ^= t),
          (t = l ^ (h | u)),
          (f[29] = t),
          (O ^= t),
          (h = b(s[8] ^ k, 13)),
          (u = b(s[11] ^ L, 18)),
          (p = b(s[23] ^ B, 5)),
          (c = b(s[34] ^ H, 7)),
          (l = b(s[47] ^ P, 28)),
          (t = h ^ (u | p)),
          (f[31] = t),
          (a ^= t),
          (t = u ^ (p & ~c)),
          (f[33] = t),
          (i ^= t),
          (t = p ^ (c & l)),
          (f[35] = t),
          (y ^= t),
          (t = c ^ (l | h)),
          (f[37] = t),
          (m ^= t),
          (t = l ^ (h & u)),
          (f[39] = t),
          (O ^= t),
          (h = b(s[5] ^ z, 31)),
          (u = b(s[16] ^ S, 27)),
          (p = b(s[28] ^ k, 19)),
          (c = b(s[30] ^ _, 20)),
          (l = b(s[43] ^ B, 1)),
          (t = h ^ (u & p)),
          (f[41] = t),
          (a ^= t),
          (t = u ^ (p | ~c)),
          (f[43] = t),
          (i ^= t),
          (t = p ^ (c | l)),
          (f[45] = t),
          (y ^= t),
          (t = c ^ (l & h)),
          (f[47] = t),
          (m ^= t),
          (t = l ^ (h | u)),
          (f[49] = t),
          (O ^= t));
      }
      j++;
      {
        let s = o,
          f = e;
        ((_ = b(i, 1) ^ M),
          (L = x ^ O),
          (T = b(y, 1) ^ r),
          (B = w ^ a),
          (H = b(m, 1) ^ x),
          (z = d ^ i),
          (S = b(O, 1) ^ w),
          (P = M ^ y),
          (k = b(a, 1) ^ d),
          (E = r ^ m),
          (h = s[0] ^ _),
          (u = b(s[12] ^ T, 22)),
          (p = b(s[25] ^ z, 22)),
          (c = b(s[37] ^ P, 11)),
          (l = b(s[48] ^ k, 7)),
          (t = h ^ (u & p) ^ lt[j]),
          (f[0] = t),
          (r = t),
          (t = u ^ (~p & c)),
          (f[2] = t),
          (x = t),
          (t = ~p ^ (c | l)),
          (f[4] = t),
          (w = t),
          (t = c ^ (l & h)),
          (f[6] = t),
          (d = t),
          (t = l ^ (h | u)),
          (f[8] = t),
          (M = t),
          (h = b(s[6] ^ S, 14)),
          (u = b(s[18] ^ k, 10)),
          (p = b(s[21] ^ L, 2)),
          (c = b(s[33] ^ B, 23)),
          (l = b(s[45] ^ z, 31)),
          (t = h ^ (u & p)),
          (f[10] = t),
          (r ^= t),
          (t = u ^ (p | c)),
          (f[12] = t),
          (x ^= t),
          (t = p ^ (~c | l)),
          (f[14] = t),
          (w ^= t),
          (t = c ^ (l & h)),
          (f[16] = t),
          (d ^= t),
          (t = l ^ (h | u)),
          (f[18] = t),
          (M ^= t),
          (h = b(s[3] ^ B, 1)),
          (u = b(s[14] ^ H, 3)),
          (p = b(s[27] ^ P, 13)),
          (c = b(s[38] ^ k, 4)),
          (l = b(s[40] ^ _, 9)),
          (t = h ^ (u & p)),
          (f[20] = t),
          (r ^= t),
          (t = u ^ (p | c)),
          (f[22] = t),
          (x ^= t),
          (t = p ^ (c & l)),
          (f[24] = t),
          (w ^= t),
          (t = c ^ (l | ~h)),
          (f[26] = t),
          (d ^= t),
          (t = l ^ (h | u)),
          (f[28] = t),
          (M ^= t),
          (h = b(s[9] ^ E, 14)),
          (u = b(s[10] ^ _, 18)),
          (p = b(s[22] ^ T, 5)),
          (c = b(s[35] ^ z, 8)),
          (l = b(s[46] ^ S, 28)),
          (t = h ^ (u | p)),
          (f[30] = t),
          (r ^= t),
          (t = u ^ (p & ~c)),
          (f[32] = t),
          (x ^= t),
          (t = p ^ (c & l)),
          (f[34] = t),
          (w ^= t),
          (t = c ^ (l | h)),
          (f[36] = t),
          (d ^= t),
          (t = l ^ (h & u)),
          (f[38] = t),
          (M ^= t),
          (h = b(s[4] ^ H, 31)),
          (u = b(s[17] ^ P, 28)),
          (p = b(s[29] ^ E, 20)),
          (c = b(s[31] ^ L, 21)),
          (l = b(s[42] ^ T, 1)),
          (t = h ^ (u & p)),
          (f[40] = t),
          (r ^= t),
          (t = u ^ (p | ~c)),
          (f[42] = t),
          (x ^= t),
          (t = p ^ (c | l)),
          (f[44] = t),
          (w ^= t),
          (t = c ^ (l & h)),
          (f[46] = t),
          (d ^= t),
          (t = l ^ (h | u)),
          (f[48] = t),
          (M ^= t),
          (h = s[1] ^ L),
          (u = b(s[13] ^ B, 22)),
          (p = b(s[24] ^ H, 21)),
          (c = b(s[36] ^ S, 10)),
          (l = b(s[49] ^ E, 7)),
          (t = h ^ (u & p) ^ lt[j + 24]),
          (f[1] = t),
          (a = t),
          (t = u ^ (~p & c)),
          (f[3] = t),
          (i = t),
          (t = ~p ^ (c | l)),
          (f[5] = t),
          (y = t),
          (t = c ^ (l & h)),
          (f[7] = t),
          (m = t),
          (t = l ^ (h | u)),
          (f[9] = t),
          (O = t),
          (h = b(s[7] ^ P, 14)),
          (u = b(s[19] ^ E, 10)),
          (p = b(s[20] ^ _, 1)),
          (c = b(s[32] ^ T, 22)),
          (l = b(s[44] ^ H, 30)),
          (t = h ^ (u & p)),
          (f[11] = t),
          (a ^= t),
          (t = u ^ (p | c)),
          (f[13] = t),
          (i ^= t),
          (t = p ^ (~c | l)),
          (f[15] = t),
          (y ^= t),
          (t = c ^ (l & h)),
          (f[17] = t),
          (m ^= t),
          (t = l ^ (h | u)),
          (f[19] = t),
          (O ^= t),
          (h = s[2] ^ T),
          (u = b(s[15] ^ z, 3)),
          (p = b(s[26] ^ S, 12)),
          (c = b(s[39] ^ E, 4)),
          (l = b(s[41] ^ L, 9)),
          (t = h ^ (u & p)),
          (f[21] = t),
          (a ^= t),
          (t = u ^ (p | c)),
          (f[23] = t),
          (i ^= t),
          (t = p ^ (c & l)),
          (f[25] = t),
          (y ^= t),
          (t = c ^ (l | ~h)),
          (f[27] = t),
          (m ^= t),
          (t = l ^ (h | u)),
          (f[29] = t),
          (O ^= t),
          (h = b(s[8] ^ k, 13)),
          (u = b(s[11] ^ L, 18)),
          (p = b(s[23] ^ B, 5)),
          (c = b(s[34] ^ H, 7)),
          (l = b(s[47] ^ P, 28)),
          (t = h ^ (u | p)),
          (f[31] = t),
          (a ^= t),
          (t = u ^ (p & ~c)),
          (f[33] = t),
          (i ^= t),
          (t = p ^ (c & l)),
          (f[35] = t),
          (y ^= t),
          (t = c ^ (l | h)),
          (f[37] = t),
          (m ^= t),
          (t = l ^ (h & u)),
          (f[39] = t),
          (O ^= t),
          (h = b(s[5] ^ z, 31)),
          (u = b(s[16] ^ S, 27)),
          (p = b(s[28] ^ k, 19)),
          (c = b(s[30] ^ _, 20)),
          (l = b(s[43] ^ B, 1)),
          (t = h ^ (u & p)),
          (f[41] = t),
          (a ^= t),
          (t = u ^ (p | ~c)),
          (f[43] = t),
          (i ^= t),
          (t = p ^ (c | l)),
          (f[45] = t),
          (y ^= t),
          (t = c ^ (l & h)),
          (f[47] = t),
          (m ^= t),
          (t = l ^ (h | u)),
          (f[49] = t),
          (O ^= t));
      }
    }
  }
  var be = Uint8Array.prototype.set;
  /*! noble-post-quantum - MIT License (c) 2024 Paul Miller (paulmillr.com) */ var st = 4342146;
  function rt(e) {
    let o = (e ^ (e >>> 1)) & 572662306;
    return (
      (e ^= o ^ (o << 1)),
      (o = (e ^ (e >>> 2)) & 202116108),
      (e ^= o ^ (o << 2)),
      (o = (e ^ (e >>> 4)) & 15728880),
      (e ^= o ^ (o << 4)),
      (o = (e ^ (e >>> 8)) & 65280),
      e ^ o ^ (o << 8)
    );
  }
  function Q(e) {
    let o = (e ^ (e >>> 8)) & 65280;
    return (
      (e ^= o ^ (o << 8)),
      (o = (e ^ (e >>> 4)) & 15728880),
      (e ^= o ^ (o << 4)),
      (o = (e ^ (e >>> 2)) & 202116108),
      (e ^= o ^ (o << 2)),
      (o = (e ^ (e >>> 1)) & 572662306),
      e ^ o ^ (o << 1)
    );
  }
  function ft(e) {
    (e.fill(0),
      (e[2] = -1),
      (e[3] = -1),
      (e[14] = -1),
      (e[15] = -1),
      (e[16] = -1),
      (e[17] = -1),
      (e[28] = -1),
      (e[29] = -1),
      (e[34] = -1),
      (e[35] = -1),
      (e[44] = -1),
      (e[45] = -1));
  }
  function Z(e, o, n, t, r) {
    for (let a = 0; a < r; a++, o += 2, t += 8) {
      let x = rt(n[t] | (n[t + 1] << 8) | (n[t + 2] << 16) | (n[t + 3] << 24)),
        i = rt(n[t + 4] | (n[t + 5] << 8) | (n[t + 6] << 16) | (n[t + 7] << 24));
      ((e[o] ^= (x & 65535) | (i << 16)), (e[o + 1] ^= (x >>> 16) | (i & 4294901760)));
    }
  }
  function V(e, o, n, t) {
    let r = Q((n & 65535) | (t << 16)),
      a = Q((n >>> 16) | (t & 4294901760));
    ((e[o] = r),
      (e[o + 1] = r >>> 8),
      (e[o + 2] = r >>> 16),
      (e[o + 3] = r >>> 24),
      (e[o + 4] = a),
      (e[o + 5] = a >>> 8),
      (e[o + 6] = a >>> 16),
      (e[o + 7] = a >>> 24));
  }
  function At(e, o, n, t) {
    (V(e, o, n[0], n[1]), V(e, o + 8, ~n[2], ~n[3]), t >= 3 && V(e, o + 16, n[4], n[5]), t === 4 && V(e, o + 24, n[6], n[7]));
  }
  function _t(e, o, n, t) {
    for (let r = 0; r < t; r++) {
      let a = (st >>> r) & 1 ? -1 : 0;
      V(e, o + (r << 3), n[r << 1] ^ a, n[(r << 1) + 1] ^ a);
    }
  }
  function Et(e, o, n, t, r, a, x = null, i = null, w = null, y = null) {
    let d = t >>> 3;
    ft(e);
    let m = 0,
      M = (_) => {
        let L = 0,
          T = _.length;
        if (m > 0) {
          let B = t - m;
          if (T < B) {
            (n.set(_, m), (m += T));
            return;
          }
          (n.set(_.subarray(0, B), m), Z(e, 0, n, 0, d), v(e, o), (L = B), (m = 0));
        }
        for (; L + t <= T;) (Z(e, 0, _, L, d), v(e, o), (L += t));
        L < T && (n.set(_.subarray(L), 0), (m = T - L));
      };
    (M(a), x !== null && M(x), i !== null && M(i), w !== null && M(w), y !== null && M(y));
    let O = (m + 8) >>> 3;
    (n.fill(0, m, O << 3), (n[m] = m === t - 1 ? r | 128 : r), Z(e, 0, n, 0, O), m < t - 1 && (e[(d << 1) - 1] ^= -2147483648), v(e, o));
  }
  /*! noble-post-quantum - MIT License (c) 2024 Paul Miller (paulmillr.com) */ var G = ot;
  var ut = Tt;
  function pt(e, o) {
    if (((e = ot(e)), (o = ot(o)), e.length !== o.length)) return !1;
    let n = 0;
    for (let t = 0; t < e.length; t++) n |= e[t] ^ o[t];
    return n === 0;
  }
  function tt(e) {
    return new Uint8Array(ot(e));
  }
  function et(...e) {
    for (let o of e)
      if (Array.isArray(o)) for (let n of o) n.fill(0);
      else o && o.fill(0);
  }
  /*! noble-post-quantum - MIT License (c) 2024 Paul Miller (paulmillr.com) */ var A = 256,
    g = 3329,
    Xt = 1664,
    qt = 3303,
    Yt = 17,
    $ = -3327,
    Ut = 512,
    vt = Object.freeze({
      512: Object.freeze({ N: A, Q: g, K: 2, ETA1: 3, ETA2: 2, du: 10, dv: 4, RBGstrength: 128 }),
      768: Object.freeze({ N: A, Q: g, K: 3, ETA1: 2, ETA2: 2, du: 10, dv: 4, RBGstrength: 192 }),
      1024: Object.freeze({ N: A, Q: g, K: 4, ETA1: 2, ETA2: 2, du: 11, dv: 5, RBGstrength: 256 }),
    }),
    dt = (() => {
      let e = (i) => {
          let w = ((i % g) + g) % g;
          return w > Xt ? w - g : w;
        },
        o = new Uint16Array(128),
        n = 1;
      for (let i = 0; i < 128; i++) ((o[i] = n), (n = (n * Yt) % g));
      let t = new Int16Array(128),
        r = 0;
      for (let i = 0; i < 128; i++) {
        let w = 0;
        for (let d = 0, m = i; d < 7; d++, m >>= 1) w = (w << 1) | (m & 1);
        let y = o[w];
        (i === 1 && (r = y), (t[i] = e(y * 65536)));
      }
      let a = new Int16Array(128);
      for (let i = 0; i < 128; i++) {
        let w = t[64 + (i >> 1)];
        a[i] = i & 1 ? -w : w;
      }
      let x = e(r * qt * 65536);
      return { zetasMont: t, gammasMont: a, z1fMont: x };
    })();
  function ht(e, o) {
    let { zetasMont: n } = dt,
      t = 0;
    for (let r = 128; r >= 8; r >>= 2) {
      let a = r >> 1,
        x = r << 1;
      for (let i = 0; i < A; i += x) {
        let w = n[++t],
          y = t << 1,
          d = n[y],
          m = n[y + 1];
        for (let M = o + i, O = o + i + a; M < O; M++) {
          let _ = M + a,
            L = M + r,
            T = L + a,
            B = e[M],
            H = e[_],
            z = e[L],
            S = e[T],
            P = Math.imul(z, w),
            k = (P - Math.imul((Math.imul(P, $) << 16) >> 16, g)) >> 16,
            E = Math.imul(S, w),
            h = (E - Math.imul((Math.imul(E, $) << 16) >> 16, g)) >> 16,
            u = (B + k) | 0,
            p = (B - k) | 0,
            c = (H + h) | 0,
            l = (H - h) | 0,
            I = Math.imul(c, d),
            j = (I - Math.imul((Math.imul(I, $) << 16) >> 16, g)) >> 16,
            s = Math.imul(l, m),
            f = (s - Math.imul((Math.imul(s, $) << 16) >> 16, g)) >> 16;
          ((e[M] = (u + j) | 0), (e[_] = (u - j) | 0), (e[L] = (p + f) | 0), (e[T] = (p - f) | 0));
        }
      }
      t += A / r;
    }
    for (let r = 0; r < A; r += 4) {
      let a = n[++t],
        x = o + r,
        i = e[x],
        w = e[x + 2],
        y = Math.imul(w, a),
        d = (y - Math.imul((Math.imul(y, $) << 16) >> 16, g)) >> 16;
      ((e[x] = (i + d) | 0), (e[x + 2] = (i - d) | 0));
      let m = e[x + 1],
        M = e[x + 3],
        O = Math.imul(M, a),
        _ = (O - Math.imul((Math.imul(O, $) << 16) >> 16, g)) >> 16;
      ((e[x + 1] = (m + _) | 0), (e[x + 3] = (m - _) | 0));
    }
  }
  function Ot(e, o) {
    let { zetasMont: n, z1fMont: t } = dt,
      r = 127;
    for (let i = 0; i < A; i += 4) {
      let w = n[r--],
        y = o + i,
        d = e[y],
        m = e[y + 2],
        M = (m - d) | 0,
        O = Math.imul(M, w);
      ((e[y] = (d + m) | 0), (e[y + 2] = (O - Math.imul((Math.imul(O, $) << 16) >> 16, g)) >> 16));
      let _ = e[y + 1],
        L = e[y + 3],
        T = (L - _) | 0,
        B = Math.imul(T, w);
      ((e[y + 1] = (_ + L) | 0), (e[y + 3] = (B - Math.imul((Math.imul(B, $) << 16) >> 16, g)) >> 16));
    }
    for (let i = 4; i <= 16; i <<= 2) {
      let w = i << 1,
        y = i << 2;
      for (let d = 0, m = 128 / i - 1; d < A; d += y, m--) {
        let M = m << 1,
          O = M + 1,
          _ = n[O],
          L = n[M],
          T = n[m];
        for (let B = o + d, H = o + d + i; B < H; B++) {
          let z = B + i,
            S = B + w,
            P = S + i,
            k = e[B],
            E = e[z],
            h = e[S],
            u = e[P],
            p = (k + E) | 0,
            c = (E - k) | 0,
            l = Math.imul(c, _),
            I = (l - Math.imul((Math.imul(l, $) << 16) >> 16, g)) >> 16,
            j = (h + u) | 0,
            s = (u - h) | 0,
            f = Math.imul(s, L),
            K = (f - Math.imul((Math.imul(f, $) << 16) >> 16, g)) >> 16;
          e[B] = (p + j) | 0;
          let R = (j - p) | 0,
            N = Math.imul(R, T);
          ((e[S] = (N - Math.imul((Math.imul(N, $) << 16) >> 16, g)) >> 16), (e[z] = (I + K) | 0));
          let X = (K - I) | 0,
            D = Math.imul(X, T);
          e[P] = (D - Math.imul((Math.imul(D, $) << 16) >> 16, g)) >> 16;
        }
      }
    }
    let a = n[3],
      x = n[2];
    for (let i = o, w = o + 64; i < w; i++) {
      let y = i + 64,
        d = i + 128,
        m = i + 192,
        M = e[i],
        O = e[y],
        _ = e[d],
        L = e[m],
        T = (M + O) | 0,
        B = (O - M) | 0,
        H = Math.imul(B, a),
        z = (H - Math.imul((Math.imul(H, $) << 16) >> 16, g)) >> 16,
        S = (_ + L) | 0,
        P = (L - _) | 0,
        k = Math.imul(P, x),
        E = (k - Math.imul((Math.imul(k, $) << 16) >> 16, g)) >> 16,
        h = (T + S) | 0,
        u = Math.imul(h, Ut);
      e[i] = (u - Math.imul((Math.imul(u, $) << 16) >> 16, g)) >> 16;
      let p = (S - T) | 0,
        c = Math.imul(p, t);
      e[d] = (c - Math.imul((Math.imul(c, $) << 16) >> 16, g)) >> 16;
      let l = (z + E) | 0,
        I = Math.imul(l, Ut);
      e[y] = (I - Math.imul((Math.imul(I, $) << 16) >> 16, g)) >> 16;
      let j = (E - z) | 0,
        s = Math.imul(j, t);
      e[m] = (s - Math.imul((Math.imul(s, $) << 16) >> 16, g)) >> 16;
    }
  }
  function Bt(e, o, n, t) {
    for (let r = 0; r < 128; r++) {
      let a = t + (r << 1),
        x = o + r * 3,
        i = n[a],
        w = n[a + 1];
      ((e[x] = i), (e[x + 1] = (i >> 8) | (w << 4)), (e[x + 2] = w >> 4));
    }
  }
  function Pt(e, o, n, t) {
    for (let r = 0; r < 128; r++) {
      let a = o + (r << 1),
        x = t + r * 3,
        i = n[x],
        w = n[x + 1],
        y = n[x + 2],
        d = (i | ((w & 15) << 8)) - g,
        m = ((w >> 4) | (y << 4)) - g;
      ((e[a] = d + ((d >> 31) & g)), (e[a + 1] = m + ((m >> 31) & g)));
    }
  }
  function St(e, o, n, t, r) {
    for (let a = 0; a < 128; a++) {
      let x = o + (a << 1),
        i = t + a * 3,
        w = n[i],
        y = n[i + 1],
        d = n[i + 2],
        m = w | ((y & 15) << 8),
        M = (y >> 4) | (d << 4);
      if (m >= g || M >= g) throw new Error(`ML-KEM.${r}: wrong publicKey modulus`);
      ((e[x] = m), (e[x + 1] = M));
    }
  }
  function Qt(e, o, n) {
    for (let t = 0; t < 32; t++) {
      let r = t << 3,
        a = o + t,
        x = ((n[r] - 833) ^ (n[r] - 2497)) >>> 31,
        i = ((n[r + 1] - 833) ^ (n[r + 1] - 2497)) >>> 31,
        w = ((n[r + 2] - 833) ^ (n[r + 2] - 2497)) >>> 31,
        y = ((n[r + 3] - 833) ^ (n[r + 3] - 2497)) >>> 31,
        d = ((n[r + 4] - 833) ^ (n[r + 4] - 2497)) >>> 31,
        m = ((n[r + 5] - 833) ^ (n[r + 5] - 2497)) >>> 31,
        M = ((n[r + 6] - 833) ^ (n[r + 6] - 2497)) >>> 31,
        O = ((n[r + 7] - 833) ^ (n[r + 7] - 2497)) >>> 31;
      e[a] = x | (i << 1) | (w << 2) | (y << 3) | (d << 4) | (m << 5) | (M << 6) | (O << 7);
    }
  }
  function Jt(e, o, n) {
    for (let t = 0; t < 32; t++) {
      let r = t << 3,
        a = n + t,
        x = o[a];
      ((e[r] = -(x & 1) & 1665),
        (e[r + 1] = -((x >> 1) & 1) & 1665),
        (e[r + 2] = -((x >> 2) & 1) & 1665),
        (e[r + 3] = -((x >> 3) & 1) & 1665),
        (e[r + 4] = -((x >> 4) & 1) & 1665),
        (e[r + 5] = -((x >> 5) & 1) & 1665),
        (e[r + 6] = -((x >> 6) & 1) & 1665),
        (e[r + 7] = -(x >> 7) & 1665));
    }
  }
  function Zt(e, o, n) {
    for (let t = 0; t < 32; t++) {
      let r = t << 3,
        a = o + t * 5,
        x = ((Math.imul(n[r], 2520) + 131068) >>> 18) & 31,
        i = ((Math.imul(n[r + 1], 2520) + 131068) >>> 18) & 31,
        w = ((Math.imul(n[r + 2], 2520) + 131068) >>> 18) & 31,
        y = ((Math.imul(n[r + 3], 2520) + 131068) >>> 18) & 31,
        d = ((Math.imul(n[r + 4], 2520) + 131068) >>> 18) & 31,
        m = ((Math.imul(n[r + 5], 2520) + 131068) >>> 18) & 31,
        M = ((Math.imul(n[r + 6], 2520) + 131068) >>> 18) & 31,
        O = ((Math.imul(n[r + 7], 2520) + 131068) >>> 18) & 31;
      ((e[a] = x | (i << 5)),
        (e[a + 1] = (i >> 3) | (w << 2) | (y << 7)),
        (e[a + 2] = (y >> 1) | (d << 4)),
        (e[a + 3] = (d >> 4) | (m << 1) | (M << 6)),
        (e[a + 4] = (M >> 2) | (O << 3)));
    }
  }
  function Wt(e, o, n) {
    for (let t = 0; t < 32; t++) {
      let r = t << 3,
        a = n + t * 5,
        x = o[a],
        i = o[a + 1],
        w = o[a + 2],
        y = o[a + 3],
        d = o[a + 4];
      ((e[r] = (Math.imul(x & 31, g) + 16) >>> 5),
        (e[r + 1] = (Math.imul((x >> 5) | ((i & 3) << 3), g) + 16) >>> 5),
        (e[r + 2] = (Math.imul((i >> 2) & 31, g) + 16) >>> 5),
        (e[r + 3] = (Math.imul((i >> 7) | ((w & 15) << 1), g) + 16) >>> 5),
        (e[r + 4] = (Math.imul((w >> 4) | ((y & 1) << 4), g) + 16) >>> 5),
        (e[r + 5] = (Math.imul((y >> 1) & 31, g) + 16) >>> 5),
        (e[r + 6] = (Math.imul((y >> 6) | ((d & 7) << 2), g) + 16) >>> 5),
        (e[r + 7] = (Math.imul(d >> 3, g) + 16) >>> 5));
    }
  }
  function W(e) {
    let o = (e << 11) + 1664,
      n = Math.imul(o >> 8, 20158) >> 18;
    return (n + ((3328 - (o - Math.imul(n, g))) >>> 31)) & 2047;
  }
  function te(e, o, n) {
    for (let t = 0; t < 32; t++) {
      let r = t << 3,
        a = o + t * 11,
        x = W(n[r]),
        i = W(n[r + 1]),
        w = W(n[r + 2]),
        y = W(n[r + 3]),
        d = W(n[r + 4]),
        m = W(n[r + 5]),
        M = W(n[r + 6]),
        O = W(n[r + 7]);
      ((e[a] = x),
        (e[a + 1] = (x >> 8) | (i << 3)),
        (e[a + 2] = (i >> 5) | (w << 6)),
        (e[a + 3] = w >> 2),
        (e[a + 4] = (w >> 10) | (y << 1)),
        (e[a + 5] = (y >> 7) | (d << 4)),
        (e[a + 6] = (d >> 4) | (m << 7)),
        (e[a + 7] = m >> 1),
        (e[a + 8] = (m >> 9) | (M << 2)),
        (e[a + 9] = (M >> 6) | (O << 5)),
        (e[a + 10] = O >> 3));
    }
  }
  function ee(e, o, n) {
    for (let t = 0; t < 32; t++) {
      let r = t << 3,
        a = n + t * 11,
        x = o[a],
        i = o[a + 1],
        w = o[a + 2],
        y = o[a + 3],
        d = o[a + 4],
        m = o[a + 5],
        M = o[a + 6],
        O = o[a + 7],
        _ = o[a + 8],
        L = o[a + 9],
        T = o[a + 10];
      ((e[r] = (Math.imul(x | ((i & 7) << 8), g) + 1024) >>> 11),
        (e[r + 1] = (Math.imul((i >> 3) | ((w & 63) << 5), g) + 1024) >>> 11),
        (e[r + 2] = (Math.imul((w >> 6) | (y << 2) | ((d & 1) << 10), g) + 1024) >>> 11),
        (e[r + 3] = (Math.imul((d >> 1) | ((m & 15) << 7), g) + 1024) >>> 11),
        (e[r + 4] = (Math.imul((m >> 4) | ((M & 127) << 4), g) + 1024) >>> 11),
        (e[r + 5] = (Math.imul((M >> 7) | (O << 1) | ((_ & 3) << 9), g) + 1024) >>> 11),
        (e[r + 6] = (Math.imul((_ >> 2) | ((L & 31) << 6), g) + 1024) >>> 11),
        (e[r + 7] = (Math.imul((L >> 5) | (T << 3), g) + 1024) >>> 11));
    }
  }
  function yt(e) {
    let o = (Math.imul(e, 20159) + 33554432) >> 26,
      n = (e - Math.imul(o, g)) | 0;
    return (n + ((n >> 31) & g)) | 0;
  }
  function bt(e) {
    let o = (Math.imul(e >> 14, 20159) + 2048) >> 12,
      n = (e - Math.imul(o, g)) | 0,
      t = (Math.imul(n, 20159) + 33554432) >> 26;
    return (n - Math.imul(t, g)) | 0;
  }
  function ne(e) {
    let o = bt(e);
    return (o + ((o >> 31) & g)) | 0;
  }
  function oe(e, o, n, t, r) {
    let { gammasMont: a } = dt;
    for (let x = 0; x < 128; x++) {
      let i = x << 1,
        w = o[n + i],
        y = o[n + i + 1],
        d = t[r + i],
        m = t[r + i + 1],
        M = Math.imul(y, m),
        O = (M - Math.imul((Math.imul(M, $) << 16) >> 16, g)) >> 16;
      ((e[i] = (e[i] + Math.imul(w, d) + Math.imul(O, a[x])) | 0), (e[i + 1] = (e[i + 1] + Math.imul(w, m) + Math.imul(y, d)) | 0));
    }
  }
  function Ht(e, o, n) {
    let { gammasMont: t } = dt;
    for (let r = 0; r < n; r++) {
      let a = r * A,
        x = r * 128;
      for (let i = 0; i < 128; i++) {
        let w = Math.imul(e[a + (i << 1) + 1], t[i]);
        o[x + i] = (w - Math.imul((Math.imul(w, $) << 16) >> 16, g)) >> 16;
      }
    }
  }
  function zt(e, o, n, t, r, a) {
    for (let x = 0; x < 128; x++) {
      let i = x << 1,
        w = o[i],
        y = o[i + 1],
        d = n[t + i],
        m = n[t + i + 1];
      ((e[i] = (e[i] + Math.imul(w, d) + Math.imul(y, r[a + x])) | 0), (e[i + 1] = (e[i + 1] + Math.imul(w, m) + Math.imul(y, d)) | 0));
    }
  }
  function Rt(e, o, n, t, r, a) {
    for (let x = 0; x < 128; x++) {
      let i = x << 1,
        w = 0,
        y = 0;
      for (let d = 0; d < a; d++) {
        let m = n + d * A + i,
          M = d * A + i,
          O = o[m],
          _ = o[m + 1],
          L = t[M],
          T = t[M + 1];
        ((w = (w + Math.imul(O, L) + Math.imul(_, r[d * 128 + x])) | 0), (y = (y + Math.imul(O, T) + Math.imul(_, L)) | 0));
      }
      ((e[i] = bt(w)), (e[i + 1] = bt(y)));
    }
  }
  function Dt(e) {
    for (let o = 0; o < A; o++) e[o] = bt(e[o]);
  }
  function ct() {
    return { s: new Int32Array(50), t: new Int32Array(50), tpl: new Int32Array(50), b: new Uint8Array(192) };
  }
  function it(e) {
    et(e.s, e.t, e.tpl, e.b);
  }
  function $t(e, o) {
    (V(e, 0, o[0], o[1]),
      V(e, 8, ~o[2], ~o[3]),
      V(e, 16, o[4], o[5]),
      V(e, 24, o[6], o[7]),
      V(e, 32, o[8], o[9]),
      V(e, 40, o[10], o[11]),
      V(e, 48, o[12], o[13]),
      V(e, 56, ~o[14], ~o[15]));
  }
  function re(e, o, n, t) {
    let { s: r, t: a } = e;
    (ft(r), Z(r, 0, o, 0, 4));
    let x = rt(n | 1536);
    ((r[8] ^= x & 65535), (r[9] ^= x >>> 16), (r[17] ^= -2147483648), v(r, a), $t(t, r));
  }
  function jt(e, o, n, t) {
    let { s: r, t: a } = e;
    (ft(r), Z(r, 0, o, 0, 4), Z(r, 8, n, 0, 4), (r[16] ^= 2), (r[17] ^= -2147483647), v(r, a), $t(t, r));
  }
  function xt(e, o, n) {
    (Et(e.s, e.t, e.b, 136, 6, o), At(n, 0, e.s, 4));
  }
  function ce(e, o, n, t) {
    (Et(e.s, e.t, e.b, 136, 31, o, n), At(t, 0, e.s, 4));
  }
  function at(e, o, n) {
    (ft(e), Z(e, 0, o, 0, 4), (e[n] ^= -2147483648));
  }
  function It(e, o, n, t, r, a) {
    let { s: x, t: i } = e;
    x.set(o);
    let w = rt(r | (a << 8) | 2031616);
    ((x[8] ^= w & 65535), (x[9] ^= w >>> 16));
    let y = 0;
    for (; y < A;) {
      v(x, i);
      for (let d = 0; d < 21 && y < A; d += 3) {
        let m = d << 1,
          M = (st >>> d) & 1 ? -1 : 0,
          O = x[m] ^ M,
          _ = x[m + 1] ^ M,
          L = (st >>> (d + 1)) & 1 ? -1 : 0,
          T = x[m + 2] ^ L,
          B = x[m + 3] ^ L,
          H = (st >>> (d + 2)) & 1 ? -1 : 0,
          z = x[m + 4] ^ H,
          S = x[m + 5] ^ H;
        if (y <= 240) {
          let P = Q((O & 65535) | (_ << 16)),
            k = Q((O >>> 16) | (_ & 4294901760)),
            E = Q((T & 65535) | (B << 16)),
            h = Q((T >>> 16) | (B & 4294901760)),
            u = Q((z & 65535) | (S << 16)),
            p = Q((z >>> 16) | (S & 4294901760)),
            c;
          ((c = P & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = (P >>> 12) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = ((P >>> 24) | (k << 8)) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = (k >>> 4) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = (k >>> 16) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = ((k >>> 28) | (E << 4)) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = (E >>> 8) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = E >>> 20),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = h & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = (h >>> 12) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = ((h >>> 24) | (u << 8)) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = (u >>> 4) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = (u >>> 16) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = ((u >>> 28) | (p << 4)) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = (p >>> 8) & 4095),
            (n[t + y] = c),
            (y += (c - g) >>> 31),
            (c = p >>> 20),
            (n[t + y] = c),
            (y += (c - g) >>> 31));
        } else {
          let P = e.b;
          (V(P, 0, O, _), V(P, 8, T, B), V(P, 16, z, S));
          for (let k = 0; k < 24 && y < A; k += 3) {
            let E = P[k] | ((P[k + 1] & 15) << 8);
            E < g && (n[t + y++] = E);
            let h = (P[k + 1] >> 4) | (P[k + 2] << 4);
            h < g && y < A && (n[t + y++] = h);
          }
        }
      }
    }
  }
  function ie(e, o, n) {
    for (let t = 0; t < 32; t++) {
      let r = t << 2,
        a = o + (t << 3),
        x = n[r] | (n[r + 1] << 8) | (n[r + 2] << 16) | (n[r + 3] << 24),
        i = (x & 1431655765) + ((x >>> 1) & 1431655765);
      ((e[a] = (i & 3) - ((i >>> 2) & 3)),
        (e[a + 1] = ((i >>> 4) & 3) - ((i >>> 6) & 3)),
        (e[a + 2] = ((i >>> 8) & 3) - ((i >>> 10) & 3)),
        (e[a + 3] = ((i >>> 12) & 3) - ((i >>> 14) & 3)),
        (e[a + 4] = ((i >>> 16) & 3) - ((i >>> 18) & 3)),
        (e[a + 5] = ((i >>> 20) & 3) - ((i >>> 22) & 3)),
        (e[a + 6] = ((i >>> 24) & 3) - ((i >>> 26) & 3)),
        (e[a + 7] = ((i >>> 28) & 3) - ((i >>> 30) & 3)));
    }
  }
  function Lt(e, o, n, t, r) {
    let { s: a, t: x, b: i } = e;
    a.set(o);
    let w = rt(r | 7936);
    ((a[8] ^= w & 65535), (a[9] ^= w >>> 16), v(a, x), _t(i, 0, a, 16), ie(n, t, i));
  }
  function se(e, o, n, t) {
    let r = 0;
    for (let i = 0; i < e.length; i++) r |= e[i] ^ o[i];
    let a = ((r - 1) >> 31) & 255,
      x = new Uint8Array(32);
    for (let i = 0; i < 32; i++) x[i] = t[i] ^ (a & (n[i] ^ t[i]));
    return x;
  }
  function fe(e, o) {
    let { K: n, du: t, dv: r } = e,
      { cPackU: a, uDecompU: x, cPackV: i, uDecompV: w, cbd1: y } = o,
      d = 384 * n,
      m = d + 32,
      M = 2 * d + 96,
      O = 32 * t,
      _ = 32 * r,
      L = n * O + _,
      T = 32,
      B = 64,
      H = (k, E, h, u, p, c) => {
        let l = n * A,
          I = n * 128,
          j = l + I,
          s = j + A,
          f = s + A,
          K = E === null ? f + 50 + A + 50 : f + 50,
          R = new Int32Array(K),
          N = R.subarray(0, l),
          X = R.subarray(l, j),
          D = R.subarray(j, s),
          q = R.subarray(s, f),
          nt = R.subarray(f, f + 50),
          J = E === null ? R.subarray(f + 50, f + 50 + A) : null,
          Y = E === null ? R.subarray(f + 50 + A, K) : null;
        try {
          (at(nt, p, 33), Y !== null && at(Y, h, 41));
          for (let U = 0; U < n; U++) (y(c, nt, N, U * A, U), ht(N, U * A));
          Ht(N, X, n);
          let C = new Uint8Array(L);
          for (let U = 0; U < n; U++) {
            if (E !== null) Rt(D, E, U * n * A, N, X, n);
            else {
              D.fill(0);
              for (let F = 0; F < n; F++) (It(c, Y, J, 0, U, F), zt(D, J, N, F * A, X, F * 128));
              Dt(D);
            }
            (Ot(D, 0), Lt(c, nt, q, 0, n + U));
            for (let F = 0; F < A; F++) D[F] = yt((D[F] + q[F]) | 0);
            a(C, U * O, D);
          }
          (Rt(D, k, 0, N, X, n), Ot(D, 0), Lt(c, nt, q, 0, 2 * n));
          for (let U = 0; U < A; U++) D[U] = (D[U] + q[U]) | 0;
          Jt(q, u, 0);
          for (let U = 0; U < A; U++) D[U] = yt((D[U] + q[U]) | 0);
          return (i(C, n * O, D), C);
        } finally {
          R.fill(0);
        }
      },
      z = (k, E) => {
        let h = new Int32Array(3 * A),
          u = h.subarray(0, A),
          p = h.subarray(A, 2 * A),
          c = h.subarray(2 * A, 3 * A);
        try {
          for (let I = 0; I < n; I++) (x(p, k, I * O), ht(p, 0), Pt(c, 0, E, I * 384), oe(u, c, 0, p, 0));
          (Dt(u), Ot(u, 0), w(p, k, n * O));
          for (let I = 0; I < A; I++) p[I] = yt((p[I] - u[I]) | 0);
          let l = new Uint8Array(T);
          return (Qt(l, 0, p), l);
        } finally {
          h.fill(0);
        }
      },
      S = (k, E, h, u, p, c, l) => {
        let I = E.subarray(M - 32, M),
          j = new Uint8Array(64),
          s = new Uint8Array(32),
          f,
          K;
        try {
          return (
            (f = z(k, E)),
            jt(l, f, c, j),
            (K = H(h, u, p, f, j.subarray(32, 64), l)),
            ce(l, I, k, s),
            se(k, K, j.subarray(0, 32), s)
          );
        } finally {
          et(j, s, f, K);
        }
      },
      P = Object.freeze({ secretKey: M, publicKey: m, cipherText: L, seed: B, msg: T, msgRand: T });
    return Object.freeze({
      info: Object.freeze({ type: 'ml-kem' }),
      lengths: P,
      keygen: (k) => {
        let E = k === void 0,
          h = E ? ut(B) : k,
          u = ct(),
          p = new Uint8Array(64),
          c = n * A,
          l = n * 128,
          I = new Int32Array(c + l + 3 * A + 100),
          j = I.subarray(0, c),
          s = I.subarray(c, c + l),
          f = I.subarray(c + l, c + l + A),
          K = I.subarray(c + l + A, c + l + 2 * A),
          R = I.subarray(c + l + 2 * A, c + l + 3 * A),
          N = I.subarray(c + l + 3 * A, c + l + 3 * A + 50),
          X = I.subarray(c + l + 3 * A + 50),
          D = new Uint8Array(32);
        try {
          (G(h, B, 'seed'), re(u, h.subarray(0, 32), n, p));
          let q = p.subarray(0, 32),
            nt = p.subarray(32, 64);
          (at(N, nt, 33), at(X, q, 41));
          let J = new Uint8Array(m),
            Y = new Uint8Array(M);
          for (let C = 0; C < n; C++) {
            (y(u, N, j, C * A, C), ht(j, C * A));
            let U = C * A;
            for (let F = 0; F < A; F++) j[U + F] = yt(j[U + F]);
            Bt(Y, C * 384, j, U);
          }
          Ht(j, s, n);
          for (let C = 0; C < n; C++) {
            (y(u, N, f, 0, n + C), ht(f, 0), R.fill(0));
            for (let U = 0; U < n; U++) (It(u, X, K, 0, U, C), zt(R, K, j, U * A, s, U * 128));
            for (let U = 0; U < A; U++) R[U] = ne((R[U] + f[U]) | 0);
            Bt(J, C * 384, R, 0);
          }
          return (
            J.set(q, d),
            xt(u, J, D),
            Y.set(J, d),
            Y.set(D, d + m),
            Y.set(h.subarray(32, 64), M - 32),
            { publicKey: J, secretKey: Y }
          );
        } finally {
          (it(u), et(p, I, D), E && h.fill(0));
        }
      },
      getPublicKey: (k) => (G(k, M, 'secretKey'), Uint8Array.from(k.subarray(d, d + m))),
      encapsulate: (k, E) => {
        let h = E === void 0,
          u = h ? ut(T) : E,
          p = ct(),
          c = new Uint8Array(64),
          l = new Uint8Array(32),
          I = new Int32Array(n * A);
        try {
          ((k = tt(G(k, m, 'publicKey'))), G(u, T, 'message'));
          for (let s = 0; s < n; s++) St(I, s * A, k, s * 384, 'encapsulate');
          return (
            xt(p, k, l),
            jt(p, u, l, c),
            { cipherText: H(I, null, k.subarray(d), u, c.subarray(32, 64), p), sharedSecret: tt(c.subarray(0, 32)) }
          );
        } finally {
          (it(p), et(c, l, I), h && u.fill(0));
        }
      },
      decapsulate: (k, E) => {
        (G(E, M, 'secretKey'), (k = tt(G(k, L, 'cipherText'))));
        let h = E.subarray(d, d + m),
          u = E.subarray(d + m, M - 32),
          p = ct(),
          c = new Uint8Array(32),
          l = new Int32Array(n * A);
        try {
          if ((xt(p, h, c), !pt(c, u))) throw new Error('invalid secretKey: hash check failed');
          for (let I = 0; I < n; I++) Pt(l, I * A, h, I * 384);
          return S(k, E, l, null, h.subarray(d), u, p);
        } finally {
          (it(p), et(c, l));
        }
      },
      prepare: (k) => {
        G(k, m, 'publicKey');
        let E = tt(k),
          h = new Int32Array(n * A);
        for (let j = 0; j < n; j++) St(h, j * A, E, j * 384, 'prepare');
        let u = new Uint8Array(32),
          p = new Int32Array(n * n * A),
          c = E.subarray(d),
          l = ct();
        try {
          (xt(l, E, u), at(l.tpl, c, 41));
          for (let j = 0; j < n; j++) for (let s = 0; s < n; s++) It(l, l.tpl, p, (j * n + s) * A, j, s);
        } finally {
          it(l);
        }
        let I = !1;
        return Object.freeze({
          publicKey: E,
          encapsulate: (j) => {
            if (I) throw new Error('ML-KEM.encapsulate: prepared key used after clean()');
            let s = j === void 0,
              f = s ? ut(T) : j,
              K = ct(),
              R = new Uint8Array(64);
            try {
              return (
                G(f, T, 'message'),
                jt(K, f, u, R),
                { cipherText: H(h, p, null, f, R.subarray(32, 64), K), sharedSecret: tt(R.subarray(0, 32)) }
              );
            } finally {
              (it(K), R.fill(0), s && f.fill(0));
            }
          },
          decapsulate: (j, s) => {
            if (I) throw new Error('ML-KEM.decapsulate: prepared key used after clean()');
            (G(s, M, 'secretKey'), (j = tt(G(j, L, 'cipherText'))));
            let f = s.subarray(d, d + m),
              K = s.subarray(d + m, M - 32);
            if (!pt(f, E) || !pt(K, u)) throw new Error('ML-KEM.decapsulate: secretKey does not match prepared publicKey');
            let R = ct();
            try {
              return S(j, s, h, p, null, u, R);
            } finally {
              it(R);
            }
          },
          clean: () => {
            I || (et(h, p), (I = !0));
          },
        });
      },
    });
  }
  var mt = fe(vt[1024], { cPackU: te, uDecompU: ee, cPackV: Zt, uDecompV: Wt, cbd1: Lt });
  var ae = { pub: 1568, secret: 3168, box: 1568, key: 32 },
    le = () => {
      let e = mt.keygen();
      return { pub: e.publicKey, secret: e.secretKey };
    },
    ue = (e) => {
      let o = mt.encapsulate(e);
      return { box: o.cipherText, key: o.sharedSecret };
    },
    pe = (e, o) => mt.decapsulate(e, o);
  return Gt(he);
})();
if (typeof module === 'object' && module.exports) module.exports = FWKem;
