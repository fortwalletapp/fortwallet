'use strict';
// "What do you want to do?": the words typed keep the lines that contain them all, accents and capitals ignored.
(function () {
  const { $ } = window.FW;
  const box = $('#need-q');
  if (!box) return;
  const flat = (t) =>
    t
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const lines = [...document.querySelectorAll('.need-list li')];
  function show() {
    const words = flat(box.value).split(/\s+/).filter(Boolean);
    let n = 0;
    for (const li of lines) {
      const t = flat(li.textContent);
      li.hidden = !words.every((w) => t.includes(w));
      if (!li.hidden && getComputedStyle(li).display !== 'none') n += 1;
    }
    for (const s of document.querySelectorAll('.need-group')) s.hidden = ![...s.querySelectorAll('li')].some((li) => !li.hidden);
    $('#need-none').hidden = n > 0;
  }
  box.addEventListener('input', show);
  $('#need-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const l = lines.filter((li) => !li.hidden && li.offsetParent);
    if (box.value.trim() && l.length) l[0].querySelector('a').click();
  });
  show();
})();
