'use strict';
// The sums of the page of opportunities, for the server and for the browser: what is left of an amount once everything is paid. (lib/spreads.js, lib/lends.js, js/opps.js)
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.FWOpps = make();
})(typeof self === 'undefined' ? this : self, () => {
  const num = (x) => {
    const n = Number(x);
    return Number.isFinite(n) ? n : 0;
  };
  /** walks the book: how many coins one gets for these dollars, or how many dollars for these coins. null: not enough in it */
  function buy(asks, dollars) {
    let left = dollars;
    let got = 0;
    for (const [p, q] of asks) {
      const px = num(p);
      const n = num(q);
      if (!(px > 0) || !(n > 0)) continue;
      const pay = Math.min(left, px * n);
      got += pay / px;
      left -= pay;
      if (left < 1e-9) return got;
    }
    return null;
  }
  function sell(bids, coins) {
    let left = coins;
    let got = 0;
    for (const [p, q] of bids) {
      const px = num(p);
      const n = num(q);
      if (!(px > 0) || !(n > 0)) continue;
      const go = Math.min(left, n);
      got += go * px;
      left -= go;
      if (left < 1e-12) return got;
    }
    return null;
  }
  /** a gap between two exchanges, for a budget. x: { asks, bids, way: { fee, least }, fa, fb: the fees of each, in percent; fix: dollars paid to the network }. -> { net, pct, fees, travel } | { small, need } | null (not enough in the books) */
  function gap(x, budget) {
    const fa = x.fa / 100;
    const fb = x.fb / 100;
    const got = buy(x.asks, budget * (1 - fa));
    if (got === null) return null;
    const px = (budget * (1 - fa)) / got;
    const out = x.way.fee || 0;
    const sent = got - out;
    if (!(sent > 0) || got < (x.way.least || 0)) return { small: true, need: Math.ceil(Math.max(x.way.least || 0, out * 2) * px * 1.01) };
    const gross = sell(x.bids, sent);
    if (gross === null) return null;
    const fix = x.fix || 0;
    const back = gross * (1 - fb) - fix;
    return { coins: got, back, net: back - budget, pct: (back / budget - 1) * 100, fees: budget * fa + gross * fb, travel: out * px + fix };
  }
  /** a rate a year, for a budget and a number of days. gas: one transaction, steps: how many for the whole trip, there and back */
  function hold(rate, budget, days, gas, steps) {
    const gross = (((budget * rate) / 100) * days) / 365;
    const cost = gas * steps;
    const day = (budget * rate) / 100 / 365;
    return { gross, cost, net: gross - cost, days: day > 0 ? cost / day : Infinity };
  }
  return { buy, sell, gap, hold };
});
