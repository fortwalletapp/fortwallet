'use strict';
// Direct sales ("Fort Sale"): what the pages, the server and the tests share. The sums are those of the contract, to the last unit (evm/src/FortSale.sol).
(function (root, make) {
  const v = make();
  if (typeof module === 'object' && module.exports) module.exports = v;
  else root.FWSale = v;
})(typeof self === 'undefined' ? this : self, () => {
  const TERMS = '(address token, uint40 from, uint40 until, address payee, uint128 gives, uint128 asks, uint128 most, uint128 need)';
  const SHOP = [
    `function open(${TERMS} terms, uint256 amount, address payTo) payable returns (address sale)`,
    'function made(address) view returns (bool)',
    'function model() view returns (address)',
    'function count(address) view returns (uint256)',
    `event Opened(address indexed sale, address indexed token, address indexed owner, uint256 index, uint256 amount, ${TERMS} terms)`,
    `function recover(uint256 index, ${TERMS} terms, uint256 amount) returns (address sale)`,
    'event Paid(address indexed sale, address indexed to, uint256 amount)',
    'error BadTerms()',
    'error BadDate()',
    'error NotPaid()',
    'error TransferFailed()',
  ];
  const SALE = [
    `function terms() view returns (${TERMS})`,
    'function owner() view returns (address)',
    'function closed() view returns (bool)',
    'function sold() view returns (uint256)',
    'function raised() view returns (uint256)',
    'function buyers() view returns (uint64)',
    'function left() view returns (uint256)',
    'function bought(address) view returns (uint256)',
    'function quote(address who, uint256 value) view returns (uint256 amount, uint256 cost)',
    'function close()',
    'function collect()',
    'function rescue(address token, uint256 amount)',
    'event Bought(address indexed who, uint256 amount, uint256 paid)',
    'event Closed(uint256 unsold)',
    'error Reentered()',
    'error NotAllowed()',
    'error SaleClosed()',
    'error NotYet()',
    'error Over()',
    'error SoldOut()',
    'error Enough()',
    'error NotHolder()',
    'error TooLittle()',
    'error TransferFailed()',
  ];
  const TOKEN = [
    'function allowance(address,address) view returns (uint256)',
    'function approve(address,uint256) returns (bool)',
    'function balanceOf(address) view returns (uint256)',
  ];
  /* the contracts that open the sales, by address, with their code as it was tested: the page asks the network before anything is signed. part: what goes to Fort Wallet of each payment, in ten-thousandths. The first one (30 Dec 2026, morning) takes nothing: its sales go on as they were opened */
  const AT = '0xFebE0a7F9c201Afb01D105E2b0f24a27fBF1Fecb';
  const FIRST = '0x005840B5e58cE7DD764c033AA2688c6d47Ccf328';
  const SHOPS = {
    [AT.toLowerCase()]: { code: '0x6097b0b6d488109c5b662fd2e06b19511b0adbc9de4a3e84f1029498ee83776c', part: 50 },
    [FIRST.toLowerCase()]: { code: '0xf312443d5f547b32cca17c057dc9e43a53aa354c8af39e9c532b4770fc3c766f', part: 0 },
  };
  const shopOf = (a) => (Object.hasOwn(SHOPS, String(a || '').toLowerCase()) ? SHOPS[String(a).toLowerCase()] : null);
  /** of so many wei that a buyer paid, what goes to Fort Wallet. The seller receives the rest */ const ours = (part, cost) =>
    (BigInt(cost) * BigInt(part || 0)) / 10_000n;
  const ZERO = '0x0000000000000000000000000000000000000000';
  /** what a contract says when it refuses, in words */
  const WRONG = {
    SaleClosed: 'This sale is closed.',
    NotYet: 'This sale has not started yet.',
    Over: 'This sale is over.',
    SoldOut: 'Everything is sold.',
    Enough: 'This wallet already has the most that one wallet can buy.',
    NotHolder: 'This sale is for wallets that already hold some of this token.',
    NotPaid: 'The price of the page did not arrive.',
    TooLittle: 'This is too little for even the smallest part of the token.',
    TransferFailed: 'The token refused to move, or a part of it was kept on the way. Such a token cannot be sold here.',
    BadTerms: 'Something is missing in this sale. Look at the form again.',
    BadDate: 'Choose dates in the future, the end after the start.',
    NotAllowed: 'Only the wallet that opened this sale can do this.',
    Reentered: 'The network refuses this now. Try again.',
  };
  const MAX = (1n << 128n) - 1n;
  const DAY = 86_400;
  const LONGEST = 3660 * DAY;
  const low = (a) => String(a || '').toLowerCase();
  const same = (a, b) => low(a) === low(b);
  const big = BigInt;
  /** what somebody receives for so many wei, and what is kept of them. t: { gives, asks, most }, left: what is still for sale, bought: what this wallet has already */
  function quote(t, value, left, bought = 0n) {
    const v = big(value);
    const gives = big(t.gives);
    const asks = big(t.asks);
    const most = big(t.most || 0);
    if (v > MAX || v < 0n) return { amount: 0n, cost: 0n };
    let n = (v * gives) / asks;
    if (n > big(left)) n = big(left);
    if (most > 0n) {
      const room = most - big(bought);
      if (n > room) n = room;
    }
    return { amount: n, cost: (n * asks + gives - 1n) / gives };
  }
  /** the coins that so many units cost, rounded up */
  const cost = (t, amount) => (big(amount) * big(t.asks) + big(t.gives) - 1n) / big(t.gives);
  /** a number of units with three digits that count: a price that one can say */
  const round3 = (n) => {
    const s = String(n);
    if (s.length <= 3) return big(n);
    const p = 10n ** big(s.length - 3);
    return ((big(n) + p / 2n) / p) * p;
  };
  const dec = (raw, d) => Number(raw) / 10 ** Number(d);
  /** a number of units, as one reads it: 1,000,000 or 0.00125. At most six digits that count after the dot, never rounded up */
  function short(raw, d) {
    const v = big(raw);
    const one = 10n ** big(d);
    const whole = v / one;
    const rest = String(v % one)
      .padStart(Number(d), '0')
      .slice(
        0,
        whole >= 1000n
          ? 0
          : whole > 0n
            ? 4
            : Math.max(
                6,
                (String(v % one)
                  .padStart(Number(d), '0')
                  .match(/^0*/) || [''])[0].length + 4
              )
      )
      .replace(/0+$/, '');
    const w = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return Number(d) > 0 && rest ? `${w}.${rest}` : w;
  }
  /** dollars for one token, at this price. coinUsd: one coin of the network in dollars */
  const usdEach = (t, decimals, coinUsd) => (coinUsd > 0 ? (dec(t.asks, 18) * coinUsd) / dec(t.gives, decimals) : null);
  /** what all the tokens that exist would be worth at this price */
  const capOf = (t, decimals, supply, coinUsd) => {
    const u = usdEach(t, decimals, coinUsd);
    return u === null ? null : u * dec(supply, decimals);
  };
  /** the other way round: this market value -> how many units for `asks` wei, rounded to three digits. null when it cannot be said */
  function fromCap(cap, { decimals, supply, coinUsd, asks }) {
    const s = dec(supply, decimals);
    if (!(cap > 0) || !(s > 0) || !(coinUsd > 0)) return null;
    const each = cap / s;
    const n = (dec(asks, 18) * coinUsd) / each;
    if (!Number.isFinite(n) || n <= 0) return null;
    const e = Math.max(0, Math.floor(Math.log10(n)) - 14);
    const units = big(Math.round(n / 10 ** e)) * 10n ** big(e);
    /* a number too large for a float is cut, then written again */ const raw =
      Number(decimals) >= 15 && n < 1e15 ? big(Math.round(n * 1e6)) * 10n ** big(Number(decimals) - 6) : units * 10n ** big(decimals);
    const g = round3(raw);
    return g > 0n && g <= MAX ? g : null;
  }
  /** what is wrong with a sale that somebody is about to open, or null */
  function vet(p, now) {
    const n = (x) => {
      try {
        return big(x);
      } catch {
        return -1n;
      }
    };
    if (!(n(p.gives) > 0n) || n(p.gives) > MAX || !(n(p.asks) > 0n) || n(p.asks) > MAX)
      return 'Write the price: how many tokens, for how much.';
    if (!(n(p.amount) > 0n) || n(p.amount) > MAX) return 'Write how many tokens you put for sale.';
    if (n(p.most) < 0n || n(p.most) > MAX) return 'Write the most that one wallet can buy, or choose no maximum.';
    if (p.from && p.from > now + LONGEST) return 'This start is too far away.';
    if (p.until && (p.until <= now + 600 || p.until <= (p.from || 0))) return 'Choose an end in the future, after the start.';
    if (p.until && p.until > now + LONGEST) return 'This end is too far away.';
    return null;
  }
  /** where a sale is: 'closed', 'soon', 'over', 'out' (everything is sold), 'open' */
  const stage = (s, now) =>
    s.closed ? 'closed' : s.from && now < s.from ? 'soon' : s.until && now >= s.until ? 'over' : big(s.left) === 0n ? 'out' : 'open';
  /** the amounts shown on the page of a sale: what one says, half, double, up to the maximum of one wallet */
  /** an amount that a person can type: two digits that count, rounded up. What is too much comes back */
  const typed = (v) => {
    const s = String(v);
    if (s.replace(/0+$/, '').length <= 4) return v;
    const p = 10n ** BigInt(s.length - 2);
    return (v / p + 1n) * p;
  };
  function table(t, left) {
    const asks = big(t.asks);
    const l = [asks / 2n, asks, asks * 2n, asks * 5n].filter((v) => v > 0n);
    const top = big(t.most || 0) > 0n ? typed(cost(t, t.most)) : null;
    const out = [];
    for (const v of top === null ? l : [...l.filter((v2) => v2 < top), top]) {
      const q = quote(t, v, big(left) > 0n ? left : MAX);
      if (q.amount > 0n && !out.some((x) => x.pay === v)) out.push({ pay: v, get: q.amount, most: top !== null && v === top });
    }
    return out;
  }
  /** this price against the one of the market: { n: percent, way: 'near' | 'under' | 'over' }, or null when nobody knows the price of the market */
  function versus(t, token, coinUsd) {
    const u = usdEach(t, token.decimals, coinUsd);
    if (u === null || !(token.usd > 0)) return null;
    const n = (u / token.usd - 1) * 100;
    return {
      n: Math.abs(n) >= 1000 ? Math.round(Math.abs(n) / 100) * 100 : Math.round(Math.abs(n)),
      way: Math.abs(n) < 3 ? 'near' : n < 0 ? 'under' : 'over',
    };
  }
  /** how much of it is gone, from 0 to 1 */
  const gone = (s) => {
    const all = big(s.sold) + big(s.left);
    return all > 0n ? Number((big(s.sold) * 10_000n) / all) / 10_000 : 0;
  };
  /** the drawings that the pages share. FW: the common tools of the site */
  function ui(FW) {
    const el = (t, c, x) => {
      const e = document.createElement(t);
      if (c) e.className = c;
      if (x !== undefined) e.textContent = x;
      return e;
    };
    const raw = (t, c, x) => {
      const e = el(t, c, x);
      e.translate = false;
      return e;
    };
    const locale = document.documentElement.lang || undefined;
    const coins = (w, s) => `${short(w, 18)} ${s.coin.symbol}`;
    const tokens = (n, s) => `${short(n, s.token.decimals)} ${s.token.symbol}`;
    const when = (t) => new Date(t * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
    const STAGE = {
      open: ['stamp-safe', 'Sale open'],
      soon: ['stamp-neutral', 'Not open yet'],
      out: ['stamp-neutral', 'Sold out'],
      over: ['stamp-neutral', 'It is over'],
      closed: ['stamp-neutral', 'Sale closed'],
    };
    const stamp = (e, s) => {
      e.className = `stamp ${STAGE[s.stage][0]}`;
      e.textContent = STAGE[s.stage][1];
      return e;
    };
    const row = (dl, k, v, c = '') => {
      const d = el('div');
      d.append(el('dt', '', k), v && v.nodeType ? v : raw('dd', c, v));
      dl.append(d);
      return d;
    };
    const dd = (c, ...x) => {
      const e = el('dd', c);
      e.append(...x);
      return e;
    };
    /** what it costs against the market, in one line */
    function against(s) {
      const v = versus(s, s.token, s.coin.usd);
      return !v
        ? ['none', 'No market price was found for this token: nobody can say if this is cheap or dear.']
        : v.way === 'near'
          ? ['near', 'This is about the price of the market at this moment.']
          : v.way === 'under'
            ? ['under', `This is ${v.n}% under the price of the market at this moment.`]
            : ['over', `This is ${v.n}% over the price of the market at this moment: it is cheaper elsewhere.`];
    }
    const bar = (s) => {
      const b = el('div', 'so-bar');
      const f = el('span');
      f.style.width = `${gone(s) > 0 ? Math.max(1, Math.round(gone(s) * 100)) : 0}%`;
      b.append(f);
      b.setAttribute('aria-hidden', 'true');
      return b;
    };
    const pic = (s, n, c) => {
      const i = el('img', c || 'ln-tok-pic');
      i.alt = '';
      i.width = n;
      i.height = n;
      i.loading = 'lazy';
      i.src = FW.tokenUrl(s.chainId, s.token.address, s.token.symbol);
      return i;
    };
    /** one sale of a list */
    function card(s) {
      const a = el('a', 'ln-tok sa-card');
      a.href = `/sale/${s.n}`;
      const top = el('div', 'ln-tok-top');
      const id = el('div', 'ln-tok-id');
      id.append(raw('strong', '', s.token.symbol), raw('span', 'muted small', s.network));
      top.append(pic(s, 56), id, stamp(el('span'), s));
      const r = el('p', 'sa-rate');
      r.append(raw('strong', '', tokens(s.gives, s)), ' ', el('span', '', 'for'), ' ', raw('strong', '', coins(s.asks, s)));
      const n = el('dl', 'ln-tok-n');
      for (const [k, v] of [
        ['Left', short(s.left, s.token.decimals)],
        ['Sold', `${Math.round(gone(s) * 100)}%`],
        ['Wallets', String(s.buyers)],
      ]) {
        const d = el('div');
        d.append(el('dt', '', k), raw('dd', '', v));
        n.append(d);
      }
      a.append(top, r, bar(s), n);
      const f = el('p', 'small muted ln-tok-by');
      const v = s.stage === 'open' ? versus(s, s.token, s.coin.usd) : null;
      if (v)
        f.append(
          el(
            'span',
            v.way === 'under' ? 'is-up' : '',
            v.way === 'near' ? 'About the market price' : v.way === 'under' ? `${v.n}% under the market` : `${v.n}% over the market`
          ),
          ' · '
        );
      f.append(el('span', '', big(s.most) > 0n ? 'maximum for one wallet' : 'no maximum for one wallet'));
      if (big(s.most) > 0n) f.append(' ', raw('span', '', short(s.most, s.token.decimals)));
      a.append(f);
      return a;
    }
    return { el, raw, row, dd, coins, tokens, when, stamp, against, bar, pic, card };
  }
  const REASONS = {
    scam: 'It looks like a scam',
    copy: 'It passes for another token',
    trap: 'Its token cannot be sold again',
    other: 'Something else',
  };
  return {
    AT,
    FIRST,
    SHOPS,
    shopOf,
    ours,
    ZERO,
    versus,
    gone,
    ui,
    REASONS,
    short,
    SHOP,
    SALE,
    TOKEN,
    TERMS,
    WRONG,
    MAX,
    DAY,
    LONGEST,
    low,
    same,
    quote,
    cost,
    round3,
    dec,
    usdEach,
    capOf,
    fromCap,
    vet,
    stage,
    table,
  };
});
