'use strict';
// Pacts (evm/src/pacts): money that a contract keeps and lets go under conditions that anyone can check. What the pages, the server and the tests have in
// common: the types, their rules, what each state means in words, and what each person can do now. Nothing here can move money.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWPact = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const COIN = '0x0000000000000000000000000000000000000000';
  const DAY = 86400;
  const low = (a) => String(a || '').toLowerCase();
  const same = (a, b) => low(a) === low(b);
  // the types that people choose. kind: which contract they use (the order of the models in the factory)
  const TYPES = { bond: 0, legacy: 1, deal: 2, goal: 3, reward: 4, challenge: 4, circle: 5 };
  const KINDS = ['bond', 'legacy', 'deal', 'goal', 'hold', 'circle'];
  const kindOf = (type) => KINDS[TYPES[type]];
  // our part: 0.5 % of what a seller or the person who receives a pot is paid, written in the contracts (evm/src/pacts/WithPart.sol). The pacts opened by the first factory, before 31 Dec 2026, have none
  const PART = 50;
  const CUT = ['deal', 'goal'];
  const FIRST = '0x69A13A0cC745EdeDce787D33d464b90A070c2829';
  const partOf = (factory) => (same(factory, FIRST) ? 0 : PART);
  const netOf = (raw, part) => BigInt(raw || 0) - (BigInt(raw || 0) * BigInt(part || 0)) / 10_000n;
  const PUBLIC = ['bond', 'goal', 'reward', 'challenge']; // their page can be read by anyone who has the link; the others only name people
  const ERR = [
    'Reentered',
    'AlreadyOpen',
    'NotAllowed',
    'BadRules',
    'BadDate',
    'BadAmount',
    'TooEarly',
    'TooLate',
    'WrongMoney',
    'TransferFailed',
    'Over',
    'PromiseHolds',
    'IsBroken',
    'NotKeptNow',
    'BadKind',
    'NotPaid',
    'NotMade',
  ].map((e) => `error ${e}()`);
  const u = (l) =>
    l.split(' ').map((x) => {
      const [t, n] = x.split(':');
      return `function ${n}() view returns (${t})`;
    });
  const BASE = [...u('address:owner address:token uint256:held'), 'function takeOther(address other)', ...ERR];
  const ABI = {
    factory: [
      'function open(uint256 kind,address token,uint256 amount,bytes rules,bytes32 salt,(address token,uint256 amount,address to) price) payable returns (address)',
      'function made(address) view returns (uint256)',
      'function modelsList() view returns (address[])',
      'event Opened(address indexed pact,uint256 indexed kind,address indexed owner,address token,uint256 amount,bytes rules)',
      'event Paid(address indexed pact,address indexed token,address indexed to,uint256 amount)',
      ...ERR,
    ],
    token: [
      'function transfer(address to,uint256 amount) returns (bool)',
      'function approve(address spender,uint256 amount) returns (bool)',
      'function allowance(address owner,address spender) view returns (uint256)',
      'function balanceOf(address) view returns (uint256)',
      'function totalSupply() view returns (uint256)',
      'function symbol() view returns (string)',
      'function decimals() view returns (uint8)',
    ],
    bond: [
      ...BASE,
      ...u('address:project uint64:until uint64:brokenAt uint256:pot uint256:shares uint256:given bool:isKept'),
      'function terms() view returns (address[],(address token,uint256 least)[])',
      'function declareBroken()',
      'function redeem(uint256 amount)',
      'function takeBack()',
      'function extend(uint64 until)',
    ],
    legacy: [
      ...BASE,
      ...u('uint32:silence uint64:seen bool:opened uint256:opensAt'),
      'function terms() view returns (address[],uint256[])',
      'function dueTo(address what,address heir) view returns (uint256)',
      'function here()',
      'function takeBack(address what,uint256 amount)',
      'function change(address[] list,uint256[] parts,uint32 silence)',
      'function inherit(address what)',
    ],
    deal: [
      ...BASE,
      ...u('address:seller address:judge uint64:by uint32:review uint64:since uint8:state uint256:amount'),
      'function offer(address) view returns (uint256)',
      'function owed(address) view returns (uint256)',
      'function pay()',
      'function giveBack()',
      'function done()',
      'function object()',
      'function collect()',
      'function takeBack()',
      'function propose(uint256 toSeller)',
      'function decide(uint256 toSeller)',
      'function half()',
      'function withdraw()',
      'function PART() view returns (uint256)',
    ],
    goal: [
      ...BASE,
      ...u(
        'address:to uint256:goal uint64:until bool:reached bool:cancelled bool:collected bool:returning uint256:total uint256:givers bool:isBack'
      ),
      'function gave(address) view returns (uint256)',
      'function give(uint256 amount) payable',
      'function collect()',
      'function refund(address who)',
      'function cancel()',
      'function PART() view returns (uint256)',
    ],
    hold: [
      ...BASE,
      ...u('address:kept uint64:from uint64:until uint16:penalty uint256:least uint256:prize uint256:total uint256:people'),
      'function stake(address) view returns (uint256)',
      'function gained(address) view returns (uint256)',
      'function addPrize(uint256 amount) payable',
      'function enter(uint256 amount)',
      'function quit()',
      'function finish()',
      'function takeBack()',
    ],
    circle: [
      ...BASE,
      ...u('uint256:each uint256:deposit uint32:period uint64:from uint256:inside uint256:next bool:runs bool:canClose'),
      'function terms() view returns ((address who,bool isIn,uint256 left,uint256 owed,uint256 paid)[])',
      'function endOf(uint256 turn) view returns (uint256)',
      'function join() payable',
      'function quit()',
      'function pay(uint256 turn) payable',
      'function close()',
      'function withdraw()',
    ],
  };
  const RULES = {
    bond: ['address', 'address[]', 'tuple(address token,uint256 least)[]', 'uint64'],
    legacy: ['address[]', 'uint256[]', 'uint32'],
    deal: ['address', 'address', 'uint64', 'uint32'],
    goal: ['address', 'uint256', 'uint64'],
    hold: ['address', 'uint64', 'uint64', 'uint16', 'uint256'],
    circle: ['address[]', 'uint256', 'uint256', 'uint32', 'uint64'],
  };
  /** the rules of a type, as its contract reads them. o: see each line */
  function encode(ethers, type, o) {
    const v = {
      bond: () => [o.project, o.wallets, o.keep, o.until],
      legacy: () => [o.heirs, o.parts, o.silence],
      deal: () => [o.seller, o.judge || COIN, o.by, o.review],
      goal: () => [o.to, o.goal, o.until],
      hold: () => [o.kept, o.from, o.until, o.penalty, o.least],
      circle: () => [o.members, o.each, o.deposit, o.period, o.from],
    }[kindOf(type)]();
    return ethers.AbiCoder.defaultAbiCoder().encode(RULES[kindOf(type)], v);
  }
  /** the people named in the rules: [{ address, role }], for messages and for "what concerns me" */
  function people(ethers, kind, rules) {
    const r = ethers.AbiCoder.defaultAbiCoder().decode(RULES[kind], rules);
    const l = (list, role) => list.map((address) => ({ address, role }));
    return {
      bond: () => l([...r[1]], 'named'),
      legacy: () => l([...r[0]], 'heir'),
      deal: () => [...l([r[0]], 'seller'), ...(same(r[1], COIN) ? [] : l([r[1]], 'judge'))],
      goal: () => l([r[0]], 'receiver'),
      hold: () => [],
      circle: () => l([...r[0]], 'member'),
    }[kind]();
  }
  /** a percentage of a whole, out of 10,000, that adds up to exactly 10,000 (the last crumbs go to the first ones) */
  function parts(percents) {
    const l = percents.map((x) => Math.round(x * 100));
    return l.reduce((n, x) => n + x, 0) === 10_000 ? l : null;
  }

  // ---- what it means, in words. s: the state as the network says it (lib/pacts.js); c: { money, thing, day, amount(raw, unit) } ----
  const big = (x) => BigInt(x || 0);
  /** { level: 'ok' | 'info' | 'warn' | 'end', badge, lines } */
  function story(type, s, now, c) {
    const M = (raw) => c.amount(raw, c.money);
    const T = (raw) => c.amount(raw, c.thing);
    const out = (level, badge, ...lines) => ({ level, badge, lines: lines.filter(Boolean) });
    if (type === 'bond') {
      if (s.brokenAt)
        return out(
          'warn',
          'Promise broken',
          `The promise was broken on ${c.day(s.brokenAt)}. Whoever holds this token can give tokens up here and take their share of ${M(s.pot)}.`,
          `For all the tokens there are (${T(s.shares)}), ${M(s.pot)}. ${T(s.given)} were given up so far.`
        );
      if (now >= s.until) return out('end', 'Promise kept', `The promise held until ${c.day(s.until)}. The money goes back to its owner.`);
      if (!s.isKept)
        return out(
          'warn',
          'Not kept now',
          'The named wallets hold less than what was promised. Anyone can have the contract write that the promise is broken.'
        );
      return out(
        'ok',
        'Promise kept so far',
        `${M(s.held)} are locked until ${c.day(s.until)}. If the promise is broken before, they go to those who hold the token.`,
        `The promise: the wallets named below keep at least ${T(s.keep[0].least)} together.`
      );
    }
    if (type === 'legacy') {
      if (s.opened)
        return out('end', 'Open to the heirs', 'It is an inheritance now: each person named can take their part. There is no deadline.');
      if (now > s.opensAt)
        return out(
          'warn',
          'The heirs can come',
          `No sign of life since ${c.day(s.seen)}: the people named can take their part. Until the first of them does, the owner can still come back.`
        );
      return out(
        'ok',
        'The owner is here',
        `Last sign of life: ${c.day(s.seen)}. Without another one, the people named can take their part from ${c.day(s.opensAt)}.`,
        'Until then the money belongs to its owner alone, who can take it back at any time.'
      );
    }
    if (type === 'deal') {
      if (s.state === 3) return out('end', 'Finished', 'The money has left this contract.');
      if (s.state === 2)
        return out(
          'warn',
          'They disagree',
          s.judge
            ? 'The buyer objected. The person they named decides, or both write the same split.'
            : 'The buyer objected. Both can write the same split.',
          `If nothing is decided, from ${c.day(s.since + 90 * DAY)} each of them can have it cut in half.`
        );
      if (s.state === 1)
        return now > s.since + s.review
          ? out('ok', 'The seller can be paid', 'The seller said that it is done, and the buyer did not object in time.')
          : out(
              'info',
              'Said to be done',
              `The seller said that it is done. The buyer can object until ${c.day(s.since + s.review)}. After that, the seller can take the money.`
            );
      return now > s.by
        ? out(
            'warn',
            'The date has passed',
            `The seller did not say that it is done before ${c.day(s.by)}: the buyer can take the money back.`
          )
        : out('ok', 'The money waits', `${M(s.amount)} are locked. The seller has until ${c.day(s.by)} to say that it is done.`);
    }
    if (type === 'goal') {
      if (s.cancelled) return out('end', 'Cancelled', 'Everyone can take their money back.');
      if (s.reached)
        return s.returning || s.isBack
          ? out('end', 'Money back', 'The goal was reached, but nobody came for the money in 180 days: everyone can take theirs back.')
          : out(
              'ok',
              'Goal reached',
              `${M(s.total)} given, for a goal of ${M(s.goal)}. The money goes to the person named.`,
              now < s.until ? `You can still give until ${c.day(s.until)}.` : null
            );
      if (now >= s.until)
        return out('end', 'Goal missed', `${M(s.total)} given, for a goal of ${M(s.goal)}. Everyone can take their money back.`);
      return out(
        'info',
        'Open',
        `${M(s.total)} given so far, for a goal of ${M(s.goal)}.`,
        `If the goal is not reached on ${c.day(s.until)}, everyone takes their money back.`
      );
    }
    if (type === 'reward' || type === 'challenge') {
      const n = s.people;
      const prize =
        big(s.prize) > 0n ? `${M(s.prize)} are shared at the end between those who stayed, in proportion of their tokens.` : null;
      const fine = s.penalty
        ? `Whoever leaves early loses ${s.penalty / 100}% of their tokens, shared between those who stay.`
        : 'Leaving early costs nothing, but the reward is lost.';
      if (now < s.from)
        return out(
          'info',
          'One can enter',
          `Enter before ${c.day(s.from)}, stay until ${c.day(s.until)}.`,
          prize,
          fine,
          n === 1 ? `1 person is in, with ${T(s.total)}.` : `${n} people are in, with ${T(s.total)}.`
        );
      if (now < s.until)
        return out(
          'ok',
          'In progress',
          `The end: ${c.day(s.until)}.`,
          prize,
          fine,
          n === 1 ? `1 person is in, with ${T(s.total)}.` : `${n} people are in, with ${T(s.total)}.`
        );
      return out(
        'end',
        'Finished',
        big(s.total) > 0n
          ? 'Those who stayed can take their tokens and what they won. There is no deadline.'
          : 'Nobody stayed until the end.',
        prize
      );
    }
    const n = s.members.length;
    if (now < s.from)
      return out(
        'info',
        'Waiting for everyone',
        `${s.inside} of ${n} people are in. It starts on ${c.day(s.from)} if everyone is.`,
        `Each turn, everyone pays ${M(s.each)} and one person receives ${M(big(s.each) * BigInt(n - 1))}.`,
        big(s.deposit) > 0n
          ? `Each person leaves a deposit of ${M(s.deposit)}, given back at the end.`
          : 'There is no deposit: someone who leaves after their turn costs the others money.'
      );
    if (!s.runs) return out('end', 'It did not start', 'Somebody was missing: everyone can take their deposit back.');
    if (s.next >= n) return out('end', 'Finished', 'All the turns are over. Everyone can take what waits for them, and their deposit.');
    const end = s.from + (s.next + 1) * s.period;
    const paid = s.members.filter((m, i) => i !== s.next && (big(m.paid) >> BigInt(s.next)) & 1n).length;
    return out(
      'ok',
      `Turn ${s.next + 1} of ${n}`,
      `${paid} of ${n - 1} people have paid for this turn. It ends on ${c.day(end)}.`,
      `If someone does not pay, it is taken from their deposit.`
    );
  }

  // ---- what a wallet can do now. y: what the network says about this wallet. -> [{ id, label, fn, args, value, approve: { token, raw }, ask, note, tone }] ----
  function actions(type, s, y, now, me) {
    const l = [];
    const add = (id, label, fn, args = [], more = {}) => l.push({ id, label, fn, args, ...more });
    const own = same(s.owner, me);
    const coin = same(s.token, COIN);
    const pays = (raw) => (coin ? { value: String(raw) } : { approve: { token: s.token, raw: String(raw) } });
    if (type === 'bond') {
      if (s.brokenAt) {
        if (big(y.tokens) > 0n)
          add('redeem', 'Give tokens up for my share', 'redeem', [], {
            ask: 'thing',
            most: y.tokens,
            approveAsked: s.project,
            note: 'These tokens never come back. You receive their share of the money at once.',
          });
      } else {
        if (now < s.until && !s.isKept)
          add('break', 'Have it written: the promise is broken', 'declareBroken', [], {
            tone: 'danger',
            note: 'The contract checks by itself. It cannot be undone.',
          });
        if (own && now >= s.until) add('back', 'Take my money back', 'takeBack');
        if (own && now < s.until)
          add('longer', 'Promise for longer', 'extend', [], {
            ask: 'days',
            from: s.until,
            note: 'A date can be moved later, never earlier.',
          });
      }
    }
    if (type === 'legacy') {
      if (own && !s.opened) {
        add('here', 'I am here: start the count again', 'here');
        for (const t of s.things)
          if (big(t.held) > 0n)
            add(`back-${low(t.token)}`, `Take ${t.symbol} back`, 'takeBack', [t.token], { ask: 'unit', unit: t, most: t.held });
      }
      if (y.part && (s.opened || now > s.opensAt))
        for (const t of s.things)
          if (big(t.dues[low(me)]) > 0n)
            add(`inherit-${low(t.token)}`, `Take my part in ${t.symbol}`, 'inherit', [t.token], {
              gives: { raw: t.dues[low(me)], unit: t },
              ...(s.opened ? {} : { note: 'From then on it is an inheritance for good: the owner cannot come back.' }),
            });
    }
    if (type === 'deal') {
      const seller = same(s.seller, me);
      const judge = s.judge && same(s.judge, me);
      if (big(y.owed) > 0n) add('withdraw', 'Take the payment that waits here', 'withdraw', [], { gives: { raw: y.owed, unit: 'money' } });
      if (s.state === 3) return l;
      if (own) {
        add('pay', 'Everything is fine: pay the seller', 'pay', [], {
          tone: 'safe',
          note: s.part
            ? 'The seller is paid at once, less 0.5% for Fort Wallet. It cannot be undone.'
            : 'The seller receives everything at once. It cannot be undone.',
        });
        if (s.state === 1 && now <= s.since + s.review)
          add('object', 'I do not agree', 'object', [], { tone: 'danger', note: 'The money stays locked until it is decided.' });
        if (s.state === 0 && now > s.by) add('back', 'Take my money back', 'takeBack');
      }
      if (seller) {
        if (s.state === 0 && now <= s.by)
          add('done', 'It is done', 'done', [], { tone: 'safe', note: 'The buyer then has the time agreed to object.' });
        if (s.state === 1 && now > s.since + s.review)
          add('collect', 'Take the money', 'collect', [], {
            tone: 'safe',
            ...(s.part
              ? {
                  gives: { raw: String(netOf(s.amount, s.part)), unit: 'money' },
                  note: 'This is what reaches your wallet: 0.5% goes to Fort Wallet.',
                }
              : {}),
          });
        add('give', 'Give everything back to the buyer', 'giveBack', [], {
          note: 'The buyer receives everything at once. It cannot be undone.',
        });
      }
      if (own || seller) {
        add('propose', 'Propose a split', 'propose', [], {
          ask: 'split',
          most: s.amount,
          note: 'It happens as soon as both of you write the same amount for the seller.',
        });
        if (s.state === 2 && now > s.since + 90 * DAY) add('half', 'Cut it in half', 'half');
      }
      if (judge && s.state === 2)
        add('decide', 'Decide', 'decide', [], {
          ask: 'split',
          most: s.amount,
          tone: 'safe',
          note: 'The rest goes back to the buyer. It cannot be undone.',
        });
    }
    if (type === 'goal') {
      const open = !s.cancelled && now < s.until;
      if (open)
        add('give', 'Give', 'give', [], {
          ask: 'money',
          pays: true,
          tone: s.reached ? '' : 'safe',
          note: s.reached
            ? 'The goal is reached: the person named can take this money at any moment.'
            : 'You take it back if the goal is not reached in time.',
        });
      if (s.reached && !s.returning && big(s.held) > 0n && (same(s.to, me) || own))
        add('collect', 'Send the money to the person named', 'collect', [], {
          tone: 'safe',
          ...(s.part
            ? {
                gives: { raw: String(netOf(s.held, s.part)), unit: 'money' },
                note: 'This is what reaches their wallet: 0.5% goes to Fort Wallet.',
              }
            : {}),
        });
      if (s.isBack && big(y.gave) > 0n)
        add('refund', 'Take my money back', 'refund', [me], { gives: { raw: y.gave, unit: 'money' }, tone: 'safe' });
      if (open && !s.reached && (own || same(s.to, me)))
        add('cancel', 'Cancel, and give everyone their money back', 'cancel', [], { tone: 'danger', note: 'It cannot be undone.' });
    }
    if (kindOf(type) === 'hold') {
      const inside = big(y.stake) > 0n;
      if (now < s.from)
        add('enter', inside ? 'Add tokens' : 'Enter', 'enter', [], {
          ask: 'thing',
          most: y.tokens,
          approveAsked: s.kept,
          least: inside ? null : s.least,
          tone: 'safe',
        });
      if (inside && now < s.until)
        add(
          'quit',
          now < s.from
            ? 'Leave: nothing is lost before the start'
            : s.penalty && s.people > 1
              ? `Leave, and lose ${s.penalty / 100}%`
              : 'Leave, and lose the reward',
          'quit',
          [],
          { tone: now < s.from ? '' : 'danger' }
        );
      if (inside && now >= s.until) add('finish', 'Take my tokens and what I won', 'finish', [], { tone: 'safe' });
      if (own && now < s.until) add('prize', 'Add to the reward', 'addPrize', [], { ask: 'money', pays: true });
      if (own && now >= s.until && big(s.total) === 0n && big(s.prize) > 0n) add('back', 'Nobody stayed: take the reward back', 'takeBack');
    }
    if (type === 'circle') {
      const n = s.members.length;
      const p = s.members.findIndex((m) => same(m.who, me));
      const m = s.members[p];
      if (now >= s.from && s.canClose) add('close', `Close turn ${s.next + 1}`, 'close');
      if (p < 0) return l;
      if (now < s.from) {
        if (!m.isIn)
          add('join', 'I agree: enter the circle', 'join', [], {
            ...(big(s.deposit) > 0n ? pays(s.deposit) : {}),
            gives: null,
            costs: s.deposit,
            tone: 'safe',
          });
        else add('quit', 'Leave, and take my deposit back', 'quit');
        return l;
      }
      if (!s.runs) {
        if (m.isIn) add('quit', 'Take my deposit back', 'quit', [], { tone: 'safe' });
        return l;
      }
      const over = s.next >= n;
      const due = big(m.owed) + (over ? big(m.left) : 0n);
      if (due > 0n) add('withdraw', 'Take what waits for me', 'withdraw', [], { gives: { raw: String(due), unit: 'money' }, tone: 'safe' });
      for (let t = s.next; t < n; t += 1)
        if (t !== p && !((big(m.paid) >> BigInt(t)) & 1n) && now < s.from + (t + 1) * s.period) {
          add(`pay-${t}`, t === s.next ? `Pay turn ${t + 1}` : `Pay turn ${t + 1} in advance`, 'pay', [t], {
            ...pays(s.each),
            costs: s.each,
            tone: t === s.next ? 'safe' : '',
          });
          break;
        }
    }
    return l;
  }
  const WRONG = {
    NotAllowed: 'This wallet cannot do this.',
    TooEarly: 'It is too early for this. Reload the page.',
    TooLate: 'It is too late for this. Reload the page.',
    Over: 'This is already finished. Reload the page.',
    PromiseHolds: 'The promise holds right now.',
    IsBroken: 'The promise is already broken. Reload the page.',
    NotKeptNow: 'These wallets do not hold what you promise. Lower the amount, or add the wallets that hold the rest.',
    BadAmount: 'This amount is not possible.',
    BadDate: 'This date is not possible.',
    BadRules: 'These rules are not possible. Check the addresses.',
    WrongMoney: 'This token keeps a part of each transfer: it cannot be used here.',
    TransferFailed: 'The payment did not go through. Is there enough money in your wallet?',
    NotPaid: 'The payment did not go through. Is there enough money in your wallet?',
  };

  // What someone reads, ticks and signs once before they use pacts, while this is a test. A new text: a new VERSION, and it is asked again
  const VERSION = 1;
  const SAY = {
    en: [
      'Fort Wallet: pacts, test version',
      'This is a test. I will use small amounts, that I can afford to lose.',
      'The contracts are new. They were tested and reviewed by an AI, not by an independent company. A mistake in them could make me lose the money I put there.',
      'A contract does what its rules say, and nothing else. Nobody can change them, stop them or give money back afterwards, not even Fort Wallet.',
      'I read the rules of each pact before I sign. The laws and taxes of my country can apply, and following them is up to me.',
      'I accept this risk.',
      'Wallet',
      'Date',
    ],
    es: [
      'Fort Wallet: pactos, versión de prueba',
      'Es una prueba. Usaré cantidades pequeñas, que puedo permitirme perder.',
      'Los contratos son nuevos. Los probó y los revisó una IA, no una empresa independiente. Un error en ellos podría hacerme perder el dinero que ponga.',
      'Un contrato hace lo que dicen sus reglas, y nada más. Nadie puede cambiarlas, detenerlas ni devolver dinero después, ni siquiera Fort Wallet.',
      'Leo las reglas de cada pacto antes de firmar. Las leyes y los impuestos de mi país pueden aplicarse, y cumplirlos depende de mí.',
      'Acepto este riesgo.',
      'Wallet',
      'Fecha',
    ],
    it: [
      'Fort Wallet: patti, versione di prova',
      'È una prova. Userò piccole somme, che posso permettermi di perdere.',
      "I contratti sono nuovi. Sono stati testati e controllati da un'IA, non da un'azienda indipendente. Un errore al loro interno potrebbe farmi perdere il denaro che ci metto.",
      'Un contratto fa ciò che dicono le sue regole, e nient’altro. Nessuno può cambiarle, fermarle o restituire denaro dopo, nemmeno Fort Wallet.',
      'Leggo le regole di ogni patto prima di firmare. Le leggi e le tasse del mio paese possono applicarsi, e rispettarle dipende da me.',
      'Accetto questo rischio.',
      'Wallet',
      'Data',
    ],
    zh: [
      'Fort Wallet：约定合约（测试版）',
      '这是测试版。我只会使用小额资金，即使损失也能承受。',
      '合约是新的，由 AI 测试和审查，没有经过独立公司审查。合约中的错误可能让我损失放入的资金。',
      '合约只按其规则执行。之后任何人都无法更改、停止或退款，Fort Wallet 也不能。',
      '签名前我会阅读每份约定的规则。我所在国家的法律和税务规定可能适用，由我自行遵守。',
      '我接受此风险。',
      '钱包',
      '日期',
    ],
  };
  function terms(lang, address, at) {
    const [title, a, b, c, d, accept, wallet, date] = SAY[lang] || SAY.en;
    const points = [a, b, c, d];
    const day = `${new Date(at).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
    return {
      title,
      points,
      accept,
      text: [
        title,
        '',
        ...points.map((x, i) => `${i + 1}. ${x}`),
        '',
        accept,
        `${wallet}: ${address}`,
        `${date}: ${day}`,
        `(pacts-${VERSION}-${SAY[lang] ? lang : 'en'})`,
      ].join('\n'),
    };
  }
  return {
    COIN,
    TYPES,
    KINDS,
    PUBLIC,
    PART,
    CUT,
    FIRST,
    partOf,
    netOf,
    ABI,
    RULES,
    VERSION,
    LANGS: Object.keys(SAY),
    WRONG,
    kindOf,
    encode,
    people,
    parts,
    story,
    actions,
    terms,
    same,
    low,
  };
});
