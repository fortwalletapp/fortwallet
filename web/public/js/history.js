'use strict';
// The History page: received, sent and swaps, with names and dollars, and the file for a tax return.
(function () {
  const { $, api, getChains } = window.FW;
  const { row, networks, day, el } = window.FWMoves;
  const list = $('#hs-list');
  let byId = null;
  let kind = '';
  let hidden = false;
  let next = null;
  let turn = 0;
  let timer = null;
  let lastDay = '';
  let looks = 0;
  const path = (before) =>
    `/api/history?limit=30${kind ? `&kind=${kind}` : ''}${$('#hs-q').value.trim() ? `&q=${encodeURIComponent($('#hs-q').value.trim())}` : ''}${hidden ? '&hidden=1' : ''}${before ? `&before=${encodeURIComponent(before)}` : ''}`;
  function add(entries) {
    for (const e of entries) {
      const d = day(e.at);
      if (d !== lastDay) {
        lastDay = d;
        list.append(el('li', 'mv-day', d));
      }
      list.append(row(e, byId, { changed: () => load() }));
    }
  }
  async function load(more = false) {
    const mine = (turn += 1);
    clearTimeout(timer);
    $('#hs-more').disabled = true;
    try {
      const r = await api('GET', path(more ? next : null));
      if (mine !== turn) return;
      if (!more) {
        list.replaceChildren();
        lastDay = '';
      }
      add(r.entries);
      next = r.next;
      if (!list.children.length)
        list.append(
          el(
            'li',
            'muted',
            kind || $('#hs-q').value.trim() ? 'Nothing matches.' : 'Nothing yet. What you receive and send will be listed here.'
          )
        );
      $('#hs-more').hidden = !next;
      $('#hs-hidden').hidden = !r.hidden;
      $('#hs-hidden-text').textContent =
        r.hidden === 1 ? '1 suspicious transfer is hidden.' : `${r.hidden} suspicious transfers are hidden.`;
      $('#hs-hidden-btn').textContent = hidden ? 'Hide them' : 'Show them';
      $('#hs-since').textContent =
        r.since - r.opened < 86_400_000
          ? document.documentElement.dataset.wallet !== 'main'
            ? `Money received is listed from ${day(r.since)}, the day you imported this wallet.`
            : `Money received is listed from ${day(r.since)}, the day you opened this account.`
          : `Money received is listed from ${day(r.since)}.`;
      $('#hs-explorers').replaceChildren(
        ...r.explorers.flatMap((x, i) => {
          const a = el('a', '', x.name);
          a.href = x.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          return i ? [document.createTextNode(' · '), a] : [a];
        })
      );
      const t = (x) => new Date(x).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      $('#hs-holes').hidden = !r.holes.length && !r.gaps.length && !r.behind.length && !r.older;
      $('#hs-holes').replaceChildren(
        ...(r.older ? [el('p', '', `The older operations of your Solana wallet are being added: ${r.older} left.`)] : []),
        ...r.behind.map((h) => el('p', '', `${h.network} is still being read: up to ${t(h.at)} for now.`)),
        ...r.holes.map((h) =>
          el('p', '', `${h.network} could not be read between ${t(h.from)} and ${t(h.to)}: something may be missing there.`)
        ),
        ...r.gaps.map((g) =>
          el(
            'p',
            '',
            g.networks
              ? `${g.networks.join(', ')}: between ${t(g.from)} and ${t(g.to)}, the movements of the network's own coin could not be listed one by one: something may be missing there.`
              : `Your addresses had more than 1,000 movements in a day: between ${t(g.from)} and ${t(g.to)}, they are not listed.`
          )
        )
      );
      if (!$('#hs-year').options.length)
        $('#hs-year').replaceChildren(
          ...r.years.map((y) => {
            const o = el('option', '', String(y));
            o.value = String(y);
            return o;
          })
        );
      $('#hs-reading').hidden = !r.reading;
      const waiting = r.entries.some((e) => e.status === 'pending');
      if (!more && looks < 40 && (r.reading || waiting || r.behind.length || r.older) && !list.querySelector('details[open]')) {
        looks += 1;
        timer = setTimeout(() => load(), r.reading ? 3000 : waiting ? 15_000 : 30_000);
      }
    } catch (x) {
      if (mine === turn && !more) list.replaceChildren(el('li', 'muted', x.message));
    }
    $('#hs-more').disabled = false;
  }
  $('#hs-more').addEventListener('click', () => load(true));
  document.querySelectorAll('input[name=hs-kind]').forEach((i) =>
    i.addEventListener('change', () => {
      kind = i.value;
      load();
    })
  );
  let wait = null;
  $('#hs-q').addEventListener('input', () => {
    clearTimeout(wait);
    wait = setTimeout(() => load(), 350);
  });
  $('#hs-form').addEventListener('submit', (e) => {
    e.preventDefault();
    load();
  });
  $('#hs-hidden-btn').addEventListener('click', () => {
    hidden = !hidden;
    load();
  });
  // spreadsheets of much of Europe want a comma in numbers and a semicolon between columns: guessed from the device, and it can be changed
  if ((1.1).toLocaleString().includes(',')) $('#hs-format').value = 'european';
  $('#hs-file').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = $('#hs-file button');
    const er = $('#hs-file-error');
    er.textContent = '';
    b.disabled = true;
    const year = $('#hs-year').value;
    try {
      const r = await window.FW.net(`/api/history/file?year=${year}&format=${$('#hs-format').value}`, { credentials: 'same-origin' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The file could not be made. Try again.');
      const u = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = u;
      a.download = `fort-wallet-${year}.csv`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 30_000);
    } catch (x) {
      er.textContent = x.message;
    }
    b.disabled = false;
  });
  (async () => {
    byId = networks(await getChains());
    await load();
  })().catch(() => {
    list.replaceChildren(el('li', 'muted', 'Could not load your history. Reload the page.'));
  });
})();
