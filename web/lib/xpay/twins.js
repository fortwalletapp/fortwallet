'use strict';
// "@pau1 is not @paul". X gives a number to each account, and our payments go to that number: nobody can take the place of somebody by taking his name. But a person reads the name, and
// thieves open accounts whose names look the same. So a name that looks like one that the payer knows is shown next to it, and a tweet to it never pays by itself (index.js, autoPay).
const LOOK = { 0: 'o', 1: 'l', i: 'l', j: 'l', 2: 'z', 3: 'e', 4: 'a', 5: 's', 6: 'b', 7: 't', 8: 'b', 9: 'g', q: 'g', v: 'u' };
/** a name as an eye reads it in a hurry: letters and digits that look alike are one, signs and doubled letters do not count */
const eye = (s) =>
  String(s)
    .toLowerCase()
    .replace(/_/g, '')
    .replace(/vv/g, 'w')
    .replace(/rn/g, 'm')
    .replace(/cl/g, 'd')
    .replace(/[0-9ijqv]/g, (c) => LOOK[c] || c)
    .replace(/(.)\1+/g, '$1');
/** one letter more, less, changed, or two that changed places */
function step(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  const [x, y] = [a.slice(i), b.slice(i)];
  return (
    x.slice(1) === y.slice(1) ||
    x === y.slice(1) ||
    x.slice(1) === y ||
    (x.length > 1 && x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
  );
}
/** do two different names look like one person? */
function alike(a, b) {
  const [x, y] = [String(a).toLowerCase(), String(b).toLowerCase()];
  if (x === y) return true;
  const [p, q] = [eye(x), eye(y)];
  if (p === q) return true;
  if (Math.min(x.length, y.length) >= 5 && step(x, y)) return true;
  if (Math.min(p.length, q.length) >= 6 && step(p, q)) return true;
  const [s, l] = [x.replace(/_/g, ''), y.replace(/_/g, '')].sort((m, n) => m.length - n.length);
  return s.length >= 6 && l.length - s.length <= 9 && (l.startsWith(s) || l.endsWith(s)); // "the" before, "official" after
}
/** the name that `handle` could be taken for, among the people known: [{ id, handle, ... }]. null when that person is known already, or looks like nobody */
function twin(handle, id, known) {
  if (known.some((k) => String(k.id) === String(id))) return null;
  return known.find((k) => alike(handle, k.handle)) || null;
}
module.exports = { twin, alike, eye };
