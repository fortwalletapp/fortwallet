'use strict';
// The sky of the town (lib/world.js): the balloons are what people of Fort Wallet bought the most, and a market that is slow or silent never leaves the page waiting.
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { open } = require('../lib/db');
const { mountWorld } = require('../lib/world');
const zlib = require('node:zlib');
global.window = global.window || {};
require('../public/js/world/pack.js');
/* the shapes of the town, read as the page reads them */ const open3d = (f) => {
  const b = require('node:fs').readFileSync(f);
  return global.window.FWWorld.unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
/** the largest number of a list of triangles: every point is used when it is the last one */ const most = (l) => {
  let m = -1;
  for (const i of l) if (i > m) m = i;
  return m;
};
const A = (n) => `0x${String(n).padStart(40, 'a')}`;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 30, 9);
const COIN = '0xA56DE074df6F54BD034c5b908F320fa17F842926';
async function town({ market, prices, waitMs = 60, coin = null }) {
  let clock = T0;
  const db = open(':memory:');
  const app = express();
  const fail = (r, s, m) => r.status(s).json({ error: m });
  const limiter = () => ({ check: () => true, hit() {} });
  const chains = new Map([
    [8453, {}],
    [56, {}],
  ]);
  mountWorld(app, {
    db,
    fail,
    limiter,
    place: () => 'x',
    market,
    chainById: (id) => chains.get(Number(id)) || null,
    ours: () => coin,
    prices,
    now: () => clock,
    waitMs,
    costs: () => ({ hold: 50_000 }),
  });
  const srv = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  let n = 0;
  const people = (k) => {
    for (let i = 1; i <= k; i += 1)
      if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(i))
        db.prepare(
          'INSERT INTO users (id, email, auth_salt, auth_hash, address, keystore, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(i, `p${i}`, 'x', 'x', A(9000 + i), '{}', 1, 1);
  };
  const cols = db.prepare('PRAGMA table_info(trades)').all();
  const buy = (who, c, a, s, at = clock - 1000) => {
    people(who);
    n += 1;
    const v = { user_id: who, out_chain: c, out_token: a, out_symbol: s, at };
    const use = cols.filter((x) => x.name !== 'id' && (v[x.name] !== undefined || (x.notnull && x.dflt_value === null)));
    db.prepare(`INSERT INTO trades (${use.map((x) => x.name).join(', ')}) VALUES (${use.map(() => '?').join(', ')})`).run(
      ...use.map((x) => v[x.name] ?? (/INT|REAL|NUM/i.test(x.type) ? n : `${x.name}${n}`))
    );
  };
  return {
    buy,
    move: (ms) => {
      clock += ms;
    },
    get: async () => {
      const t = performance.now();
      const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/world`);
      const v = await r.json();
      return { status: r.status, took: performance.now() - t, names: (v.tokens || []).map((x) => x.s), ...v };
    },
    close: () => srv.close(),
  };
}
const head = (s, usd = 1) => ({ symbol: s, name: s, usd, change: { h24: 3 } });
const hot = ['HOTA', 'HOTB', 'HOTC'].map((s, i) => ({ c: 56, a: A(700 + i), s, n: s, usd: 1, ch: 2 }));
const never = () => new Promise(() => {});
test('the balloons: what several people bought first, then what one person bought, then what is traded elsewhere; no coin, no dollar, nothing old', async () => {
  const known = new Map([
    [A(1), head('ONE')],
    [A(2), head('TWO')],
    [COIN.toLowerCase(), head('FORT', 0.00001)],
  ]);
  const w = await town({
    coin: { chainId: 8453, address: COIN, symbol: 'FORT' },
    prices: async () => ({ s: 'ETH', usd: 3000, ch: 1 }),
    market: {
      keyOf: (c) => (c === 56 ? 'bsc' : 'base'),
      feeds: { heads: async (c, l) => new Map(l.filter((a) => known.has(a)).map((a) => [a, known.get(a)])), list: async () => hot },
    },
  });
  w.buy(1, 8453, A(1), 'ONE');
  for (const p of [1, 2, 3]) w.buy(p, 8453, A(2), 'TWO');
  w.buy(1, 8453, '0x0000000000000000000000000000000000000000', 'ETH');
  w.buy(1, 8453, A(5), 'USDC');
  w.buy(2, 8453, A(6), 'UNKNOWN');
  w.buy(1, 8453, A(3), 'OLD', T0 - 8 * DAY);
  w.buy(1, 999, A(4), 'NONET');
  const v = await w.get();
  assert.equal(v.status, 200);
  assert.deepEqual(v.names, ['TWO', 'ONE', 'HOTA', 'HOTB', 'HOTC']);
  assert.deepEqual(
    v.tokens.map((x) => x.here),
    [true, true, false, false, false]
  );
  assert.equal(v.tokens[0].w, 1);
  assert.equal(v.fort.usd, 0.00001);
  assert.equal(v.mood.s, 'ETH');
  assert.equal(v.costs.hold, 50_000);
  assert.ok(!/user|email|p1|people/i.test(JSON.stringify(v)), 'never who bought');
  w.close();
});
test('a market that never answers: the town opens all the same, and asks again a few seconds later', async () => {
  let slow = true;
  let asked = 0;
  const market = {
    keyOf: () => 'base',
    feeds: {
      heads: (c, l) => {
        asked += 1;
        return slow ? never() : Promise.resolve(new Map(l.map((a) => [a, head('ONE')])));
      },
      list: async () => hot,
    },
  };
  const w = await town({ market, prices: () => (slow ? never() : Promise.resolve({ s: 'ETH', usd: 1, ch: 0 })) });
  w.buy(1, 8453, A(1), 'ONE');
  let v = await w.get();
  assert.equal(v.status, 200);
  assert.ok(v.took < 1500, `${v.took} ms`);
  assert.deepEqual(v.names, ['HOTA', 'HOTB', 'HOTC']);
  assert.equal(v.mood, null);
  slow = false;
  v = await w.get();
  assert.deepEqual(v.names, ['HOTA', 'HOTB', 'HOTC'], 'kept for a moment');
  assert.equal(asked, 1);
  w.move(7000);
  await w.get();
  await new Promise((ok) => {
    setTimeout(ok, 30);
  });
  v = await w.get();
  assert.deepEqual(v.names, ['ONE', 'HOTA', 'HOTB', 'HOTC'], 'then with what people bought');
  assert.equal(v.mood.s, 'ETH');
  w.move(7000);
  await w.get();
  assert.equal(asked, 2, 'a whole answer is kept for a minute');
  w.close();
});
test('a market that fails, or none at all: no error on the page', async () => {
  let w = await town({
    market: {
      keyOf: () => 'base',
      feeds: {
        heads: async () => {
          throw new Error('down');
        },
        list: async () => {
          throw new Error('down');
        },
      },
    },
    prices: async () => {
      throw new Error('down');
    },
  });
  w.buy(1, 8453, A(1), 'ONE');
  let v = await w.get();
  assert.equal(v.status, 200);
  assert.deepEqual(v.names, []);
  w.close();
  w = await town({ market: null, prices: undefined });
  w.buy(1, 8453, A(1), 'ONE');
  v = await w.get();
  assert.deepEqual(v.names, ['ONE']);
  assert.equal(v.fort, null);
  w.close();
});
test('the people of the town: every figure has its files, small enough for a telephone, made of the same bones, with the licence of those who drew them', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const crypto = require('node:crypto');
  const { FOLK } = require('../lib/city');
  const dir = path.join(__dirname, '..', 'public', 'folk');
  const js = fs.readFileSync(path.join(dir, '..', 'js', 'world', 'people.js'), 'utf8');
  const who = [...js.match(/F\.who = \[([\s\S]+?)\];/)[1].matchAll(/\['(\w+)', '([mf])'\]/g)].map((x) => [x[1], x[2]]);
  assert.deepEqual(
    who.map((x) => x[0]),
    FOLK,
    'the page and the server speak of the same people'
  );
  assert.match(fs.readFileSync(path.join(dir, 'LICENSE.txt'), 'utf8'), /MIT License[\s\S]+Microsoft/);
  const shapes = (f) => open3d(path.join(dir, f));
  const m = shapes('moves-m.bin');
  const w = shapes('moves-f.bin');
  assert.deepEqual(m.names, w.names);
  assert.equal(m.names.length, Number(js.match(/const BONES = (\d+)/)[1]));
  for (const x of [m, w])
    assert.deepEqual(
      x.clips.map((c) => c.name),
      m.clips.map((c) => c.name)
    );
  for (const k of ['walk', 'breathe', 'idle', 'look', 'talk', 'listen', 'nod', 'text', 'call', 'wave', 'cheer', 'clap', 'sit'])
    assert.ok(
      m.clips.some((c) => c.name === k),
      k
    );
  for (const b of js.match(/B\.([A-Z]\w+)/g))
    assert.ok(
      m.names.some((n) => n.replace(/[^A-Za-z0-9]/g, '') === b.slice(2)),
      `${b} is a bone`
    );
  for (const x of [m, w])
    x.clips.forEach((c, i) => {
      const q = x.get(`q${i}`, Int16Array);
      assert.equal(q.length, c.n * c.live * 4, c.name);
      for (let j = 0; j < q.length; j += 4)
        assert.ok(Math.abs(Math.hypot(q[j], q[j + 1], q[j + 2], q[j + 3]) - 32767) < 40, `${c.name}: a turn is a turn`);
    });
  let phone = 0;
  for (const [k] of who) {
    const h = shapes(`${k}.bin`);
    assert.equal(h.bones, m.names.length, k);
    assert.ok(most(h.get('near', Uint16Array)) < h.n && h.many('far') < h.many('mid') && h.many('mid') < h.many('near'), k);
    const j = h.get('j', Uint8Array);
    const q = h.get('w', Uint8Array);
    for (let i = 0; i < h.n * 4; i += 4) {
      assert.ok(Math.max(j[i], j[i + 1], j[i + 2], j[i + 3]) < h.bones, k);
      assert.equal(q[i] + q[i + 1] + q[i + 2] + q[i + 3], 255, `${k}: each point is held by its bones`);
    }
    for (const e of ['.webp', '-s.webp', '-n.jpg', '-f.webp']) assert.ok(fs.statSync(path.join(dir, `${k}${e}`)).size > 1000, k + e);
    phone +=
      zlib.gzipSync(fs.readFileSync(path.join(dir, `${k}.bin`)), { level: 5 }).length + fs.statSync(path.join(dir, `${k}-s.webp`)).size;
  }
  assert.ok(
    fs.readFileSync(path.join(dir, 'all.webp')).includes(FOLK.join(' ')),
    'everybody in one picture, in this order: python3 tools/world/pack.py'
  );
  assert.ok(fs.statSync(path.join(dir, 'all.webp')).size < 130_000);
  assert.ok(phone / who.length < 170_000, `${Math.round(phone / who.length)} bytes for each one on a telephone`);
  const h = crypto.createHash('sha1');
  for (const f of fs.readdirSync(dir).sort()) h.update(f).update(fs.readFileSync(path.join(dir, f)));
  const v = h.digest('hex').slice(0, 8);
  assert.equal(js.match(/const VER = '(\w+)'/)[1], v, `the files have changed: VER = '${v}' in people.js, or browsers keep the old ones`);
});
test('what one rides: every file is there, light enough for a telephone, with the names of those who drew the horse and the car, and the version is the one of the files', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const crypto = require('node:crypto');
  const { STEEDS } = require('../lib/city');
  const dir = path.join(__dirname, '..', 'public', 'ride');
  const js = fs.readFileSync(path.join(dir, '..', 'js', 'world', 'mounts.js'), 'utf8');
  const size = (f) => fs.statSync(path.join(dir, f)).size;
  assert.deepEqual(
    [...js.match(/list: \[([\s\S]+?)\]/)[1].matchAll(/'(\w+)'/g)].map((x) => x[1]).sort(),
    [...STEEDS].sort(),
    'the page and the server speak of the same ones'
  );
  const lic = fs.readFileSync(path.join(dir, 'LICENSE.txt'), 'utf8');
  for (const x of [/Grab3D[\s\S]+CC0 1\.0/, /Eric Chadwick[\s\S]+Darmstadt Graphics Group[\s\S]+creativecommons\.org\/licenses\/by\/4\.0/])
    assert.match(lic, x);
  const shapes = (f) => open3d(path.join(dir, f));
  const net = (f) => zlib.gzipSync(fs.readFileSync(path.join(dir, f)), { level: 5 }).length;
  /* what the network carries */ const table = [
    ...js.match(/const STUFF = \[\s*(\[[\s\S]+?\]),?\s*\];/)[1].matchAll(/\[\s*'#[0-9a-f]{6}'(?:,\s*[\d.]+){5},?\s*\]/g),
  ].length;
  assert.equal(Number(js.match(/uniform vec4 uA\[(\d+)\]/)[1]), table);
  for (const k of ['car', 'copter'])
    for (const f of [`${k}.bin`, `${k}-s.bin`]) {
      const h = shapes(f);
      const n = h.many('p') / 4;
      let top = 0;
      for (const l of ['near', 'near-g', 'mid', 'mid-g', 'far', 'far-g']) {
        const I = h.get(l, Uint16Array);
        assert.equal(I.length % 3, 0);
        assert.ok(I.length, l);
        top = Math.max(top, most(I));
      }
      assert.equal(top, n - 1, `${f}: every point is used`);
      const m = h.get('m', Uint8Array);
      for (let i = 0; i < n; i += 1) {
        assert.ok(m[i * 4] < table);
        assert.ok(m[i * 4 + 1] < h.pivots.length && m[i * 4 + 1] < 10);
      }
      const N = h.get('n', Int8Array);
      for (let i = 0; i < n * 4; i += 4)
        assert.ok(Math.abs(Math.hypot(N[i], N[i + 1], N[i + 2]) - 127) < 4, `${f}: a direction is a direction`);
      assert.ok(h.many('far') / 3 < 4000 && h.many('near') / 3 < (f.includes('-s') ? 43_000 : 80_000), f);
    }
  const h = shapes('horse.bin');
  for (const k of ['idle', 'walk', 'canter', 'run', 'jump'])
    assert.ok(
      h.clips.some((c) => c.name === k),
      k
    );
  for (const k of js.matchAll(/B\.(\w+)\b/g)) if (/^(neck|spine|head|tail)/.test(k[1])) assert.ok(h.names.includes(k[1]), k[1]);
  for (const k of ['neck_02', 'neck1', 'neck2', 'head', 'spine_04', 'chest', 'neck_01']) assert.ok(h.names.includes(k), k);
  assert.ok(h.tack && h.seat && h.bit && h.foot, 'the saddle and the bridle');
  for (const [q, w, lists] of [
    ['p', 'w', ['near', 'mid', 'far']],
    ['tp', 'tw', ['ti', 'tl']],
  ]) {
    const n = h.many(q) / 4;
    for (const l of lists) assert.ok(most(h.get(l, Uint16Array)) < n, l);
    const k = h.get(w, Uint8Array);
    for (let i = 0; i < n * 4; i += 4) assert.equal(k[i] + k[i + 1] + k[i + 2] + k[i + 3], 255);
  }
  for (const k of STEEDS) assert.ok(size(`see-${k}.webp`) > 3000 && size(`see-${k}.webp`) < 60_000, k);
  assert.ok(
    net('car-s.bin') < 230_000 && net('copter-s.bin') < 260_000 && net('horse.bin') + size('horse.webp') + size('horse-ns.webp') < 720_000,
    'one of them on a telephone'
  );
  assert.ok(net('car.bin') < 500_000 && net('copter.bin') < 420_000, 'one of them on a computer');
  const v = crypto.createHash('sha1');
  for (const f of fs
    .readdirSync(dir)
    .filter((x) => /\.(webp|bin)$/.test(x) && !x.startsWith('see-'))
    .sort())
    v.update(f).update(fs.readFileSync(path.join(dir, f)));
  const d = v.digest('hex').slice(0, 8);
  assert.equal(js.match(/const VER = '(\w+)'/)[1], d, `the files have changed: VER = '${d}' in mounts.js, or browsers keep the old ones`);
});
test('the stones and the trees of the town: every material has its two files, every plant its shapes, light enough for a telephone, free of rights, and the version is the one of the files', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const crypto = require('node:crypto');
  const dir = path.join(__dirname, '..', 'public', 'mat');
  const js = (f) => fs.readFileSync(path.join(dir, '..', 'js', 'world', f), 'utf8');
  const matter = js('matter.js');
  const size = (f) => fs.statSync(path.join(dir, f)).size;
  const names = [...matter.match(/const LAYERS = \{([\s\S]+?)\};/)[1].matchAll(/(\w+): \[/g)].map((x) => x[1]);
  assert.ok(names.length >= 18);
  let phone = 0;
  for (const k of names) {
    assert.ok(size(`${k}.webp`) > 10_000, k);
    assert.ok(size(`${k}-s.webp`) > 5000, k);
    phone += size(`${k}-s.webp`);
  }
  const used = new Set([...matter.match(/const M = \{([\s\S]+?)\};/)[1].matchAll(/: \[\s*'(\w+)'/g)].map((x) => x[1]));
  for (const k of used) assert.ok(names.includes(k), `${k} is a photograph`);
  for (const f of ['town.js', 'life.js', 'brand.js', 'stage.js', 'land.js'])
    for (const m of js(f).matchAll(/W\.(?:layerOf|metresOf)\('(\w+)'\)/g)) assert.ok(names.includes(m[1]), `${f}: ${m[1]}`);
  const h = open3d(path.join(dir, 'plants.bin'));
  const kinds = [
    ...js('green.js')
      .match(/const KINDS = \{([\s\S]+?)\};/)[1]
      .matchAll(/(\w+): \[\s*'(\w+)'/g),
  ].map((x) => [x[1], x[2]]);
  assert.ok(kinds.length >= 9);
  for (const [k, kind] of kinds)
    for (const lod of ['near', 'far'])
      for (const part of [...(kind === 'rock' ? [] : ['leaf']), ...(kind === 'bush' ? [] : ['wood'])]) {
        const x = `${k}.${lod}.${part}`;
        assert.ok(h.has(`${x}.p`), x);
        const n = h.many(`${x}.p`) / 3;
        assert.equal(h.many(`${x}.n`), n * 4);
        assert.equal(h.many(`${x}.u`), n * 2);
        assert.equal(most(h.get(`${x}.i`, Uint16Array)), n - 1, `${x}: every point is used`);
        assert.ok(lod === 'near' || h.many(`${x}.i`) / 3 <= 480, `${k} is light from far away`);
        assert.ok(
          h.get(`${x}.p`, Float32Array).every((v) => Math.abs(v) < 40),
          x
        );
      }
  assert.ok(
    fs.readFileSync(path.join(dir, 'all.webp')).includes(names.join(' ')),
    'all the materials in one picture, in this order: python3 tools/world/pack.py'
  );
  const bin = zlib.gzipSync(fs.readFileSync(path.join(dir, 'plants.bin')), { level: 5 }).length;
  const sky = size('all.webp') + size('plants-t.webp') + bin;
  assert.ok(sky < 1_150_000, `${Math.round(sky / 1024)} kB from the sky`);
  phone += bin + size('plants-s.webp');
  assert.ok(phone < 3_700_000, `${Math.round(phone / 1024)} kB on a telephone`);
  const lic = fs.readFileSync(path.join(dir, 'LICENSE.txt'), 'utf8');
  assert.match(lic, /Poly Haven[\s\S]+CC0 1\.0/);
  const s = crypto.createHash('sha1');
  for (const f of fs
    .readdirSync(dir)
    .filter((x) => /\.(webp|bin)$/.test(x))
    .sort())
    s.update(f).update(fs.readFileSync(path.join(dir, f)));
  const v = s.digest('hex').slice(0, 8);
  for (const f of ['matter.js', 'green.js'])
    assert.equal(js(f).match(/const VER = '(\w+)'/)[1], v, `${f}: python3 tools/world/matter.py stamp, or browsers keep the old files`);
});
test('the town is drawn by our own light only: no material of three.js that would bring back its lights, its shadows and its hundred programs, and nothing that blurs a picture that moves', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', 'public');
  const js = fs.readdirSync(path.join(dir, 'js', 'world')).filter((f) => f !== 'lib.js' && f.endsWith('.js'));
  for (const f of js)
    assert.ok(
      !(
        f === 'chest.js'
          ? /DirectionalLight|PointLight|SpotLight|EffectComposer/
          : /Mesh(?:Standard|Physical|Lambert|Phong)Material|DirectionalLight|PMREMGenerator|EffectComposer/
      ).test(fs.readFileSync(path.join(dir, 'js', 'world', f), 'utf8')),
      f
    ); // a chest is the exception: one material of its own, lit by a photograph and by no lamp, drawn only when one is near
  assert.ok(!/backdrop-filter/.test(fs.readFileSync(path.join(dir, 'css', 'world.css'), 'utf8')));
  const view = fs.readFileSync(path.join(__dirname, '..', 'views', 'world.js'), 'utf8');
  for (const f of js) assert.ok(view.includes(f.replace('.js', '')), `${f} is on the page`);
});
