'use strict';
// Tokens locked by a contract until a date, or let go little by little (evm/src/FortLock.sol). What the pages, the server and the tests have in common:
// what the contract understands, the dates, how much is free at a given moment (the same sum as the contract, to the last unit), and the words for it.
// Nothing here can move money.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWLock = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const COIN = '0x0000000000000000000000000000000000000000';
  const WHOLE = 1_000_000_000n;
  const DAY = 86400;
  const LONGEST = 36525 * DAY;
  const ALL = (1n << 256n) - 1n;
  const low = (a) => String(a || '').toLowerCase();
  const same = (a, b) => low(a) === low(b);
  const LOCK =
    '(address token,uint64 from,uint32 parts,address to,uint64 until,bool fixedTo,uint128 amount,uint128 claimed,address by,uint64 made,uint32 first)';
  const ERRORS = ['Reentered', 'BadPlan', 'BadDate', 'BadAmount', 'NotPaid', 'NotAllowed', 'NothingYet', 'TransferFailed'];
  const ABI = [
    'function lock(address token,(address to,uint128 amount,uint64 from,uint64 until,uint32 parts,uint32 first,bool fixedTo)[] plans,(address token,uint256 amount,address to) price) payable returns (uint256 id)',
    'function claim(uint256 id,uint256 most) returns (uint256)',
    'function claimMany(uint256[] ids)',
    'function extend(uint256 id,uint64 from,uint64 until)',
    'function offer(uint256 id,address to)',
    'function accept(uint256 id)',
    `function get(uint256 id) view returns (${LOCK})`,
    `function list(uint256 start,uint256 n) view returns (${LOCK}[])`,
    'function count() view returns (uint256)',
    'function held(address token) view returns (uint256)',
    'function due(uint256 id) view returns (uint256)',
    'function offered(uint256 id) view returns (address)',
    'function released(uint256 id,uint256 when) view returns (uint256)',
    'event Locked(uint256 indexed id,address indexed token,address indexed to,address by,uint256 amount,uint64 from,uint64 until,uint32 parts,uint32 first,bool fixedTo)',
    'event Paid(uint256 indexed id,address indexed token,address indexed to,uint256 amount)',
    'event Claimed(uint256 indexed id,address indexed to,uint256 amount)',
    'event Extended(uint256 indexed id,uint64 from,uint64 until)',
    'event Offered(uint256 indexed id,address indexed to)',
    'event Moved(uint256 indexed id,address indexed from,address indexed to)',
    ...ERRORS.map((e) => `error ${e}()`),
  ];
  const TOKEN = [
    'function approve(address spender,uint256 amount) returns (bool)',
    'function allowance(address owner,address spender) view returns (uint256)',
    'function balanceOf(address) view returns (uint256)',
    'function totalSupply() view returns (uint256)',
    'function symbol() view returns (string)',
    'function name() view returns (string)',
    'function decimals() view returns (uint8)',
  ];
  /** what the contract says when it refuses */
  const WRONG = {
    Reentered: 'This token calls the locker back while it is being moved. It cannot be locked here.',
    BadPlan: 'One of the addresses cannot receive these tokens.',
    BadDate:
      'The dates are not right: they must be in the future, in their order, and at most 100 years away. An existing lock can only be moved later.',
    BadAmount: 'No token would arrive in the lock. Look at the rules of this token.',
    NotPaid: 'The price could not be paid. Look at your balance.',
    NotAllowed: 'Only the person who receives can do this.',
    NothingYet: 'Nothing can leave this lock yet.',
    TransferFailed:
      'This token refuses the transfer. Many young tokens limit the size of a transfer or of a wallet: their creator has to make an exception for the locker first.',
  };
  const WHY = ['team', 'liquidity', 'investors', 'treasury', 'marketing', 'other'];
  const WHYS = {
    team: 'Team',
    liquidity: 'Liquidity',
    investors: 'Investors',
    treasury: 'Treasury',
    marketing: 'Marketing',
    other: 'Other',
  };

  // ---- dates ----
  /** the same day some months later. 31 January + 1 month: the last day of February */
  function addMonths(sec, n) {
    const d = new Date(sec * 1000);
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    return Math.floor(d.getTime() / 1000);
  }
  /** what the form says -> { from, until, parts, first } for the contract. mode 'date': all at once on `until`. mode 'slow': nothing for `wait` months, then little by little for `over` months */
  function dates({ mode, now, until = null, months = null, wait = 0, over = 12, step = 'month', first = 0, start = null }) {
    if (mode === 'date') {
      const end = until ?? addMonths(now, months);
      return { from: end, until: end, parts: 0, first: 0 };
    }
    const from = start ?? (wait ? addMonths(now, wait) : now);
    const end = addMonths(from, over);
    const daily = step === 'day' || (step === 'month' && over < 2); /* one part over one month would be everything at once */
    return {
      from,
      until: end,
      parts: daily ? Math.round((end - from) / DAY) : step === 'month' ? over : 0,
      first: Math.round(first * 1e7),
    };
  }

  // ---- how much is free: the sum of the contract. l: { from, until, parts, first, amount, claimed } ----
  const big = (x) => BigInt(x || 0);
  function released(l, when) {
    const amount = big(l.amount);
    if (when < l.from) return 0n;
    if (when >= l.until) return amount;
    const start = (amount * big(l.first)) / WHOLE;
    const rest = amount - start;
    const past = BigInt(Math.floor(when) - l.from);
    const whole = BigInt(l.until - l.from);
    return l.parts ? start + (rest * ((past * BigInt(l.parts)) / whole)) / BigInt(l.parts) : start + (rest * past) / whole;
  }
  const due = (l, when) => {
    const d = released(l, when) - big(l.claimed);
    return d > 0n ? d : 0n;
  };
  /** the next moment when something more is free: { at, amount }. null: nothing more to come. A lock that flows second by second has none */
  function next(l, when) {
    if (when >= l.until) return null;
    const was = released(l, when);
    if (when < l.from) {
      const at = l.first || l.from === l.until ? l.from : l.parts ? l.from + Math.ceil((l.until - l.from) / l.parts) : l.from;
      return { at, amount: released(l, at), flows: !l.parts && l.from !== l.until && !l.first };
    }
    if (!l.parts) return { at: l.until, amount: big(l.amount) - was, flows: true };
    const whole = l.until - l.from;
    const k = Math.floor(((when - l.from) * l.parts) / whole) + 1;
    let at = l.from + Math.ceil((k * whole) / l.parts);
    if (at <= when) at += 1;
    if (at > l.until) at = l.until;
    return { at, amount: released(l, at) - was, flows: false };
  }
  /** the steps to draw: [[moment, share between 0 and 1], ...] from the first day to the last */
  function curve(l, n = 60) {
    const start = Math.min(l.made || l.from, l.from);
    const span = l.until - start || 1;
    const s = (t) => Number((released(l, t) * 1_000_000n) / (big(l.amount) || 1n)) / 1e6;
    const out = [[start, 0]];
    if (l.from === l.until) return [...out, [l.until, 0], [l.until, 1]];
    out.push([l.from, 0], [l.from, s(l.from)]);
    const k = l.parts && l.parts <= 120 ? l.parts : n;
    for (let i = 1; i <= k; i += 1) {
      const t = i === k ? l.until : l.from + Math.ceil((i * (l.until - l.from)) / k);
      if (l.parts && l.parts <= 120) out.push([t, out[out.length - 1][1]]);
      out.push([t, s(t)]);
    }
    return out.map(([t, v]) => [t, v]).filter(([t]) => t - start <= span);
  }

  // ---- in words. c: { day(sec), amount(raw) } ----
  const span = (sec) => {
    const d = Math.round(sec / DAY);
    if (d < 60) return d === 1 ? '1 day' : `${d} days`;
    const m = Math.round(d / 30.44);
    if (m < 24) return `${m} months`;
    const y = Math.round(d / 36.525) / 10;
    return `${y} years`;
  };
  /** { level: 'ok' | 'info' | 'end', badge, lines } */
  function story(l, now, c) {
    const once = l.from === l.until;
    const left = big(l.amount) - big(l.claimed);
    const free = due(l, now);
    if (left === 0n) return { level: 'end', badge: 'Finished', lines: [`Everything has left this lock: ${c.amount(l.amount)}.`] };
    if (now >= l.until)
      return { level: 'end', badge: 'Unlocked', lines: [`Unlocked since ${c.day(l.until)}. ${c.amount(left)} still wait here.`] };
    if (once) return { level: 'ok', badge: 'Locked', lines: [`Nobody can take these tokens out before ${c.day(l.until)}.`] };
    const each = l.parts ? `in ${l.parts} equal parts` : 'second by second';
    if (now < l.from)
      return {
        level: 'ok',
        badge: 'Locked',
        lines: [
          `Nothing can leave before ${c.day(l.from)}.`,
          l.first
            ? `That day, ${pct(l.first)} leave at once. The rest follows ${each}, until ${c.day(l.until)}.`
            : `Then they leave ${each}, until ${c.day(l.until)}.`,
        ],
      };
    const n = next(l, now);
    const out = [`${c.amount(big(l.amount) - released(l, now))} are still locked. They leave ${each}, until ${c.day(l.until)}.`];
    if (n && !n.flows) out.push(`Next: ${c.amount(n.amount)} on ${c.day(n.at)}.`);
    if (free > 0n) out.push(`${c.amount(free)} are free now.`);
    return { level: 'info', badge: 'Leaving little by little', lines: out };
  }
  const pct = (first) => `${Number((Number(first) / 1e7).toFixed(2))}%`;
  /** a share of everything that exists: 2.87%, 0.0042%, less than 0.0001% */
  function share(raw, supply) {
    const s = big(supply);
    if (s === 0n) return null;
    const v = Number((big(raw) * 1_000_000_000n) / s) / 1e7;
    if (v === 0) return big(raw) > 0n ? 'less than 0.0001%' : '0%';
    return v >= 1 ? `${Number(v.toFixed(2))}%` : v < 0.0001 ? 'less than 0.0001%' : `${Number(v.toPrecision(2))}%`;
  }
  /** shares written by people ("40", "33.3") -> amounts that add up to exactly the whole. null: they do not make 100 */
  function split(raw, percents) {
    const p = percents.map((x) => Math.round(x * 1e6));
    if (p.some((x) => !(x > 0)) || Math.abs(p.reduce((n, x) => n + x, 0) - 1e8) > 50) return null;
    const total = BigInt(p.reduce((n, x) => n + x, 0));
    const out = p.map((x) => (big(raw) * BigInt(x)) / total);
    out[0] += big(raw) - out.reduce((n, x) => n + x, 0n);
    return out.some((x) => x <= 0n) ? null : out;
  }
  /** what is asked of the contract -> what is wrong with it, or null */
  function vet(plans, now) {
    if (!plans.length || plans.length > 30) return 'From one to 30 people.';
    for (const p of plans) {
      if (!/^0x[0-9a-fA-F]{40}$/.test(p.to) || /^0x0{40}$/.test(p.to)) return 'Write the address of each person.';
      if (big(p.amount) <= 0n || big(p.amount) >= 1n << 128n) return 'Enter an amount.';
      if (!(p.from <= p.until) || p.until <= now + 60 || p.until > now + LONGEST)
        return 'Choose a date in the future, at most 100 years away.';
      if (p.first < 0 || p.first > 1e9 || p.parts < 0 || p.parts > 4e9) return 'The share of the first day goes from 0 to 100%.';
    }
    return null;
  }
  // ---- drawings, in the browser only ----
  const sv = (t, a = {}, x) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', t);
    for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
    if (x !== undefined) e.textContent = x;
    return e;
  };
  /** what is free over the time, from the first day to the last, with today on it. day(sec): a short date */
  function chart(l, now, day) {
    const phone = innerWidth < 640;
    const W = phone ? 330 : 640;
    const H = phone ? 180 : 210;
    const near = phone ? 118 : 150;
    const top = 26;
    const base = H - 34;
    const pts = curve(l);
    const t0 = pts[0][0];
    const x = (t) => 10 + ((t - t0) / (l.until - t0 || 1)) * (W - 20);
    const y = (v) => base - v * (base - top);
    const path = pts.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)} ${y(v).toFixed(1)}`).join('');
    const g = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'lk-svg', role: 'img' });
    g.append(
      sv('path', { d: `${path}L${x(l.until).toFixed(1)} ${base}L${x(t0).toFixed(1)} ${base}Z`, class: 'lk-area' }),
      sv('line', { x1: 10, x2: W - 10, y1: base, y2: base, class: 'lk-base' }),
      sv('path', { d: path, class: 'lk-line', pathLength: 1 })
    );
    if (now > t0 && now < l.until)
      g.append(
        sv('line', { x1: x(now), x2: x(now), y1: top - 10, y2: base, class: 'lk-now' }),
        sv('text', { x: Math.min(Math.max(x(now), 34), W - 34), y: top - 13, 'text-anchor': 'middle', class: 'lk-now-t' }, 'Today')
      );
    g.append(
      sv('text', { x: 10, y: H - 10, class: 'lk-t' }, day(t0)),
      sv('text', { x: W - 10, y: H - 10, 'text-anchor': 'end', class: 'lk-t' }, day(l.until))
    );
    if (l.from > t0 && l.from < l.until && x(l.from) > near && x(l.from) < W - near)
      g.append(sv('text', { x: x(l.from), y: H - 10, 'text-anchor': 'middle', class: 'lk-t' }, day(l.from)));
    return g;
  }
  /** the time that has passed since the lock was made, as a ring, with a mark for each part that leaves */
  function ring(l, now) {
    const g = sv('svg', { viewBox: '0 0 200 200', 'aria-hidden': 'true' });
    const t0 = Math.min(l.made || now, l.from);
    const whole = l.until - t0 || 1;
    const done = Math.min(1, Math.max(0, (now - t0) / whole));
    g.append(sv('circle', { cx: 100, cy: 100, r: 86, class: 'lr-track' }));
    const a = sv('circle', { cx: 100, cy: 100, r: 86, class: 'lr-arc', pathLength: 1, transform: 'rotate(-90 100 100)' });
    a.style.strokeDasharray = `${done} 1`;
    if (done > 0.004) g.append(a);
    const marks =
      l.from === l.until
        ? []
        : l.parts && l.parts <= 60
          ? Array.from({ length: l.parts + (l.first ? 1 : 0) }, (_, i) => l.from + ((l.until - l.from) * (i + (l.first ? 0 : 1))) / l.parts)
          : [l.from];
    for (const t of marks) {
      const r = ((t - t0) / whole) * 2 * Math.PI - Math.PI / 2;
      g.append(
        sv('line', {
          x1: 100 + 70 * Math.cos(r),
          y1: 100 + 70 * Math.sin(r),
          x2: 100 + 76 * Math.cos(r),
          y2: 100 + 76 * Math.sin(r),
          class: t <= now ? 'lr-mark is-past' : 'lr-mark',
        })
      );
    }
    return g;
  }
  /** what is left, as a clock: { big, unit, small } */
  function clock(sec) {
    const s = Math.max(0, Math.floor(sec));
    const d = Math.floor(s / DAY);
    const h = Math.floor((s % DAY) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const two = (n) => String(n).padStart(2, '0');
    return d >= 1
      ? { big: d.toLocaleString('en-US'), unit: d === 1 ? 'day left' : 'days left', small: `${two(h)}:${two(m)}:${two(s % 60)}` }
      : { big: `${two(h)}:${two(m)}:${two(s % 60)}`, unit: 'left', small: '' };
  }
  /** the fingerprint of the contract that was tested (keccak256 of its code on the network, the same on each of them). The page looks at it before it asks for a permission: an address that
   *  our server gave is not enough */
  const CODE = '0xd35482fe2dfb632d0331b3d91a64f8f77adb2830ee52e627e3b39420b845295a';
  return {
    COIN,
    CODE,
    ABI,
    chart,
    ring,
    clock,
    TOKEN,
    WRONG,
    WHY,
    WHYS,
    DAY,
    LONGEST,
    ALL,
    low,
    same,
    addMonths,
    dates,
    released,
    due,
    next,
    curve,
    span,
    story,
    pct,
    share,
    split,
    vet,
  };
});
