'use strict';
// The pace of the town (public/js/world/pace.js): devices that cannot follow, devices that something else holds back, and devices that have the time.
const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('../public/js/world/pace.js');
const { pacer } = global.window.FWWorld;
const SHARE = [1, 0.84, 0.7, 0.59, 0.5]; // how fine the picture is at each step
/** a device: ms of work that does not depend on the picture, ms of work for the whole picture, and the screen that shows a picture every `beat` ms */
const device =
  ({ fixed = 2, paint = 8, beat = 1000 / 60, least = 0 }) =>
  (k) => {
    const work = Math.max(fixed, paint * SHARE[k] ** 2, least);
    return (Math.ceil(work / beat - 0.001) * beat) / 1000;
  };
const run = (p, d, sec) => {
  let t = 0;
  const seen = [];
  while (t < sec) {
    const dt = d(p.at);
    t += dt;
    const was = p.at;
    p.frame(dt);
    if (p.at !== was) seen.push(p.at);
  }
  return seen;
};
const make = (o = {}) => {
  const set = [];
  const kept = [];
  const p = pacer({ steps: 4, set: (k) => set.push(k), keep: (k) => kept.push(k), ...o });
  return { p, set, kept };
};
test('a device that follows is left alone, at 60 or at 120 pictures a second', () => {
  for (const beat of [1000 / 60, 1000 / 120]) {
    const { p, set } = make();
    run(p, device({ paint: 7, beat }), 120);
    assert.equal(p.at, 0);
    assert.deepEqual(set, []);
  }
});
test('a picture too heavy for the device becomes lighter, one step after the other, until it follows; then nothing moves any more', () => {
  const { p, set, kept } = make();
  run(p, device({ paint: 60 }), 300);
  assert.equal(p.at, 4);
  assert.deepEqual(set, [1, 2, 3, 4, 3, 4], 'one look back, once');
  assert.deepEqual(kept, set);
  const b = make();
  run(b.p, device({ paint: 33 }), 300);
  assert.equal(b.p.at, 2, '33 ms become 16 at the second step');
});
test('a telephone that saves its battery shows thirty pictures a second whatever one does: the fine picture comes back, and stays', () => {
  const { p, set } = make();
  run(p, device({ paint: 6, least: 30 }), 30);
  assert.equal(p.at, 0);
  assert.deepEqual(set, [1, 2, 0]);
  assert.ok(p.held);
  run(p, device({ paint: 6, least: 30 }), 600);
  assert.deepEqual(set, [1, 2, 0], 'not tried again and again');
});
test('the work of the processor is not made lighter by a lighter picture: same thing', () => {
  const { p } = make();
  run(p, device({ fixed: 45, paint: 6 }), 60);
  assert.equal(p.at, 0);
  assert.ok(p.held);
});
test('held back, then really too slow: it looks again', () => {
  const { p } = make();
  run(p, device({ paint: 6, least: 30 }), 30);
  assert.equal(p.at, 0);
  run(p, device({ paint: 90 }), 60);
  assert.ok(p.at >= 3, `${p.at}`);
});
test('with time to spare the picture becomes finer again, and does not go up and down for ever', () => {
  let { p, set } = make({ from: 3 });
  run(p, device({ paint: 7 }), 60);
  assert.equal(p.at, 0, 'the last visit was slow, this one is not');
  const d = device({ paint: 33 });
  ({ p, set } = make());
  run(p, d, 600);
  assert.ok(set.length <= 5, `${set.join(' ')}`);
  assert.equal(p.at, 2);
});
test('a step that cannot be undone during a visit is not undone', () => {
  const { p } = make({ hard: 2 });
  run(p, device({ paint: 33 }), 20);
  assert.equal(p.at, 2);
  run(p, device({ paint: 3 }), 120);
  assert.equal(p.at, 2);
  const b = make({ hard: 2, from: 3 });
  run(b.p, device({ paint: 3 }), 120);
  assert.equal(b.p.at, 2);
});
test('one long picture now and then changes nothing', () => {
  const { p, set } = make();
  for (let i = 0; i < 20_000; i += 1) p.frame(i % 40 === 0 ? 0.12 : 1 / 60);
  assert.deepEqual(set, []);
});
