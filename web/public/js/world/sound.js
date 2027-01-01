'use strict';
// Fort City, its sound: the sea, the wind, the birds by day and the crickets at night, a few soft notes, what one hears when a bubble bursts or money arrives, and what one rides: hooves, an
// engine, blades. All of it is computed here, note by note: no file is downloaded. Silent until someone asks for it in the settings.
(function () {
  const W = window.FWWorld;
  let A = null;
  let out = null;
  let on = false;
  let made = false;
  let timers = [];
  const R = Math.random;
  const noise = () => {
    const b = A.createBuffer(1, A.sampleRate * 4, A.sampleRate);
    const d = b.getChannelData(0);
    let l = 0;
    for (let i = 0; i < d.length; i += 1) {
      l = l * 0.6 + (R() * 2 - 1) * 0.4;
      d[i] = l;
    }
    const s = A.createBufferSource();
    s.buffer = b;
    s.loop = true;
    return s;
  };
  const gain = (v, to = out) => {
    const g = A.createGain();
    g.gain.value = v;
    g.connect(to);
    return g;
  };
  const filter = (type, f, q, to) => {
    const x = A.createBiquadFilter();
    x.type = type;
    x.frequency.value = f;
    x.Q.value = q;
    x.connect(to);
    return x;
  };
  const slow = (param, by, sec) => {
    const o = A.createOscillator();
    o.frequency.value = 1 / sec;
    const g = A.createGain();
    g.gain.value = by;
    o.connect(g);
    g.connect(param);
    o.start();
  };
  function note(f, at, long, v, type = 'sine', to = out, slide = 0) {
    const o = A.createOscillator();
    const g = A.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, at);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, at + long);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(v, at + Math.min(0.03, long / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, at + long);
    o.connect(g);
    g.connect(to);
    o.start(at);
    o.stop(at + long + 0.05);
  }
  function burst(at, long, v, f, q = 0.7, type = 'lowpass') {
    const s = noise();
    const g = gain(0);
    const x = filter(type, f, q, g);
    s.connect(x);
    g.gain.setValueAtTime(v, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + long);
    s.start(at);
    s.stop(at + long + 0.05);
    return x;
  }
  /** what goes on without an end */
  function ground() {
    const sea = noise();
    const g = gain(0.16);
    sea.connect(filter('lowpass', 520, 0.4, g));
    slow(g.gain, 0.09, 9);
    sea.start();
    const far = noise();
    const g2 = gain(0.035);
    far.connect(filter('bandpass', 1500, 0.6, g2));
    slow(g2.gain, 0.025, 13);
    far.start();
    const wind = noise();
    const g3 = gain(0.03);
    const bp = filter('bandpass', 420, 1.6, g3);
    wind.connect(bp);
    slow(bp.frequency, 190, 17);
    slow(g3.gain, 0.022, 11);
    wind.start();
  }
  /** what comes back now and then */
  function scene() {
    const later = (f, a, b) => {
      const t = setTimeout(
        () => {
          if (!on) return;
          f();
          later(f, a, b);
        },
        (a + R() * (b - a)) * 1000
      );
      timers.push(t);
    };
    later(
      () => {
        const t = A.currentTime;
        if (W.hourNow.night < 0.5) {
          const f = 2300 + R() * 1700;
          const n = 2 + Math.floor(R() * 4);
          for (let i = 0; i < n; i += 1) note(f * (1 + R() * 0.16), t + i * 0.13, 0.09, 0.012, 'sine', out, f * (0.8 + R() * 0.5));
        } else for (let i = 0; i < 8; i += 1) note(4300, t + i * 0.055, 0.035, 0.006, 'square');
      },
      1.6,
      6
    );
    later(
      () => {
        if (W.hourNow.night > 0.5) return;
        const t = A.currentTime;
        for (let i = 0; i < 3; i += 1) note(1150 - i * 60, t + i * 0.34, 0.26, 0.014, 'triangle', out, 760);
      },
      9,
      24
    );
    const CHORDS = [
      [196, 246.94, 293.66, 392],
      [164.81, 207.65, 246.94, 329.63],
      [174.61, 220, 261.63, 349.23],
      [146.83, 185, 220, 293.66],
    ];
    let c = 0;
    later(
      () => {
        const t = A.currentTime;
        const l = CHORDS[c % 4];
        c += 1;
        l.forEach((f, i) => {
          note(f, t + i * 0.24, 6.5, 0.021, 'triangle');
          note(f * 2, t + i * 0.24 + 0.1, 4.2, 0.006);
        });
      },
      6.4,
      7.4
    );
  }
  // ---- what one rides (mounts.js): the hooves one after the other, an engine that changes gear, blades that beat the air
  let motor = null;
  const STEPS = { walk: [0.02, 0.27, 0.52, 0.77], canter: [0.08, 0.3, 0.52], run: [0.05, 0.16, 0.3, 0.42] };
  const GEARS = W.mounts.gears;
  const engine = (kind) => {
    const m = { kind, all: [], shell: filter('lowpass', 18000, 0.3, out) };
    m.g = gain(0, m.shell);
    /* from the seat, it is heard through the walls */ const osc = (type, f, v, to) => {
      const o = A.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.connect(gain(v, to));
      o.start();
      m.all.push(o);
      return o;
    };
    if (kind === 'car') {
      m.low = filter('lowpass', 500, 1.2, m.g);
      m.a = osc('sawtooth', 60, 0.5, m.low);
      m.b = osc('sawtooth', 90, 0.3, m.low);
      m.c = osc('square', 120, 0.14, m.low);
    } else {
      const beat = gain(0.55, m.g);
      const n = noise();
      n.connect(filter('lowpass', 210, 0.9, beat));
      n.start();
      m.all.push(n);
      const l = A.createOscillator();
      l.type = 'sawtooth';
      const d = gain(0.45, beat.gain);
      l.connect(d);
      l.start();
      m.all.push(l);
      m.l = l;
      const w = gain(0.1, m.g);
      const air = noise();
      air.connect(filter('bandpass', 900, 0.5, w));
      air.start();
      m.all.push(air);
      m.w = osc('sine', 1400, 0.012, m.g);
    }
    return m;
  };
  const hush = () => {
    if (!motor) return;
    const m = motor;
    motor = null;
    m.g.gain.setTargetAtTime(0, A.currentTime, 0.12);
    setTimeout(() => {
      for (const o of m.all)
        try {
          o.stop();
        } catch {
          /* it had not begun */
        }
      m.shell.disconnect();
    }, 900);
  };
  /** called at each picture while one rides. o: what one rides (null: nothing), v: metres a second, push: how much one asks for, from 0 to 1 */
  W.motor = (o, v, push) => {
    if (!A) return;
    const kind = on && o ? o.kind : null;
    if (motor && motor.kind !== kind) hush();
    if (!kind) return;
    const t = A.currentTime;
    if (kind === 'horse') {
      const l = STEPS[o.clip.name];
      if (!l || o.air) {
        o.heard = null;
        return;
      }
      const x = (((o.time / o.clip.len) % 1) + 1) % 1;
      const was = o.heard === null || o.heard === undefined ? x : o.heard;
      o.heard = x;
      for (const [i, q] of l.entries())
        if (was <= x ? was < q && q <= x : q > was || q <= x) {
          const k = o.clip.name === 'walk' ? 0.5 : 0.85;
          burst(t + 0.005, 0.07, 0.34 * k, 1050 + (i % 2) * 260 + R() * 120, 2.2, 'bandpass');
          note(150 - (i % 3) * 14, t + 0.005, 0.07, 0.16 * k, 'sine', out, 70);
        }
      return;
    }
    if (!motor) motor = engine(kind);
    const set = (p, x, s = 0.08) => p.setTargetAtTime(x, t, s);
    set(motor.shell.frequency, W.within ? 780 : 18000, 0.12);
    if (kind === 'car') {
      const a = Math.abs(v);
      let g = 0;
      while (g < GEARS.length - 2 && a > GEARS[g + 1]) g += 1;
      const r = a < 0.5 ? 0.12 + push * 0.25 : 0.28 + 0.72 * Math.min(1, (a - GEARS[g]) / (GEARS[g + 1] - GEARS[g]));
      const f = 42 + r * 108;
      set(motor.a.frequency, f);
      set(motor.b.frequency, f * 1.5);
      set(motor.c.frequency, f * 2.01);
      set(motor.low.frequency, 260 + r * 900 + push * 900);
      set(motor.g.gain, 0.05 + r * 0.05 + push * 0.05);
    } else {
      const s = o.spin || 0;
      set(motor.l.frequency, 2 + s * 10);
      set(motor.w.frequency, 500 + s * 1250);
      set(motor.g.gain, s * (0.42 + Math.min(1, v / 40) * 0.2));
    }
  };
  const PLAY = {
    pop: (t) => {
      note(980, t, 0.16, 0.16, 'sine', out, 240);
      burst(t, 0.09, 0.12, 5200, 0.8, 'highpass');
    },
    coin: (t) => {
      note(1318.5, t, 0.12, 0.09, 'triangle');
      note(1975.5, t + 0.08, 0.5, 0.09, 'triangle');
    },
    gift: (t) => {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => note(f, t + i * 0.085, 0.7, 0.085, 'triangle'));
    },
    door: (t) => {
      note(130, t, 0.3, 0.2, 'sine', out, 60);
      note(587.33, t + 0.05, 0.6, 0.035, 'triangle');
      note(880, t + 0.12, 0.8, 0.028, 'triangle');
    },
    thud: (t) => {
      note(96, t, 0.22, 0.3, 'sine', out, 38);
      burst(t, 0.16, 0.2, 700);
      burst(t + 0.02, 0.3, 0.06, 3400, 2, 'bandpass');
    },
    set: (t) => {
      note(82, t, 0.16, 0.14, 'sine', out, 44);
      burst(t, 0.1, 0.08, 420);
    },
    boom: (t) => {
      note(300, t, 0.5, 0.05, 'sine', out, 900);
      burst(t + 0.05, 1.1, 0.34, 900);
      note(90, t + 0.05, 0.5, 0.22, 'sine', out, 40);
    },
    launch: (t) => {
      const f = burst(t, 8, 0.6, 260);
      f.frequency.linearRampToValueAtTime(900, t + 3);
      f.frequency.linearRampToValueAtTime(140, t + 8);
      note(46, t, 7, 0.3, 'sawtooth', filter('lowpass', 130, 1, out));
    },
  };
  W.listen = () => {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    if (!A) {
      A = new C();
      const lim = A.createDynamicsCompressor();
      lim.connect(A.destination);
      out = gain(0, lim);
    }
    on = true;
    A.resume();
    out.gain.setTargetAtTime(0.9, A.currentTime, 0.8);
    if (!made) {
      made = true;
      ground();
    }
    timers.forEach(clearTimeout);
    timers = [];
    scene();
  };
  W.quiet = () => {
    on = false;
    if (A) {
      out.gain.setTargetAtTime(0, A.currentTime, 0.25);
      setTimeout(() => {
        if (!on && A) A.suspend();
      }, 1200);
    }
    timers.forEach(clearTimeout);
    timers = [];
  };
  W.sound = (k) => {
    if (on && A && PLAY[k]) PLAY[k](A.currentTime + 0.01);
  };
})();
