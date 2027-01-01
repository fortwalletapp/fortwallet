'use strict';
// The 3D world: the pace. It watches how long each picture takes, makes the picture lighter step by step when the device cannot follow, and finer again when it can. A device may also be
// held at thirty pictures a second by something else, such as a telephone that saves its battery: a lighter picture changes nothing there, so after two steps without any gain the fine
// picture comes back.
(function () {
  const W = (window.FWWorld = window.FWWorld || {});
  const SLOW = 1 / 34;
  const QUICK = 1 / 50;
  const SKIP = 14; // the first pictures after a change are never like the others
  /** steps: how many lighter ways there are, 0 being the whole picture; set(k) draws that way; keep(k) remembers it for the next visit; hard: from this step on, one does not climb back above it */
  W.pacer = ({ steps, set, keep = () => {}, from = 0, hard = Infinity }) => {
    let at = Math.min(Math.max(0, from | 0), steps);
    let n = 0;
    let mean = 0;
    let slow = 0;
    let quick = 0;
    let before = 0;
    let useless = 0;
    let top = at >= hard ? hard : 0;
    let climbed = false;
    let held = 0;
    const go = (k, up = false) => {
      at = k;
      n = 0;
      mean = 0;
      slow = 0;
      quick = 0;
      climbed = up;
      if (k >= hard) top = Math.max(top, hard);
      set(k);
      keep(k);
    };
    const frame = (dt) => {
      n += 1;
      if (n <= SKIP) return at;
      mean += (dt - mean) / Math.min(n - SKIP, 45);
      slow = dt > SLOW ? slow + 1 : Math.max(0, slow - 2);
      quick = dt < QUICK ? quick + 1 : Math.max(0, quick - 30);
      if (held) {
        if (n - SKIP > 45 && (mean > held * 1.35 || mean < QUICK)) {
          held = 0;
          before = 0;
          useless = 0;
          slow = 0;
        }
        return at;
      } // something else sets the speed: nothing to do until that changes
      if (slow > 40) {
        if (climbed) {
          top = at + 1;
          before = 0;
          useless = 0;
          go(at + 1);
          return at;
        } // it was right before: it stays there
        useless = before && mean > before * 0.93 ? useless + 1 : 0;
        if (useless >= 2 && at - 2 >= top) {
          held = mean;
          go(at - 2);
          return at;
        }
        if (at < steps) {
          before = mean;
          go(at + 1);
        } else {
          slow = 0;
          before = 0;
          useless = 0;
        }
      } else if (quick > 500) {
        before = 0;
        useless = 0;
        if (at > top) go(at - 1, true);
        else quick = 0;
      } else if (climbed && n > 900) climbed = false;
      return at;
    };
    return {
      frame,
      get at() {
        return at;
      },
      get held() {
        return !!held;
      },
    };
  };
})();
