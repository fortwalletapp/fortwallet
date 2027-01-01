'use strict';
// Our swap fees, shared with the people who bring others (lib/rewards.js): my link, who counts, my part of the week, the past ones.
(async function () {
  const { $, api } = window.FW;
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
  const usd = (m) => `$${(Math.floor(m / 10_000) / 100).toFixed(2)}`;
  const lang = document.documentElement.lang || undefined;
  const day = (ms) => new Date(ms).toLocaleDateString(lang, { dateStyle: 'medium', timeZone: 'UTC' });
  let r;
  try {
    r = await api('GET', '/api/rewards');
  } catch (e) {
    $('#rw-error').textContent = e.message;
    return;
  }
  if (!r.on) {
    $('#rw-off').hidden = false;
    return;
  }
  const n = Math.min(r.counted, r.need);
  const inn = r.counted >= r.need;
  $('#rw-main').hidden = false;
  $('#rw-mine').textContent = inn ? usd(r.week.mine) : `${n} / ${r.need}`;
  $('#rw-mine').translate = false;
  $('#rw-main-label').textContent = inn ? 'Your part of this week, so far' : 'Friends who count';
  $('#rw-state').textContent = inn
    ? r.week.credit
      ? 'It grows when your friends swap.'
      : 'You take part. It grows when your friends swap.'
    : r.need - n === 1
      ? 'One more friend, and you take part.'
      : `${r.need - n} more friends, and you take part.`;
  $('#rw-bar').hidden = inn;
  $('#rw-bar').setAttribute('aria-label', `${n} of ${r.need} friends`);
  $('#rw-bar').replaceChildren(...Array.from({ length: r.need }, (_, i) => el('span', i < n ? 'on' : '')));
  const link = `${location.origin}/signup?ref=${r.code}`;
  $('#rw-link').textContent = link;
  $('#rw-invite').hidden = false;
  if (navigator.share) {
    $('#rw-share').hidden = false;
    $('#rw-share').onclick = () =>
      navigator
        .share({ title: 'Fort Wallet', text: 'A self-custody wallet that checks every transfer before you sign.', url: link })
        .catch(() => {});
  }
  $('#rw-friends').replaceChildren(
    ...r.friends.slice(0, 50).map((f) => {
      const li = el('li');
      const d = el('div');
      d.append(el('strong', '', `Joined ${day(f.joinedAt)}`));
      if (!f.counted)
        d.append(
          el(
            'p',
            'small muted',
            f.samePlace ? 'Same internet connection as you: does not count' : `Counts once their swaps make $${r.minUsd} in all`
          )
        );
      li.append(d, el('span', `stamp ${f.counted ? 'stamp-safe' : 'stamp-neutral'}`, f.counted ? 'counts' : 'waiting'));
      return li;
    })
  );
  $('#rw-week').hidden = false;
  $('#rw-pot').textContent = usd(r.week.pot);
  $('#rw-people').textContent = String(r.week.people);
  $('#rw-end').textContent = day(r.week.to - 1);
  if (r.token) {
    $('#rw-boost').hidden = false;
    const one = (have, left, x) => {
      const li = el('li', have ? 'on' : '');
      const a = el('span');
      a.append(left);
      if (have) a.append(' ', el('span', 'stamp stamp-safe', 'You'));
      li.append(a, raw('strong', '', x));
      return li;
    };
    $('#rw-steps').replaceChildren(
      one(r.token.have === null, el('span', '', 'Without it'), '×1'),
      ...r.token.steps.map((s, i) =>
        one(r.token.have === i, raw('span', '', `${s.min.toLocaleString('en-US')} ${r.token.name}`), `×${s.x}`)
      )
    );
  }
  if (r.past.length) {
    $('#rw-past').hidden = false;
    $('#rw-list').replaceChildren(
      ...r.past.map((p) => {
        const li = el('li');
        const d = el('div');
        d.append(raw('strong', '', usd(p.amount)), el('p', 'small muted', `Week of ${day(p.week)}`));
        li.append(d);
        if (p.state === 'paid' && p.hash && r.explorer) {
          const a = el('a', 'btn btn-ghost btn-sm', 'Paid, see it');
          a.href = `${r.explorer}/tx/${p.hash}`;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          li.append(a);
        } else
          li.append(el('span', `stamp ${p.state === 'paid' ? 'stamp-safe' : 'stamp-neutral'}`, p.state === 'paid' ? 'Paid' : 'To be paid'));
        return li;
      })
    );
  }
  if (r.waits > 0 && r.waits < 1e6) {
    $('#rw-waits').hidden = false;
    $('#rw-waits').textContent = `${usd(r.waits)} wait: we pay from $1.`;
  }
  $('#rw-rules').hidden = false;
  $('#rw-root').dataset.ready = '1';
})();
