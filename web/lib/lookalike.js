'use strict';
// Words that a stranger typed, read the way an eye reads them: letters of other alphabets that look like ours are ours, digits that stand for
// letters too, and spaces and signs are left out. For names that pass for a company (lib/asks.js) and tokens that pass for a dollar (lib/moves.js).
const LOOK = {
  а: 'a',
  е: 'e',
  о: 'o',
  р: 'p',
  с: 'c',
  х: 'x',
  у: 'y',
  і: 'i',
  ѕ: 's',
  ԁ: 'd',
  ո: 'n',
  м: 'm',
  т: 't',
  к: 'k',
  в: 'b',
  н: 'h',
  α: 'a',
  ο: 'o',
  ε: 'e',
  ι: 'i',
  τ: 't',
  ρ: 'p',
  0: 'o',
  1: 'i',
  3: 'e',
  4: 'a',
  5: 's',
  7: 't',
  8: 'b',
  $: 's',
  '@': 'a',
  '!': 'i',
  '|': 'i',
  l: 'i',
};
const bare = (s) =>
  [...String(s).normalize('NFKD').toLowerCase()]
    .map((c) => LOOK[c] ?? c)
    .join('')
    .replace(/[^\p{L}]/gu, '');
module.exports = { bare };
