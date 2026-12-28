'use strict';
// Builds lib/geo-lang.bin.gz: which IP ranges read Chinese, Spanish or Italian first (country tables of
// npm @ip-location-db/geo-whois-asn-country, public domain CC0). Usage: node tools/build-geo.js <folder of the package>
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const dir = process.argv[2];
const LANG = { CN: 1, IT: 3 };
for (const c of 'ES MX AR CO PE VE CL EC GT CU BO DO HN PY SV NI CR PA UY GQ'.split(' ')) LANG[c] = 2;
function load(file, shift) {
  const out = [];
  for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n')) {
    const [a, b, c] = line.trim().split(',');
    if (!LANG[c]) continue;
    const s = BigInt(a) >> shift;
    const e = BigInt(b) >> shift;
    const p = out.at(-1);
    if (p && p[2] === LANG[c] && s <= p[1] + 1n) {
      if (e > p[1]) p[1] = e;
    } else out.push([s, e, LANG[c]]);
  }
  return out;
}
const v4 = load('geo-whois-asn-country-ipv4-num.csv', 0n);
const v6 = load('geo-whois-asn-country-ipv6-num.csv', 64n);
const buf = Buffer.alloc(8 + v4.length * 9 + v6.length * 17);
buf.writeUInt32BE(v4.length, 0);
buf.writeUInt32BE(v6.length, 4);
let o = 8;
for (const [s, e, l] of v4) {
  buf.writeUInt32BE(Number(s), o);
  buf.writeUInt32BE(Number(e), o + 4);
  buf[o + 8] = l;
  o += 9;
}
for (const [s, e, l] of v6) {
  buf.writeBigUInt64BE(s, o);
  buf.writeBigUInt64BE(e, o + 8);
  buf[o + 16] = l;
  o += 17;
}
const gz = zlib.gzipSync(buf, { level: 9 });
fs.writeFileSync(path.join(__dirname, '..', 'lib', 'geo-lang.bin.gz'), gz);
console.log(v4.length, 'IPv4 ranges,', v6.length, 'IPv6 ranges,', gz.length, 'bytes');
