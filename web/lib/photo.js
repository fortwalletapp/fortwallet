'use strict';
// Profile photos. The page cuts the photo to a square of 256 pixels and makes a small JPEG of it (public/js/people.js): the original never leaves the device.
// Here, the file is taken apart and only what draws the picture is kept: no place, no date, no phone model, nothing hidden in it, nothing after it.
const SIDE = 256;
const MOST = 48 * 1024;
const KEEP = new Set([0xdb, 0xc4, 0xc0, 0xc2, 0xdd]); // tables, size, restart interval: what a decoder needs, and nothing else
const JFIF = Buffer.from('ffe000104a46494600010100000100010000', 'hex');
/** the same picture, clean; or null when it is not one of ours */
function tidy(b) {
  if (!Buffer.isBuffer(b) || b.length < 100 || b.length > MOST + 16 * 1024 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out = [Buffer.from([0xff, 0xd8]), JFIF];
  let i = 2;
  let size = false;
  let scans = 0;
  for (;;) {
    if (b[i] !== 0xff) return null;
    while (b[i + 1] === 0xff) i += 1;
    const m = b[i + 1];
    if (m === 0xd9) break;
    if (i + 4 > b.length) return null;
    const n = b.readUInt16BE(i + 2);
    if (n < 2 || i + 2 + n > b.length) return null;
    const part = b.subarray(i, i + 2 + n);
    if (m === 0xc0 || m === 0xc2) {
      if (
        size ||
        part.length < 10 ||
        part[4] !== 8 ||
        part.readUInt16BE(5) !== SIDE ||
        part.readUInt16BE(7) !== SIDE ||
        ![1, 3].includes(part[9]) ||
        n !== 8 + 3 * part[9]
      )
        return null;
      size = true;
    }
    if (m === 0xda) {
      if (!size || (scans += 1) > 12) return null;
      let j = i + 2 + n;
      while (j + 1 < b.length && !(b[j] === 0xff && b[j + 1] !== 0 && !(b[j + 1] >= 0xd0 && b[j + 1] <= 0xd7))) j += 1;
      if (j + 1 >= b.length) return null;
      out.push(b.subarray(i, j));
      i = j;
      continue;
    }
    if (KEEP.has(m)) out.push(part);
    else if (!(m >= 0xe0 && m <= 0xef) && m !== 0xfe) return null; // notes and labels are left out; anything else is not a plain photo
    i += 2 + n;
  }
  if (!scans) return null;
  out.push(Buffer.from([0xff, 0xd9]));
  const r = Buffer.concat(out);
  return r.length <= MOST ? r : null;
}
module.exports = { tidy, SIDE, MOST };
