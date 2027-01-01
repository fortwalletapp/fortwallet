'use strict';
// For the tests: a stand-in for a node that is asked the balances of many tokens, in both ways the site knows: Multicall3 (lib/holdings.js) and the light question (lib/balances.js).
// Written by hand, so that it is never slower than what it measures. test/holdings.test.js compares the first writing with the general encoder, test/balances.test.js the second one with a real node.
const { PROGRAM } = require('../lib/balances');
const w32 = (v) => BigInt(v).toString(16).padStart(64, '0');
const w4 = (v) => v.toString(16).padStart(8, '0');
/** the tokens asked for in the parameters of an eth_call, or null when it asks something else */
function asked(params) {
  const { to, data = '' } = (params || [])[0] || {};
  if (!to && data.startsWith(`0x${PROGRAM}`)) {
    const from = 2 + PROGRAM.length + 40;
    const n = (data.length - from) / 40;
    return {
      light: true,
      owner: `0x${data.slice(from - 40, from)}`,
      list: Array.from({ length: n }, (_, i) => `0x${data.slice(from + i * 40, from + i * 40 + 40)}`),
    };
  }
  if (to && data.startsWith('0x82ad56cb')) {
    const n = parseInt(data.slice(74, 138), 16);
    return {
      light: false,
      list: Array.from({ length: n }, (_, i) => `0x${data.slice(138 + n * 64 + i * 384 + 24, 138 + n * 64 + i * 384 + 64)}`),
    };
  }
  return null;
}
/** the answer of the node. values: one for each token, null for one that does not answer */
function reply(q, values) {
  if (q.light) return `0x${w32(values.length)}${values.map((v, i) => (v && BigInt(v) ? `${w4(i)}${w32(v)}` : '')).join('')}`;
  return `0x${w32(32)}${w32(values.length)}${values.map((_, i) => w32(values.length * 32 + i * 128)).join('')}${values.map((v) => `${w32(v === null ? 0 : 1)}${w32(64)}${w32(32)}${w32(v || 0)}`).join('')}`;
}
module.exports = { asked, reply };
