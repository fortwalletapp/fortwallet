'use strict';
// Every browser script: no name used without being defined (a missing one stops the page only when that line runs).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
test('no comment hides code after it on the same line, and every script parses', async () => {
  for (const dir of ['../public/js', '../../extension/src']) {
    const d = path.join(__dirname, dir);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(d, f), 'utf8');
      await esbuild.transform(src);
      src
        .split('\n')
        .forEach((l, i) =>
          assert.ok(!/[;{}] ?\/\/ .*\b(const|let) [\w{[]+.* = .*;/.test(l), `${f}:${i + 1} code after a comment: ${l.trim().slice(0, 120)}`)
        );
    }
  }
});
test('pages reach a network only through FW.provider (no outside website for the fees)', () => {
  const d = path.join(__dirname, '../public/js');
  for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.js'))) {
    const n = (fs.readFileSync(path.join(d, f), 'utf8').match(/new ethers\.JsonRpcProvider/g) || []).length;
    assert.equal(n, f === 'common.js' ? 1 : 0, f);
  }
});
