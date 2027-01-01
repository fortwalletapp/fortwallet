'use strict';
// A picture for a token, drawn on this device (/app/launch, "Draw one here"): a small character whose parts one chooses, or that one throws like dice. Every shape is written here: nothing is loaded,
// nothing is sent, and none of these characters exists elsewhere.   FWMascot.draw(ctx, size, spec), FWMascot.random(), FWMascot.ROWS: [{ key, name, n }]
(function () {
  const PAL = [
    ['#FFC078', '#FF7A59'],
    ['#8CE4FF', '#3B82F6'],
    ['#BDF2A3', '#2FB574'],
    ['#F6BAFF', '#9B5CFF'],
    ['#FFE786', '#F5A623'],
    ['#FFA3BC', '#E6436C'],
    ['#B3C0FF', '#5468FF'],
    ['#A5F5E7', '#12A594'],
    ['#E1E6ED', '#7C8798'],
    ['#FFD0AE', '#C9713F'],
    ['#4A5563', '#171C22'],
    ['#FFF3DC', '#E9B872'],
  ];
  const ROWS = [
    { key: 'kind', name: 'Who', n: 10 },
    { key: 'skin', name: 'Its colour', n: 12 },
    { key: 'eyes', name: 'Eyes', n: 9 },
    { key: 'mouth', name: 'Mouth', n: 8 },
    { key: 'hat', name: 'On its head', n: 10 },
    { key: 'neck', name: 'Around its neck', n: 5 },
    { key: 'back', name: 'Behind it', n: 12 },
  ];
  const TAU = Math.PI * 2;
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => {
    const x = hex(a);
    const y = hex(b);
    return `#${x
      .map((v, i) =>
        Math.round(v + (y[i] - v) * t)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')}`;
  };

  /** one shape: its light, its shade, its edge */
  function shape(g, path, a, b, { edge = 9, light = 0.36 } = {}) {
    const r = g.createRadialGradient(200, 150, 20, 256, 290, 330);
    r.addColorStop(0, mix(a, '#ffffff', light));
    r.addColorStop(0.45, a);
    r.addColorStop(1, b);
    g.save();
    g.fillStyle = r;
    g.fill(path);
    if (edge) {
      g.lineWidth = edge;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.strokeStyle = mix(b, '#0A0C10', 0.62);
      g.stroke(path);
    }
    g.restore();
  }
  const P = (f) => {
    const p = new Path2D();
    f(p);
    return p;
  };
  const oval = (x, y, rx, ry, t = 0) => P((p) => p.ellipse(x, y, rx, ry, t, 0, TAU));
  const both = (f) => {
    f(1);
    f(-1);
  };
  const X = (s, d) => 256 + s * d;
  const line = (g, w, c, f) => {
    g.save();
    g.lineWidth = w;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = c;
    g.beginPath();
    f(g);
    g.stroke();
    g.restore();
  };
  const INK = '#12151A';

  // ---------------- behind it ----------------
  function behind(g, n) {
    const [a, b] = PAL[(n * 5 + 1) % PAL.length];
    const r = g.createRadialGradient(256, 210, 30, 256, 256, 380);
    r.addColorStop(0, mix(a, '#ffffff', 0.2));
    r.addColorStop(1, b);
    g.fillStyle = r;
    g.fillRect(0, 0, 512, 512);
    g.save();
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#ffffff';
    if (n % 4 === 0) {
      g.globalAlpha = 0.13;
      for (let i = 0; i < 12; i += 1) {
        g.beginPath();
        g.moveTo(256, 270);
        g.arc(256, 270, 420, (i * TAU) / 12, ((i + 0.5) * TAU) / 12);
        g.fill();
      }
    } else if (n % 4 === 1) {
      g.globalAlpha = 0.15;
      for (let y = 20; y < 512; y += 46)
        for (let x = (y / 46) % 2 < 1 ? 20 : 43; x < 512; x += 46) {
          g.beginPath();
          g.arc(x, y, 7 + (y / 512) * 6, 0, TAU);
          g.fill();
        }
    } else if (n % 4 === 2) {
      g.globalAlpha = 0.14;
      g.lineWidth = 16;
      for (let i = 1; i < 6; i += 1) {
        g.beginPath();
        g.arc(256, 280, i * 74, 0, TAU);
        g.stroke();
      }
    } else {
      g.globalAlpha = 0.5;
      for (let i = 0; i < 34; i += 1) {
        const x = (i * 197) % 512;
        const y = (i * 311) % 430;
        const s = 2 + (i % 4);
        g.beginPath();
        g.moveTo(x, y - s * 2);
        g.lineTo(x + s * 0.6, y - s * 0.6);
        g.lineTo(x + s * 2, y);
        g.lineTo(x + s * 0.6, y + s * 0.6);
        g.lineTo(x, y + s * 2);
        g.lineTo(x - s * 0.6, y + s * 0.6);
        g.lineTo(x - s * 2, y);
        g.lineTo(x - s * 0.6, y - s * 0.6);
        g.fill();
      }
    }
    g.restore();
  }
  // ---------------- its body and its head. top: where a hat sits ----------------
  const HEAD = P((p) => {
    p.moveTo(256, 128);
    p.bezierCurveTo(352, 128, 404, 188, 404, 274);
    p.bezierCurveTo(404, 356, 344, 404, 256, 404);
    p.bezierCurveTo(168, 404, 108, 356, 108, 274);
    p.bezierCurveTo(108, 188, 160, 128, 256, 128);
  });
  const torso = (g, a, b) =>
    shape(
      g,
      P((p) => {
        p.moveTo(120, 540);
        p.bezierCurveTo(120, 430, 180, 380, 256, 380);
        p.bezierCurveTo(332, 380, 392, 430, 392, 540);
        p.closePath();
      }),
      a,
      b
    );
  const inner = (a) => mix(a, '#FF8FA3', 0.55);
  const KINDS = [
    /* cat */ {
      top: 132,
      draw(g, a, b) {
        torso(g, a, b);
        both((s) => {
          shape(
            g,
            P((p) => {
              p.moveTo(X(s, 128), 236);
              p.lineTo(X(s, 132), 84);
              p.quadraticCurveTo(X(s, 128), 70, X(s, 114), 80);
              p.lineTo(X(s, 24), 156);
              p.closePath();
            }),
            a,
            b
          );
          shape(
            g,
            P((p) => {
              p.moveTo(X(s, 112), 190);
              p.lineTo(X(s, 114), 116);
              p.lineTo(X(s, 62), 158);
              p.closePath();
            }),
            inner(a),
            inner(b),
            { edge: 0 }
          );
        });
        shape(g, HEAD, a, b);
        both((s) => {
          line(g, 6, mix(b, '#0A0C10', 0.5), (c) => {
            c.moveTo(X(s, 104), 306);
            c.lineTo(X(s, 166), 296);
            c.moveTo(X(s, 104), 328);
            c.lineTo(X(s, 164), 336);
          });
        });
      },
    },
    /* bear */ {
      top: 128,
      draw(g, a, b) {
        torso(g, a, b);
        both((s) => {
          shape(g, oval(X(s, 112), 158, 54, 54), a, b);
          shape(g, oval(X(s, 110), 162, 28, 28), inner(a), inner(b), { edge: 0 });
        });
        shape(g, HEAD, a, b);
        shape(g, oval(256, 336, 74, 54), mix(a, '#ffffff', 0.55), mix(a, '#ffffff', 0.25), { edge: 0 });
      },
    },
    /* bunny */ {
      top: 134,
      draw(g, a, b) {
        torso(g, a, b);
        both((s) => {
          shape(g, oval(X(s, 62), 98, 38, 104, s * 0.14), a, b);
          shape(g, oval(X(s, 62), 104, 17, 74, s * 0.14), inner(a), inner(b), { edge: 0 });
        });
        shape(g, HEAD, a, b);
      },
    },
    /* fox */ {
      top: 130,
      draw(g, a, b) {
        torso(g, a, b);
        both((s) => {
          shape(
            g,
            P((p) => {
              p.moveTo(X(s, 134), 240);
              p.lineTo(X(s, 158), 72);
              p.quadraticCurveTo(X(s, 152), 60, X(s, 140), 70);
              p.lineTo(X(s, 26), 150);
              p.closePath();
            }),
            a,
            b
          );
          shape(
            g,
            P((p) => {
              p.moveTo(X(s, 134), 150);
              p.lineTo(X(s, 146), 92);
              p.lineTo(X(s, 98), 126);
              p.closePath();
            }),
            '#2A2F37',
            '#14181D',
            { edge: 0 }
          );
        });
        shape(g, HEAD, a, b);
        g.save();
        g.clip(HEAD);
        both((s) =>
          shape(
            g,
            P((p) => {
              p.moveTo(X(s, 170), 262);
              p.bezierCurveTo(X(s, 112), 268, X(s, 60), 300, 256, 352);
              p.lineTo(256, 420);
              p.lineTo(X(s, 170), 420);
              p.closePath();
            }),
            '#FFFFFF',
            '#E9EDF2',
            { edge: 0 }
          )
        );
        g.restore();
      },
    },
    /* dog */ {
      top: 128,
      draw(g, a, b) {
        torso(g, a, b);
        shape(g, HEAD, a, b);
        both((s) =>
          shape(
            g,
            P((p) => {
              p.moveTo(X(s, 86), 144);
              p.bezierCurveTo(X(s, 150), 124, X(s, 196), 190, X(s, 188), 290);
              p.bezierCurveTo(X(s, 186), 330, X(s, 142), 330, X(s, 132), 290);
              p.bezierCurveTo(X(s, 126), 246, X(s, 116), 190, X(s, 86), 144);
            }),
            mix(a, b, 0.75),
            mix(b, '#0A0C10', 0.3)
          )
        );
        shape(g, oval(256, 340, 70, 50), mix(a, '#ffffff', 0.6), mix(a, '#ffffff', 0.3), { edge: 0 });
      },
    },
    /* chick */ {
      top: 122,
      beak: true,
      draw(g, a, b) {
        torso(g, a, b);
        for (const [x, t] of [
          [-26, -0.4],
          [0, 0],
          [26, 0.4],
        ])
          shape(g, oval(256 + x, 118, 15, 38, t), a, b);
        shape(g, oval(256, 268, 148, 142), a, b);
        both((s) => shape(g, oval(X(s, 98), 316, 24, 16), '#FF9AA8', '#FF7D90', { edge: 0 }));
      },
    },
    /* ghost */ {
      top: 118,
      draw(g, a, b) {
        shape(
          g,
          P((p) => {
            p.moveTo(102, 540);
            p.lineTo(102, 268);
            p.bezierCurveTo(102, 170, 170, 112, 256, 112);
            p.bezierCurveTo(342, 112, 410, 170, 410, 268);
            p.lineTo(410, 540);
            p.closePath();
          }),
          mix(a, '#ffffff', 0.62),
          mix(b, '#ffffff', 0.38)
        );
        both((s) => shape(g, oval(X(s, 164), 392, 34, 24, -s * 0.5), mix(a, '#ffffff', 0.62), mix(b, '#ffffff', 0.38)));
      },
    },
    /* robot */ {
      top: 142,
      draw(g, a, b) {
        torso(g, mix(a, '#8894A3', 0.35), mix(b, '#3A434E', 0.35));
        both((s) =>
          shape(
            g,
            P((p) => p.roundRect(X(s, 164) - 20, 232, 40, 78, 14)),
            mix(a, '#8894A3', 0.5),
            mix(b, '#3A434E', 0.4)
          )
        );
        shape(
          g,
          P((p) => p.roundRect(112, 142, 288, 262, 62)),
          a,
          b
        );
        shape(
          g,
          P((p) => p.roundRect(142, 200, 228, 164, 44)),
          '#1E252D',
          '#0D1116',
          { edge: 7, light: 0.1 }
        );
      },
      dark: true,
    },
    /* alien */ {
      top: 104,
      draw(g, a, b) {
        torso(g, a, b);
        both((s) => {
          line(g, 11, mix(b, '#0A0C10', 0.55), (c) => {
            c.moveTo(X(s, 58), 132);
            c.quadraticCurveTo(X(s, 70), 78, X(s, 104), 62);
          });
          shape(g, oval(X(s, 108), 58, 20, 20), mix(a, '#ffffff', 0.3), a);
        });
        shape(
          g,
          P((p) => {
            p.moveTo(256, 100);
            p.bezierCurveTo(376, 100, 424, 184, 404, 262);
            p.bezierCurveTo(384, 336, 318, 408, 256, 408);
            p.bezierCurveTo(194, 408, 128, 336, 108, 262);
            p.bezierCurveTo(88, 184, 136, 100, 256, 100);
          }),
          a,
          b
        );
      },
    },
    /* octopus */ {
      top: 116,
      draw(g, a, b) {
        for (const [x, t] of [
          [-150, 0.5],
          [150, -0.5],
          [-92, 0.25],
          [92, -0.25],
          [-32, 0.08],
          [32, -0.08],
        ])
          shape(
            g,
            P((p) => p.roundRect(256 + x - 30 + t * 30, 372, 60, 170, 30)),
            a,
            b
          );
        shape(
          g,
          P((p) => {
            p.moveTo(256, 112);
            p.bezierCurveTo(368, 112, 416, 196, 410, 286);
            p.bezierCurveTo(406, 366, 344, 420, 256, 420);
            p.bezierCurveTo(168, 420, 106, 366, 102, 286);
            p.bezierCurveTo(96, 196, 144, 112, 256, 112);
          }),
          a,
          b
        );
        both((s) => {
          for (const [x, y, r] of [
            [118, 210, 13],
            [96, 176, 8],
          ])
            shape(g, oval(X(s, x), y, r, r), mix(a, '#ffffff', 0.45), mix(a, '#ffffff', 0.3), { edge: 0 });
        });
      },
    },
  ];
  // ---------------- its face ----------------
  function eyes(g, n, dark) {
    const Y = 262;
    const D = 62;
    const ink = dark ? '#8CF5E4' : INK;
    const star = (x, y, r, c) => {
      g.save();
      g.fillStyle = c;
      g.beginPath();
      for (let i = 0; i < 10; i += 1) {
        const q = (i * TAU) / 10 - TAU / 4;
        const k = i % 2 ? r * 0.46 : r;
        g.lineTo(x + Math.cos(q) * k, y + Math.sin(q) * k);
      }
      g.closePath();
      g.fill();
      g.lineWidth = 6;
      g.lineJoin = 'round';
      g.strokeStyle = dark ? '#0D1116' : INK;
      g.stroke();
      g.restore();
    };
    const ball = (x, y, r, look = 0) => {
      g.save();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.fill();
      g.lineWidth = 7;
      g.strokeStyle = INK;
      g.stroke();
      g.fillStyle = INK;
      g.beginPath();
      g.arc(x + look, y + 3, r * 0.56, 0, TAU);
      g.fill();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(x + look - r * 0.2, y - r * 0.2, r * 0.2, 0, TAU);
      g.fill();
      g.restore();
    };
    if (n === 0) both((s) => ball(X(s, D), Y, 36, -s * 5));
    else if (n === 1)
      both((s) => {
        g.fillStyle = ink;
        g.beginPath();
        g.ellipse(X(s, D), Y, 17, 23, 0, 0, TAU);
        g.fill();
        g.fillStyle = '#fff';
        g.beginPath();
        g.arc(X(s, D) - 5, Y - 9, 6, 0, TAU);
        g.fill();
      });
    else if (n === 2)
      both((s) => {
        ball(X(s, D), Y, 34, 0);
        g.save();
        g.beginPath();
        g.arc(X(s, D), Y, 38, Math.PI, TAU);
        g.closePath();
        g.fillStyle = dark ? '#33404C' : 'rgba(18,21,26,.86)';
        g.fill();
        g.restore();
        line(g, 8, INK, (c) => {
          c.moveTo(X(s, D) - 38, Y);
          c.lineTo(X(s, D) + 38, Y);
        });
      });
    else if (n === 3)
      both((s) =>
        line(g, 15, ink, (c) => {
          c.moveTo(X(s, D) - 28, Y + 12);
          c.quadraticCurveTo(X(s, D), Y - 30, X(s, D) + 28, Y + 12);
        })
      );
    else if (n === 4) both((s) => star(X(s, D), Y, 42, '#FFD84D'));
    else if (n === 5)
      both((s) => {
        const x = X(s, D);
        g.save();
        g.fillStyle = '#FF4D6D';
        g.strokeStyle = INK;
        g.lineWidth = 6;
        g.lineJoin = 'round';
        g.beginPath();
        g.moveTo(x, Y + 34);
        g.bezierCurveTo(x - 60, Y - 6, x - 34, Y - 46, x, Y - 14);
        g.bezierCurveTo(x + 34, Y - 46, x + 60, Y - 6, x, Y + 34);
        g.fill();
        g.stroke();
        g.restore();
      });
    else if (n === 6)
      both((s) => {
        ball(X(s, D), Y + 4, 32, -s * 6);
        line(g, 15, ink, (c) => {
          c.moveTo(X(s, D + 38), Y - 46);
          c.lineTo(X(s, D - 34), Y - 22);
        });
      });
    else if (n === 7) {
      g.save();
      g.fillStyle = '#0B0D11';
      g.fillRect(140, Y - 30, 232, 16);
      both((s) => {
        g.fillRect(s > 0 ? 268 : 148, Y - 30, 96, 26);
        g.fillRect(s > 0 ? 278 : 158, Y - 4, 76, 16);
        g.fillRect(s > 0 ? 292 : 172, Y + 12, 48, 14);
        g.fillStyle = '#fff';
        g.fillRect(s > 0 ? 280 : 160, Y - 22, 14, 14);
        g.fillRect(s > 0 ? 294 : 174, Y - 8, 14, 12);
        g.fillStyle = '#0B0D11';
      });
      g.restore();
    } else ball(256, Y - 6, 58, 0);
  }
  function mouth(g, n, beak, dark, bare) {
    const Y = 338;
    const ink = dark ? '#8CF5E4' : INK;
    if (beak) {
      shape(
        g,
        P((p) => {
          p.moveTo(214, 312);
          p.quadraticCurveTo(256, 288, 298, 312);
          p.quadraticCurveTo(256, 334, 214, 312);
        }),
        '#FFB347',
        '#F0862B',
        { edge: 7 }
      );
      shape(
        g,
        P((p) => {
          p.moveTo(222, 316);
          p.quadraticCurveTo(256, 334, 290, 316);
          p.quadraticCurveTo(256, n % 2 ? 366 : 346, 222, 316);
        }),
        '#F79A3C',
        '#DB6E1C',
        { edge: 7 }
      );
      return;
    }
    if (!dark && !bare) {
      g.save();
      g.fillStyle = INK;
      g.beginPath();
      g.ellipse(256, 306, 13, 9, 0, 0, TAU);
      g.fill();
      g.restore();
    }
    const open = (w, h, tongue) => {
      g.save();
      const p = P((c) => {
        c.moveTo(256 - w, Y - 8);
        c.quadraticCurveTo(256, Y + 4, 256 + w, Y - 8);
        c.bezierCurveTo(256 + w, Y + h, 256 - w, Y + h, 256 - w, Y - 8);
      });
      g.fillStyle = '#4A1420';
      g.fill(p);
      g.clip(p);
      if (tongue) {
        g.fillStyle = '#FF7D90';
        g.beginPath();
        g.ellipse(256, Y + h * 0.72, w * 0.6, h * 0.36, 0, 0, TAU);
        g.fill();
      }
      g.restore();
      g.save();
      g.lineWidth = 8;
      g.lineJoin = 'round';
      g.strokeStyle = dark ? '#8CF5E4' : INK;
      g.stroke(p);
      g.restore();
    };
    if (n === 0)
      line(g, 10, ink, (c) => {
        c.moveTo(212, Y - 6);
        c.quadraticCurveTo(256, Y + 34, 300, Y - 6);
      });
    else if (n === 1) open(46, 62, true);
    else if (n === 2)
      line(g, 9, ink, (c) => {
        c.moveTo(214, Y - 8);
        c.quadraticCurveTo(222, Y + 18, 256, Y - 6);
        c.quadraticCurveTo(290, Y + 18, 298, Y - 8);
      });
    else if (n === 3) {
      line(g, 9, ink, (c) => {
        c.moveTo(206, Y - 6);
        c.quadraticCurveTo(256, Y + 26, 306, Y - 6);
      });
      both((s) => {
        g.save();
        g.fillStyle = '#fff';
        g.strokeStyle = INK;
        g.lineWidth = 5;
        g.lineJoin = 'round';
        g.beginPath();
        g.moveTo(X(s, 30), Y + 5);
        g.lineTo(X(s, 22), Y + 34);
        g.lineTo(X(s, 12), Y + 9);
        g.closePath();
        g.fill();
        g.stroke();
        g.restore();
      });
    } else if (n === 4)
      line(g, 10, ink, (c) => {
        c.moveTo(220, Y + 6);
        c.lineTo(292, Y + 2);
      });
    else if (n === 5) {
      g.save();
      const p = P((c) => c.roundRect(204, Y - 12, 104, 40, 18));
      g.fillStyle = '#fff';
      g.fill(p);
      g.lineWidth = 8;
      g.strokeStyle = INK;
      g.stroke(p);
      g.restore();
      line(g, 4, INK, (c) => {
        c.moveTo(206, Y + 8);
        c.lineTo(306, Y + 8);
        for (const x of [230, 256, 282]) {
          c.moveTo(x, Y - 10);
          c.lineTo(x, Y + 26);
        }
      });
    } else if (n === 6) {
      line(g, 10, ink, (c) => {
        c.moveTo(210, Y - 6);
        c.quadraticCurveTo(256, Y + 24, 302, Y - 6);
      });
      shape(
        g,
        P((p) => {
          p.moveTo(258, Y + 10);
          p.lineTo(296, Y + 4);
          p.bezierCurveTo(302, Y + 50, 262, Y + 54, 258, Y + 10);
        }),
        '#FF93A4',
        '#F2637A',
        { edge: 6 }
      );
    } else {
      g.save();
      g.fillStyle = '#4A1420';
      g.beginPath();
      g.ellipse(256, Y + 10, 19, 25, 0, 0, TAU);
      g.fill();
      g.lineWidth = 8;
      g.strokeStyle = ink;
      g.stroke();
      g.restore();
    }
  }
  // ---------------- what it wears ----------------
  function hat(g, n, top) {
    const y = top;
    const gold = ['#FFE08A', '#E39A1F'];
    if (n === 1) {
      shape(
        g,
        P((p) => {
          p.moveTo(172, y + 26);
          p.lineTo(158, y - 70);
          p.lineTo(208, y - 26);
          p.lineTo(256, y - 96);
          p.lineTo(304, y - 26);
          p.lineTo(354, y - 70);
          p.lineTo(340, y + 26);
          p.quadraticCurveTo(256, y + 48, 172, y + 26);
        }),
        ...gold
      );
      for (const [x, c] of [
        [-84, '#FF6B81'],
        [0, '#6EC8FF'],
        [84, '#7CE3A1'],
      ])
        shape(g, oval(256 + x * 0.75, y + 8, 12, 12), c, mix(c, '#0A0C10', 0.3), { edge: 5 });
    } else if (n === 2) {
      shape(
        g,
        P((p) => {
          p.moveTo(136, y + 40);
          p.bezierCurveTo(140, y - 62, 372, y - 62, 376, y + 40);
          p.quadraticCurveTo(256, y + 14, 136, y + 40);
        }),
        '#F2545B',
        '#A81E2B'
      );
      shape(
        g,
        P((p) => {
          p.moveTo(228, y + 24);
          p.bezierCurveTo(330, y + 6, 424, y + 22, 452, y + 58);
          p.bezierCurveTo(390, y + 62, 330, y + 52, 228, y + 24);
        }),
        '#D93B46',
        '#8E1823'
      );
      shape(g, oval(256, y - 38, 13, 9), '#FF8A90', '#C22A37', { edge: 6 });
    } else if (n === 3) {
      shape(g, oval(256, y - 74, 28, 28), '#FFFFFF', '#D5DCE5');
      shape(
        g,
        P((p) => {
          p.moveTo(136, y + 40);
          p.bezierCurveTo(130, y - 84, 382, y - 84, 376, y + 40);
          p.closePath();
        }),
        '#5C7CFA',
        '#2B3FA8'
      );
      shape(
        g,
        P((p) => p.roundRect(122, y + 10, 268, 48, 22)),
        '#8CA3FF',
        '#4259CC'
      );
    } else if (n === 4) {
      g.save();
      g.lineWidth = 20;
      g.strokeStyle = '#E39A1F';
      g.beginPath();
      g.ellipse(256, y - 52, 92, 24, 0, 0, TAU);
      g.stroke();
      g.lineWidth = 12;
      g.strokeStyle = '#FFE58F';
      g.stroke();
      g.restore();
    } else if (n === 5)
      both((s) =>
        shape(
          g,
          P((p) => {
            p.moveTo(X(s, 74), y + 34);
            p.bezierCurveTo(X(s, 92), y - 10, X(s, 118), y - 26, X(s, 134), y - 78);
            p.bezierCurveTo(X(s, 158), y - 14, X(s, 150), y + 30, X(s, 122), y + 58);
            p.closePath();
          }),
          '#FF6B6B',
          '#A61E2E'
        )
      );
    else if (n === 6) {
      g.save();
      g.lineWidth = 34;
      g.strokeStyle = '#14181D';
      g.beginPath();
      g.arc(256, y + 128, 158, Math.PI * 1.03, Math.PI * 1.97);
      g.stroke();
      g.lineWidth = 20;
      g.strokeStyle = '#3A434E';
      g.stroke();
      g.restore();
      both((s) => {
        shape(
          g,
          P((p) => p.roundRect(X(s, 158) - 30, y + 98, 60, 104, 28)),
          '#4B5563',
          '#1B2128'
        );
        shape(
          g,
          P((p) => p.roundRect(X(s, 164) - 12, y + 122, 24, 56, 12)),
          '#7BE0FF',
          '#2D7FD6',
          { edge: 5 }
        );
      });
    } else if (n === 7) {
      shape(
        g,
        P((p) => {
          p.moveTo(188, y + 34);
          p.lineTo(262, y - 122);
          p.lineTo(334, y + 34);
          p.quadraticCurveTo(260, y + 54, 188, y + 34);
        }),
        '#FF7AC6',
        '#8B3BE0'
      );
      for (const [x, z] of [
        [-20, 0],
        [24, -14],
        [4, -52],
        [40, 22],
        [-46, 24],
      ])
        shape(g, oval(258 + x, y + z, 8, 8), '#FFE786', '#F5A623', { edge: 0 });
      shape(g, oval(262, y - 124, 20, 20), '#FFE786', '#F5A623');
    } else if (n === 8) {
      shape(
        g,
        P((p) => p.roundRect(180, y - 112, 152, 140, 16)),
        '#3A434E',
        '#0E1216'
      );
      shape(
        g,
        P((p) => p.rect(184, y - 18, 144, 30)),
        '#F2545B',
        '#A81E2B',
        { edge: 0 }
      );
      shape(
        g,
        P((p) => p.roundRect(128, y + 8, 256, 34, 17)),
        '#3A434E',
        '#0E1216'
      );
    } else if (n === 9) {
      g.save();
      g.fillStyle = 'rgba(190,225,255,.16)';
      g.beginPath();
      g.arc(256, 262, 210, 0, TAU);
      g.fill();
      g.lineWidth = 16;
      g.strokeStyle = '#E9EDF2';
      g.stroke();
      g.lineWidth = 5;
      g.strokeStyle = '#6B7684';
      g.stroke();
      g.lineWidth = 16;
      g.strokeStyle = 'rgba(255,255,255,.75)';
      g.lineCap = 'round';
      g.beginPath();
      g.arc(256, 262, 178, Math.PI * 1.12, Math.PI * 1.34);
      g.stroke();
      g.restore();
    }
  }
  function neck(g, n) {
    if (n === 1) {
      g.save();
      for (let i = 0; i <= 14; i += 1) {
        const t = i / 14;
        const x = 156 + 200 * t;
        const y = 412 + Math.sin(Math.PI * t) * 58;
        g.fillStyle = '#F5B932';
        g.strokeStyle = '#7A4B08';
        g.lineWidth = 5;
        g.beginPath();
        g.ellipse(x, y, 13, 10, (t - 0.5) * 1.6, 0, TAU);
        g.fill();
        g.stroke();
      }
      g.restore();
      shape(g, oval(256, 490, 30, 30), '#FFE08A', '#E39A1F');
    } else if (n === 2) {
      shape(
        g,
        P((p) => {
          p.moveTo(138, 396);
          p.quadraticCurveTo(256, 456, 374, 396);
          p.lineTo(384, 440);
          p.quadraticCurveTo(256, 506, 128, 440);
          p.closePath();
        }),
        '#7CE3A1',
        '#1D8A54'
      );
      shape(
        g,
        P((p) => {
          p.moveTo(312, 452);
          p.lineTo(366, 436);
          p.lineTo(384, 540);
          p.lineTo(322, 540);
          p.closePath();
        }),
        '#5FD48B',
        '#167044'
      );
    } else if (n === 3) {
      both((s) =>
        shape(
          g,
          P((p) => {
            p.moveTo(X(s, 10), 434);
            p.bezierCurveTo(X(s, 50), 392, X(s, 88), 398, X(s, 88), 410);
            p.lineTo(X(s, 88), 462);
            p.bezierCurveTo(X(s, 88), 474, X(s, 50), 478, X(s, 10), 438);
          }),
          '#FF7A85',
          '#B3243A'
        )
      );
      shape(
        g,
        P((p) => p.roundRect(238, 416, 36, 42, 12)),
        '#FF9AA3',
        '#C93249'
      );
    } else if (n === 4) {
      shape(
        g,
        P((p) => {
          p.moveTo(140, 404);
          p.quadraticCurveTo(256, 462, 372, 404);
          p.lineTo(372, 426);
          p.quadraticCurveTo(256, 484, 140, 426);
          p.closePath();
        }),
        '#9AA5B4',
        '#39424D'
      );
      shape(g, oval(256, 474, 20, 20), '#FFE08A', '#E39A1F');
    }
  }
  /** draws one. size: of the canvas, in points */
  function draw(g, size, s) {
    g.save();
    g.setTransform(size / 512, 0, 0, size / 512, 0, 0);
    g.clearRect(0, 0, 512, 512);
    behind(g, s.back);
    const k = KINDS[s.kind];
    const [a, b] = PAL[s.skin];
    g.save();
    g.shadowColor = 'rgba(8,10,14,.32)';
    g.shadowBlur = 34;
    g.shadowOffsetY = 14;
    g.fillStyle = b;
    g.beginPath();
    g.ellipse(256, 280, 118, 112, 0, 0, TAU);
    g.fill();
    g.restore();
    k.draw(g, a, b);
    eyes(g, s.eyes, !!k.dark);
    mouth(g, s.mouth, !!k.beak, !!k.dark, s.eyes === 8);
    neck(g, s.neck);
    hat(g, s.hat, k.top);
    g.restore();
  }
  const random = () => {
    const r = new Uint32Array(ROWS.length);
    globalThis.crypto.getRandomValues(r);
    const s = Object.fromEntries(ROWS.map((x, i) => [x.key, r[i] % x.n]));
    if (r[0] % 3 === 0) s.hat = 0;
    if (r[5] % 5 > 1) s.neck = 0;
    if ((s.back * 5 + 1) % PAL.length === s.skin) s.back = (s.back + 1) % 12;
    return s;
  };
  window.FWMascot = { draw, random, ROWS, PAL };
})();
