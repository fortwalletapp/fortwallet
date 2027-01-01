'use strict';
// Builds lib/geo-land.bin.gz: the country of an IP address, for the pages that the law closes in some countries (lib/perps/land.js). From the country tables of
// npm @ip-location-db/geo-whois-asn-country (public domain, CC0). Usage: node tools/build-geo-land.js <folder of the package>
// One entry where the country changes: its first address (4 bytes, or the first 48 bits in IPv6), then the place of its country in the list (0: unknown).
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const dir = process.argv[2];
const codes = ['--'];
const place = new Map([['--', 0]]);
const at = (c) => {
  if (!/^[A-Z]{2}$/.test(c)) return 0;
  if (!place.has(c)) {
    if (codes.length > 255) throw new Error('too many countries');
    place.set(c, codes.length);
    codes.push(c);
  }
  return place.get(c);
};
function load(file, shift) {
  const out = [];
  let end = -1n;
  const add = (s, c) => {
    const p = out.at(-1);
    if (p && p[0] === s) {
      p[1] = c;
      return;
    }
    if (!p || p[1] !== c) out.push([s, c]);
  };
  for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n')) {
    const [a, b, c] = line.trim().split(',');
    if (!b) continue;
    const s = BigInt(a) >> shift;
    const e = BigInt(b) >> shift;
    if (s > end + 1n) add(end + 1n, 0);
    if (s > end) add(s, at(c));
    /* two countries in the same block: the first one */ if (e > end) end = e;
  }
  add(end + 1n, 0);
  return out;
}
const v4 = load('geo-whois-asn-country-ipv4-num.csv', 0n).filter(([s]) => s <= 0xffffffffn);
const v6 = load('geo-whois-asn-country-ipv6-num.csv', 80n).filter(([s]) => s <= 0xffffffffffffn);
const head = Buffer.from(codes.join(''), 'latin1');
const buf = Buffer.alloc(10 + head.length + v4.length * 5 + v6.length * 7);
buf.writeUInt16BE(codes.length, 0);
buf.writeUInt32BE(v4.length, 2);
buf.writeUInt32BE(v6.length, 6);
head.copy(buf, 10);
let o = 10 + head.length;
for (const [s, c] of v4) {
  buf.writeUInt32BE(Number(s), o);
  buf[o + 4] = c;
  o += 5;
}
for (const [s, c] of v6) {
  buf.writeUIntBE(Number(s), o, 6);
  buf[o + 6] = c;
  o += 7;
}
const gz = zlib.gzipSync(buf, { level: 9 });
fs.writeFileSync(path.join(__dirname, '..', 'lib', 'geo-land.bin.gz'), gz);
console.log(
  codes.length - 1,
  'countries,',
  v4.length,
  'IPv4 entries,',
  v6.length,
  'IPv6 entries,',
  buf.length,
  'bytes,',
  gz.length,
  'compressed'
);
